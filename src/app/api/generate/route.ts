import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { createBinaryPlyLod } from '../../../utils/plyLod'
import { AtlasError, reconstructAtlas } from './atlas'
import { buildAtlasNavigation, checkAtlasInputs, type AtlasNavigation } from './atlasNavigation'
import { IMAGE_EXTENSIONS, MAX_BATCH_BYTES, parsePhotoRequest, type AtlasSettings } from '../../../utils/photoGeneration'
import { moveDirectory, slugify } from '../../../utils/worldPublish'
import { buildWalkableMap } from '../../../utils/walkableMap'
import { guardRoute } from '../../../utils/routeGuard'
import { currentUserId } from '../../../utils/auth'
import { writeSpzLevels, type SplatLevelFile } from '../../../utils/spz'
import {
  activeJob,
  cancelJob,
  completeJob,
  createJob,
  failJob,
  readJob,
  reportProgress,
  trackJob,
  type GenerationStage,
  type GenerationProgressPatch,
} from '../../../utils/generationJobs'

export const dynamic = 'force-dynamic'
// POST now returns as soon as the job exists, so this no longer bounds a
// generation -- it bounds the upload. It stays generous because the work the
// handler kicks off runs in the same process, and a host that kills the
// function would kill that too.
export const maxDuration = 900

const AI_BACKEND_URL = (process.env.IMAGEWORLD_BACKEND_URL || 'http://localhost:8000').replace(/\/+$/, '')
const PLY_LOD_TARGETS = [
  ['500k', 500_000],
  ['150k', 150_000],
  ['100k', 100_000],
] as const
const BACKEND_TIMEOUTS = {
  splat: 240_000,
  collider: 120_000,
} as const

type ProgressReporter = (progress: GenerationProgressPatch) => void

class GenerationPipelineError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly stage: GenerationStage,
    readonly retryable = true,
  ) {
    super(message)
    this.name = 'GenerationPipelineError'
  }
}

class GenerationCanceledError extends Error {
  constructor() {
    super('Generation canceled. No world was published.')
    this.name = 'AbortError'
  }
}

function backendUrl(pathname: string) {
  return `${AI_BACKEND_URL}${pathname}`
}

