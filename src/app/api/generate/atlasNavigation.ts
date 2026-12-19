import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { AtlasError } from './atlas.ts'
import type { RouteConfidence } from '../../../utils/routeConfidence.ts'

const execute = promisify(execFile)

export interface AtlasNavigation {
  metricScaleFactor: number
  groundPlaneOffset: number
  spawnPoint: [number, number]
  spawnYaw: number
  walkableArea: number
  routeLength: number
  routeConfidence: RouteConfidence
  cameraHeight: number
  radius: number
  cellSize: number
  grids: Array<
    | { cellSize: number; walkableArea: number; cameraCoverage: number; spawnDistanceM: number }
    | { cellSize: number; rejected: string }
  >
  colliderCleanup: { weldedVertices: number; removedFaces: number }
  calibration: {
    method: 'first-camera' | 'captured-median'
    reference: 'room-floor' | 'local-floor' | 'multi-view'
    independentViews: number
    consistentViews: number
    capturedViews: number
    viewsUsed: number
    heightSpreadM: number
  }
  floorRepair: { verticesAdjusted: number; maxAdjustmentM: number }
  spawnPolicy: 'camera' | 'largest'
  spawnDistanceM: number
}

function interpreter() {
  if (process.env.IMAGEWORLD_NAV_PYTHON) return process.env.IMAGEWORLD_NAV_PYTHON
  const local = path.join(process.cwd(), 'scripts', 'usd-export', '.venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  return existsSync(local) ? local : 'python'
}

// Run the preflight with the exact same interpreter and imports as the mesh
// worker, before any paid operation. Neither process receives an Atlas key.
async function worker(root: string, args: string[], signal: AbortSignal) {
  try {
    const { stdout } = await execute(interpreter(), ['-m', 'backend.tools.atlas_navigation', root, ...args], {
      signal, windowsHide: true, timeout: 180_000, encoding: 'utf8',
    })
    return JSON.parse(stdout)
  } catch (error) {
    signal.throwIfAborted()
    if (args.includes('--check')) {
      const stderr = (error as { stderr?: string }).stderr ?? ''
      throw new AtlasError(
        /UnidentifiedImageError|Invalid photo|DecompressionBomb|truncated|cannot identify image/i.test(stderr)
          ? 'Check all photos. Use valid, still JPG, PNG or WebP images up to 40 megapixels.'
          : 'Atlas CPU preflight failed. Install backend/requirements-navigation.txt and set IMAGEWORLD_NAV_PYTHON. No images were uploaded.',
        'atlas_preflight',
      )
    }
    throw new AtlasError('Could not verify a connected route. Check the first camera height and include overlapping views of the floor.', 'atlas_navigation')
  }
}

export function checkAtlasInputs(root: string, signal: AbortSignal): Promise<{
  resolution: [number, number]
  mediaTypes: string[]
}> {
  return worker(root, ['--check'], signal)
}

export function buildAtlasNavigation(root: string, height: number, signal: AbortSignal): Promise<AtlasNavigation> {
  return worker(root, ['--camera-height', String(height)], signal)
}
