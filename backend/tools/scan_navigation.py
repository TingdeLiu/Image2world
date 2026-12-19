"""Compare an exported Atlas walkable mask with an independent, metric Z-up scan.

The reference uses only XYZ observations. Register in the horizontal plane
using paired input-camera centres, never by maximizing map overlap.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage

UNKNOWN, BLOCKED, EDGE, FREE = range(4)


@dataclass(frozen=True)
class Registration:
    """Row-vector map from viewer (x, -z) metres to reference (x, y)."""

    matrix: np.ndarray
    shift: np.ndarray

    def apply(self, xy):
        return np.asarray(xy) @ self.matrix + self.shift


def register(cameras, reference, *, allow_scale=False):
    """Fit a proper rotation and translation. Scale is diagnostic only."""
    a, b = np.asarray(cameras, float), np.asarray(reference, float)
    if a.shape != b.shape or a.ndim != 2 or a.shape[1] != 2 or len(a) < 3:
        raise ValueError("Provide at least three paired horizontal positions")
    if not (np.isfinite(a).all() and np.isfinite(b).all()):
        raise ValueError("Invalid camera positions")
    x, y = a - a.mean(0), b - b.mean(0)
    if min(np.linalg.norm(x), np.linalg.norm(y)) < 0.1:
        raise ValueError("Insufficient camera baseline")
    u, _, vt = np.linalg.svd(x.T @ y)
    matrix = u @ np.diag([1, np.sign(np.linalg.det(u @ vt))]) @ vt
    scale = np.sum((x @ matrix) * y) / np.sum(x * x)
    if scale <= 0:
        raise ValueError("Inconsistent camera orientation")
    if allow_scale:
        matrix *= scale
    return Registration(matrix, b.mean(0) - a.mean(0) @ matrix)


def fit_floor(xyz, seed_height):
    """Fit z = ax + by + c to the dominant near-horizontal band around a floor seed."""
    points = np.asarray(xyz)
    points = points[::max(1, len(points) // 250_000)]
    pts = points[np.abs(points[:, 2] - seed_height) < .32].astype(float)
    if len(pts) < 30 or not np.isfinite(pts).all():
        raise ValueError("Insufficient floor observations")
    # Cap the influence of dense returns on a single wall or piece of furniture.
    _, ids = np.unique(np.floor(pts / [.08, .08, .04]), axis=0, return_index=True)
    view = pts[ids]
    rng = np.random.default_rng(42)
    if len(view) > 16000:
        view = view[rng.choice(len(view), size=16000, replace=False)]
    design = np.column_stack((view[:, :2], np.ones(len(view))))
    best, count = None, 0
    for _ in range(256):
        idx = rng.choice(len(view), 3, replace=False)
        try:
            plane = np.linalg.solve(design[idx], view[idx, 2])
        except np.linalg.LinAlgError:
            continue
        if not np.isfinite(plane).all() or np.linalg.norm(plane[:2]) > .15:
            continue
        votes = np.count_nonzero(np.abs(design @ plane - view[:, 2]) <= .045)
        if votes > count:
            best, count = plane, votes
    if count < max(30, .1 * len(view)):
        raise ValueError("No supported floor plane near the specified height")
    for band in (.08, .055, .04):
        use = np.abs(design @ best - view[:, 2]) <= band
        best = np.linalg.lstsq(design[use], view[use, 2], rcond=None)[0]
    if np.linalg.norm(best[:2]) > .15:
        raise ValueError("Floor too steep for a single-storey comparison")
    return best


@dataclass(frozen=True)
class Scan:
    origin: np.ndarray
    cell: float
    floor_hits: np.ndarray
    body_hits: np.ndarray

    def classify(self, radius=.25, min_hits=1):
        """A missing floor return stays unknown, including at the map edge."""
        if radius <= 0 or min_hits < 1:
            raise ValueError("Invalid clearance or support threshold")
        ground = self.floor_hits > 0
        body = self.body_hits >= min_hits
        limit = radius + self.cell / 2
        support = ndimage.distance_transform_edt(np.pad(ground, 1))[1:-1, 1:-1]
        free = support * self.cell >= limit
        state = np.where(free, FREE, np.where(ground, EDGE, UNKNOWN)).astype(np.uint8)
        if body.any():
            close = ndimage.distance_transform_edt(~body) * self.cell < limit
            state[close] = BLOCKED
        return state


def observe(xyz, plane, *, cell=.05, height=1.6):
    """Accumulate raw scan returns in chunks, without triangulating across holes."""
    if cell <= 0 or height <= .12 or not len(xyz):
        raise ValueError("Invalid scan or dimensions")
    lo = np.floor(xyz[:, :2].min(0) / cell) * cell
    hi = xyz[:, :2].max(0)
    if not np.isfinite([lo, hi]).all() or np.max((hi - lo) / cell) > 4_000_000:
        raise ValueError("Invalid scan bounds")
    cols, rows = np.floor((hi - lo) / cell).astype(int) + 1
    if int(rows) * int(cols) > 4_000_000:
        raise ValueError("Crop the scan to a single room")
    ground = np.zeros(rows * cols, np.int64)
    body = np.zeros_like(ground)
    a, b, c = plane
    for offset in range(0, len(xyz), 500_000):
        x, y, z = np.asarray(xyz[offset:offset + 500_000], dtype=float).T
        h = z - (a * x + b * y + c)
        index = np.floor((y - lo[1]) / cell).astype(int) * cols + np.floor((x - lo[0]) / cell).astype(int)
        ground += np.bincount(index[np.abs(h) <= .08], minlength=ground.size)
        body += np.bincount(index[(h >= .12) & (h <= height)], minlength=body.size)
    return Scan(lo, cell, ground.reshape(rows, cols), body.reshape(rows, cols))


def overlay(scan, state, mask, origin_xz, cell, registration, *, samples=2):
    """Resample both maps on the union of their extents, including extrapolations.

    The PNG row increases with viewer z. Registration expects (x, -z).
    Use subcells of the reference grid to reduce rotation aliasing.
    """
    if state.shape != scan.floor_hits.shape or mask.ndim != 2 or cell <= 0 or samples < 1:
        raise ValueError("Invalid maps")
    width, height = mask.shape[::-1]
    corners = origin_xz + np.array([[0, 0], [width, 0], [0, height], [width, height]]) * cell
    corners = registration.apply(corners * [1, -1])
    rel = (corners - scan.origin) / scan.cell
    low = np.minimum(0, np.floor(rel.min(0))).astype(int)
    high = np.maximum(state.shape[::-1], np.ceil(rel.max(0))).astype(int)
    cols, rows = (high - low) * samples
    if int(rows) * int(cols) > 16_000_000:
        raise ValueError("Verify alignment and map dimensions")
    start = scan.origin + low * scan.cell
    pitch = scan.cell / samples
    reference = np.zeros((rows, cols), dtype=np.uint8)
    x0, y0 = -low * samples
    nr, nc = np.multiply(state.shape, samples)
    reference[y0:y0 + nr, x0:x0 + nc] = state.repeat(samples, 0).repeat(samples, 1)
    predicted = np.zeros_like(reference, dtype=bool)
    inv = np.linalg.inv(registration.matrix) * [1, -1]
    dx = start[0] - registration.shift[0] + (np.arange(cols) + .5) * pitch
    dy = start[1] - registration.shift[1] + (np.arange(rows) + .5) * pitch
    for row in range(0, rows, 128):
        yy = dy[row:row + 128, None]
        c = np.floor((dx * inv[0, 0] + yy * inv[1, 0] - origin_xz[0]) / cell).astype(int)
        r = np.floor((dx * inv[0, 1] + yy * inv[1, 1] - origin_xz[1]) / cell).astype(int)
        valid = (c >= 0) & (c < width) & (r >= 0) & (r < height)
        predicted[row:row + 128][valid] = mask[r[valid], c[valid]]
    return reference, predicted, start, pitch


def metrics(reference, predicted, pitch, region=None):
    """Count area by evidence. Do not silently drop unsupported predictions."""
    if reference.shape != predicted.shape or pitch <= 0 or predicted.dtype != bool:
        raise ValueError("Incompatible map geometry")
    truth = reference == FREE
    if region is not None:
        truth &= region
        predicted = predicted & region
    total = int(truth.sum())
    proposed = int(predicted.sum())
    unknown, blocked, edge, matched = map(int, np.bincount(reference[predicted], minlength=4))
    area = pitch ** 2

    def ratio(a, b):
        return a / b if b else None

    return dict(reference_m2=area * total, predicted_m2=area * proposed,
                matched_m2=area * matched, missed_m2=area * (total - matched),
                obstacle_m2=area * blocked, unobserved_m2=area * unknown, edge_m2=area * edge,
                recall=ratio(matched, total), verified_share=ratio(matched, proposed),
                obstacle_share=ratio(blocked, proposed),
                iou=ratio(matched, total + proposed - matched))

def load_world(world):
    """Load a published player mask, its metric frame and the real input cameras."""
    import json
    from pathlib import Path
    from PIL import Image

    out = Path(world) / "output" / "world"
    meta = json.loads((out / "0-world-walkable.json").read_text(encoding="utf-8"))
    data = json.loads((out / "0-world-cameras.json").read_text(encoding="utf-8"))
    with Image.open(out / "0-world-walkable.png") as image:
        mask = np.array(image.convert("L")) > 127
    if mask.shape != (meta["rows"], meta["cols"]):
        raise ValueError("Mask dimensions do not match world metadata")
    poses = [p["camera"]["extrinsics"]["position"] for p in data["cameras"] if p["source"] == "captured"]
    if len(poses) < 3:
        raise ValueError("At least three captured poses are required")
    xy = np.array(poses)[:, [0, 2]] * [1, -1] * meta["metric_scale_factor"]
    return mask, meta, xy


def compare_world(world, scan, reference_xy, *, allow_scale=False, samples=2):
    mask, meta, cameras = load_world(world)
    transform = register(cameras, reference_xy, allow_scale=allow_scale)
    errors = np.linalg.norm(transform.apply(cameras) - reference_xy, axis=1)
    layers = overlay(scan, scan.classify(), mask, meta["origin"], meta["cell_size"],
                     transform, samples=samples)
    truth, predicted, _, pitch = layers
    summary = metrics(truth, predicted, pitch)
    summary.update(camera_rms_m=float(np.sqrt(np.mean(errors ** 2))),
                   camera_max_m=float(errors.max()),
                   scale=float(np.linalg.norm(transform.matrix[0])))
    return summary, transform, layers


def main():
    import argparse
    import json
    from pathlib import Path

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("world", type=Path)
    cli.add_argument("reference", type=Path, help="Local NPZ with Z-up xyz and paired camera_xy in metres")
    cli.add_argument("--floor-z", type=float, required=True, help="Approximate floor height of the scanned storey")
    args = cli.parse_args()
    with np.load(args.reference, allow_pickle=False) as data:
        points = data["xyz"]
        cameras = data["camera_xy"]
    plane = fit_floor(points, args.floor_z)
    scan = observe(points, plane)
    report = {"plane": plane.tolist()}
    for key, rescale in (("metric", False), ("scale_diagnostic", True)):
        report[key] = compare_world(args.world, scan, cameras, allow_scale=rescale)[0]
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
