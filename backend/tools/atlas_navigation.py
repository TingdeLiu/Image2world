"""Preflight local photos, then turn the Atlas Y-up mesh into a walkable world.

Run from the repository root with python -m backend.tools.atlas_navigation.
This worker requires only CPU geometry packages, no running inference service.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import sys
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

from .atlas_obstacles import body_footprints, clean_collider, rasterize_obstacles
from .route_confidence import RouteEvaluator, captured_views

from .build_collider import FLOOR_DETECT_NORMAL, classify_surfaces, labeled_collider_scene
from .build_walkable import rasterize_floor, walkable_grid, walkable_png

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts" / "isaac-sim"))
from navmap import plan  # noqa: E402

CELL = 0.1
RADIUS = 0.25
GRIDS = [(1280, 720), (960, 720), (528, 704), (720, 1280)]


def check_sources(root: Path) -> dict:
    ratios = []
    media_types = []
    formats = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
    for source in sorted((root / "source").glob("*-source.*")):
        with Image.open(source) as image:
            if (image.format not in formats or image.width * image.height > 40_000_000
                    or getattr(image, "is_animated", False)):
                raise ValueError("Invalid photo format or dimensions")
            w, h = image.size
            if image.getexif().get(274) in (5, 6, 7, 8):
                w, h = h, w
            image.load()
            media_types.append(formats[image.format])
            ratios.append(w / h)
    if not ratios:
        raise ValueError("Missing input photos")
    resolution = min(GRIDS, key=lambda grid: abs(math.log(grid[0] / grid[1] / ratios[0])))
    return {"resolution": resolution, "mediaTypes": media_types}


def floor_from_camera(mesh: trimesh.Trimesh, camera_y: float) -> float:
    # Fit the dominant horizontal band below the camera by surface area.
    # A triangulated plane can consist of only two faces.
    y = mesh.triangles_center[:, 1]
    use = (mesh.face_normals[:, 1] > FLOOR_DETECT_NORMAL) & (y < camera_y - 1e-4)
    if not use.any():
        raise ValueError("No visible floor below the first camera")
    heights, areas = y[use], mesh.area_faces[use]
    if not areas.sum() > 0:
        raise ValueError("Degenerate floor")
    histogram, edges = np.histogram(heights, bins=64, weights=areas)
    i = int(histogram.argmax())
    band = (heights >= edges[i]) & (heights <= edges[i + 1])
    return float(np.average(heights[band], weights=areas[band]))


def calibrate(mesh: trimesh.Trimesh, cameras: list[dict], camera_height: float):
    """Estimate metres per unit from actual captures of the same storey.

    Sample the floor below each camera instead of using triangle centroids.
    This gives a decimated two-triangle floor the same weight as a dense one.
    """
    if not cameras or cameras[0].get("source", "captured") != "captured":
        raise ValueError("Expected the first captured camera")
    poses = np.asarray([c["camera"]["extrinsics"]["position"] for i, c in enumerate(cameras)
                        if i == 0 or c.get("source") == "captured"], dtype=float)
    if poses.shape != (len(poses), 3) or not np.isfinite(poses).all():
        raise ValueError("Invalid camera positions")
    floor = floor_from_camera(mesh, poses[0, 1])
    initial = float(camera_height / (poses[0, 1] - floor))
    if not 0.01 <= initial <= 100:
        raise ValueError("Implausible camera-to-floor scale")

    # Refine the coarse histogram peak with an area-weighted median. A single
    # far-away triangle or a bin edge should not decide the ground offset.
    centers = mesh.triangles_center
    upward = mesh.face_normals[:, 1] > FLOOR_DETECT_NORMAL
    near = upward & (centers[:, 1] < poses[0, 1]) & (np.abs(centers[:, 1] - floor) * initial < 0.24)
    if not near.any():
        raise ValueError("No consistent floor band below camera")
    order = np.argsort(centers[near, 1])
    acc = np.cumsum(mesh.area_faces[near][order])
    floor = float(centers[near, 1][order[np.searchsorted(acc, acc[-1] / 2)]])
    baseline = float(poses[0, 1] - floor)
    if baseline <= 0 or not 0.01 <= camera_height / baseline <= 100:
        raise ValueError("Implausible floor estimate")
    used = [baseline]
    reference = "room-floor"
    consistent = 0
    independent = np.unique(poses, axis=0)
    if len(independent) > 1:
        # Keep the neighbourhood local even in large rooms. Ignore estimates
        # on furniture, too far from the reference floor, or with little support.
        triangles = mesh.triangles[upward & (np.abs(centers[:, 1] - floor) * initial < 0.30)]
        local = []
        side = 25
        coords = np.arange(side) - side // 2
        disk = coords[:, None] ** 2 + coords ** 2 <= (side / 2) ** 2
        pitch = CELL / initial
        xz = triangles[:, :, [0, 2]]
        lo, hi = xz.min(axis=1), xz.max(axis=1)
        for pos in independent:
            origin = pos[[0, 2]] - side * pitch / 2
            overlap = ((hi >= origin) & (lo <= origin + side * pitch)).all(axis=1)
            grid = rasterize_floor(triangles[overlap], origin, disk.shape, pitch)
            samples = grid[disk & (np.abs(grid - floor) * initial <= 0.30)]
            if len(samples) * CELL ** 2 < 0.5:
                continue
            height = float(pos[1] - np.median(samples))
            if abs(height / baseline - 1) <= 0.15:
                local.append(height)
                # The supplied measurement belongs to the first camera. If
                # capture heights vary, prefer the floor below that camera
                # over the room-wide datum, provided it is well observed.
                if np.array_equal(pos, poses[0]) and len(samples) >= disk.sum() / 2:
                    spread = np.ptp(np.percentile(samples, [10, 90])) * initial
                    if spread <= 0.15:
                        used = [height]
                        reference = "local-floor"
        if len(local) >= 2:
            median = np.median(local)
            consensus = [h for h in local if abs(h / median - 1) <= 0.10]
            consistent = len(consensus)
            # A median of the surviving views can be biased when the camera
            # moved up or down. Require agreement across the original set,
            # including cameras whose floor was not visible.
            if len(consensus) >= max(2, math.ceil(len(independent) * 2 / 3)):
                used = consensus
                reference = "multi-view"

    scale = float(camera_height / np.median(used))
    if not 0.01 <= scale <= 100:
        raise ValueError("Implausible camera-to-floor scale")
    return floor, scale, poses, {
        "method": "captured-median" if len(used) > 1 else "first-camera",
        "reference": reference, "consistentViews": consistent,
        "independentViews": len(independent), "capturedViews": len(poses), "viewsUsed": len(used),
        "heightSpreadM": round(float(np.ptp(used)) * scale, 4),
    }


def smooth_floor(mesh: trimesh.Trimesh) -> dict:
    """Denoise small vertical ripples along existing floor edges, in metres.

    Work on shared positions (even across GLB node seams). Never add triangles,
    change XZ, join disconnected edges or move walls and overhead surfaces.
    """
    vertices, inverse = np.unique(mesh.vertices, axis=0, return_inverse=True)
    inverse = inverse.ravel()
    faces = inverse[mesh.faces]
    original = vertices[:, 1]
    editable = (original >= -0.22) & (original <= 0.12)
    editable[faces[mesh.face_normals[:, 1] < 0.4]] = False
    # Do not average across a sharp step or a raised object.
    edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    a, b = edges.T
    valid = (np.abs(original[a] - original[b]) <= 0.16) & (np.maximum(original[a], original[b]) <= 0.12)
    a, b = a[valid], b[valid]
    src, dst = np.r_[a, b], np.r_[b, a]
    counts = np.bincount(src, minlength=len(vertices))
    update = editable & (counts > 0)
    y = original.copy()
    # A few damped passes diffuse spikes across neighbouring triangles.
    for _ in range(6):
        total = np.bincount(src, weights=y[dst], minlength=len(vertices))
        y[update] = 0.5 * (y[update] + total[update] / counts[update])
        y = original + np.clip(y - original, -0.08, 0.08)
    delta = np.abs(y - original)
    mesh.vertices[:, 1] = y[inverse]
    return {"verticesAdjusted": int((delta > 1e-5).sum()),
            "maxAdjustmentM": round(float(delta.max()), 5)}


def supported_floor(height: np.ndarray, *, cell_size: float = CELL) -> np.ndarray:
    """Follow gentle reconstruction drift below the datum, never fill holes.

    The auxiliary plane is level. Positive rises are still capped at 12 cm.
    For a depression, require both broad nearby floor evidence and a small
    residual to that local floor. Reject steps independently of the datum.
    """
    observed = np.isfinite(height) & (height >= -0.24) & (height <= 0.12)
    sigma = 0.6 / cell_size
    coverage = ndimage.gaussian_filter(observed.astype(float), sigma, mode="constant")
    total = ndimage.gaussian_filter(np.where(observed, height, 0), sigma, mode="constant")
    local = np.divide(total, coverage, out=np.zeros_like(total), where=coverage >= 0.5)
    valid = observed & (height >= np.minimum(local, 0) - 0.12)
    for surface, mask in ((height, valid), (height.T, valid.T)):
        # Reject steep cell-to-cell climbs even if face normals pass the
        # standability test. A slow capsule can snag on short steep ramps.
        step = np.abs(np.diff(surface, axis=0)) > cell_size * 0.6
        mask[:-1] &= ~step
        mask[1:] &= ~step
    return valid


def route_on_floor(open_cells: np.ndarray, origin: list[float], camera_xz: np.ndarray,
                   blocked: np.ndarray | None = None, *, largest: bool = False, cell_size: float = CELL):
    # Keep one connected region after reserving capsule clearance on all sides,
    # including boundaries with no observed floor. Never join gaps by closing.
    distance = ndimage.distance_transform_edt(np.pad(open_cells, 1))[1:-1, 1:-1]
    labels, count = ndimage.label(distance * cell_size >= RADIUS + cell_size / 2)
    if not count:
        raise ValueError("No room for a 25 cm radius capsule")
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    candidates = np.argwhere((sizes * cell_size ** 2 >= 1.0)[labels])
    if not len(candidates):
        raise ValueError("Less than 1 square metre connected after clearance")
    # Rank the nearest point of each room by usable area and displacement.
    # Moving one metre from the camera must buy four times as much floor.
    near = (camera_xz - origin)[::-1] / cell_size - 0.5
    gaps = np.linalg.norm(candidates - near, axis=1) * cell_size
    ids = labels[tuple(candidates.T)]
    closest = np.full(count + 1, np.inf)
    np.minimum.at(closest, ids, gaps)
    nearest = np.flatnonzero(gaps == closest[ids])
    _, first = np.unique(ids[nearest], return_index=True)
    nearest = nearest[first]
    scores = sizes[ids[nearest]] / (1 + gaps[nearest]) ** 2
    ranking = nearest[np.argsort(-scores, kind="stable")]

    # Prefer the camera's side of any detected wall. This test influences
    # spawn selection only. It never carves a path across a blocked cell.
    def visible(cell):
        if blocked is None or not ((near >= 0) & (near < open_cells.shape)).all():
            return True
        steps = int(np.ceil(np.max(np.abs(cell - near)) * 2))
        line = np.rint(np.linspace(near, cell, steps + 1)).astype(int)
        rows, cols = np.clip(line, 0, np.array(open_cells.shape) - 1).T
        return not blocked[rows, cols].any()

    if largest:
        # Explicit exploration mode for an offline copy. A disconnected
        # region is a different start, never a path from the camera.
        choice = nearest[np.argmax(sizes[ids[nearest]])]
    else:
        choice = next((i for i in ranking if visible(candidates[i])), ranking[0])
    start = tuple(candidates[choice])
    reachable = labels == labels[start]
    cells = np.argwhere(reachable)
    goal = tuple(cells[np.argmax(np.sum((cells - start) ** 2, axis=1))])
    if math.dist(start, goal) * cell_size < 1:
        # A camera right in the middle of a small room may need to start
        # off-centre to demonstrate a metre-long route.
        span = np.linalg.norm(cells - goal, axis=1) * cell_size
        possible = cells[span >= 1]
        if not len(possible):
            raise ValueError("No route spanning at least one metre")
        start = tuple(possible[np.argmin(np.sum((possible - near) ** 2, axis=1))])
    path = plan(reachable, start, goal)
    if not path:
        raise ValueError("No connected route")
    points = [(np.array(origin) + (np.array(cell[::-1]) + 0.5) * cell_size).tolist() for cell in path]
    return reachable, points


def navigation_grid(metric, floor_faces, footprints, cameras_xz, *, largest=False):
    """Compare complete grids. Never splice a coarse route through a fine mask."""
    best = None
    attempts = []
    span = metric.extents[[0, 2]]
    for cell in (CELL, CELL / 2):
        # Keep the original per-map CPU/memory guard for both resolutions.
        if np.prod(np.maximum(1, np.ceil(span / cell))) > 4_000_000:
            attempts.append({"cellSize": cell, "rejected": "grid too large"})
            continue
        standable, height, meta = walkable_grid(
            metric, floor_faces, flip_y=False, cell_size=cell, ground_plane_y=0.0,
        )
        blocked = rasterize_obstacles(footprints, meta["origin"], standable.shape, cell)
        standable &= supported_floor(height, cell_size=cell) & ~blocked
        try:
            reachable, points = route_on_floor(
                standable, meta["origin"], cameras_xz[0], blocked, largest=largest, cell_size=cell,
            )
        except ValueError as ex:
            attempts.append({"cellSize": cell, "rejected": str(ex)})
            continue

        # Cameras need not be passable (a phone can be held over a table).
        # Reward coverage softly using *only* input captures. Equal weight for
        # repeated poses, and the same metric distances at both resolutions.
        area = float(reachable.sum()) * cell ** 2
        centers = (np.argwhere(reachable)[:, ::-1] + 0.5) * cell + meta["origin"]
        gaps = cKDTree(centers).query(np.unique(cameras_xz, axis=0))[0]
        coverage = float(np.mean(1 / (1 + (gaps / (2 * RADIUS)) ** 2)))
        spawn_gap = math.dist(points[0], cameras_xz[0])
        score = area if largest else math.sqrt(area) * coverage / (1 + spawn_gap)
        attempts.append({"cellSize": cell, "walkableArea": round(area, 4),
                         "cameraCoverage": round(coverage, 4), "spawnDistanceM": round(spawn_gap, 4)})
        if best is None or score > best[0]:
            best = (score, standable, blocked, reachable, points, meta)
    if best is None:
        raise ValueError("No usable grid: " + ", ".join(item["rejected"] for item in attempts))
    return (*best[1:], attempts)


def prepare_navigation(root: Path, camera_height: float, *, largest: bool = False) -> dict:
    out = root / "output" / "world"
    raw = (out / "0-world.glb").read_bytes()
    # Do not let a GLB reference external buffers, textures or local paths.
    header_size = int.from_bytes(raw[12:16], "little")
    header = json.loads(raw[20:20 + header_size])
    if any("uri" in entry for key in ("buffers", "images") for entry in header.get(key, [])):
        raise ValueError("Expected self-contained geometry")
    mesh = trimesh.load(io.BytesIO(raw), file_type="glb", force="mesh", process=False)
    if not len(mesh.faces) or not np.isfinite(mesh.vertices).all():
        raise ValueError("Invalid mesh")
    mesh, cleanup = clean_collider(mesh)
    cameras = json.loads((out / "0-world-cameras.json").read_text(encoding="utf-8"))["cameras"]
    floor, scale, poses, calibration = calibrate(mesh, cameras, camera_height)
    first = poses[0]
    offset = -floor * scale
    metric = mesh.copy()
    metric.apply_scale(scale)
    metric.apply_translation([0, offset, 0])
    repair = smooth_floor(metric)
    mesh.vertices[:, 1] = (metric.vertices[:, 1] - offset) / scale
    groups = classify_surfaces(metric, floor_y=0, flip_y=False)
    # Elevated furniture is collision geometry, never a shortcut between rooms.
    floor_faces = groups.get("floor")
    if floor_faces is None:
        raise ValueError("Missing classified floor")
    footprints = body_footprints(metric)
    standable, blocked, reachable, points, meta, attempts = navigation_grid(
        metric, floor_faces, footprints, poses[:, [0, 2]] * scale, largest=largest,
    )
    cell = meta["cell_size"]
    distance = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
    views = captured_views(root, cameras, scale, offset)
    confidence = RouteEvaluator(standable, blocked, meta, views, calibration, RADIUS).assess(points)
    meta.update({
        "version": 1, "metric_scale_factor": scale,
        "standable_area": round(float(standable.sum()) * cell ** 2, 2),
        "walkable_area": round(float(reachable.sum()) * cell ** 2, 2),
        "route_xz": points,
        "route_confidence": confidence,
        "route_length_m": round(distance, 3),
    })
    # Keep GLB coordinates in the same frame as the SPZ. Both clients apply
    # scale and floor offset once, using scene.json.
    labeled_collider_scene(mesh, groups).export(file_obj=str(out / "0-world.glb"))
    (out / "0-world-walkable.png").write_bytes(walkable_png(reachable))
    (out / "0-world-walkable.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    # ROS map frame (x, -z). PNG row zero is at maximum map y, i.e. minimum
    # viewer z. Store the pre-inflation mask for planners with other radii.
    export = root / "export"
    export.mkdir(exist_ok=True)
    name = root.name + "-navmap"
    pixels = np.where(standable, 254, np.where(blocked, 0, 205)).astype(np.uint8)
    Image.fromarray(pixels).save(export / (name + ".png"))
    x, z = meta["origin"]
    (export / (name + ".yaml")).write_text(
        f"image: {name}.png\nresolution: {cell}\norigin: [{x}, {-z - meta['rows'] * cell}, 0.0]\n"
        "negate: 0\noccupied_thresh: 0.65\nfree_thresh: 0.196\n", encoding="utf-8",
    )
    summary = {
        "metricScaleFactor": scale, "groundPlaneOffset": offset, "spawnPoint": points[0],
        "spawnYaw": math.atan2(points[0][0] - points[-1][0], points[0][1] - points[-1][1]),
        "walkableArea": meta["walkable_area"], "routeLength": round(distance, 3),
        "radius": RADIUS, "cameraHeight": camera_height,
        "cellSize": cell, "grids": attempts, "colliderCleanup": cleanup,
        "routeConfidence": confidence,
        "calibration": calibration, "floorRepair": repair,
        "spawnPolicy": "largest" if largest else "camera",
        "spawnDistanceM": round(math.dist(points[0], first[[0, 2]] * scale), 3),
    }
    (export / (name + ".json")).write_text(json.dumps({
        **summary, "method": "atlas-mesh-cpu", "routeViewerXZ": points,
        "simulatorVerified": False,
    }, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--camera-height", type=float, default=1.6)
    args = parser.parse_args()
    result = check_sources(args.root) if args.check else prepare_navigation(args.root, args.camera_height)
    print(json.dumps(result, allow_nan=False))
