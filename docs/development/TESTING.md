# Development

From the repository root, install dependencies with `npm ci` and run the web checks.

```bash
npm run check
```

This checks the Git index for local data, validates documentation links, then
runs ESLint, TypeScript, unit tests and a production build. Stop the development
server before building because both processes write to `.next`. While it runs,
use `npm run lint` and `npm run typecheck` for quick feedback.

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

After the [USD setup](../../scripts/usd-export/README.md), follow the
[Isaac Sim notes](../guides/ISAAC_SIM.md) for simulator and Nav2 prerequisites.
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
