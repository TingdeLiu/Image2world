# Image2World 实现说明

> 本文讲解**这个项目是如何工作的**——架构、数据流、坐标系，以及那些「为什么是这样做的」。
> 按时间顺序的迭代记录见 [`PROJECT_REPORT.md`](../PROJECT_REPORT.md)，计划见 [`project_roadmap.md`](../project_roadmap.md)。

---

## 1. 一句话概括

**从一张或多张照片构建能用 WASD 漫游的三维空间。Atlas 支持提示词，并在发布前验证一条导航路线。**

视频输入使用单独的[视频重建流程](./VIDEO_RECONSTRUCTION.md)。

注意重点是**空间本身**，不是空间里可以踢来踢去的家具——这个定位是经过一轮弯路才确立的，见 §7.1。

---

## 2. 系统构成

本地推理和云端重建共用前端与场景目录。

| 进程 | 技术栈 | 职责 | 端口 |
| :--- | :--- | :--- | :--- |
| **前端 / 编排层** | Next.js 15 + React 19 + React Three Fiber | 上传界面、生成流程编排、3D 渲染与漫游 | 3000 |
| **推理后端** | Python + FastAPI + PyTorch | 本地 GPU 模型推理 | 8000 |
| **Atlas 几何处理** | Python + Pillow + trimesh | 校验照片、提取可行走区域和规划路线 | 由 Next.js 调用，无需监听端口 |

`POST /api/generate` 接收 multipart 表单，在任务创建后返回 HTTP 202 和任务 ID。
前端轮询 `GET /api/generate/jobs/<id>`，取消时调用同一路径的 DELETE。
状态通过文件在不同路由间共享。启动任务的 Next.js 进程需要持续运行到任务结束。

---

## 3. 两条照片生成管线

表单按顺序重复提交 `file` 字段。本地 SHARP 为默认值，云端任务必须显式指定
`provider=atlas` 并提供 `atlasApiKey`。旧的 `marbleApiKey` 请求会被拒绝。
已有 Marble 世界可以直接打开，保留原始坐标配置。

```mermaid
graph TD
    A["单图"] --> B["本地 SHARP"]
    C["1–8 张照片和可选提示词"] --> D["Atlas 相机和深度估计"]
    D --> E{"单图或有提示词"}
    E -->|是| F["生成 7 个补充视角"]
    E -->|否| G["重建 SPZ 和 GLB"]
    F --> G
    G --> H["本地标定和 A* 路线检查"]
    H -->|通过| I["发布到场景目录"]
    B --> I
```

### 3.1 本地管线（Apple SHARP）

```
源图 → SHARP 单视角重建 → 高斯点云 PLY
                          ↓
                   降采样出 3 档 LOD
                          ↓
              体素化 + Marching Cubes → 碰撞网格 GLB
                          ↓
                     写 scene.json
```

- **耗时**：16–43 秒（模型预热后更快）
- **产物**：`0-world-full_res.ply` 约 63 MB / 118 万高斯，外加 500k、150k、100k 三档
- **成本**：仅电费
- **本质限制**：单视角重建**只有相机看得见的表面存在几何**。实测从出生点向 24 个方向扫描身体高度，**8 个方向完全没有阻挡**，且全部集中在相机背后——因为照片拍不到拍摄者身后。

碰撞网格由后端 `/api/splat-to-collider` 从点云导出：按 0.05 m 体素统计占据、Marching Cubes 抽取表面、简化到约 6 万面，同时检测地面高度。SHARP 只产出高斯，没有这一步的话角色只能站在一块无限大的平面上。

### 3.2 云端管线（World Labs Atlas）

