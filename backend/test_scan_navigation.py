import json

import numpy as np
from PIL import Image
import pytest

from backend.tools.scan_navigation import (
    BLOCKED, EDGE, FREE, UNKNOWN, Registration, Scan, compare_world, fit_floor,
    metrics, observe, overlay, register,
)


def test_alignment_is_metric_and_does_not_fit_predicted_scale_by_default():
    xy = np.array([[0, 0], [1, 0], [0, 2], [1, 2]])
    reference = xy @ np.array([[0, -1], [1, 0]]) * 1.2 + [4, -2]
    rigid = register(xy, reference)
    assert np.linalg.det(rigid.matrix) == pytest.approx(1)
    assert not np.allclose(reference, rigid.apply(xy))
    assert np.allclose(register(xy, reference, allow_scale=True).apply(xy), reference)
    with pytest.raises(ValueError, match="baseline"):
        register(np.zeros_like(xy), reference)


def test_floor_fit_rejects_offset_shelf_and_tracks_scan_drift():
    x, y = np.meshgrid(np.arange(20) / 5, np.arange(20) / 5)
    pts = np.column_stack((x.ravel(), y.ravel(), (.02*x - .03*y - 1.7).ravel()))
    shelf = pts[::4] + [0, 0, .24]
    assert np.allclose(fit_floor(np.vstack([shelf, pts]), -1.65), [.02, -.03, -1.7])
    with pytest.raises(ValueError):
        fit_floor(pts, 2.)


def test_observation_separates_overhead_furniture_and_unobserved_cells():
    x, y = np.meshgrid(np.arange(36) * .05 + .025, np.arange(36) * .05 + .025)
    ground = np.column_stack((x.ravel(), y.ravel(), np.zeros(x.size)))
    ground = ground[(ground[:, 0] > .55) | (ground[:, 1] > .55)]
    pts = np.vstack([ground, [.925, .925, .24], [1.325, 1.325, 1.8]])
    scan = observe(pts, [0, 0, 0])
    state = scan.classify()
    assert state[5, 5] == UNKNOWN
    assert state[11, 5] == EDGE
    assert state[18, 18] == state[18, 23] == BLOCKED
    assert state[18, 24] == state[26, 26] == FREE
    assert state[0, 31] == EDGE


@pytest.mark.parametrize("samples", [1, 2, 4])
def test_overlay_preserves_outside_predictions_flips_viewer_z_and_rotates(samples):
    ref = np.zeros((2, 3), np.uint8)
    ref[0, 0], ref[1, 2] = FREE, BLOCKED
    scan = Scan(np.array([-1., 2.]), .1, ref, ref)
    mask = np.array([[False, True, True], [True, False, False]], bool)
    tr = Registration(np.array([[0., 1.], [-1., 0.]]), np.array([-1., 2.]))
    a, b, _, pitch = overlay(scan, ref, mask, [0, 0], .1, tr, samples=samples)
    result = metrics(a, b, pitch)
    assert result["predicted_m2"] == pytest.approx(.03)
    assert result["matched_m2"] == 0
    assert result["unobserved_m2"] == pytest.approx(.03)
    assert result["missed_m2"] == pytest.approx(.01)


def test_area_partition_and_missing_denominators():
    ref = np.array([[FREE, FREE, FREE, BLOCKED, UNKNOWN, EDGE]], dtype=np.uint8)
    mask = np.array([[True, True, False, True, True, True]])
    result = metrics(ref, mask, .1)
    assert result["recall"] == pytest.approx(2/3)
    assert result["verified_share"] == pytest.approx(2/5)
    assert result["iou"] == pytest.approx(2/6)
    assert result["obstacle_m2"] == pytest.approx(.01)
    assert metrics(ref, mask, .1, np.zeros_like(mask))["recall"] is None
    assert metrics(ref, ~mask & mask, .1)["verified_share"] is None


def test_world_round_trip_with_different_resolutions_and_synthetic_view(tmp_path):
    out = tmp_path / "output" / "world"
    out.mkdir(parents=True)
    mask = np.full((4, 6), 255, dtype=np.uint8)
    Image.fromarray(mask).save(out / "0-world-walkable.png")
    meta = dict(cell_size=.1, metric_scale_factor=2., rows=4, cols=6, origin=[.5, -1.])
    (out / "0-world-walkable.json").write_text(json.dumps(meta))
    def pose(p, source="captured"):
        return dict(source=source, camera=dict(extrinsics=dict(position=p)))
    cameras = [pose([0, 0, 0]), pose([3, 0, 5], "generated"), pose([1, 0, 0]), pose([0, 0, -1])]
    (out / "0-world-cameras.json").write_text(json.dumps(dict(cameras=cameras)))
    hits = np.ones((32, 32), dtype=int)
    scan = Scan(np.zeros(2), .05, hits, hits * 0)
    scores, _, _ = compare_world(tmp_path, scan, [[0, 0], [2, 0], [0, 2]])
    assert scores["camera_rms_m"] < 1e-8
    assert scores["matched_m2"] == pytest.approx(.24)
    assert scores["verified_share"] == 1
