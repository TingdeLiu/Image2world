import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Quaternion, Vector3 } from 'three'
import {
  ApiError, assetRef, createClient, DEFAULT_BASE_URL,
  type Fetch, type Operation, type PinholeCamera, type PosedRGBDAsset, type TaskAsset,
} from '@worldlabsai/client'
import { IMAGE_EXTENSIONS, type AtlasSettings } from '../../../utils/photoGeneration.ts'

export class AtlasError extends Error {
  constructor(message: string, code = 'atlas_error') {
    super(message)
    this.code = code
  }
  readonly code: string
}

type Camera = PinholeCamera['extrinsics']
type Position = Camera['position']

/** Orbit the visible subject, keeping a real translation baseline for depth.
 * Atlas uses XYZW camera-to-world quaternions. Generated cameras are RUB. */
export function orbitCameras(first: PinholeCamera, centroid: Position): PinholeCamera[] {
  const { position, quaternion, coordinateSystem } = first.extrinsics
  const origin = new Vector3(...position)
  const pivot = new Vector3(...centroid)
  pivot.y = origin.y
  const forward = new Vector3(0, 0, coordinateSystem === 'rdf' ? 1 : -1)
    .applyQuaternion(new Quaternion(...quaternion))
  forward.y = 0
  if (pivot.distanceTo(origin) < 0.1) {
    if (forward.lengthSq() < 0.01) throw new AtlasError('Choose a first photo looking across the room.')
    pivot.copy(origin).addScaledVector(forward.normalize(), 2)
  }
  const offset = origin.clone().sub(pivot)
  const up = new Vector3(0, 1, 0)
  const { width, height } = first.intrinsics
  return Array.from({ length: 7 }, (_, index) => {
    const delta = offset.clone().applyAxisAngle(up, (index + 1) * Math.PI / 4)
    const yaw = Math.atan2(delta.x, delta.z)
    return {
      intrinsics: { ...first.intrinsics, cx: width / 2, cy: height / 2 },
      extrinsics: {
        position: pivot.clone().add(delta).toArray(),
        quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
        coordinateSystem: 'rub',
      },
    }
  })
}

function reference(asset?: TaskAsset | null): TaskAsset {
  if (!asset?.assetId) throw new AtlasError('Atlas did not return a project asset identifier.')
  return { assetId: asset.assetId }
}

// Strip response-only fields and expiring URLs before chaining Atlas tasks.
function asInput(frame: Omit<PosedRGBDAsset, 'depth'> & { depth?: PosedRGBDAsset['depth'] | null }): PosedRGBDAsset {
  const { depth, camera } = frame
  if (!camera?.extrinsics || !camera.intrinsics || !depth) {
    throw new AtlasError('Atlas returned a view without a camera or depth. Check photo overlap.')
  }
  const { position, quaternion } = camera.extrinsics
  if (position.length !== 3 || quaternion.length !== 4 || ![...position, ...quaternion].every(Number.isFinite)) {
    throw new AtlasError('Atlas returned invalid camera coordinates.')
  }
  const confidenceAsset = depth.confidenceAsset ? reference(depth.confidenceAsset) : undefined
  return {
    imageAsset: reference(frame.imageAsset), camera,
    ...(frame.maskAsset ? { maskAsset: reference(frame.maskAsset) } : {}),
    depth: 'depthAsset' in depth
      ? { depthAsset: reference(depth.depthAsset), confidenceAsset }
      : { logDepthAsset: reference(depth.logDepthAsset), zMin: depth.zMin, zMax: depth.zMax, confidenceAsset },
  }
}

interface AtlasRequest {
  files: File[]
  settings: AtlasSettings
  resolution: [number, number]
  worldOutDir: string
  report: (progress: number, message: string, detail: string) => void
  signal: AbortSignal
}

