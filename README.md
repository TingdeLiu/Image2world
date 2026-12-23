<div align="center">

# Image2World

**English** · [**简体中文**](README.zh-CN.md)

### Turn a photo into a 3D scene you can walk through

**[▶ Walk the 5.27 m route in your browser](https://tingdeliu.github.io/Image2world/)** · [Run locally](#quick-start) · [See the scan results](docs/guides/ROUTE_CONFIDENCE.md#results)

One photo → 3D cutaway → robot simulation. No install or API key.

Full scene by default (1.92M splats, 29.2 MB) · [Light version (100k, 1.3 MB)](https://tingdeliu.github.io/Image2world/?light)

<a href="https://tingdeliu.github.io/Image2world/">
<img src="./docs/media/robot-tour.webp" alt="The office photo becomes a 3D cutaway. A simulated Spot quadruped follows the cyan A* route past the table." width="900">
</a>

[![CI](https://github.com/TingdeLiu/Image2world/actions/workflows/ci.yml/badge.svg)](https://github.com/TingdeLiu/Image2world/actions/workflows/ci.yml)
[![MIT source license](https://img.shields.io/badge/source-MIT-22C55E)](LICENSE)

</div>

The tour starts with the photo, pulls back to reveal the room and follows a
simplified model of Boston Dynamics’ Spot. Use **W/S** to walk forward or back,
**A/D** to turn, or hold the on-screen arrows. Drag to look around. **Tour**
returns to the paused route. **Overview** lifts the roof off the room
to show the floor plan. With reduced motion enabled, press **Play**
to start. The route uses a 25 cm planner radius. Spot’s physical clearance
has not been verified. [Watch the MP4](docs/media/robot-tour.mp4)

**Demo Office** was generated from [one photo](public/worlds/demo-office/source/0-source.png)
with World Labs Marble. The corridor behind the camera was generated. Local
SHARP reconstructs the visible surfaces, so its coverage is different.

| Start with | What to try | What to check |
| --- | --- | --- |
| [One office photo](https://tingdeliu.github.io/Image2world/) | Walk the generated corridor and switch back to the original view. | [Reproduce the A* route](#plan-a-route) on the saved occupancy grid. |
| [Overlapping photos + optional prompt](docs/guides/ATLAS.md) | Capture both sides of a doorway. Leave the prompt blank for observed views only. | In [four public rooms](docs/guides/ROUTE_CONFIDENCE.md#results), independent scans supported 16 of 94 candidate routes end to end. |
| [Walkthrough video](docs/guides/VIDEO_RECONSTRUCTION.md) | Walk from a room into the hall and turn back slowly. | Check camera registration and [reconstruction quality](docs/guides/RECONSTRUCTION_QUALITY.md) before export. |

[Documentation](docs/README.md) · [Blender and MCP](#blender-and-mcp) · [Atlas](#world-labs-atlas) · [Navigation validation](docs/guides/ISAAC_SIM.md#what-the-eight-worlds-score)

## Quick start

Use Node.js 24 and npm. The sample includes the splats, collision mesh and a
saved map. You can explore it without Python, model weights, a CUDA GPU or an API key.

```bash
git clone https://github.com/TingdeLiu/Image2world.git
cd Image2world
npm ci
npm run doctor
npm run demo
```

Open [Demo Office](http://127.0.0.1:3000/demo-office) in a WebGL-capable
browser. Click the scene, move with **W A S D**, and turn with the mouse.
Use **FPS** to feel the collisions and **Fly** to inspect the geometry.

For your own data, [choose a setup](docs/guides/SETUP.md) and check only the
dependencies you need with `npm run doctor -- atlas` or `npm run doctor -- video`.

Want to test a robot path? [Plan one on the sample map](#plan-a-route).
For your own room, take overlapping photos with the floor in view on both
sides of each doorway. [See how the photo checks performed against four
independent scans](docs/guides/ROUTE_CONFIDENCE.md#results).

> **Marble users** · World Labs [will shut down the Marble API on January 8, 2027](https://platform.worldlabs.ai/).
> Save any cloud-only assets before then. New accounts and API credit purchases
> are already closed. Downloaded worlds and this demo run locally. New cloud jobs
> use [Atlas](#world-labs-atlas) with a separate project key.

## Plan a route

![Demo Office map with a 5.27 m A* path at left. The graph at right has 18 connected viewpoints and three outside the main group.](docs/media/demo-navigation.svg)

The Gaussian splat is what you see. The collision mesh defines obstacles.
The [Isaac Sim pipeline](docs/guides/ISAAC_SIM.md) turns that mesh into an occupancy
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

In the [recorded simulation runs](docs/guides/ISAAC_SIM.md#every-world-in-the-tree-one-command),
three of eight generated or reconstructed scenes supported map building, Nav2
planning and a simulated robot drive. [None of the eight](docs/guides/ISAAC_SIM.md#what-the-eight-worlds-score)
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

Tencent [Hy World 3](docs/development/HY_WORLD_3.md) is a candidate for editable scenes. Image2World does not yet support it.

- **Local photo** · Follow the [backend setup](backend/README.md), including SHARP.
  The former SAM and TripoSR object pipeline is optional. First use may
  download several GB of weights. A CUDA GPU is recommended.
- **Video** · See the [capture and training notes](docs/guides/VIDEO_RECONSTRUCTION.md).
  The current training script
  uses Windows and a separate WSL Nerfstudio environment. Check the
  [WSL defaults](backend/tools/splatfacto_prototype.py) before starting.
  Enter your camera height for scale. Keep **Preview first** on to
  [review the result before refining](docs/guides/STAGED_RECONSTRUCTION.md).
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

![Four views of Demo Office, including areas generated beyond the photo](docs/media/marble-360.png)

</details>

## The scene editor

![Scene editor with a selected object and transform controls](docs/media/scene-editor.png)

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
| Inspect collision geometry | After [USD setup](scripts/usd-export/README.md#setup), run `npm run export:usd -- demo-office --no-splat --up-axis z --out demo-office-mesh.usdz`. Import `demo-office-mesh.usdz`. This export omits the visual splat. |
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

Choose **Build a scene → Cloud · Atlas**. Use overlapping photos from the
same room. Capture the floor on both sides of doorways. A prompt adds
generated views that can change the layout. Start with photos alone if
you want to compare the map with the actual room.

[Set up Atlas](docs/guides/ATLAS.md) with a project key and the Python CPU
dependencies. Generation uploads the inputs and incurs charges. Once a
world is saved, its map and route can be checked locally without another API call.

## Architecture

[Explore the pipeline and world files](docs/development/WORLD_FORMAT.md) or
[inspect the implementation](src/modules).

## Configuration

See [environment variables and access controls](docs/development/CONFIGURATION.md)
before sharing a server. Keep private captures, keys and research logs
outside the checkout. Files under public/ may be served even when Git ignores them.

## Development

[Build and test](docs/development/TESTING.md) · [Contribute](.github/CONTRIBUTING.md)

## Current limitations

- A single photo cannot measure hidden geometry. SHARP can leave holes or
  streaks as you move away from the original view. Generated areas in Atlas or
  legacy Marble worlds can look plausible while disagreeing with the real room.
- A visible surface may lack a collider. Recheck traversability after editing
  geometry. A browser walkthrough alone cannot validate a robot route.
- Video training currently depends on a Windows and WSL setup. See
  [quality evaluation](docs/guides/RECONSTRUCTION_QUALITY.md) for the scope of
  the held-out view metrics.
- Source code and model weights have separate licenses. See [NOTICE](NOTICE).

## Roadmap

These are proposed experiments. Contributions with reproducible results are welcome.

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

Image2World source code is released under the [MIT License](LICENSE).
Downloaded or bundled model weights are governed by their respective upstream
licenses — [`NOTICE`](NOTICE) lists which model each pipeline actually uses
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
