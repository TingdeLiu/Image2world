# World Labs Atlas

The cloud pipeline uses the [Atlas Developer API](https://docs.atlas.worldlabs.ai/task-overview).
It needs your own [Atlas project key](https://docs.atlas.worldlabs.ai/projects-and-api-keys)
and a Python 3.10+ environment for CPU geometry processing. No local GPU,
FastAPI server or Blender installation is required. After `npm ci`, run the
following from the repository root in an activated Python environment.

```bash
python -m pip install -r backend/requirements-navigation.txt
export IMAGEWORLD_NAV_PYTHON="$(python -c 'import sys; print(sys.executable)')"
npm run dev -- --hostname 127.0.0.1
```

In PowerShell, replace the `export` line with
`$env:IMAGEWORLD_NAV_PYTHON = (Get-Command python).Source`.

1. Choose **Build a scene → Cloud · Atlas**. Add 1–8 overlapping photos of the
   same space. For example, photograph a desk, the doorway and the adjoining
   corridor. Include the floor. Pick a level view with **Make first** and enter
   the camera's height above the floor in metres (default 1.6).
2. Choose how much to generate. With two or more photos, leave the description
   blank to reconstruct from the captured views alone. A description such as
   *a sunlit office with oak floors and white walls* requests seven
   [additional camera views](https://docs.atlas.worldlabs.ai/api-reference/atlas-generate).
   A single photo always requests seven more views. Generated doorways can be fictitious.
3. Start with **Draft**, enter your key and choose **Generate with Atlas · Paid**.
   **Refined** costs more. A local check decodes each photo before uploading.
   Atlas estimates camera poses and depth, [builds a splat](https://docs.atlas.worldlabs.ai/posed-images-to-splats)
   and [extracts a mesh](https://docs.atlas.worldlabs.ai/api-reference/splats2-mesh).
   Canceling sends a best-effort stop request. Completed work may still incur charges.
4. Open the desktop minimap to inspect the initial A* route. The CPU worker
   evaluates 10 cm and 5 cm grids with the same 25 cm robot radius. It selects
   one complete map based on connected area, proximity to captured views and
   distance from the first camera. Publication requires a connected area of at
   least 1 m² after clearance, with a route spanning at least 1 m. This checks
   the reconstructed mesh only. Validate separately in a simulator before
   using it for robot training. Rebuild the map after moving obstacles.

Keep the camera at about the same height throughout the capture. The CPU
worker uses the median camera height above the reconstructed floor when at
least two thirds of distinct captured positions agree (minimum two). Otherwise
it uses the first camera and a well-observed local floor, falling back to the
room floor. Generated views never vote on scale. The worker smooths small ripples
along existing floor edges by at most 8 cm vertically. It leaves unsupported
cells unknown and checks for steep steps, walls and overhead obstructions.
The map includes the parts of collision triangles between 12 cm and 1.6 m
above the floor, so thin rails, legs and shelves can block a route. Check
`atlas.navigation` in `output/world/0-world.json` for the calibration reference,
collider cleanup, grid candidates, chosen `cellSize` (metres) and spawn distance.
Use the exported YAML resolution when converting cells to world coordinates.

**Review a route from photos.** Expand the label above the desktop minimap
in a newly built Atlas scene. An amber ring marks a section to inspect when
the warning has a location. The panel suggests a follow-up photo or measurement.
The [offline checker](ROUTE_CONFIDENCE.md) also accepts named paths
in viewer metres and uses the saved files without calling Atlas.

```bash
python -m backend.tools.assess_routes public/worlds/<slug>
```

**Check the map against a real scan.** The offline
[scan evaluator](../../backend/tools/scan_navigation.py) compares the exported spawn-connected
mask with a scan of the same storey. Supply a local NumPy archive containing
`xyz` (N × 3, Z-up metres) and `camera_xy` (at least three distinct horizontal
positions in scan metres, ordered like the captured views). Give the approximate
floor height in the scan frame, for example 0 for a levelled scan.

```bash
python -m backend.tools.scan_navigation public/worlds/<slug> ../local-scans/reference.npz --floor-z 0
```

`metric.recall` measures the fraction of scan-supported traversable area retained.
`metric.verified_share` measures how much of the exported mask the scan supports.
Check camera registration error and unobserved areas before interpreting conflicts.
The separate scale diagnostic uses reference data and does not change your world.
Keep sensitive scans and key files outside the entire checkout, in a local
folder you do not sync. Git ignores do not protect files served by the site
or included in a directory archive. Only use shareable inputs in the demo.

**Rebuild an existing Atlas scene offline.** Use the original unedited scene
each time. Each command creates a new copy under the specified parent and
refuses to overwrite an existing one. Neither calls World Labs.

```bash
python -m backend.tools.rebuild_atlas public/worlds/<slug> .artifacts/rebuilt
python -m backend.tools.rebuild_atlas public/worlds/<slug> .artifacts/explore --largest
```

The second command starts in the largest connected region. It can move the
spawn across a wall, so use it for exploration, not for measuring how far
you can walk from the first camera. Both copies contain the original images.

**Limits and recovery** · Still PNG, JPEG or WebP, up to 10 MB and 40 MP per
photo, 48 MB total. Descriptions can contain up to 1,000 characters.
The scene includes the source images, description and camera provenance.
If the splat was saved but mesh creation or navigation failed, inspect
`.artifacts/photo-staging/<slug>/` before paying for another job. Canceled jobs
discard local staging files. Check your Atlas project for cloud assets and charges.

World Labs [plans to release code and model weights in early 2027](https://worldlabs.ai/blog/atlas-paper).
Local Atlas inference remains future work. There is also a separate
[Atlas workflow in Blender](https://docs.atlas.worldlabs.ai/blender).