/** The request transport is injectable for offline tests. The API origin is fixed. */
export async function reconstructAtlas(
  { files, settings, resolution, worldOutDir, report, signal }: AtlasRequest,
  transport: Fetch = request => fetch(request, { cache: 'no-store', redirect: 'error' }),
) {
  const { apiKey, prompt, refine } = settings
  const client = createClient({ apiKey, fetch: transport })
  const deadline = AbortSignal.timeout(60 * 60_000)
  const stop = AbortSignal.any([signal, deadline])
  let stage = 'upload'
  let activeOperation: string | undefined
  const options = { signal: stop }

  async function run<T>(pending: Promise<Operation<T>>): Promise<T> {
    const op = await pending
    activeOperation = op.id
    const finished = await client.operations.wait(op, { ...options, pollIntervalMs: 3000, retryNetworkErrors: true })
    activeOperation = undefined
    if (finished.error || !finished.response) {
      throw new AtlasError(`Atlas ${stage} failed. Check the operation in your Atlas project before retrying.`)
    }
    return finished.response
  }

  async function download(asset: TaskAsset, file: string) {
    // Only the SDK receives the API key. Read signed storage URLs without auth.
    const { readUrl } = await client.assets.createReadUrl(reference(asset).assetId!, options)
    if (new URL(readUrl).protocol !== 'https:') throw new AtlasError('Atlas returned an insecure storage URL.')
    const response = await transport(new Request(readUrl, { signal: stop }))
    if (!response.ok || !response.body) throw new AtlasError(`Atlas ${stage} download failed.`)
    const bytes = Buffer.from(await response.arrayBuffer())
    const magic = bytes.toString('ascii', 0, 4)
    const valid = file.endsWith('.glb')
      ? magic === 'glTF' && bytes.length >= 20 && bytes.readUInt32LE(8) === bytes.length
      : bytes.length > 16 && (magic === 'NGSP' || bytes.readUInt16LE(0) === 0x8b1f)
    if (!valid) throw new AtlasError(`Atlas returned an invalid ${stage} file.`)
    await writeFile(path.join(worldOutDir, file), bytes, options)
  }

  try {
    const frames = []
    for (const [i, file] of files.entries()) {
      report(6 + Math.floor(12 * i / files.length), 'Uploading to Atlas', `Photo ${i + 1} of ${files.length}`)
      const asset = await client.assets.upload(file, {
        displayName: `view-${i}.${IMAGE_EXTENSIONS.get(file.type)}`, ...options,
      })
      frames.push({ imageAsset: assetRef(asset) })
    }

    stage = 'camera estimation'
    report(20, 'Aligning photos', 'Estimating camera poses and depth in a shared coordinate frame')
    const posed = await run(client.tasks.images2PosedRGBD({
      frames, targetResolution: resolution, canonicalizeToFirstFrame: false,
    }, options))
    if (posed.frames?.length !== files.length) throw new AtlasError('Atlas could not align all photos.')
    const captured = posed.frames.map(asInput)
    const generated: PosedRGBDAsset[] = []
    if (files.length === 1 || prompt) {
      stage = 'view generation'
      report(35, 'Generating seven views', 'Atlas is filling in viewpoints around the first photo')
      const targetCameras = orbitCameras(captured[0].camera, posed.frames[0].centroidWorld)
      const views = await run(client.tasks.atlasGenerate({
        contextFrames: captured, targetCameras, returnDepth: true,
        ...(prompt ? { prompt, enhancePrompt: false } : {}),
      }, options))
      if (views.frames?.length !== targetCameras.length) throw new AtlasError('Atlas returned an incomplete set of views.')
      generated.push(...views.frames.map(asInput))
    }

    const posedFrames = [...captured, ...generated]
    const cameras = posedFrames.map(({ camera }, i) => ({
      camera,
      source: i < captured.length ? 'captured' : 'generated',
      sourceIndex: i < captured.length ? i : null,
    }))
    await writeFile(path.join(worldOutDir, '0-world-cameras.json'), JSON.stringify({ cameras }, null, 2), options)

    stage = 'splat reconstruction'
    report(53, refine ? 'Refining Gaussian splats' : 'Building draft splats', `${captured.length} photos and ${generated.length} generated views`)
    const splats = await run(client.tasks.posedImages2Splats({
      posedFrames, refine, ...(prompt ? { prompt, enhancePrompt: false } : {}),
    }, options))
    const splat = refine
      ? Object.entries(splats.refinedSplats ?? {}).sort(([a], [b]) => Number(b) - Number(a))[0]?.[1]
      : splats.draftSplat
    if (!splat) throw new AtlasError('Atlas returned no splat for the requested quality.')
    await download(splat, '0-world-full_res.spz')

    stage = 'mesh reconstruction'
    report(77, 'Building collision geometry', 'Converting the same splat to a mesh in Atlas')
    const { mesh } = await run(client.tasks.splats2Mesh({
      splatAsset: reference(splat), textureMode: 'none', targetFaces: 100000,
    }, options))
    await download(mesh, '0-world.glb')
    return { captured: captured.length, generated: generated.length }
  } catch (error) {
    if (activeOperation && stop.aborted) {
      // The SDK stops polling on abort but does not cancel the remote operation.
      await transport(new Request(`${DEFAULT_BASE_URL}/api/v2/operations/${encodeURIComponent(activeOperation)}:cancel`, {
        method: 'POST', headers: { 'WLT-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Image2World job stopped', requestId: randomUUID() }),
        signal: AbortSignal.timeout(5000),
      })).catch(() => undefined)
    }
    signal.throwIfAborted()
    if (deadline.aborted) throw new AtlasError(`Atlas timed out during ${stage}. Check your project before retrying.`)
    if (error instanceof AtlasError) throw error
    // SDK failures can contain signed URLs, request data, or response text.
    const status = error instanceof ApiError ? error.response.status : undefined
    if (status === 401 || status === 403) throw new AtlasError('Atlas access denied. Check your Atlas project key and permissions.')
    if (status === 402) throw new AtlasError('Check your Atlas credits and project budget.')
    throw new AtlasError(`Atlas ${stage} failed${status ? ' (HTTP ' + status + ')' : ''}. Check your Atlas project before retrying.`)
  }
}
