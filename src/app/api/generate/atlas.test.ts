import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it, type TestContext } from 'node:test'
import type { Fetch, PinholeCamera } from '@worldlabsai/client'
import { orbitCameras, reconstructAtlas } from './atlas.ts'

const key = 'private-test-credential'
const camera: PinholeCamera = {
  intrinsics: { width: 960, height: 720, fx: 450, fy: 450, cx: 480, cy: 360 },
  extrinsics: { position: [1, 1.6, 2], quaternion: [0, 0, 0, 1], coordinateSystem: 'rub' },
}

function fixture(t: TestContext, count: number) {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const controller = new AbortController()
  const input = {
    settings: { apiKey: key, prompt: '', refine: false, cameraHeight: 1.6 },
    files: Array.from({ length: count }, (_, i) => new File([String(i)], i + '.png', { type: 'image/png' })),
    resolution: [960, 720] as [number, number],
    worldOutDir: dir, signal: controller.signal, report: () => undefined,
  }
  const taskBodies = new Map<string, Record<string, unknown>>()
  const credentials: (string | null)[] = []
  const signedHeaders: (string | null)[] = []
  const uploads: string[] = []
  let serial = 0
  const frame = {
    camera, maskAsset: { assetId: 'mask' }, centroidWorld: [1, 0, -2],
    imageAsset: { assetId: 'color', url: 'https://storage.invalid/secret' },
    depth: { depthAsset: { assetId: 'depth' } },
  }
  const transport: Fetch = async request => {
    const url = new URL(request.url)
    const endpoint = url.pathname
    if (url.host === 'storage.invalid') {
      signedHeaders.push(request.headers.get('WLT-Api-Key'))
      if (request.method === 'PUT') {
        uploads.push(await request.text())
        return new Response()
      }
      const bytes = Buffer.alloc(32)
      bytes.write(endpoint.endsWith('mesh') ? 'glTF' : 'NGSP')
      bytes.writeUInt32LE(32, 8)
      return new Response(bytes)
    }
    credentials.push(request.headers.get('WLT-Api-Key'))
    if (endpoint === '/api/v2/assets') return Response.json({ id: 'img' + ++serial })
    if (endpoint.endsWith(':createUploadUrl')) return Response.json({ method: 'PUT', uploadUrl: 'https://storage.invalid/upload' })
    if (endpoint.endsWith(':completeUpload')) return Response.json({ id: 'img' + serial, state: 'READY' })
    if (endpoint.endsWith(':createReadUrl')) return Response.json({ readUrl: 'https://storage.invalid/' + endpoint.split('/')[4].split(':')[0] })
    if (endpoint.endsWith('/operations/poses')) {
      return Response.json({ id: 'poses', done: true, response: { frames: Array(count).fill(frame) } })
    }
    const task = endpoint.split(':')[1]
    taskBodies.set(task, await request.json())
    if (task === 'images2PosedRGBD') return Response.json({ id: 'poses', done: false })
    const response = task === 'atlasGenerate'
      ? { frames: Array(7).fill(frame) }
      : task === 'posedImages2Splats'
        ? { draftSplat: { assetId: 'draft' }, refinedSplats: { '2000000': { assetId: 'refined' } } }
        : { mesh: { assetId: 'mesh' } }
    return Response.json({ id: 'op', done: true, response })
  }
  return { dir, input, controller, transport, taskBodies, credentials, signedHeaders, uploads }
}

it('routes multiple photos, prompt, masks and depths through the real SDK without saving credentials', async t => {
  const f = fixture(t, 3)
  f.input.settings.prompt = '明亮的工作室'
  f.input.settings.refine = true
  const counts = await reconstructAtlas(f.input, f.transport)
  assert.deepEqual(counts, { captured: 3, generated: 7 })
  assert.deepEqual(f.uploads, ['0', '1', '2'])
  assert.deepEqual([...f.taskBodies.keys()], ['images2PosedRGBD', 'atlasGenerate', 'posedImages2Splats', 'splats2Mesh'])
  const gen = f.taskBodies.get('atlasGenerate')!
  assert.equal(gen.prompt, f.input.settings.prompt)
  assert.equal(gen.returnDepth, true)
  assert.equal((gen.contextFrames as unknown[]).length, 3)
  assert.equal((gen.targetCameras as unknown[]).length, 7)
  const splats = f.taskBodies.get('posedImages2Splats')!
  assert.equal((splats.posedFrames as unknown[]).length, 10)
  assert.equal(splats.refine, true)
  assert.equal(splats.prompt, f.input.settings.prompt)
  assert.deepEqual(f.taskBodies.get('splats2Mesh')?.splatAsset, { assetId: 'refined' })
  assert.ok(f.credentials.every(k => k === key))
  assert.deepEqual(f.signedHeaders, Array(5).fill(null))
  const cameras = readFileSync(path.join(f.dir, '0-world-cameras.json'), 'utf8')
  assert.doesNotMatch(cameras, /credential|secret|assetId|url/)
  assert.equal(JSON.parse(cameras).cameras[3].source, 'generated')
  assert.equal(readFileSync(path.join(f.dir, '0-world.glb')).toString('ascii', 0, 4), 'glTF')
  assert.equal(readFileSync(path.join(f.dir, '0-world-full_res.spz')).toString('ascii', 0, 4), 'NGSP')
})

it('does not request extra generated views for an unprompted photo set', async t => {
  const f = fixture(t, 2)
  assert.deepEqual(await reconstructAtlas(f.input, f.transport), { captured: 2, generated: 0 })
  assert.ok(!f.taskBodies.has('atlasGenerate'))
  assert.equal(f.taskBodies.get('posedImages2Splats')?.refine, false)
  assert.deepEqual(f.taskBodies.get('splats2Mesh')?.splatAsset, { assetId: 'draft' })
})

it('synthesizes views at distinct centers for single-photo depth', async t => {
  const f = fixture(t, 1)
  await reconstructAtlas(f.input, f.transport)
  const targets = orbitCameras(camera, [1, 0, -2])
  assert.equal(new Set(targets.map(t => t.extrinsics.position.join(','))).size, 7)
  assert.deepEqual(f.taskBodies.get('atlasGenerate')?.targetCameras, targets)
  assert.ok(targets.every(t => Math.abs(Math.hypot(...t.extrinsics.quaternion) - 1) < 1e-6))
})

it('stops after invalid outputs, without billing for downstream stages', async t => {
  const f = fixture(t, 2)
  await assert.rejects(reconstructAtlas(f.input, req =>
    req.url.includes('/operations/') ? Promise.resolve(Response.json({ done: true, response: { frames: [] } })) : f.transport(req)
  ), /align all photos/)
  assert.equal(f.taskBodies.size, 1)
})

it('redacts upstream errors', async t => {
  const f = fixture(t, 1)
  await assert.rejects(reconstructAtlas(f.input, async () => new Response(key, { status: 401 })), error => {
    assert.ok(error instanceof Error && !error.message.includes(key))
    assert.match(error.message, /access denied/)
    return true
  })
})

it('sends cancel for the active operation and stops downstream work', async t => {
  const f = fixture(t, 2)
  let canceled = false
  await assert.rejects(reconstructAtlas(f.input, async req => {
    if (req.url.endsWith('/operations/poses:cancel')) {
      canceled = !req.signal.aborted
      return Response.json({})
    }
    if (req.url.includes('/operations/')) {
      f.controller.abort()
      throw f.controller.signal.reason
    }
    return f.transport(req)
  }), { name: 'AbortError' })
  assert.equal(canceled, true)
  assert.equal(f.taskBodies.size, 1)
})
