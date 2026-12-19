"""Build the read-only Pages demo from an explicit list of public assets."""
import json
import math
from pathlib import Path
import shutil
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / 'scripts/isaac-sim'))
import navmap  # noqa: E402

office = ROOT / 'public/worlds/demo-office'
modules = ROOT / 'node_modules'
out = ROOT / 'out/office'
if out.is_symlink():
    raise SystemExit('Use a regular output directory.')
carte = navmap.load(str(office / 'export/demo-office-navmap.yaml'))
free = carte.passable(0.25)
start = navmap.nearest_passable(free, carte.cell_of(0, 0))
cells = np.argwhere(free)
goal = tuple(cells[np.argmax(((cells - start) ** 2).sum(axis=1))])
route = navmap.plan(free, start, goal)
if not route:
    raise SystemExit('No office route')
distance = 0
points = []
for i, (row, col) in enumerate(route):
    if i:
        distance += math.dist(route[i-1], route[i]) * carte.resolution
    x, y = carte.world_of(row, col)
    points.append([round(x, 5), round(y, 5), float(col + .5),
                   float(carte.height - row - .5), round(distance, 5)])
if round(distance, 2) != 5.27:
    raise SystemExit(f'Check README distance against {distance}')
print(len(points), points[0], points[-1])
scene = json.loads((office / 'scene.json').read_text())
out.mkdir(parents=True, exist_ok=True)
(out / 'route.json').write_text(json.dumps(dict(points=points,
    scale=scene['metricScaleFactor'], height=scene['groundPlaneOffset'])))
for name, source in {
    'index.html': HERE / 'index.html', 'tour.js': HERE / 'tour.js',
    'robot.js': HERE / 'robot.js',
    'office.spz': office / 'output/world/0-world-100k.spz',
    'detail.spz': office / 'output/world/0-world-500k.spz',
    'photo.png': office / 'source/0-source.png',
    'map.png': office / 'export/demo-office-navmap.png',
    'tour.mp4': ROOT / 'docs/media/robot-tour.mp4',
    'preview.png': ROOT / 'docs/media/social-preview.png',
    'three.module.min.js': modules / 'three/build/three.module.min.js',
    'three.core.min.js': modules / 'three/build/three.core.min.js',
    'Pass.js': modules / 'three/examples/jsm/postprocessing/Pass.js',
    'spark.js': modules / '@sparkjsdev/spark/dist/spark.module.min.js',
    'spark-license.txt': modules / '@sparkjsdev/spark/LICENSE',
    'three-license.txt': modules / 'three/LICENSE',
    'LICENSE.txt': ROOT / 'LICENSE', 'NOTICE.txt': ROOT / 'NOTICE',
}.items():
    shutil.copyfile(source, out / name)
