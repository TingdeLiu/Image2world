<div align="center">

# Image2World

[**English**](README.md) · **简体中文**

### 把照片变成可以漫游和导航的 3D 场景

**[▶ 在线走完 5.27 米导航路线](https://tingdeliu.github.io/Image2world/)** · [本地运行](#体验示例) · [真实扫描对照结果](docs/guides/ROUTE_CONFIDENCE.md#results)

一张照片 → 斜俯视 3D 场景 → 机器人第三人称导航。无需安装或密钥。

默认加载完整版（192 万点，29.2 MB） · [轻量版（10 万点，1.3 MB）](https://tingdeliu.github.io/Image2world/?light)

<a href="https://tingdeliu.github.io/Image2world/">
<img src="./docs/media/robot-tour.webp" alt="办公室原图变为三维剖视图，镜头下降并跟拍 Spot 四足机器狗沿青色路线穿过办公室" width="900">
</a>

</div>

打开演示后，镜头从原图拉到斜俯视，再跟拍波士顿动力 Spot 的简化模型。按 **W/S** 前进或后退，**A/D** 转向，手机上长按屏幕方向键。拖动画面环视，点 **Tour** 返回暂停时的路线。**Overview** 为展示室内布局，只去掉屋顶，保留墙面和门窗。系统启用“减少动态效果”时，点 **Play** 开始。路线按 25 厘米半径规划，未验证 Spot 真机能否通行。[查看 MP4](docs/media/robot-tour.mp4)

[文档索引](docs/README.md) · [系统架构](docs/development/WORLD_FORMAT.md) · [贡献指南](.github/CONTRIBUTING.md)

用一张照片就能开始，也可以上传多张照片并添加提示词。如果要复原真实房间的门口、拐角和遮挡区域，建议从不同位置拍摄重叠照片或一段连续视频。

[体验示例](#体验示例) · [验证导航路线](#验证导航路线) · [创建场景](#创建场景) · [Blender 与 MCP](#blender-与-mcp) · [多图与提示词](#多图与提示词)

| 输入 | 可以体验什么 | 如何验证 |
| --- | --- | --- |
| [单张办公室照片](https://tingdeliu.github.io/Image2world/) | 转身查看原图看不到的走廊 | 用占据地图复现 A* 路线 |
| [多张照片和可选提示词](docs/guides/ATLAS.md) | 从门内外拍摄，留空提示词可仅用实拍视角 | [四个公开房间](docs/guides/ROUTE_CONFIDENCE.md#results)的 94 条候选路线中，16 条得到独立扫描全程支持 |
| [走拍视频](docs/guides/VIDEO_RECONSTRUCTION.md) | 从房间走进走廊，再缓慢转身 | 导出前检查相机注册率和重建质量 |

## 体验示例

只需 Node.js 24、npm 和支持 WebGL 的浏览器。体验自带场景不需要 Python、CUDA 或 API 密钥。

```bash
git clone https://github.com/TingdeLiu/Image2world.git
cd Image2world
npm ci
npm run doctor
npm run demo
```

打开 [Demo Office](http://127.0.0.1:3000/demo-office)，点击画面，用 **W A S D**
移动，鼠标转向，**Space** 跳跃。**FPS** 模式有重力和碰撞，**Fly** 模式方便检查模型。

生成自己的场景时，按[安装指南](docs/guides/SETUP.md)选择环境。用 `npm run doctor -- atlas`
检查云端生成所需的本地依赖，或用 `npm run doctor -- video` 检查视频工具。

这个示例由 World Labs Marble 根据[一张办公室照片](public/worlds/demo-office/source/0-source.png)生成。
转身看到的走廊是模型推测的，不能据此推断原房间的真实布局。

> **Marble 用户请先备份。** [World Labs 公告](https://platform.worldlabs.ai/)确认，
> Marble API 将于 **2027 年 1 月 8 日**停服，已停止新用户注册和 API 积分购买。
> 请在停服前下载需要保留的云端文件。已经下载到本地的场景仍可打开。
> 新建云端场景已改用 [Atlas](#多图与提示词)，需要单独申请项目密钥。

## 验证导航路线

![办公室导航地图。左图为 5.27 米的 A* 规划路线，右图中 21 个视点有 3 个位于最大连通分量之外。](docs/media/demo-navigation.svg)

场景里有两类数据。高斯泼溅（Gaussian splat）决定你看到什么，碰撞网格决定角色或机器人会撞到什么。
项目可以从碰撞网格生成占据地图，再用地图做路径规划。仓库已附带两张地图，下面的检查不需要 Isaac Sim、ROS 或 GPU。

在仓库根目录另开一个终端，使用 Python 3.10 或更新版本执行以下命令。

```bash
python -m pip install numpy pillow
python scripts/isaac-sim/check_navmap.py public/worlds/demo-office/export/demo-office-navmap.yaml --robot-radius 0.25
```

半径 25 厘米的机器人只需避开已知障碍时，A* 在办公室地图上找到了 **5.27 米**的路线。
若同时要求与未知区域保持间距，脚本会重新选择最远目标，这时输出 `NO PATH`。
两次检查的目标不同。结果说明地图中的空洞可能影响规划。

要检查视觉语言导航（VLN）训练所需的路线数量和连通性，可以比较两个示例。

```bash
python scripts/isaac-sim/benchmark_navigation.py --world demo-office --world reference-rooms
```

| 场景 | 视点 | 采样路线 | 项目验收 |
| --- | ---: | ---: | --- |
| 单图生成的办公室 `demo-office` | 21 | 4 | 3/5，最大连通分量占比和路线数量不足 |
| 人工搭建的五房间对照场景 `reference-rooms` | 212 | 100 | 5/5 |

办公室输出 `FAIL` 是预期的评测结果。脚本读取已有地图，不重新建图。
项目此前的 [Isaac Sim 实验](docs/guides/ISAAC_SIM.md)中，8 个重建或生成场景里有 3 个跑通了建图、
Nav2 规划和机器人仿真行走，尚无场景通过[全部 VLN 训练检查](docs/guides/ISAAC_SIM.md#what-the-eight-worlds-score)。
请勿用模型补出的通道直接指导实体机器人行走。

## 创建场景

如使用 [Atlas 云端重建](#多图与提示词)，可以直接跳到多图与提示词一节。

腾讯 Hy World 3 是可编辑场景的候选模型，目前尚未接入。详见[评估计划](docs/development/HY_WORLD_3.md#中文摘要)。

### 准备本地推理服务

本地单图路线需要 [Python 后端及 Apple SHARP](backend/README.md)，建议使用支持 CUDA 的 GPU。
初次运行可能下载数 GB 权重。当前单图流程直接重建整张照片，无需先安装 SAM 或 TripoSR 来提取家具。

在仓库根目录另开一个终端，启动已经配置好的环境。

```bash
conda activate image2world
python backend/server.py
```

默认地址为 `http://127.0.0.1:8000`。后端没有独立登录验证，请仅在可信本机使用。
若更改地址，启动前端前需要同时配置 `IMAGEWORLD_BACKEND_URL` 和
`NEXT_PUBLIC_IMAGEWORLD_BACKEND_URL`，前者供 Next.js 使用，后者供浏览器直传视频使用。

### 选择素材

在[首页](http://127.0.0.1:3000)点击 **Build a scene**，填写 **World Name** 并添加素材。
选择本地流程时点击 **Generate World**。

| 素材 | 操作与预期 |
| --- | --- |
| 一张照片 | 选择 **Local · SHARP**，本地模型 将重建镜头看到的表面。背后和被遮挡区域可能缺失。 |
| 一段走拍视频 | 使用本地 COLMAP 和 Nerfstudio Splatfacto。填写拍摄时的相机高度，保留 **Preview first**，确认预览效果后再决定是否续训。 |
| 1–8 张照片，提示词可选 | 选择 **Cloud · Atlas**，按[多图与提示词](#多图与提示词)配置，使用个人密钥付费生成。 |

视频训练依赖 Windows 和单独配置的 WSL 环境。请先核对
[训练脚本的发行版和虚拟环境路径](backend/tools/splatfacto_prototype.py)，并阅读
[拍摄与重建说明](docs/guides/VIDEO_RECONSTRUCTION.md)。建议缓慢穿过门口和转角，让相邻画面有重叠。
预览后可选择 **Continue refining** 续训、**Use preview** 采用预览，或 **Discard** 放弃发布。
[分阶段重建说明](docs/guides/STAGED_RECONSTRUCTION.md)介绍了检查点和发布重试。

### 保存与编辑

场景保存在 `public/worlds/<slug>/`。请备份完整目录，视频训练检查点另存于
`.artifacts/reconstruction-jobs/`。你创建的场景默认不进入 Git。

点击场景旁的铅笔进入编辑器，调整独立物体的位置、旋转、缩放和物理类型，保存到 `scene.json`。
背景中看到的桌椅通常是高斯场景的一部分。要单独移动一把椅子，可以按下一节添加独立模型。

## Blender 与 MCP

- **查看外观**。使用 [Blender 5.3](https://www.blender.org/download/releases/5-3/) 直接导入
  `public/worlds/demo-office/output/world/0-world-500k.spz`。也支持高斯 PLY。
- **查看碰撞几何**。完成 [USD 环境配置](scripts/usd-export/README.md#setup) 后，运行
  `npm run export:usd -- demo-office --no-splat --up-axis z --out demo-office-mesh.usdz`。
  用 Blender 打开 `demo-office-mesh.usdz`。此命令省略高斯背景。
- **添加道具**。用 Blender 导出包含材质的单文件 GLB，保存到自己场景的
  `public/worlds/<slug>/output/chair/0-chair.glb`。刷新编辑页，在 **Assets** 中点击
  **chair**，调整尺寸和位置后保存。改变障碍物后需要重新建图和验证路线。

[Blender Lab MCP 服务](https://www.blender.org/lab/mcp-server/)允许 AI 助手在 Blender 内操作。
这是可选的外部工具。建议在隔离环境中用项目副本实验，避免自动执行的 Python 影响原始文件。
可以先让助手做一个独立路障，检查它放进场景后是否让原有路线绕行。

## 多图与提示词

选择 **Cloud · Atlas** 可以用 1–8 张照片生成一个场景。你需要
[Atlas 项目密钥](https://docs.atlas.worldlabs.ai/projects-and-api-keys)和 Python 3.10 以上环境。
云端负责重建，本机 CPU 负责校验照片、处理网格和规划路线。无需启动 FastAPI 或安装 CUDA。

### 准备环境

在仓库根目录执行过 `npm ci` 后，激活准备使用的 Python 环境。在 PowerShell 中运行以下命令。
如果已经启动开发服务器，先停止它，让新进程读到 Python 路径。

```powershell
python -m pip install -r backend/requirements-navigation.txt
$env:IMAGEWORLD_NAV_PYTHON = (Get-Command python).Source
npm run dev -- --hostname 127.0.0.1
```

在 macOS 或 Linux 上，第二行改为 `export IMAGEWORLD_NAV_PYTHON="$(command -v python)"`。
未设置变量时，服务优先使用 `scripts/usd-export/.venv`，找不到再使用 `python`。

### 从办公室照片开始

1. 在首页点击 **Build a scene**，选 **Cloud · Atlas**。在书桌、门口和走廊各拍一张，
   相邻画面保留共同的门框或家具。照片里尽量包含地面。选入多张照片时，界面会自动切到 Atlas。
2. 点 **Make first** 指定一张水平拍摄的照片。在 **First camera height** 填写第一张照片的
   镜头离地高度，单位为米，默认 1.6，范围 0.5–3。这个数值直接影响场景比例、通道宽度和路线长度。
3. 在 **Scene description** 输入「自然采光的办公室，白墙，浅色木地板」等描述。
   最多 1,000 个字符。下表说明描述如何影响[补充视角](https://docs.atlas.worldlabs.ai/api-reference/atlas-generate)。
4. 建议先用 **Draft**。输入密钥后，点击 **Generate with Atlas · Paid** 才会提交。
   **Refined** 成本更高。请求取消时服务会尝试停止当前操作，已执行的操作仍可能计费。
5. 完成后进入场景，在桌面版小地图查看初始路线和长度。碰撞网格、生成相机和地图随场景一起保存。

| 输入 | 用于重建的视角 |
| --- | --- |
| 单图，提示词可选 | 1 张实拍 + 7 个生成视角 |
| 2–8 张照片，描述留空 | 仅采用提供的实拍视角，适合优先保留原始布局 |
| 2–8 张照片，填写描述 | 全部实拍 + 7 个由提示词引导的生成视角 |

每张照片须为静态 PNG、JPEG 或 WebP，最大 10 MB、4,000 万像素，合计不超过 48 MB。
提交前请确认信任运行 Next.js 的主机。服务先在本地解码检查，再将照片和描述发给 World Labs。
项目不会把 Atlas 密钥写入浏览器存储、任务文件或场景。照片和描述会随场景保存在
`public/worlds`，共享或部署前请检查隐私。

### 验证生成结果

拍摄同一层房间时尽量保持镜头高度一致，并填入首张照片的镜头离地高度。至少两个机位且占
不同实拍机位的三分之二以上给出一致估计时，系统取中位数校准尺度。否则优先用首张照片下方
观测充分的局部地面，证据不足时用房间主要地面。AI 补出的视角不参与校准。地面修整只沿已有网格边
调整高度，单个顶点最多移动 8 厘米。缺少支撑的格子仍保留为未知区域，并检查陡坡、墙体和净空。
碰撞网格会合并重合顶点并去除重复面和退化面。离地 12 厘米至 1.6 米之间的三角面会投影到地图上，
包括桌腿、横杆和薄搁板。查看 `output/world/0-world.json` 的 `atlas.navigation` 字段可以核对
校准依据、网格清理数量、两种候选地图的得分依据或淘汰原因，以及出生点偏移。

已经生成过的 Atlas 场景可以离线重建。安装上面的 CPU 依赖后，使用未编辑的原始场景运行以下命令。
每次生成一个独立副本，保留原始照片，不会覆盖同名目录，也不会调用 Atlas。

```bash
python -m backend.tools.rebuild_atlas public/worlds/<slug> .artifacts/rebuilt
python -m backend.tools.rebuild_atlas public/worlds/<slug> .artifacts/explore --largest
```

第一条命令保留默认策略。第二条命令改从最大连通区域出发，适合自由探索。它可能把起点移到隔墙另一侧，
因此不能用这个副本评估从首张照片的位置能走多远。检查新副本时把下方命令中的 `public/worlds`
替换为对应的输出目录。

服务分别以 10 厘米和 5 厘米建图，都按 25 厘米半径检查通行空间。默认按起点连通面积、实拍机位
与可通行区域的距离、出生点偏移选取一张完整地图。坐标换算请读取 YAML 的 `resolution`
或 `atlas.navigation.cellSize`，单位是米。
发布要求至少有 1 平方米的连通可行走区域，并能用 A* 规划一条起终点相距至少 1 米的路线。
`output/world/0-world-cameras.json` 区分实拍与生成视角。要查看地图和路线，在仓库根目录运行以下命令，
把 `<slug>` 替换成地址栏里的场景目录名。

```bash
python scripts/isaac-sim/check_navmap.py public/worlds/<slug>/export/<slug>-navmap.yaml --robot-radius 0.25
```

路线只验证当前网格上的连通性。模型补出的门或通道可能与实景不符，机器人训练前还要在仿真里验证。
编辑障碍物后需要重新建图。如果已经下载了 SPZ，但网格或路线检查失败，任务会提示
`.artifacts/photo-staging/<slug>/` 的保存位置。先检查本地文件和 Atlas 项目中的操作记录，再决定是否重新付费生成。
主动取消会清理本地临时文件。

### 先用照片检查路线

打开新建或重新建图的 Atlas 场景，展开桌面小地图上方的提示。橙色圆圈标出建议复查的位置，
距离从路线起点算起。面板同时显示有两张以上实拍照片覆盖的路线采样点占比，以及扣除机器人半径后的最小余量。

| 提示 | 建议 |
|---|---|
| Review route | 优先检查比例、狭窄出口、越界或远离拍摄位置的路段。只有一张实拍时，从另一个位置补拍。 |
| Limited evidence | 证据有限。补拍门槛、沿途和终点附近的地面，尤其是转弯后的位置。 |
| No flags | 暂未触发检查项。仍需独立核对现场。 |

在仓库根目录执行以下命令可读取完整原因和路段，无须 API 密钥。旧地图缺少相机或标定文件时，先用原始 Atlas 场景重新建图。

```bash
python -m backend.tools.assess_routes public/worlds/<slug>
```

在四个公开房间中，生成场景里达标的 94 个目标只有 16 个全程得到扫描支持。优先复核规则标出
78 个未通过目标中的 74 个，漏掉 4 个。规则参考了这批案例，不能据此推断新房间的准确率。
详见[逐场景结果、另抽 128 条路线的检验和自定义路线格式](docs/guides/ROUTE_CONFIDENCE.md)。

### 对照真实扫描验证可通行面积

将同一楼层的独立扫描、机位和密钥文件放在整个仓库之外，选一个未开启云同步的本机目录。
下面示例使用仓库的同级目录。Git 忽略规则无法阻止网站提供文件，也无法阻止打包目录时带上文件。
只用可分享的素材体验网站。暂存修改后、提交之前运行 `npm run check:privacy`，再人工检查暂存差异。
脚本检查常见扫描格式、环境配置、额外的场景目录和 World Labs 密钥特征，无法判断照片内容是否私密。

准备一个本地 NumPy 压缩包，`xyz` 为 N×3 的扫描点，单位为米，Z 轴朝上。`camera_xy` 为
扫描坐标系中的相机水平位置，按 `0-world-cameras.json` 中实拍照片的顺序排列，去掉生成视角。
至少使用三个分散的实拍机位。下面假设扫描地面在 Z 约为 0 米处。

```bash
python -m backend.tools.scan_navigation public/worlds/<slug> ../local-scans/reference.npz --floor-z 0
```

评估器用扫描点拟合地面，在 5 厘米栅格中统计距地面上下 8 厘米以内的支撑和离地 12 厘米至
1.6 米之间的障碍。机器人半径为 25 厘米，未知区域也需留距。主结果 `metric` 仅按相机位置旋转
和平移地图，按整份扫描的可通行面积计算 `recall`，按起点连通区域面积计算 `verified_share`。
两者分子都是重叠面积。障碍冲突、支撑边缘和未知区域分开计数。分母为零时对应比率为 `null`。
先检查相机位置误差 `camera_rms_m`。如需诊断尺度误差，可对照允许缩放的 `scale_diagnostic`。
评估全程在本机运行，不修改地图。结果受扫描覆盖、地面起伏及配准误差影响，不能作为实机安全证明。

### 不花费积分测试生成流程

安装上面的 CPU 依赖后，先停止开发服务器，再执行以下命令。

```bash
npm run build
python scripts/verify_atlas.py
```

脚本使用当前 Python 解释器，在临时目录启动独立服务，用模拟的 Atlas 响应检查照片校验、取消任务、
失败恢复、场景发布和绕墙规划。运行时无需密钥。真实房间的重建质量还需要用实拍素材另行评估。

目前接入的是 [Atlas 云端 API](https://docs.atlas.worldlabs.ai/task-overview)。
World Labs [计划于 2027 年初发布代码和模型权重](https://worldlabs.ai/blog/atlas-paper)。
本地推理还需验证发布许可、显存需求和几何质量。
