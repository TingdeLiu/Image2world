<div align="center">

# Image2World

### Build navigable 3D scenes from photos and video

Start with **one photo**, **overlapping photos and an optional prompt**, or a
**walkthrough video**. Explore the scene in your browser and test navigation routes.

[Try the demo](#quick-start) · [Plan a route](#plan-a-route) · [Route checks](./docs/ROUTE_CONFIDENCE.md) · [Blender](#blender-and-mcp) · [Atlas](#world-labs-atlas) · [中文使用指南](./USAGE.md)

<img src="./docs/media/demo-loop.webp" alt="An office photo becomes a 3D scene. The camera walks forward and turns to reveal a generated corridor behind the starting point." width="820">

[![CI](https://github.com/TingdeLiu/Image2world/actions/workflows/ci.yml/badge.svg)](https://github.com/TingdeLiu/Image2world/actions/workflows/ci.yml)
[![MIT source license](https://img.shields.io/badge/source-MIT-22C55E)](./LICENSE)

</div>

**Demo Office** was generated from [one photo](./public/worlds/demo-office/source/0-source.png)
with World Labs Marble. The corridor behind the camera was generated. Local
SHARP reconstructs the visible surfaces, so its coverage is different.

## Quick start

Use Node.js 24 and npm. The sample includes the splats, collision mesh and a
saved map. You can explore it without Python, model weights, a CUDA GPU or an API key.

```bash
git clone https://github.com/TingdeLiu/Image2world.git
cd Image2world
npm ci
npm run demo
```

Open [Demo Office](http://127.0.0.1:3000/demo-office) in a WebGL-capable
browser. Click the scene, move with **W A S D**, and turn with the mouse.
Use **FPS** to feel the collisions and **Fly** to inspect the geometry.

Want to test a robot path? [Plan one on the sample map](#plan-a-route).
For your own room, take overlapping photos with the floor in view on both
sides of each doorway. [See how the photo checks performed against four
independent scans](./docs/ROUTE_CONFIDENCE.md#results).

> **Marble users** · World Labs [will shut down the Marble API on January 8, 2027](https://platform.worldlabs.ai/).
> Save any cloud-only assets before then. New accounts and API credit purchases
> are already closed. Downloaded worlds and this demo run locally. New cloud jobs
> use [Atlas](#world-labs-atlas) with a separate project key.

## Plan a route

![Demo Office map with a 5.27 m A* path at left. The graph at right has 18 connected viewpoints and three outside the main group.](./docs/media/demo-navigation.svg)

The Gaussian splat is what you see. The collision mesh defines obstacles.
The [Isaac Sim pipeline](./docs/ISAAC_SIM.md) turns that mesh into an occupancy
map. You can run A* on the bundled map with just Python, NumPy and Pillow.

```bash
python -m pip install numpy pillow
python scripts/isaac-sim/check_navmap.py public/worlds/demo-office/export/demo-office-navmap.yaml --robot-radius 0.25
```

With a **25 cm robot radius**, the planner finds a **5.27 m** route when it
keeps clearance around known obstacles. When it also keeps clearance around
unknown cells, it cannot reach the farthest remaining goal. The script selects
a goal separately for each check. In the graph above, three of the 21 viewpoints
sit outside the largest connected group.

**Can the scene support vision-and-language navigation (VLN) training?**
Compare two saved maps with the same settings, without running a simulator.

```bash
python scripts/isaac-sim/benchmark_navigation.py --world demo-office --world reference-rooms
```

| Map | Viewpoints | Sampled routes | Project VLN checks |
| --- | ---: | ---: | --- |
| `demo-office` · single photo, Marble | 21 | 4 | 3/5 · disconnected viewpoints and too few routes |
| `reference-rooms` · synthetic five-room control | 212 | 100 | 5/5 |

In the [recorded simulation runs](./docs/ISAAC_SIM.md#every-world-in-the-tree-one-command),
three of eight generated or reconstructed scenes supported map building, Nav2
planning and a simulated robot drive. [None of the eight](./docs/NAVIGATION_VALIDATION.md)
passed all five training checks. These tests describe simulated spaces.
Generated geometry cannot establish where a real robot can safely travel.

## Create a world

From the [home page](http://127.0.0.1:3000), choose **Build a scene**,
name the scene and select your media. Adding a second photo selects Atlas.
Uploading to World Labs requires a key and an explicit paid submission.

| Input today | Pipeline | What to expect |
| --- | --- | --- |
| One photo, **Local · SHARP** | Local Apple SHARP | Fast reconstruction near the original view. Hidden surfaces and the space behind the camera may be missing. |
| One walkthrough video | Local COLMAP + Nerfstudio Splatfacto | Multiple views of the same space. Preview, refine from a checkpoint, or publish the preview. |
| 1–8 photos, optional prompt | [Cloud · Atlas](#world-labs-atlas) | Paid reconstruction with a collision mesh, a checked route and an occupancy map. |

- **Local photo** · Follow the [backend setup](./backend/README.md), including SHARP.
  The former SAM and TripoSR object pipeline is optional. First use may
  download several GB of weights. A CUDA GPU is recommended.
- **Video** · See the [capture and training notes](./docs/VIDEO_RECONSTRUCTION.md).
  The current training script
  uses Windows and a separate WSL Nerfstudio environment. Check the
  [WSL defaults](./backend/tools/splatfacto_prototype.py) before starting.
  Enter your camera height for scale. Keep **Preview first** on to
  [review the result before refining](./docs/STAGED_RECONSTRUCTION.md).
- **Atlas** · Follow the [CPU setup and capture guide](#world-labs-atlas) below.

For either local workflow, start the backend from the repository root in a
second terminal.

```bash
conda activate image2world
python backend/server.py
```

The backend listens on `http://127.0.0.1:8000` by default. Keep both services on loopback.
See [configuration](#configuration) for custom addresses.

<details>
<summary>See four views of the generated office</summary>

![Four views of Demo Office, including areas generated beyond the photo](./docs/media/marble-360.png)

</details>

## The scene editor

![Scene editor with a selected object and transform controls](./docs/media/scene-editor.png)

Click the pencil button beside a world or visit the
[Demo Office editor](http://127.0.0.1:3000/demo-office/edit). Place individual
GLB assets, adjust lighting, and save placements and physics in `scene.json`.
Furniture visible in a background splat belongs to that splat. The bundled
office starts with no separate object instances.

## Controls

| Action | Control |
| --- | --- |
| Move | `W` `A` `S` `D` |
| Look | Mouse |
| Jump | `Space` |
| Hide the interface | `` ` `` |
| Switch navigation | **FPS** / **Fly** button — FPS is the default and the one with gravity, collisions, and jumping; Fly moves the camera directly for inspection |
| Change splat detail | **Low** / **High** quality button |
| Edit a world | Pencil button beside the world |
| Reset scene objects | Reset button |
| Toggle sound | Speaker button |

## Blender and MCP

You can already exchange files with Blender. **Blender MCP is optional** and
runs separately from this repository.

| Goal | Workflow |
| --- | --- |
| Inspect the visual scene | In [Blender 5.3](https://www.blender.org/download/releases/5-3/), import `public/worlds/demo-office/output/world/0-world-500k.spz` directly. Native splat import also supports Gaussian PLY. |
| Inspect collision geometry | After [USD setup](./scripts/usd-export/README.md#setup), run `npm run export:usd -- demo-office --no-splat --up-axis z --out demo-office-mesh.usdz`. Import `demo-office-mesh.usdz`. This export omits the visual splat. |
| Add a mesh prop | Export a self-contained GLB into `public/worlds/<slug>/output/chair/0-chair.glb`. Reload the editor, click **chair** in **Assets**, adjust its scale and position, then save. Use your own world to keep the tracked sample clean. |

Check the floor, up axis and scale before aligning raw splats and exported
meshes. Raw splat files alone do not apply the scene's placement settings.
After moving obstacles, rebuild the simulation map before testing new routes.

An optional [Blender Lab MCP server](https://www.blender.org/lab/mcp-server/)
lets a compatible assistant work inside Blender. For example, ask it to build
a freestanding obstacle and export a GLB, then place the obstacle in the editor
and test whether the route changes. Blender Lab warns that generated Python
runs without a sandbox. Use an isolated environment with copies of your assets.

## World Labs Atlas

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
The [offline checker](./docs/ROUTE_CONFIDENCE.md) also accepts named paths
in viewer metres and uses the saved files without calling Atlas.

```bash
python -m backend.tools.assess_routes public/worlds/<slug>
```

**Check the map against a real scan.** The offline
[scan evaluator](backend/tools/scan_navigation.py) compares the exported spawn-connected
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

## Generated project format

Worlds live under `public/worlds/<slug>/`. The exact files depend on the
pipeline and available detail levels.

```text
public/worlds/<slug>/
├── project.json                 # Display name and generator
├── scene.json                   # Placements, ground, scale and lighting
├── source/                      # Source media or reference image
├── output/
│   ├── world/
│   │   ├── 0-world.json         # Manifest and coordinate metadata
│   │   ├── 0-world-500k.spz     # Example visual level of detail
│   │   ├── 0-world-full_res.ply # Local full-resolution splat, when available
│   │   ├── 0-world-full_res.spz # Atlas splat or local compressed splat
│   │   ├── 0-world-cameras.json # Atlas captured and generated cameras
│   │   ├── 0-world-walkable.*   # Minimap and optional initial route
│   │   ├── 0-world.glb          # Background collision mesh
│   │   └── 0-world-pano.png     # Optional Marble panorama
│   ├── chair/0-chair.glb        # Example user-supplied mesh
│   └── sfx/                     # Ambience
└── export/                      # Optional USD bundles and navigation maps
```

Keep the `<index>-<name>.<ext>` convention for versioned assets. The
[scanner](./src/utils/worldsScanner.ts) discovers files on disk.
Check `metric_scale_factor`, `flip_y` and `ground_plane_offset` in the
manifest together with overrides such as `metricScaleFactor` and
`groundPlaneOffset` in `scene.json`. The
[implementation notes](./docs/IMPLEMENTATION.md) explain the transforms.

Back up whole world directories. Generated worlds are ignored by git, except
for the bundled samples. Video jobs also keep checkpoints and evaluation
artifacts under `.artifacts/reconstruction-jobs/`.

## Architecture

```mermaid
flowchart LR
    A["Photo"] --> B["Local SHARP"]
    J["1–8 photos + optional prompt"] --> C["World Labs Atlas API"]
    D["Walkthrough video"] --> E["COLMAP + Splatfacto"]
    B --> F["Local world files"]
    C --> K["CPU collision and A* checks"] --> F
    E --> F
    F --> G["Browser viewer and editor"]
    F --> H["OpenUSD export"]
    H --> I["Isaac Sim map and route checks"]
```

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Web app | Next.js 15, React 19, TypeScript | Uploads, image jobs and publishing |
| Runtime | Three.js, React Three Fiber, Spark, Rapier | Splat rendering, physics and cameras |
| Local AI | FastAPI, PyTorch | Inference, GPU scheduling and video jobs |
| Geometry | scikit-image, trimesh | Collision meshes, scale and walkable surfaces |
| Simulation | OpenUSD, Isaac Sim, Nav2 | Map building, route planning and robot trials |

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `IMAGEWORLD_NAV_PYTHON` | USD export venv, then `python` | Python executable for Atlas input and navigation checks |
| `IMAGEWORLD_BACKEND_URL` | `http://localhost:8000` | FastAPI address for Next.js server requests |
| `NEXT_PUBLIC_IMAGEWORLD_BACKEND_URL` | `http://localhost:8000` | FastAPI address for direct browser requests, including video jobs |
| `IMAGEWORLD_AUTH_SECRET` | unset | HMAC key for session cookies. Set **with** the password to require sign-in |
| `IMAGEWORLD_ACCESS_PASSWORD` | unset | The password that opens this instance. Set **with** the secret |
| `IMAGEWORLD_LOCAL_TOOLS` | unset | Re-opens the "open world folder" / "open terminal" **routes** in a production build |
| `NEXT_PUBLIC_IMAGEWORLD_LOCAL_TOOLS` | unset | Re-shows the **buttons** for them. Set both, or you get buttons that 404 |
| `IMAGEWORLD_SEGMENTER` | `sam2` | Segmentation backend for the retired object endpoints; `sam3` adds semantic labels |
| `IMAGEWORLD_BIND_HOST` | `127.0.0.1` | Which interfaces the backend listens on. `0.0.0.0` exposes it to your network |
| `IMAGEWORLD_ALLOWED_ORIGINS` | unset | Extra browser origins allowed to write to the backend, comma-separated |
| `IMAGEWORLD_DOCS` | unset | `true` serves the backend's `/docs` and `/openapi.json` |
| `IMAGEWORLD_MAX_UPLOAD_BYTES` | `1073741824` | Per-request upload allowance for the backend |

Set both backend URLs before starting Next.js if the backend address changes.
The browser sends video directly to FastAPI. Atlas jobs send the photos,
description and key to the Next.js host. Use a trusted host. The server calls
World Labs with the key. Image2World does not persist Atlas keys in browser
storage, job files or world files. Treat everything in `public/worlds` as public.

### Local access

Use a trusted local machine. The FastAPI backend has no login. Origin checks
help protect browser requests but do not authenticate other clients. Keep the
local tools disabled on shared servers. They can open programs and change
files on the host.

To enable the single-operator sign-in, set **both** variables in `.env.local`
and restart the app. Generate a random secret and use a separate long password.
With only one variable set, login stays disabled.

```dotenv
IMAGEWORLD_AUTH_SECRET=<your-random-secret>
IMAGEWORLD_ACCESS_PASSWORD=<your-password>
```

The session cookie is signed and HTTP-only. This is a local access control,
not a multi-user deployment configuration. Do not expose the app or the world
files directly to the internet.

## Development

Run the complete frontend quality gate:

```bash
npm run check
```

This executes ESLint, TypeScript type checking, the unit tests, and a production
Next.js build. Run it with the dev server stopped — `next build` and `next dev`
share `.next` and will clobber each other, and the symptom is a runtime
`Cannot find module './vendor-chunks/....js'` that looks like a code bug but is
not. To check types while the dev server runs, use `npm run lint && npx tsc
--noEmit`.

Image generation runs as a job rather than as a long HTTP request:
`POST /api/generate` returns a job id, `GET /api/generate/jobs/<id>` reports
progress, and `DELETE` on the same URL cancels. `GET /api/generate/jobs` names
whichever generation is still in flight, which is how a reloaded page finds its
way back to one. Closing the tab no longer stops the work, and starting a second
generation while one is running answers 409 with the running job's id instead of
queueing behind the GPU lock.

Photo uploads use multipart form data with a `name` and repeated `file` fields
in camera order. The default `provider=sharp` accepts one photo. Atlas requires
`provider=atlas` and `atlasApiKey`. Optional fields are `prompt`, `cameraHeight`
(0.5–3 m) and `quality` (`draft` or `refined`). Requests with `marbleApiKey` are rejected.

The same checks run on every push and pull request via
`.github/workflows/ci.yml`, alongside the backend suites that need no GPU. Three
backend suites are deliberately left out of CI — an environment smoke script, one
that drives a live server, and one that reaches torch through
`multiview_splat` — and the workflow says so where it skips them.

Tests alone (Node's built-in runner, no extra dependencies):

```bash
npm test
```

After `npm run build`, check the full Atlas pipeline offline in a temporary
directory. This starts its own production server on loopback. A test transport
supplies local assets to the SDK and rejects unrecognized requests. No key,
GPU or credits are needed.

```bash
python -m pip install -r backend/requirements-navigation.txt
python scripts/verify_atlas.py
```

The check submits two photos and a prompt, verifies a route around a wall,
and reads the exported map back. It also checks cancellation across routes,
invalid photos and recovery after a failed navigation check. The synthetic
geometry exercises the pipeline. Evaluate reconstruction quality separately
with real captures.

For browser and HTTP regression checks, start the web server, then run:

```bash
python scripts/verify_landing.py
python scripts/verify_api.py
python scripts/verify_assets.py
python scripts/verify_preview_flow.py
```

These require Python Playwright (`pip install playwright` and
`python -m playwright install chromium`). All accept `--url` for another local
server address. The landing checks cover desktop/mobile layouts, upload
validation, keyboard focus, and closing the modal. They isolate generation
status so they never attach to an existing job. The API checks exercise the real
route handlers with invalid requests and do not start generation.
The asset checks create and remove an isolated fixture after the server starts,
and verify streaming, byte ranges, caching, and path validation. Run them against
`npm start` to catch production public-file indexing regressions.

The USD exporter has its own suite, which also guards the transform semantics it
duplicates from the TypeScript runtime:

```bash
npm run test:usd
```

Regenerate PLY LODs after replacing a full-resolution splat:

```bash
npm run assets:lod
```

Compress a world's splats for delivery. Generation does this automatically; the
script backfills worlds made before it did, and skips any level that already has
an `.spz`:

```bash
npm run assets:spz
```

That only adds files. The decimated PLYs it supersedes have no reader left once
their `.spz` exists, but they are your own generated data, so removing them is a
separate opt-in — `npm run assets:spz -- --prune`. `full_res.ply` is never
pruned: it is the lossless original that `/api/extract-prop` cuts props from and
that `assets:lod` rebuilds the detail levels from.

Rebuild the background collision proxy and ground calibration for a SHARP world.
Generation does this automatically; the script is for re-running it with
different settings:

```bash
conda activate image2world
python backend/tools/build_collider.py <world-slug>
```

It writes `<n>-world.glb` and calibrates `ground_plane_offset` so the floor
lands on y=0. The proxy covers what the source photo could see — the visible
floor, camera-facing walls, and the fronts of objects. It is not a sealed room:
single-view reconstruction has no data behind the camera or behind an occluder,
so the walkable area ends where visibility ends.

Export a world to an OpenUSD bundle for simulation use — the splat becomes a
`ParticleField3DGaussianSplat` prim and objects keep their placements, rigid
bodies, and colliders:

```bash
npm run export:usd -- <world-slug>
```

After the [USD setup](./scripts/usd-export/README.md), follow the
[Isaac Sim notes](./docs/ISAAC_SIM.md) for simulator and Nav2 prerequisites.
The project tested splat rendering in Isaac Sim 6.0.1. Use `--no-splat` for
mesh-only targets such as Isaac Sim 5.1. With the full environment set up,
run the simulation pipeline with `python scripts/isaac-sim/pipeline.py demo-office`.

### Useful entry points

| Path | Purpose |
| --- | --- |
| `src/app/api/generate/route.ts` | Photo generation coordinator |
| `src/components/WorldViewer.tsx` | Interactive world runtime |
| `src/modules/scene/PlacementEditor.tsx` | Scene graph and placement editor |
| `src/utils/worldsScanner.ts` | Local project and asset discovery |
| `backend/server.py` | FastAPI model endpoints |
| `backend/reconstruction_jobs.py` | Video job state, previews and refinement |
| `scripts/isaac-sim/benchmark_navigation.py` | Offline map evaluation |
| `scripts/usd-export/export_world_usd.py` | OpenUSD bundle export |

## Current limitations

- A single photo cannot measure hidden geometry. SHARP can leave holes or
  streaks as you move away from the original view. Generated areas in Atlas or
  legacy Marble worlds can look plausible while disagreeing with the real room.
- A visible surface may lack a collider. Recheck traversability after editing
  geometry. A browser walkthrough alone cannot validate a robot route.
- Video training currently depends on a Windows and WSL setup. See
  [quality evaluation](./docs/RECONSTRUCTION_QUALITY.md) for the scope of
  the held-out view metrics.
- Source code and model weights have separate licenses. See [NOTICE](./NOTICE).

## Roadmap

The following are proposed improvements. They are not available in the upload dialog.

- **Atlas validation** · Compare captured-only and prompted results on the
  same rooms, visualize generated coverage and evaluate local inference when
  weights and licensing are available.
- **Blender MCP** · Test a complete editing loop. Add a mesh obstacle, check
  the alignment, regenerate the map and compare routes before and after.
- **Navigation reports** · Compare disconnected regions and route coverage
  across scene revisions.
- **Portable setup** · Check model paths, GPU support and video dependencies.
  Package worlds for sharing independently of the training environment.

## Contributing

Issues, experiments, and pull requests are welcome. The most useful
contributions include a reproducible input, the observed output, hardware and
model details, and before/after media when visual quality is involved.

After staging, run `npm run check:privacy` locally before committing. It checks
the Git index for unexpected world directories, common scan files, local
environment files and World Labs live key patterns. Review the staged diff
as well. The check cannot identify people or private places in images.

Before submitting a change, run the full checks.

```bash
npm run check
```

If Image2World is useful to your research or prototyping, consider starring the
repository — it helps other builders discover the project.

## License

Image2World source code is released under the [MIT License](./LICENSE).
Downloaded or bundled model weights are governed by their respective upstream
licenses — [`NOTICE`](./NOTICE) lists which model each pipeline actually uses
and where its terms live. Review them before commercial deployment, including
World Labs' terms if you generate through Atlas.

## Acknowledgements

Image2World builds on SHARP from Apple Machine Learning Research and
[Atlas](https://docs.atlas.worldlabs.ai/task-overview) from World Labs for reconstruction, plus
Three.js, React Three Fiber, Spark, and Rapier for the runtime.

The retired object pipeline — still present as backend endpoints — uses
[SAM 2](https://github.com/facebookresearch/sam2) and
[SAM 3](https://github.com/facebookresearch/sam3) from Meta AI,
[TripoSR](https://github.com/VAST-AI-Research/TripoSR),
[LaMa](https://github.com/advimman/lama), and
[AudioLDM](https://github.com/haoheliu/AudioLDM).

USD export uses
[`usd-convert-gsplat`](https://github.com/NVIDIA-Omniverse/usd-convert-gsplat)
from NVIDIA Omniverse, licensed under Apache-2.0 and CC-BY-4.0.
