# Tencent Hy World 3 evaluation plan

**Proposed · 2026-12-23.** No integration or benchmark results yet.

## 中文摘要

我们想验证一个具体场景：把办公室里的椅子移到原有路线上，能否让画面、碰撞体和机器人路线同步更新？
腾讯论文展示了独立物体编辑能力。项目还需验证导出文件是否保留物体、尺度和位姿。
先用 Demo Office 原图与已有 Marble 场景对照，优先测试离线导入。
如果只能取得高斯场景，评估范围就限于浏览效果。导航测试需要可验证的碰撞几何。
目前新建云端场景仍使用 [Atlas](../guides/ATLAS.md)。

## Why evaluate it?

The [Hy World 3 paper](https://arxiv.org/abs/2612.34622) describes a Gaussian
background with individually editable mesh objects. A useful test for
Image2World is whether moving a chair changes where the robot can walk.

At review time, [Tencent Cloud's API guide](https://cloud.tencent.com/document/product/1823/136578)
lists Hy World 2.1 scene and panorama models. We have yet to verify a v3
endpoint, downloadable weights or hardware requirements. Start with an
exported scene if available. Confirm the model version and record export
formats, generation time and cost before comparing results.

## Demo Office experiment

1. Generate a scene from the [same office photo](../../public/worlds/demo-office/source/0-source.png)
   used for the saved Marble demo. Compare the source view and doorway from
   matching viewpoints. Record missing surfaces, duplicated furniture and
   browser load time. Treat the corridor behind the camera as generated.
2. Inspect the export against the [world format](WORLD_FORMAT.md). Check
   whether the chair has its own mesh and transform. Move it and look for
   a duplicate in the background. If only splats are available, report
   viewer results only.
3. Verify scale against a known distance and align collision geometry with
   the visible floor and obstacles. Plan a baseline route, move the chair
   onto it, rebuild the occupancy grid and rerun A* with the same endpoints
   and 0.25 m planner radius.

**Pass for simulation** if the old chair footprint clears, the new one
blocks the original path and the planner detours or reports no route.
Save both maps and routes. This checks internal consistency. Claims about
real-world clearance require [independent scan validation](../guides/ROUTE_CONFIDENCE.md).
