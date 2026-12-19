# Image2World documentation

[English quick start](../README.md#quick-start) · [中文使用指南](../README.zh-CN.md) · [Architecture](ARCHITECTURE.md) · [Contributing](../.github/CONTRIBUTING.md)

## Choose a starting point

| What you have | What to try | Requirements |
| --- | --- | --- |
| No photos yet | [Walk through Demo Office](../README.md#quick-start) and [plan a route](../README.md#plan-a-route) | Node.js 24 and WebGL for the viewer. Python for the planner. |
| One photo to process locally | [Run SHARP](../backend/README.md) | Local inference backend and compatible GPU |
| One to eight photos of a room | [Build an Atlas world](guides/ATLAS.md) | Paid API key and local CPU geometry tools |
| A walkthrough video | [Capture and reconstruct](guides/VIDEO_RECONSTRUCTION.md), then [preview and refine](guides/STAGED_RECONSTRUCTION.md) | Local video reconstruction environment |

## Evaluate the result

- [Read the route warnings](guides/ROUTE_CONFIDENCE.md) and see where a path on a generated mesh disagreed with a real scan.
- [Check reconstruction quality](guides/RECONSTRUCTION_QUALITY.md) using held-out camera views.
- [Review navigation benchmarks](guides/NAVIGATION_VALIDATION.md) before selecting training scenes.
- [Run a simulated drive](guides/ISAAC_SIM.md) with the [Isaac Sim tools](../scripts/isaac-sim/README.md).

## Export and develop

| Task | Reference |
| --- | --- |
| Inspect or export a scene | [OpenUSD exporter](../scripts/usd-export/README.md) · [Blender and MCP](../scripts/mcp/README.md) |
| Understand a world directory | [Architecture and file formats](ARCHITECTURE.md) · [实现说明](development/IMPLEMENTATION.md) |
| Run a local server | [Configuration and access](development/CONFIGURATION.md) · [Tests and API examples](development/TESTING.md) |
| Record a walkthrough | [Capture demo footage](development/CAPTURE.md) |
| Explore experiments | [Video reconstruction algorithms](research/video-reconstruction-algorithms.md) · [GAE architecture](research/gae/architecture.md) · [Roadmap](../README.md#roadmap) |

## Keep personal data local

Use the bundled sample to report a problem. Keep private photos, scans,
API keys, logs and exports outside the checkout. The viewer can serve files
from `public/` even when Git ignores them. Atlas sends the selected inputs
to World Labs. Use only material you have permission to share.