[生成协调器](../src/app/api/generate/route.ts)负责保存原始照片、启动 CPU 检查、调用
[Atlas 客户端](../src/app/api/generate/atlas.ts)并发布世界。这里使用
[World Labs 的任务接口](https://docs.atlas.worldlabs.ai/task-overview)，各任务用资产 ID 串联。

1. 先用 Pillow 解码全部照片，确认实际格式，以首图宽高比选择统一的相机分辨率。
2. 按顺序上传素材，调用 `images2PosedRGBD` 获得相机、深度和可选的遮罩。
3. 单图或填写了描述时，用首图与场景中心的相对位置构造七个新相机。
   `atlasGenerate` 接收全部实拍视角、目标相机和可选提示词，返回新视角及深度。
   多图无描述时跳过这一步。`0-world-cameras.json` 用 `captured` 和 `generated` 标记来源。
4. 将所有视角交给 `posedImages2Splats`，保存所选质量的 SPZ。将同一资产交给
   `splats2Mesh`，请求无纹理 GLB 以生成碰撞网格。
5. [导航程序](../backend/tools/atlas_navigation.py)依据用户提供的镜头离地高度校准尺度。
   至少两个不同实拍机位且占总数三分之二以上给出一致估计时，使用中位数。否则先检查首图下方的
   局部地面，再考虑房间主要地面。[碰撞处理](../backend/tools/atlas_obstacles.py)合并重合顶点，
   移除重合面和退化面，并将离地 0.12 至 1.6 米内的三角面裁剪后投影到地图。
   10 厘米和 5 厘米栅格分别检测地面支撑与净空，对障碍和未知区域预留 25 厘米半径。
   每张候选地图独立选择起点并用 A* 规划到远端，再按起点连通面积、机位覆盖与起点偏移选图。
   超过 400 万格的候选会被跳过。选定的分辨率会写入地图 YAML 和可行走区域的 JSON。
6. 至少有 1 平方米可通行的连通区域，且起终点间距至少 1 米，才能通过发布检查。
   `scene.json` 记录起点和朝向。小地图使用浏览器的 `(x, z)`，导出地图使用 `(x, -z)`。
   `export/<slug>-navmap.json` 记录尺度、路线和 `simulatorVerified: false`。

### 3.3 选择输入

| | 本地 SHARP | 云端 Atlas |
| :--- | :--- | :--- |
| 输入 | 单图 | 1–8 张照片，可选提示词 |
| 推理 | 本地 Python 后端 | 用户提供付费项目密钥，本地 CPU 处理几何 |
| 视野 | 原始相机看见的表面 | 查看多视角覆盖的空间，可补充未拍摄的视角 |
| 验收 | 尽量生成碰撞体和地图 | 发布前必须通过网格路径检查 |

导航检查针对重建出的几何。要复原真实的门口和过道，优先使用重叠实拍照片。
模型生成的通道仍需核实。实机或仿真验证见[导航验证说明](./NAVIGATION_VALIDATION.md)。

---

## 4. 一个「世界」的磁盘结构

每个世界是 `public/worlds/<slug>/` 下的一个自包含目录：

```
<slug>/
├── project.json              # 元信息：slug、显示名、创建时间、生成方式
├── scene.json                # 场景描述：物体摆放、光照、坐标参数  ← 最重要
├── source/
│   └── 0-source.png          # 多图依次编号，格式由文件内容确定
├── export/                   # Atlas 导出 <slug>-navmap.yaml、PNG 和 JSON 报告
└── output/
    ├── world/
    │   ├── 0-world.json      # 世界清单（WorldManifest）
    │   ├── 0-world-full_res.spz   # Atlas 生成选定的单档，其他流程可有多个档位
    │   ├── 0-world-500k.spz
    │   ├── 0-world-150k.spz
    │   ├── 0-world-100k.spz
    │   ├── 0-world-cameras.json   # Atlas 相机位姿及来源
    │   ├── 0-world-walkable.*     # 小地图及可选路线
    │   ├── 0-world.glb       # 碰撞网格
    │   └── 0-world-pano.png  # 全景图（可选，用作环境贴图）
    └── sfx/
        └── 0-ambience.mp3    # 环境音
```

### 命名约定

扫描器（`src/utils/worldsScanner.ts`）按 **`<序号>-<名称>.<扩展名>`** 解析文件，序号支持同一世界的多个版本。`0-world-full_res` 中的 `full_res`/`500k`/`150k`/`100k` 是 LOD 档位关键字。

**不遵守命名约定的文件会被静默忽略**——这是排查「资产明明在磁盘上却加载不出来」时第一个该检查的地方。

### 命名中的历史残留

产品名为 **Image2World**，但以下标识符**刻意保留旧的 `imageworld` 拼写**，因为改名会破坏兼容：

| 标识符 | 改名的后果 |
| :--- | :--- |
| `imageworld-debug` / `imageworld-audio`（localStorage） | 所有本地设置被重置 |
| `IMAGEWORLD_BACKEND_URL` / `_SEGMENTER` / `_LOCAL_TOOLS` / `NEXT_PUBLIC_IMAGEWORLD_LOCAL_TOOLS` | 已有环境配置失效 |
| `imageworld:objectId` / `imageworld:physics`（USD 属性） | 已导出的 `.usda` 文件对不上 |

**用户可见的一切显示名称都是 Image2World**；上述是内部键与数据格式，不对外呈现。

### 暂存与发布

生成任务写入 `.artifacts/photo-staging/<slug>/`。生成完成后，`moveDirectory()` 优先改名发布，
遇到 Windows 文件占用时重试，再回退到复制。若 Atlas 已下载 SPZ 但后续检查失败，会保留未发布的目录供检查。
取消任务会清理临时文件。

---

## 5. 坐标系——最容易踩坑的地方

这是整个项目最需要小心的部分。重建模型输出的坐标**不是**渲染器直接可用的坐标，中间隔着三个参数。

### 三个参数

优先读取 `scene.json` 里的比例和地面偏移，其余参数从 `0-world.json` 的 `assets.splats.semantics_metadata` 获取。

| 参数 | 含义 | 典型值 |
| :--- | :--- | :--- |
| `metric_scale_factor` | 归一化坐标 → 米制的缩放系数 | SHARP 为 `1.0`，Atlas 由相机高度与地面估算 |
| `flip_y` | 是否需要翻转 Y/Z 轴 | Atlas 为 `false`，SHARP 和旧 Marble 通常为 `true` |
| `ground_plane_offset` | 把地板抬到 `y = 0` 所需的偏移 | 因世界而异 |

Atlas 使用 Y 轴向上的坐标。相机和地面中心的高度差乘以比例后应当等于输入的相机离地高度。
网格和高斯保留原始坐标，运行时应用一次缩放和地面偏移。

### 变换链

对于没有显式 `rotation_x` 的照片场景，令 `sign = flip_y ? -1 : 1`。

```
x_viewer =  msf · x_model
y_viewer = sign · msf · y_model + ground_plane_offset
z_viewer = sign · msf · z_model
```

对应到 three.js 的实现（`WorldCollider.tsx`），是 scale → rotate → translate 的标准顺序：

```tsx
scale    = [msf, msf, msf]
rotation = [rotationX ?? (flipY ? Math.PI : 0), 0, 0]   // 绕 X 轴 180°，同时翻转 Y 和 Z
position = [0, groundPlaneOffset, 0]
```

### 如何验证坐标系是否正确

一个可靠的经验方法：**找到点云/网格中面积最大的水平面（地板），代入变换后 `y` 应当约等于 0**。

Marble 的实测：地板位于 `y_model = +0.705`，代入 `1.4617 − 2.0975 × 0.705 = −0.017 ≈ 0` ✅

---

## 6. 前端渲染

### 6.1 渲染层

- **高斯溅射**：`@sparkjsdev/spark`，原生支持 `.ply` 与 `.spz`
- **场景图**：React Three Fiber（three.js 的 React 封装）
- **物理**：`@react-three/rapier`
- **后处理**：Bloom、色差、运动模糊、以及针对溅射定制的景深

景深部分对 Spark 的顶点着色器做了 patch，注入 `sharpRange` / `falloffRate` 两个自定义 uniform 来控制弥散圈曲线（`SplatRenderer.tsx`）。

### 6.2 碰撞与漫游

场景中有三层碰撞体：

1. **`GroundPlane`** — 200 × 200 m 的固定平面，外加 `y = −10` 处的兜底网。角色**不会掉出世界**。
2. **`WorldCollider`** — 从高斯点云导出的房间网格（墙、家具）。
3. **角色本身** — `CapsuleCollider` + `RigidBody`。

### 6.3 两种控制器

| 模式 | 实现 | 物理 | 用途 |
| :--- | :--- | :--- | :--- |
| **FPS**（默认） | `CharacterController` | ✅ 重力、碰撞、`Space` 跳跃 | 漫游 |
| **Fly** | `FlyController` | ❌ 直接移动相机 | 编辑器 / 俯瞰查看 |

> 编辑模式**强制** Fly——摆放物体时需要自由移动，不该被墙拦住。
>
> 曾经默认是 Fly，导致「一进场景就以为不能走路」。默认值本身就是产品表达。

---

## 7. 关键设计决策

这一节记录**为什么这样做**，以及走过的弯路——避免日后重复。

### 7.1 放弃前景物体实例

早期管线试图把家具变成可交互道具：SAM 分割 → LaMa 擦除 → TripoSR 逐个重建为 GLB → AudioLDM 配碰撞音效。**已全部从生成管线移除**。

- **TripoSR 从单张裁剪图猜测的几何与实物差距过大**，只有顶点色、没有 UV 贴图
- **SAM 自动分割选中的「面积最大的 5 个区域」是墙面、地板和门窗**，不是道具。实测有个「物体」高 2.48 m,而房间层高才 2.6 m——那是一扇门
- **代价极高**：TripoSR 与 AudioLDM 占据了生成时间的绝大部分

移除后端到端耗时从数分钟降到数十秒。**后端端点予以保留**（均为惰性加载，不调用就不占显存），日后若重拾此方向可直接复用。

### 7.2 不要为了「站在屋里」牺牲画质

单视角重建在**原始拍摄位置画质最好**——那个位置本质上就是照片本身。一旦离开，被遮挡区域没有数据，高斯被拉成条纹状涂抹。

曾经尝试把出生点移进房间 1.5 m，理由是「站在几何外面是 bug」。抽象地看没错，实际观感更差。把两个世界的出生点调成一致后对比，画质差异**完全消失**——所谓「更好看的那个」只是把你留在了门外。

因此本地管线**不写 `spawnPoint`**，从原始拍摄视角附近开始。Atlas 使用经过路线检查的起点。

### 7.3 两个验证过行不通的方案

**过滤高斯消不掉条纹。** 曾假设条纹来自「又大又细长」的高斯，删除同时满足「最长轴 > 5 cm 且各向异性 > 4」的 3.66%——**画面几乎无变化**，反而在删除处新增黑点。

失败原因是假设本身错了：实测各向异性中位数仅 2.88，畸形高斯本就极少。真正成因是单视角**为每个像素只分配一个深度**，桌上的键盘被重建成贴合桌面、没有厚度的薄片。它们的侧面从未被拍摄到，**删除只会留下空洞**。唯一解法是补全遮挡区域。

**人工场景边界是打给下一步的补丁。** 曾实现不可见围栏防止走进虚空，几何验证也通过了，但随即回滚——世界模型生成 360° 场景后碰撞体自然闭合，围栏即成冗余脚手架。

### 7.4 Atlas 密钥与计费

浏览器只为当前任务把密钥发给 Next.js，服务端通过官方 SDK 鉴权。
签名下载请求不附带项目密钥，场景和任务文件不保存密钥或签名 URL。
旧版保存在浏览器里的 `imageworld:marble-api-key` 不再读取。原始照片和提示词会保存在场景目录。
[计费说明](https://docs.atlas.worldlabs.ai/billing)以 World Labs 当前公布的信息为准。

### 7.5 后端并发保护

所有推理端点都是 `async def`，但内部调用的 PyTorch 是**同步阻塞**的——一个任务会占死整个事件循环。实测健康检查从 0.24 s 恶化到 **9.04 s**，而前端健康检查超时是 3 秒，于是本地推理跑着的时候打开创建弹窗会误报「后端离线」。

解法是两件事必须一起做：

```python
HEAVY_JOB_LOCK = asyncio.Semaphore(1)

async def run_heavy(fn, *args, **kwargs):
    async with HEAVY_JOB_LOCK:
        return await asyncio.to_thread(fn, *args, **kwargs)
```

`to_thread` 让事件循环保持响应，信号量保证重任务严格串行。**只做前者会把「阻塞导致的意外串行」变成真并发抢显存；只做后者仍然阻塞。**

---

## 8. 已知限制

| 限制 | 说明 |
| :--- | :--- |
| **本地管线背后是虚空** | 单视角固有限制。走出重建区域不会掉落（有 200 m 地面），但四周没有几何 |
| **本地管线偏离原视角会糊** | 同一根因。已验证无法靠过滤点云解决 |
| **云端调用可能产生费用** | 默认 Draft。取消请求或本地检查失败仍可能产生费用 |
| **自动化验证范围** | SDK 测试使用模拟网络响应。实景重建质量还需用用户授权的付费任务评估 |
| **`PlacementEditor.tsx` 约 1900 行** | 尚未拆分 |

---

## 9. 本地运行

```bash
# 终端 1 —— 推理后端（仅本地管线需要）
conda activate image2world
python backend/server.py

# 终端 2 —— 前端
npm run dev -- --hostname 127.0.0.1
```

访问 `http://127.0.0.1:3000`。只用 Atlas 时跳过终端 1，按[多图与提示词](../USAGE.md#多图与提示词)准备 CPU 环境。

### 质量门禁

```bash
npm run check      # lint → typecheck → test → build
```

> ⚠️ **不要在 dev server 运行时执行 `npm run build`**。build 会覆盖 `.next/`，导致运行中的 dev server 报 `Cannot find module './vendor-chunks/....js'`——看起来像代码 bug，其实不是。此时停掉服务、`rm -rf .next`、重启即可。开发时只跑 `npm run lint && npx tsc --noEmit` 更安全。

### 本地开发工具

「打开世界文件夹」「打开终端」这类功能会在**运行服务端的机器上启动进程**。生产环境默认返回 404，需要时用 `IMAGEWORLD_LOCAL_TOOLS=true` 开路由、`NEXT_PUBLIC_IMAGEWORLD_LOCAL_TOOLS=true` 显示按钮，两个都要设。拆成两个是因为 Next 会在构建期把 `NEXT_PUBLIC_*` 内联进服务端 bundle，单一前缀变量可能被烤成常量、运行时再也关不掉。
