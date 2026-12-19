/**
 * Loaded only by scripts/verify_atlas.py, before Next captures global fetch.
 * No pass-through to the network. Even a changed SDK endpoint fails closed.
 */
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

assert.ok(existsSync('atlas-test-room.glb'), 'Run via scripts/verify_atlas.py in its private directory')

let uploads = 0
const frame = {
  camera: {
    intrinsics: { width: 960, height: 720, fx: 450, fy: 450, cx: 480, cy: 360 },
    extrinsics: { position: [-2, 0, 0], quaternion: [0, 0, 0, 1], coordinateSystem: 'rub' },
  },
  centroidWorld: [-2, 0, -2],
  imageAsset: { assetId: 'color' },
  depth: { depthAsset: { assetId: 'depth' } },
}
const finished = response => Response.json({ id: 'test', done: true, response })

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const { hostname, pathname } = new URL(request.url)
  appendFileSync('requests.log', pathname + '\n')
  if (hostname === 'storage.invalid') {
    assert.equal(request.headers.get('wlt-api-key'), null)
    if (request.method === 'PUT') {
      assert.ok((await request.arrayBuffer()).byteLength > 16)
      return new Response()
    }
    const asset = pathname === '/mesh' ? 'atlas-test-room.glb'
      : new URL('../../public/worlds/demo-office/output/world/0-world-100k.spz', import.meta.url)
    return new Response(readFileSync(asset))
  }

  assert.equal(hostname, 'api.atlas.worldlabs.ai')
  assert.equal(request.headers.get('wlt-api-key'), 'offline-test-key')
  if (pathname === '/api/v2/assets') return Response.json({ id: 'photo' + ++uploads })
  if (pathname.endsWith(':createUploadUrl')) {
    return Response.json({ method: 'PUT', uploadUrl: 'https://storage.invalid/upload' })
  }
  if (pathname.endsWith(':completeUpload')) return Response.json({ id: 'photo' + uploads, state: 'READY' })
  if (pathname.endsWith(':createReadUrl')) {
    const id = pathname.split('/').at(-1).split(':')[0]
    return Response.json({ readUrl: 'https://storage.invalid/' + id })
  }
  if (pathname === '/api/v2/operations/paused:cancel') return Response.json({})
  if (pathname === '/api/v2/operations/paused') return Response.json({ id: 'paused', done: false })

  const body = await request.json()
  switch (pathname) {
    case '/api/v2/tasks:images2PosedRGBD':
      if (existsSync('pause')) return Response.json({ id: 'paused', done: false })
      assert.equal(body.frames.length, 2)
      return finished({ frames: [frame, frame] })
    case '/api/v2/tasks:atlasGenerate':
      assert.equal(body.prompt, '明亮的工作室')
      assert.equal(body.targetCameras.length, 7)
      return finished({ frames: body.targetCameras.map(camera => ({ ...frame, camera })) })
    case '/api/v2/tasks:posedImages2Splats':
      assert.equal(body.posedFrames.length, body.prompt ? 9 : 2)
      return finished({ draftSplat: { assetId: 'draft' } })
    case '/api/v2/tasks:splats2Mesh':
      assert.equal(body.splatAsset.assetId, 'draft')
      return finished({ mesh: { assetId: 'mesh' } })
    default:
      throw new Error('Unrecognized Atlas test request')
  }
}
