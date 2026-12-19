"""Preflight evidence for a planned path in an Atlas photo reconstruction.

This is a screening heuristic. Its bands are not probabilities. Only captured
photos supply observations. All geometry is in the generated viewer frame.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage
from scipy.spatial.transform import Rotation


@dataclass
class View:
    center: np.ndarray
    world_to_camera: Rotation
    lens: np.ndarray
    exposure: np.ndarray


def captured_views(root: Path, cameras: list[dict], scale: float, offset: float) -> list[View]:
    """Pair original images with calibrated poses. Omit missing or duplicate views."""
    photos = {p.stem: p for p in (root / "source").glob("*-source.*")}
    views = []
    for i, record in enumerate(cameras):
        if record.get("source") != "captured":
            continue
        index = record.get("sourceIndex", i)
        photo = photos.get(f"{index}-source")
        if photo is None:
            continue
        try:
            camera = record["camera"]
            intr = camera["intrinsics"]
            ext = camera["extrinsics"]
            center = np.asarray(ext["position"], dtype=float) * scale + [0, offset, 0]
            if center.shape != (3,) or not np.isfinite(center).all():
                continue
            if any(np.linalg.norm(center - v.center) < .10 for v in views):
                continue
            lens = np.array([intr[k] for k in ("fx", "fy", "cx", "cy", "width", "height")], float)
            if not np.isfinite(lens).all() or np.any(lens[[0, 1, 4, 5]] <= 0):
                continue
            quat = np.asarray(ext["quaternion"], dtype=float)
            if quat.shape != (4,) or not np.isfinite(quat).all():
                continue
            inverse = Rotation.from_quat(quat).inv()
            if ext["coordinateSystem"] == "rub":
                inverse = Rotation.from_quat([1., 0., 0., 0.]) * inverse
            elif ext["coordinateSystem"] != "rdf":
                continue
            with Image.open(photo) as image:
                gray = ImageOps.exif_transpose(image).convert("L")
                gray.thumbnail((320, 320))
                exposure = np.asarray(gray)
        except (OSError, KeyError, TypeError, ValueError):
            continue
        views.append(View(center, inverse, lens, exposure))
    return views


def _coverage(points, views, blocked, origin, cell):
    """Project floor samples into real frames, rejecting clipped and occluded pixels.

    A top-down obstacle can hide a floor patch. This conservative line test
    does not assume the estimated depth of an occluded background.
    """
    votes = np.zeros(len(points), dtype=int)
    xyz = np.column_stack((points[:, 0], np.zeros(len(points)), points[:, 1]))
    for view in views:
        xyz_cam = view.world_to_camera.apply(xyz - view.center)
        fx, fy, cx, cy, width, height = view.lens
        distance = xyz_cam[:, 2]
        uv = (xyz_cam[:, :2] / np.maximum(distance[:, None], .01) * [fx, fy] + [cx, cy]) / [width, height]
        center = view.center[[0, 2]]
        candidate = np.flatnonzero((distance > .1) & (distance < 6)
                                   & ((uv >= .02) & (uv < .98)).all(axis=1))
        if not len(candidate):
            continue
        col, row = (uv[candidate] * view.exposure.shape[::-1]).astype(int).T
        luminance = view.exposure[row, col]
        candidate = candidate[(luminance > 4) & (luminance < 251)]
        # Bound temporary allocations even for long paths and wide FOVs.
        for first in range(0, len(candidate), 512):
            idx = candidate[first:first + 512]
            delta = points[idx] - center
            steps = max(1, min(512, int(np.ceil(np.max(np.abs(delta)) / cell * 2))))
            t = np.linspace(0, 1, steps + 1)
            rays = center + delta[:, None, :] * t[None, :, None]
            cols, rows = np.floor((rays - origin) / cell).astype(int).transpose(2, 0, 1)
            inside = (rows >= 0) & (cols >= 0) & (rows < blocked.shape[0]) & (cols < blocked.shape[1])
            visible = inside.copy()
            visible[inside] &= ~blocked[rows[inside], cols[inside]]
            votes[idx] += visible.all(axis=1)
    return votes


def _spans(mask, arc, threshold):
    """Arc-length intervals. Retain isolated samples when the threshold is zero."""
    changes = np.diff(np.r_[False, mask, False].astype(int))
    starts = np.flatnonzero(changes == 1)
    ends = np.flatnonzero(changes == -1) - 1
    return [(float(arc[a]), float(arc[b])) for a, b in zip(starts, ends)
            if arc[b] - arc[a] >= threshold - 1e-8]


class RouteEvaluator:
    """Reuse a single obstacle distance transform and photo set across many routes."""

    def __init__(self, standable, blocked, meta, views, calibration, radius=.25):
        self.origin = np.asarray(meta["origin"], dtype=float)
        self.cell = float(meta["cell_size"])
        self.radius = radius
        self.views = views
        self.scale_consistent = calibration.get("method") == "captured-median"
        self.blocked = blocked
        # The input is the pre-inflation floor. Reserve the robot radius once.
        self.clearance = ndimage.distance_transform_edt(np.pad(standable, 1))[1:-1, 1:-1]
        self.clearance = (self.clearance - .5) * self.cell - radius
        # A shortest path often hugs a corner even in a wide room. Distinguish
        # that case from a passage with no alternative at 10 cm extra clearance.
        self.wide, _ = ndimage.label(self.clearance >= .10 - 1e-6)

    def _nearby_components(self, point, tolerance):
        """Only consider alternatives accessible locally on the original floor."""
        low = np.maximum(0, np.floor(point - tolerance / self.cell).astype(int))
        high = np.minimum(self.wide.shape, np.ceil(point + tolerance / self.cell).astype(int) + 1)
        if (high <= low).any():
            return set()
        window = tuple(slice(a, b) for a, b in zip(low, high))
        r, c = np.ogrid[low[0]:high[0], low[1]:high[1]]
        distance = np.hypot(r - point[0], c - point[1]) * self.cell
        valid = (self.clearance[window] >= -1e-6) & (distance <= tolerance)
        if not valid.any():
            return set()
        labels, _ = ndimage.label(valid)
        closest = np.argmin(np.where(valid, distance, np.inf))
        if distance.flat[closest] > self.cell:
            return set()
        local = self.wide[window][labels == labels.flat[closest]]
        return set(np.unique(local)) - {0}

    def assess(self, path):
        route = np.asarray(path, dtype=float)
        if route.ndim != 2 or route.shape[1] != 2 or len(route) < 2 or not np.isfinite(route).all():
            raise ValueError("Expected finite viewer XZ waypoints")
        dist = np.r_[0., np.cumsum(np.linalg.norm(np.diff(route, axis=0), axis=1))]
        if not 0 < dist[-1] <= 1000:
            raise ValueError("Expected a route between 0 and 1000 metres")
        arc = np.r_[np.arange(0., dist[-1], min(.05, self.cell / 2)), dist[-1]]
        points = np.column_stack([np.interp(arc, dist, axis) for axis in route.T])
        grid = ((points - self.origin) / self.cell - .5)[:, ::-1]
        margin = ndimage.map_coordinates(self.clearance, grid.T, order=1, cval=-self.radius)
        views = _coverage(points, self.views, self.blocked, self.origin, self.cell)

        # One diameter of sustained exposure is enough to flag a passage.
        # Keep isolated visibility gaps separate from physical clearance.
        diameter = 2 * self.radius
        issues = []
        def add(reason, intervals):
            for begin, end in intervals:
                issues.append({"reason": reason, "fromM": round(begin, 3), "toM": round(end, 3)})
        add("clearance", _spans(margin < -1e-6, arc, 0))
        outside = bool(issues)
        add("narrow", _spans(margin <= .10 + 1e-6, arc, diameter))
        add("weak-passage", _spans((views < 2) & (margin <= .15 + 1e-6), arc, diameter))
        wide = bool(self._nearby_components(grid[0], self.radius)
                    & self._nearby_components(grid[-1], diameter))
        # A tight exit near the start affects every downstream goal. Only
        # escalate when the floor is poorly observed and there is no detour.
        exit_gaps = [] if wide else _spans(
            (arc <= 4 * diameter) & (views < 2) & (margin <= .10 + 1e-6), arc, diameter)
        add("tight-exit", exit_gaps)
        # Separate distant extrapolation from the common blind patch at the
        # photographer's feet. Never count synthetic poses as observations.
        remote = views == 0
        for view in self.views:
            remote &= np.linalg.norm(points - view.center[[0, 2]], axis=1) > 4.
        distant = _spans(remote, arc, diameter) if self.views else []
        add("distant", distant)
        if not self.scale_consistent:
            add("scale", [(0., 0.)])
        if len(self.views) < 2:
            add("few-views", [(0., 0.)])
        priority = outside or exit_gaps or distant or not self.scale_consistent or len(self.views) < 2
        add("unseen", _spans(views == 0, arc, 1.5))
        if not (views >= 2).any():
            add("no-overlap", [(0., dist[-1])])
        for i, label in ((0, "start"), (-1, "goal")):
            if margin[i] < .05 and views[i] < 2:
                add(label, [(arc[i], arc[i])])
        issues.sort(key=lambda i: i["fromM"])
        reasons = list(dict.fromkeys(i["reason"] for i in issues))
        return {
            "version": 1, "widerPath": wide,
            "level": "review" if priority else "limited" if issues else "clear",
            "reasons": reasons, "views": len(self.views),
            "coverage": round(float(np.mean(views >= 2)), 4),
            "marginM": round(float(margin.min()), 3),
            "startMarginM": round(float(margin[0]), 3), "goalMarginM": round(float(margin[-1]), 3),
            "spans": issues[:32], "truncated": len(issues) > 32,
        }
