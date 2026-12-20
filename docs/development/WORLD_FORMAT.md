# Scene pipeline and world file format

A world directory connects the web viewer, the offline map checker and the simulation tools.
The original images, the renderable scene and the collision geometry have different roles.

```mermaid
flowchart TD
    A["One photo"] --> B["Local SHARP"]
    C["1 to 8 photos and optional prompt"] --> D["World Labs Atlas"]
    E["Walkthrough video"] --> F["COLMAP and Splatfacto"]
    D --> G["Camera poses and collision mesh"]
    G --> H["Metric calibration and floor map"]
    H --> I["A* route and photo coverage"]
    I --> J["Local world directory"]
    B --> J
    F --> J
    J --> K["WebGL viewer and Rapier collisions"]
    J --> L["OpenUSD export for Blender and Isaac Sim"]
    H --> M["Optional offline comparison"]
    N["Independent scan outside the checkout"] --> M
```

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Web app | Next.js 15, React 19, TypeScript | Uploads, image jobs and publishing |
| Runtime | Three.js, React Three Fiber, Spark, Rapier | Splat rendering, physics and cameras |
| Local AI | FastAPI, PyTorch | Inference, GPU scheduling and video jobs |
| Geometry | scikit-image, trimesh | Collision meshes, scale and walkable surfaces |
| Simulation | OpenUSD, Isaac Sim, Nav2 | Map building, route planning and robot trials |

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
[scanner](../../src/utils/worldsScanner.ts) discovers files on disk.
Check `metric_scale_factor`, `flip_y` and `ground_plane_offset` in the
manifest together with overrides such as `metricScaleFactor` and
`groundPlaneOffset` in `scene.json`. The
[shared transform code](../../src/modules/collider/worldTransform.ts) defines the transforms.

Back up whole world directories. Generated worlds are ignored by git, except
for the bundled samples. Video jobs also keep checkpoints and evaluation
artifacts under `.artifacts/reconstruction-jobs/`.