async function backendRequest(
  pathname: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs: number,
  stage: GenerationStage,
  label: string,
) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = AbortSignal.any([signal, timeoutSignal])

  try {
    const response = await fetch(backendUrl(pathname), { ...init, signal: combinedSignal })
    if (!response.ok) {
      const detail = (await response.text()).trim()
      throw new GenerationPipelineError(
        `${label} failed${detail ? `: ${detail}` : ` with HTTP ${response.status}`}`,
        'backend_error',
        stage,
      )
    }
    return response
  } catch (error) {
    if (signal.aborted) throw new GenerationCanceledError()
    if (timeoutSignal.aborted) {
      throw new GenerationPipelineError(
        `${label} timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        'backend_timeout',
        stage,
      )
    }
    if (error instanceof GenerationPipelineError) throw error
    throw new GenerationPipelineError(
      `${label} could not reach the local AI backend at ${AI_BACKEND_URL}.`,
      'backend_unavailable',
      stage,
    )
  }
}

async function apiImageToSplat(imageBuffer: Buffer, signal: AbortSignal) {
  const formData = new FormData()
  formData.append('file', new Blob([new Uint8Array(imageBuffer)], { type: 'image/png' }), 'image.png')
  const res = await backendRequest('/api/image-to-splat', {
    method: 'POST',
    body: formData,
  }, signal, BACKEND_TIMEOUTS.splat, 'splat', 'World reconstruction')
  return Buffer.from(await res.arrayBuffer())
}

function copyRecursiveSync(src: string, dest: string) {
  const exists = fs.existsSync(src)
  const stats = exists && fs.statSync(src)
  const isDirectory = stats && stats.isDirectory()
  if (isDirectory) {
    fs.mkdirSync(dest, { recursive: true })
    fs.readdirSync(src).forEach((childItemName) => {
      copyRecursiveSync(path.join(src, childItemName), path.join(dest, childItemName))
    })
  } else {
    fs.copyFileSync(src, dest)
  }
}

function createWorldSlug(name: string, worldsDir: string, stagingDir: string) {
  const base = slugify(name) || 'world'

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = Math.random().toString(36).slice(2, 8)
    const slug = `${base}-${suffix}`
    if (!fs.existsSync(path.join(worldsDir, slug)) && !fs.existsSync(path.join(stagingDir, slug))) {
      return slug
    }
  }

  throw new Error('Could not allocate a unique world identifier')
}

export async function GET() {
  try {
    const response = await fetch(backendUrl('/'), {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    })
    if (!response.ok) {
      return NextResponse.json(
        { ready: false, message: `AI backend returned HTTP ${response.status}` },
        { status: 503 },
      )
    }
    return NextResponse.json({ ready: true, backend: AI_BACKEND_URL })
  } catch {
    return NextResponse.json(
      {
        ready: false,
        message: `AI backend is unavailable at ${AI_BACKEND_URL}. Start backend/server.py and try again.`,
      },
      { status: 503 },
    )
  }
}

interface GenerationInput {
  files: File[]
  name: string
  atlas?: AtlasSettings
  owner?: string
}

/**
 * Turn the world splat into a collision mesh, and find the floor height that
 * lines the flat ground collider up with it.
 *
 * Optional by design: a world without a collider still loads and renders, it
 * just has no walls to bump into, so a failure here degrades instead of
 * sinking a generation that already succeeded.
 */
async function buildBackgroundCollider(worldOutDir: string, signal: AbortSignal) {
  // The 500k LOD is plenty for a 0.05 m voxel grid and uploads ~5x faster.
  const candidates = ['0-world-500k.ply', '0-world-full_res.ply']
    .map((name) => path.join(worldOutDir, name))
    .filter((candidate) => fs.existsSync(candidate))
  if (!candidates.length) return undefined

  try {
    const formData = new FormData()
    formData.append('file', new Blob([new Uint8Array(fs.readFileSync(candidates[0]))]), 'world.ply')
    const res = await backendRequest(
      '/api/splat-to-collider',
      { method: 'POST', body: formData },
      signal,
      BACKEND_TIMEOUTS.collider,
      'splat',
      'Collision mesh',
    )
    const data = await res.json() as {
      collider_glb?: string
      ground_plane_offset?: number
      face_count?: number
      bounds_viewer?: { min: number[]; max: number[] }
    }
    if (!data.collider_glb) throw new Error('backend returned no collider mesh')

    fs.writeFileSync(path.join(worldOutDir, '0-world.glb'), Buffer.from(data.collider_glb, 'base64'))
    const groundPlaneOffset = typeof data.ground_plane_offset === 'number' ? data.ground_plane_offset : 0
    console.log(`[Pipeline] Collision mesh written (${data.face_count ?? '?'} faces, ground offset ${groundPlaneOffset.toFixed(3)}).`)
    return { groundPlaneOffset, boundsViewer: data.bounds_viewer }
  } catch (error) {
    if (signal.aborted) throw error
    console.warn('[Pipeline] Collision mesh unavailable; the world will have no wall collisions:', error)
    return undefined
  }
}

async function reconstructSharp(imageBuffer: Buffer, worldOutDir: string, report: ProgressReporter, signal: AbortSignal) {
  // Reconstruct the world as a 3D gaussian splat (Apple SHARP).
  report({
    stage: 'splat',
    progress: 12,
    message: 'Reconstructing the world',
    detail: 'Lifting the photo into 3D with SHARP',
  })
  console.log('[Pipeline] Reconstructing world splat via SHARP...')
  const plyBuffer = await apiImageToSplat(imageBuffer, signal)
  fs.writeFileSync(path.join(worldOutDir, '0-world-full_res.ply'), plyBuffer)
  console.log(`[Pipeline] SHARP world splat written (${plyBuffer.length} bytes).`)

  // Detail levels, so the viewer can stream something light first.
  report({
    stage: 'splat',
    progress: 72,
    message: 'Building point-cloud detail levels',
    detail: 'Preparing 100k, 150k, and 500k variants',
  })
  const splatLevels: SplatLevelFile[] = [{ level: 'full_res', ply: plyBuffer }]
  for (const [label, vertexCount] of PLY_LOD_TARGETS) {
    const lodBuffer = createBinaryPlyLod(plyBuffer, vertexCount)
    if (lodBuffer && lodBuffer.length < plyBuffer.length) {
      fs.writeFileSync(path.join(worldOutDir, `0-world-${label}.ply`), lodBuffer)
      splatLevels.push({ level: label, ply: lodBuffer })
    }
  }

  // SHARP only produces gaussians. Without a collision mesh the character
  // controller has nothing but the flat ground plane to stand on, and a USD
  // export carries no room geometry. The same pass finds the floor height
  // that aligns the ground plane.
  report({
    stage: 'splat',
    progress: 86,
    message: 'Building collision geometry',
    detail: 'Deriving walkable surfaces from the point cloud',
  })
  const collider = await buildBackgroundCollider(worldOutDir, signal)
  const groundPlaneOffset = collider?.groundPlaneOffset ?? 0

  // SHARP output is metric already, so the map is measured at a scale of 1.
  // No spawn point yet either -- SHARP worlds deliberately record none, so
  // the largest connected region stands in for "the room".
  await buildWalkableMap(AI_BACKEND_URL, worldOutDir, { flipY: true, metricScale: 1, signal })

  // Compress the splats for delivery. This runs after the collision mesh
  // because that step reads `0-world-500k.ply`, and this one deletes it.
  report({
    stage: 'finalizing',
    progress: 92,
    message: 'Compressing the world for delivery',
    detail: 'Re-encoding the point cloud as SPZ',
  })
  await writeSpzLevels(worldOutDir, 0, splatLevels)

  return groundPlaneOffset
}

async function runGeneration(
  { files, name, atlas, owner }: GenerationInput,
  report: ProgressReporter,
  signal: AbortSignal,
  isCanceled: () => boolean,
) {
  const worldsDir = path.join(process.cwd(), 'public', 'worlds')
  const stagingDir = path.join(process.cwd(), '.artifacts', 'photo-staging')
  await fs.promises.mkdir(stagingDir, { recursive: true })
  const slug = createWorldSlug(name, worldsDir, stagingDir)
  const worldDir = path.join(stagingDir, slug)
  const worldOutDir = path.join(worldDir, 'output', 'world')
  const started = new Date().toISOString()
  const checkActive = () => {
    if (signal.aborted || isCanceled()) throw new GenerationCanceledError()
  }

  try {
    checkActive()
    report({ stage: 'initializing', progress: 3, message: 'Preparing photos', detail: 'Checking inputs and local workspace' })
    await fs.promises.mkdir(path.join(worldDir, 'source'), { recursive: true })
    await fs.promises.mkdir(worldOutDir, { recursive: true })
    for (const [index, file] of files.entries()) {
      const ext = IMAGE_EXTENSIONS.get(file.type)
      await fs.promises.writeFile(path.join(worldDir, 'source', `${index}-source.${ext}`), new Uint8Array(await file.arrayBuffer()), { signal })
    }

    let navigation: AtlasNavigation | undefined
    let atlasInfo
    let groundPlaneOffset: number
    if (atlas) {
      const { resolution, mediaTypes } = await checkAtlasInputs(worldDir, signal)
      // Some cameras and downloads use misleading suffixes (including the
      // bundled office photo). Use the decoded format for storage and the SDK.
      const photos = files.map((file, i) => {
        const type = mediaTypes[i]
        const ext = IMAGE_EXTENSIONS.get(type)
        if (!ext) throw new AtlasError('Unrecognized photo format.', 'atlas_preflight')
        if (type === file.type) return file
        const src = path.join(worldDir, 'source', `${i}-source.${IMAGE_EXTENSIONS.get(file.type)}`)
        const name = `${i}-source.${ext}`
        fs.renameSync(src, path.join(worldDir, 'source', name))
        return new File([file], name, { type })
      })
      checkActive()
      const counts = await reconstructAtlas({
        files: photos, settings: atlas, resolution, worldOutDir, signal,
        report: (progress, message, detail) => report({ stage: 'splat', progress, message, detail }),
      })
      checkActive()
      report({ stage: 'splat', progress: 89, message: 'Checking navigation', detail: 'Calibrating the floor, checking clearance and planning a route' })
      navigation = await buildAtlasNavigation(worldDir, atlas.cameraHeight, signal)
      groundPlaneOffset = navigation.groundPlaneOffset
      atlasInfo = { ...counts, resolution, quality: atlas.refine ? 'refined' : 'draft', prompt: atlas.prompt, navigation }
    } else {
      groundPlaneOffset = await reconstructSharp(Buffer.from(await files[0].arrayBuffer()), worldOutDir, report, signal)
    }

    checkActive()
    const metricScaleFactor = navigation?.metricScaleFactor ?? 1
    const manifest = {
      world_id: slug, display_name: name,
      assets: {
        splats: {
          spz_urls: { full_res: '' },
          semantics_metadata: {
            metric_scale_factor: metricScaleFactor, ground_plane_offset: groundPlaneOffset, flip_y: !atlas,
          },
        },
      },
      ...(atlasInfo ? { atlas: atlasInfo } : {}),
    }
    const project = {
      slug, display_name: name, created_at: started, updated_at: new Date().toISOString(),
      notes: atlasInfo
        ? `World Labs Atlas · ${atlasInfo.captured} photos · ${atlasInfo.generated} generated views · ${atlasInfo.navigation.routeLength.toFixed(2)} m test route`
        : 'Generated with the local Image2World pipeline (Apple SHARP)',
      ...(owner ? { owner } : {}),
    }
    const scene = {
      version: 1, instances: [],
      sun: { intensity: 1, rotation: [0, 0, 0], environmentIntensity: 1 },
      metricScaleFactor, groundPlaneOffset, groundPlaneColliderEnabled: true,
      ...(navigation ? { spawnPoint: navigation.spawnPoint, spawnYaw: navigation.spawnYaw } : {}),
    }
    report({ stage: 'finalizing', progress: 96, message: 'Publishing scene',
      detail: navigation ? `${navigation.walkableArea} m² reachable · ${navigation.routeLength.toFixed(2)} m planned` : 'Writing the scene descriptor' })
    const ambienceDir = path.join(process.cwd(), 'public', 'assets', 'ambience')
    if (fs.existsSync(ambienceDir)) copyRecursiveSync(ambienceDir, path.join(worldDir, 'output', 'sfx'))
    fs.writeFileSync(path.join(worldOutDir, '0-world.json'), JSON.stringify(manifest, null, 2))
    fs.writeFileSync(path.join(worldDir, 'scene.json'), JSON.stringify(scene, null, 2))
    fs.writeFileSync(path.join(worldDir, 'project.json'), JSON.stringify(project, null, 2))
    fs.mkdirSync(worldsDir, { recursive: true })
    checkActive()
    await moveDirectory(worldDir, path.join(worldsDir, slug), checkActive)
    return { slug }
  } catch (error) {
    // Paid results are useful for offline inspection even when no route can be
    // verified. Keep them out of public/worlds and never retain canceled jobs.
    if (atlas && !signal.aborted && !isCanceled() && fs.existsSync(path.join(worldOutDir, '0-world-full_res.spz'))) {
      const message = error instanceof AtlasError ? error.message : 'Atlas scene publication failed.'
      throw new AtlasError(`${message} Downloaded assets kept in .artifacts/photo-staging/${slug}. Check them before paying for another run.`,
        error instanceof AtlasError ? error.code : 'atlas_publish')
    }
    await fs.promises.rm(worldDir, { recursive: true, force: true, maxRetries: 3 })
    throw error
  }
}

function generationErrorResponse(
  message: string,
  status: number,
  code = 'invalid_request',
) {
  return NextResponse.json(
    { error: { code, message, stage: 'initializing', retryable: false } },
    { status },
  )
}

export async function POST(request: NextRequest) {
  // Protect the GPU and paid Atlas operations before reading any uploads.
  const { denied } = await guardRoute(request)
  if (denied) return denied

  if (Number(request.headers.get('content-length')) > MAX_BATCH_BYTES + 128 * 1024) {
    return generationErrorResponse('Upload exceeds the 48 MB batch limit.', 413)
  }
  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return generationErrorResponse('Could not read the submitted generation form.', 400)
  }

  const parsed = parsePhotoRequest(formData)
  if ('error' in parsed) return generationErrorResponse(parsed.error, parsed.status)
  const owner = await currentUserId(request)

  // One at a time. The GPU is serialised downstream anyway, and refusing here
  // gives a clear answer instead of a second job queueing behind an invisible
  // lock for eight minutes.
  const inFlight = activeJob()
  if (inFlight) {
    return NextResponse.json(
      {
        error: {
          code: 'generation_in_flight',
          message: `"${inFlight.name}" is still generating. Wait for it or cancel it first.`,
          stage: 'initializing',
          retryable: true,
        },
        jobId: inFlight.id,
      },
      { status: 409 },
    )
  }

  const job = createJob(parsed.name, parsed.atlas ? 'atlas' : 'sharp')
  const signal = trackJob(job.id)

  // Deliberately not awaited, and deliberately not tied to `request.signal`:
  // the whole point is that the generation outlives the request that asked for
  // it. The key stays in this closure and is never written to the job file.
  void runGeneration(
    { ...parsed, owner },
    (progress) => reportProgress(job.id, progress),
    signal,
    () => readJob(job.id)?.status !== 'running',
  )
    .then(({ slug }) => {
      completeJob(job.id, slug)
    })
    .catch((error: unknown) => {
      const pipelineError = error instanceof GenerationPipelineError ? error : undefined
      const atlasError = error instanceof AtlasError ? error : undefined
      const canceled = signal.aborted || error instanceof GenerationCanceledError
        || (error instanceof DOMException && error.name === 'AbortError')
      if (canceled) {
        // `cancelJob` already recorded the outcome; this is just the unwind.
        cancelJob(job.id)
        return
      }
      failJob(
        job.id,
        atlasError?.message ?? pipelineError?.message ?? 'Generation failed. Check the workspace and available disk space.',
        atlasError?.code ?? pipelineError?.code ?? 'generation_failed',
        !parsed.atlas && pipelineError?.retryable !== false,
      )
    })

  return NextResponse.json({ job: readJob(job.id) ?? job }, { status: 202 })
}
