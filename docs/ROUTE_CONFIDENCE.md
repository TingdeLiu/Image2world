# Checking an Atlas route from photos

A path can fit the generated mesh and still cut across a real table. The
desktop minimap gives you a place to investigate before you use a route for
navigation. Expand the label for the distance along the path, a suggested
photo or measurement, and the estimated margin around a 25 cm radius robot.

| Label | What to do |
| --- | --- |
| Review route | Check the highlighted section first. A scale or camera warning applies to the whole map. |
| Limited evidence | Check the destination and turns where the floor is hard to see. |
| No flags | The screening rules found no issue. Check the real space independently. |

Changes to scale, floor offset or placed objects can make an old path
misleading. The viewer hides it in these cases. The checker uses the original
collision map and cannot account for later edits. The offline Atlas rebuild
starts from the original generation and does not bake editor objects into it.

## Run locally

Use the [Atlas CPU dependencies](../README.md#world-labs-atlas) and a
generated Atlas world with its original photos, poses, navigation export and
walkable map. The commands read local files and print JSON. No API key, GPU
or reference scan is required. The bundled Marble office lacks Atlas poses.

```bash
python -m backend.tools.assess_routes public/worlds/<slug>
python -m backend.tools.assess_routes public/worlds/<slug> --routes paths.json
```

Replace `<slug>` with your world directory name. For custom routes, use an
object mapping a name to two or more `[x,z]` waypoints in **viewer metres** at
the map's original scale. An example `paths.json` follows. Replace these
coordinates with positions on your own map.

```json
{
  "door": [[0.2, 1.1], [1.4, 1.1], [1.4, 2.8]],
  "desk": [[0.2, 1.1], [-0.5, 1.3]]
}
```

New builds save the initial result in `output/world/0-world-walkable.json`
under `route_confidence` and in `export/<slug>-navmap.json` under
`routeConfidence`. Missing or unrecognized reports leave the original path
visible. To refresh older exports, [rebuild a copy](../README.md#world-labs-atlas)
from a complete, unedited Atlas world.

## Reading the evidence

- `views` counts usable captured poses. Centers within 10 cm of a retained
  pose count once. Synthetic views can affect the generated mesh but never
  supply a vote. The checker projects the floor into each photo, discarding
  projections near the image edge, at clipped brightness or outside
  0.1–6 m camera depth. A top-down obstacle along the ray also removes a vote.
- `coverage` is the fraction of path samples with at least two votes. This
  estimate uses camera poses and a visibility proxy. It cannot prove the
  depicted floor matches the generated surface. A zero value is possible
  even with eight photos.
- `marginM` is the smallest estimated clearance remaining after reserving
  half a map cell and the robot radius. Samples are at most 5 cm apart.
  A negative value, fewer than two usable views or a fallback to single-camera
  calibration triggers priority review.
- A poorly observed section at least 50 cm long within the first 2 m also
  triggers review if its margin stays at or below 10 cm and there is no
  wider connection. `widerPath` checks connected cells with 10 cm extra
  clearance near the endpoints. It allows up to 25 cm at the start and
  50 cm at the goal. It does not certify a detour.
- A half metre with zero votes more than 4 m from every usable camera also
  triggers review. Other gaps, narrow sections and weakly observed endpoints
  give lower-priority warnings. `spans` lists up to 32 intervals in metres
  from the start. `truncated` indicates omissions. These are heuristics,
  without calibrated probabilities.

## Results

Four public rooms used eight overlapping photos each, without a prompt.
The references were [Tanks and Temples](https://tanksandtemples.org/download/)
Meetingroom and [ARKitScenes](https://github.com/apple/ARKitScenes)
validation scans 41159519, 41159553 and 42445984. Keep raw photos and scans
outside the checkout. See the dataset terms before obtaining or sharing them.

### Rechecking 94 previously reached targets

All 94 met the original 0.5 m goal tolerance in four Rapier runs on generated
geometry. Only **16** also passed the full route check against a scan in all
four runs. Of the 78 unsupported targets, 35 failed at the start, 13 at the
endpoint and 30 along the path, checking those conditions in that order.
A failure can mean missing floor observations, limited clearance or a
registration error as well as an obstacle.

| Room | Targets | Supported by scan | Failures flagged | Missed | False alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Meetingroom | 28 | 16 | 8 | 4 | 0 |
| Kitchen | 31 | 0 | 31 | 0 | 0 |
| Bedroom | 32 | 0 | 32 | 0 | 0 |
| Dining room | 3 | 0 | 3 | 0 | 0 |
| Total | 94 | 16 | 74 | 4 | 0 |

Only **Review route** counts as flagged. Flagging every narrow or weakly
observed passage caught all 78 failures but also flagged 14 of the 16
supported targets. Checking only for wider alternatives alongside scale and
clearance checks caught 70 with the same 14 false alarms. The current rules
prioritize tight exits and distant sections. They were developed using
these cases. In particular, 35 flags were explained by calibration fallback
in just two rooms. Multiple targets shared paths. With each path counted
once, 60 of 62 unsupported paths were flagged out of 78 distinct paths.

The four misses come from two Meetingroom paths. The first conflicts occur
about 12.7–13.0 m along the routes. Both endpoints pass. The photo checks
find poor visibility along these paths but similar warnings also occur on
supported ones. Capture the far side of the turn before trusting a detour.

### Another 128 planned paths

For each room we selected 32 endpoints by farthest-point sampling on the
rebuilt connected map, at least 1 m from spawn. We scored A* centerlines
against scans directly. These paths did not get new physics replays.

| Room | Unsupported | Flagged failures | Missed | False alarms | Supported without priority flag |
| --- | ---: | ---: | ---: | ---: | ---: |
| Meetingroom | 16 | 12 | 4 | 1 | 15 |
| Kitchen | 31 | 27 | 4 | 0 | 1 |
| Bedroom | 32 | 32 | 0 | 0 | 0 |
| Dining room | 32 | 32 | 0 | 0 | 0 |
| Total | 111 | 103 | 8 | 1 | 16 |

Seven of the eight misses failed the endpoint check. Two sampled endpoints
coincided with prior endpoints. On the 97 paths ending more than 0.5 m
from all prior endpoints in their room, 76 of 84 failures were flagged,
with one false alarm. Counting **Limited evidence** as a failure would
flag every path in both sets.

### Scope of the comparison

The scorer used cached Atlas meshes, camera poses, photos, requested paths
and a uniform 1.6 m camera height. The original targets and capture selection
already reflect earlier scene information. Original paths were converted
back to native coordinates and scaled using the new estimate. The labels
for those paths are the historical replay outcomes. The second sample used
new plans and the new map scale. Predictions were saved before matching
them to scan labels. Registration used paired camera centers with horizontal
rotation and translation only. We checked the full path at 1 cm intervals
including the final point against [scan-supported floor](../backend/tools/scan_navigation.py).

Both samples use the same rooms. No room was held out. The results describe
review workload on these cases. They do not measure performance in unseen
homes, improve the underlying 16/94 pass count or establish physical safety.
