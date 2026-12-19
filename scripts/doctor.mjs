// Offline setup checks. Never read or print credentials.
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const mode = process.argv[2] ?? 'demo'
if (!['demo', 'atlas', 'video'].includes(mode)) {
  console.error('Usage: npm run doctor -- [demo|atlas|video]')
  process.exit(2)
}
function check(label, ok, fix) {
  console.log(ok ? 'OK   ' + label : 'FAIL ' + label + ' — ' + fix)
  if (!ok) process.exitCode = 1
}
check('Node ' + process.versions.node, Number(process.versions.node.split('.')[0]) >= 24,
  'Install Node.js 24 LTS and restart your shell.')
for (const name of ['next','three','@sparkjsdev/spark']) {
  check(name, existsSync('node_modules/' + name + '/package.json'), 'Run npm ci in the repository root.')
}
for (const path of ['output/world/0-world-100k.spz','output/world/0-world.glb','export/demo-office-navmap.png']) {
  check(path, existsSync('public/worlds/demo-office/' + path), 'Restore the bundled public demo files from Git.')
}
function probe(command, args) {
  return spawnSync(command, args, {stdio:'ignore',timeout:15000}).status === 0
}
if (mode !== 'demo') {
  const python = (mode === 'atlas' && process.env.IMAGEWORLD_NAV_PYTHON) || 'python'
  check('Python 3.10+', probe(python,['-c','import sys; sys.exit(sys.version_info < (3,10))']),
    'Activate your Python environment and check the interpreter path.')
  if (mode === 'atlas') {
    check('Atlas geometry imports', probe(python,['-c','import numpy, scipy, trimesh, skimage, PIL']),
      'Use the same interpreter to run python -m pip install -r backend/requirements-navigation.txt')
  } else {
    for (const command of ['ffmpeg','colmap','ns-train']) {
      check(command, probe(command,[command === 'ffmpeg' ? '-version' : command === 'colmap' ? '-h' : '--help']),
        'Check PATH in your video environment. See docs/guides/VIDEO_RECONSTRUCTION.md.')
    }
  }
}
if (!process.exitCode) console.log('Local prerequisites found. Run npm run demo and open http://127.0.0.1:3000/demo-office')
