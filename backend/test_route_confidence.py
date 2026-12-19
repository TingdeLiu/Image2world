import json

import numpy as np
from PIL import Image
import pytest
from scipy.spatial.transform import Rotation

from backend.tools.assess_routes import load_evaluator
from backend.tools.route_confidence import RouteEvaluator, View, captured_views


def views(brightness=128):
    return [View(np.array([x, 1., 0.]), Rotation.identity(),
                 np.array([50, 50, 50, 50, 100, 100]), np.full((100, 100), brightness))
            for x in (-.25, .25)]


def evaluator(*, photos=None, floor=None, consistent=True):
    if floor is None:
        floor = np.ones((100, 81), dtype=bool)
    return RouteEvaluator(floor, ~floor, {"cell_size": .1, "origin": [-4.05, -.05]},
                          views() if photos is None else photos,
                          {"method": "captured-median" if consistent else "first-camera"})


def test_source_pairing_and_camera_conventions(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    def camera(x, q, coords="rdf"):
        return {"source": "captured", "camera": {
            "extrinsics": {"position": [x, 0, 0], "quaternion": q, "coordinateSystem": coords},
            "intrinsics": dict(fx=50, fy=50, cx=50, cy=50, width=100, height=100)}}
    cameras = [camera(0, [0, 0, 0, 1]), camera(.01, [0, 0, 0, 1]), camera(1, [1, 0, 0, 0], "rub"),
               camera(2, [[1, 0, 0, 0]]), {**camera(3, [0, 0, 0, 1]), "source": "generated"},
               camera(4, [0, 0, 0, 1])]
    for i in range(len(cameras) - 1):
        Image.new("L", (100, 100), 128).save(source / f"{i}-source.png")
    photos = captured_views(tmp_path, cameras, .5, 1.)
    assert len(photos) == 2
    assert np.allclose(photos[1].center, [.5, 1., 0.])
    score = evaluator(photos=photos).assess([[0, 2], [0, 3]])
    assert score["coverage"] == 1 and score["level"] == "clear"


@pytest.mark.parametrize("brightness", [0, 255])
def test_clipped_pixels_and_distant_floor(brightness):
    assess = evaluator(photos=views(brightness)).assess
    score = assess([[0, 2], [0, 3]])
    assert score["coverage"] == 0 and score["level"] == "limited"
    far = assess([[0, 2], [0, 7]])
    assert far["level"] == "review" and "distant" in far["reasons"]


def test_wall_occludes_photo_but_does_not_inflate_footprint_twice():
    floor = np.ones((100, 81), dtype=bool)
    floor[10, :] = False
    score = evaluator(floor=floor).assess([[0, 2], [0, 3]])
    assert score["coverage"] == 0 and "no-overlap" in score["reasons"]
    assert score["startMarginM"] == pytest.approx(.70)


def test_blocked_exit_versus_path_along_one_wall():
    floor = np.ones((100, 81), dtype=bool)
    floor[21:32, :38] = False
    assess = lambda: evaluator(floor=floor, photos=views(0)).assess([[0, 1], [0, 4]])
    edge = assess()
    assert edge["widerPath"] and edge["level"] == "limited"
    floor[21:32, 43:] = False
    gap = assess()
    assert not gap["widerPath"] and gap["level"] == "review"
    assert "tight-exit" in gap["reasons"]
    assert gap["marginM"] == pytest.approx(0.)
    floor[26, :] = False
    assert "clearance" in assess()["reasons"]


def test_missing_photos_and_unreliable_scale_remain_explicit():
    path = [[0, 2], [0, 2], [0, 3]]
    score = evaluator(photos=[], consistent=False).assess(path)
    assert score["level"] == "review"
    assert {"few-views", "scale"} <= set(score["reasons"])
    assert "clearance" in evaluator().assess([[0, 2], [0, 10.1]])["reasons"]


@pytest.mark.parametrize("path", [[], [[0, 1]], [[0, 0], [0, np.nan]], [[0, 1], [0, 1]]])
def test_reject_invalid_geometry(path):
    with pytest.raises(ValueError):
        evaluator().assess(path)


def test_export_scale_must_match_world(tmp_path):
    root = tmp_path / "sample.01"
    out = root / "output" / "world"
    out.mkdir(parents=True)
    (out / "0-world-walkable.json").write_text(json.dumps(dict(
        rows=10, cols=10, origin=[0, 0], cell_size=.1, metric_scale_factor=1)))
    (out / "0-world-cameras.json").write_text('{"cameras":[]}')
    export = root / "export"
    export.mkdir()
    Image.new("L", (10, 10), 254).save(export / "sample.01-navmap.png")
    (export / "sample.01-navmap.json").write_text('{"metricScaleFactor":2}')
    with pytest.raises(ValueError, match="Rebuild"):
        load_evaluator(root)
