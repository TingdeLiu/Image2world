import json

import numpy as np
from PIL import Image
import pytest
import trimesh

from backend.tools import atlas_navigation as atlas


def make_world(root, mesh):
    out = root / "output" / "world"
    out.mkdir(parents=True)
    (out / "0-world.glb").write_bytes(mesh.export(file_type="glb"))
    cameras = [{"camera": {"extrinsics": {"position": [-2, 1, 0]}}}]
    (out / "0-world-cameras.json").write_text(json.dumps({"cameras": cameras}))
    return out


def test_preflight_validates_every_image_and_picks_first_aspect(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    Image.new("RGB", (480, 640)).save(source / "0-source.jpg")
    Image.new("RGB", (640, 480)).save(source / "1-source.png", format="WEBP")
    assert atlas.check_sources(tmp_path) == {
        "resolution": (528, 704), "mediaTypes": ["image/jpeg", "image/webp"],
    }
    (source / "2-source.png").write_bytes(b"not an image")
    with pytest.raises(OSError):
        atlas.check_sources(tmp_path)


def test_calibrated_world_and_route(tmp_path):
    import navmap
    floor = trimesh.creation.box(extents=[12, 0.1, 8])
    floor.apply_translation([0, -2.25, 0])
    wall = trimesh.creation.box(extents=[0.06, 4, 8])
    wall.apply_translation([0, -0.2, 0])
    out = make_world(tmp_path, trimesh.util.concatenate([floor, wall]))
    result = atlas.prepare_navigation(tmp_path, 1.6)
    assert result["metricScaleFactor"] == pytest.approx(0.5)
    assert result["groundPlaneOffset"] == pytest.approx(1.1)
    assert result["spawnPoint"][0] < -0.25
    assert result["routeLength"] > 1
    assert result["walkableArea"] > 1
    assert "floor" in trimesh.load(out / "0-world.glb", force="scene").geometry
    report = json.loads(next((tmp_path / "export").glob("*.json")).read_text())
    assert report["simulatorVerified"] is False
    grid = navmap.load(str(next((tmp_path / "export").glob("*.yaml"))))
    metadata = json.loads((out / "0-world-walkable.json").read_text())
    assert grid.resolution == metadata["cell_size"] == result["cellSize"]
    assert {item["cellSize"] for item in result["grids"]} == {.05, .1}
    assert result["colliderCleanup"] == report["colliderCleanup"]
    mask = np.array(Image.open(out / "0-world-walkable.png"))
    for x, z in report["routeViewerXZ"]:
        assert x < -0.25
        row, col = grid.cell_of(x, -z)
        assert grid.grid[row, col] == navmap.FREE
        assert mask[-1 - row, col]


def test_no_clear_floor_no_publish(tmp_path):
    make_world(tmp_path, trimesh.creation.box(extents=[0.5, 0.05, 0.5]))
    with pytest.raises(ValueError):
        atlas.prepare_navigation(tmp_path, 1.6)
    assert not (tmp_path / "export").exists()


def test_no_external_glb_references(tmp_path):
    out = make_world(tmp_path, trimesh.creation.box())
    raw = json.dumps({"buffers": [{"uri": "external.bin"}]}).encode()
    (out / "0-world.glb").write_bytes(b"glTF" + bytes(8) + len(raw).to_bytes(4, "little") + b"JSON" + raw)
    with pytest.raises(ValueError, match="self-contained"):
        atlas.prepare_navigation(tmp_path, 1.6)


def test_prefer_viable_room_over_small_nearby_island():
    grid = np.zeros((64, 80), bool)
    grid[20:40, 5:25] = True
    grid[4:60, 26:76] = True
    # Unknown seam between two patches. A better start must not claim it as a route.
    mask, path = atlas.route_on_floor(grid, [0, 0], np.array([2.35, 3.05]))
    assert mask.sum() > 2000
    assert not mask[:, :26].any()
    assert path[0][0] >= 2.85


def test_captured_camera_consensus_excludes_synthetic_and_outlier(tmp_path):
    floor = trimesh.creation.box(extents=[16, 0.1, 8]).apply_translation([0, -0.05, 0])
    out = make_world(tmp_path, floor)
    positions = [(-5, 1.7), (-2, 1.6), (0, 1.6), (2, 1.6), (5, 2.6)]
    cameras = [
        {"source": "captured", "camera": {"extrinsics": {"position": [x, y, 0]}}}
        for x, y in positions
    ]
    cameras += [{"source": "generated", "camera": {"extrinsics": {"position": [0, 1.9, 0]}}}] * 7
    (out / "0-world-cameras.json").write_text(json.dumps({"cameras": cameras}))
    result = atlas.prepare_navigation(tmp_path, 1.6)
    assert result["metricScaleFactor"] == pytest.approx(1.0)
    assert result["calibration"]["viewsUsed"] == 4
    assert result["calibration"]["capturedViews"] == 5


def test_floor_denoise_keeps_unsupported_gap_and_wall_vertices(tmp_path):
    # Wavy carpet, with an actual break and a thin barrier.
    xs, zs = np.meshgrid(np.linspace(-4, 4, 81), np.linspace(-2, 2, 41))
    ys = np.zeros_like(xs)
    ys[2::4, 2::4] = -0.15
    ids = np.arange(xs.size).reshape(xs.shape)[:-1, :-1]
    ids = ids[np.abs(xs[:-1, :-1] + .05) > .3]
    faces = np.vstack([np.column_stack([ids, ids+81, ids+1]),
                       np.column_stack([ids+1, ids+81, ids+82])])
    floor = trimesh.Trimesh(np.column_stack([xs.ravel(), ys.ravel(), zs.ravel()]), faces)
    wall = trimesh.creation.box(extents=[.04, 2, 4]).apply_translation([-2, 1, 0])
    mesh = trimesh.util.concatenate([floor, wall])
    out = make_world(tmp_path, mesh)
    result = atlas.prepare_navigation(tmp_path, 1.0)
    restored = trimesh.load(out / "0-world.glb", force="mesh", process=False)
    assert len(restored.faces) == len(mesh.faces)
    assert restored.vertices[:, 1].min() > -.14
    assert np.allclose(restored.bounds[1], mesh.bounds[1])
    assert result["walkableArea"] > 2
    assert result["floorRepair"]["verticesAdjusted"] > 0
    pixels = np.array(Image.open(next((tmp_path / "export").glob("*.png"))))
    # The gap and wall are defined in metres, independent of grid resolution.
    x = -4 + (np.arange(pixels.shape[1]) + .5) * result["cellSize"]
    assert np.all(pixels[:, np.abs(x) < .20] == 205)
    assert (pixels[:, np.abs(x + 2) < .10] == 0).any(axis=1).all()


def test_camera_side_and_exploration_start_are_separate():
    grid = np.zeros((64, 80), bool)
    grid[20:40, 5:25] = True
    grid[4:60, 26:76] = True
    wall = np.zeros_like(grid)
    wall[:, 25] = True
    args = (grid, [0, 0], np.array([2.35, 3.05]), wall)
    near, _ = atlas.route_on_floor(*args)
    biggest, _ = atlas.route_on_floor(*args, largest=True)
    assert near.any() and not near[:, 25:].any()
    assert biggest.sum() > near.sum() and not biggest[:, :26].any()


def test_depressions_require_support_and_no_sharp_step():
    y = np.zeros((50, 50))
    y[:, :20] = -0.2
    y[10, 10] = np.nan
    y[30, 30] = -0.2
    y[40, 40] = 0.13
    mask = atlas.supported_floor(y)
    assert mask[15, 10] and mask[15, 30]
    assert not mask[10, 10] and not mask[30, 30] and not mask[40, 40]
    assert not mask[:, 19:21].any()


def test_auxiliary_plane_cannot_hide_low_headroom():
    floor = trimesh.creation.box(extents=[4, .1, 4]).apply_translation([0, -.2, 0])
    ceiling = trimesh.creation.box(extents=[4, .05, 4]).apply_translation([0, 1.55, 0])
    mesh = trimesh.util.concatenate([floor, ceiling])
    floor_ids = atlas.classify_surfaces(mesh, floor_y=0, flip_y=False)["floor"]
    args = dict(cell_size=.1, flip_y=False)
    raw, _, _ = atlas.walkable_grid(mesh, floor_ids, **args)
    guarded, _, _ = atlas.walkable_grid(mesh, floor_ids, ground_plane_y=0, **args)
    assert raw.sum() > 1500
    assert guarded.sum() < 50


def test_inconsistent_captures_fall_back_to_first():
    mesh = trimesh.creation.box(extents=[8, .1, 8]).apply_translation([0, -.05, 0])
    first = {"source": "captured", "camera": {"extrinsics": {"position": [0, 1.6, 0]}}}
    second = {"source": "captured", "camera": {"extrinsics": {"position": [2, .8, 0]}}}
    _, scale, _, info = atlas.calibrate(mesh, [first, first, second], 1.6)
    assert info["viewsUsed"] == 1 and scale == pytest.approx(1)


def test_offline_copy_preserves_source_and_binds_scale(tmp_path):
    from backend.tools.rebuild_atlas import rebuild
    src = tmp_path / "atlas-room"
    dest = tmp_path / "output"
    floor = trimesh.creation.box(extents=[12, .1, 8]).apply_translation([0, -2.25, 0])
    out = make_world(src, floor)
    original = (out / "0-world.glb").read_bytes()
    (out / "0-world-full_res.spz").write_bytes(b"unchanged")
    (src / "scene.json").write_text('{"instances":[]}')
    (src / "project.json").write_text('{}')
    (out / "0-world.json").write_text(json.dumps({
        "world_id": src.name, "atlas": {"navigation": {"cameraHeight": 1.6}},
        "assets": {"splats": {"semantics_metadata": {}}},
    }))
    result = rebuild(src, dest, largest=True)
    target = dest / src.name
    updated = target / "output" / "world"
    scene = json.loads((target / "scene.json").read_text())
    manifest = json.loads((updated / "0-world.json").read_text())
    assert result["spawnPolicy"] == "largest" and manifest["atlas"]["navigation"] == result
    assert scene["metricScaleFactor"] == pytest.approx(.5)
    assert scene["metricScaleFactor"] == manifest["assets"]["splats"]["semantics_metadata"]["metric_scale_factor"]
    assert scene["spawnPoint"] == result["spawnPoint"]
    assert (updated / "0-world-full_res.spz").read_bytes() == b"unchanged"
    assert (out / "0-world.glb").read_bytes() == original and not (src / "export").exists()
    with pytest.raises(FileExistsError):
        rebuild(src, dest)
    with pytest.raises(FileExistsError):
        rebuild(src, src / "nested")


def test_partial_height_consensus_does_not_override_first_camera():
    mesh = trimesh.creation.box(extents=[12, .1, 8]).apply_translation([0, -.05, 0])
    # Five similar heights and three substantially higher camera positions.
    cameras = [{"source": "captured", "camera": {"extrinsics": {"position": [i - 4, h, 0]}}}
               for i, h in enumerate([1.2, 1.14, 1.11, 1.12, 1.13, 1.55, 1.60, 1.63])]
    _, scale, _, info = atlas.calibrate(mesh, cameras, 1.2)
    assert scale == pytest.approx(1.0)
    assert info["method"] == "first-camera"
    assert info["independentViews"] == 8 and info["viewsUsed"] == 1
    assert info["reference"] == "local-floor" and info["consistentViews"] == 5


def test_varying_heights_use_well_observed_floor_under_first_pose():
    room = trimesh.creation.box(extents=[10, .1, 8]).apply_translation([5, -.05, 0])
    local = trimesh.creation.box(extents=[4, .1, 4]).apply_translation([-2, .03, 0])
    cameras = [{"source": "captured", "camera": {"extrinsics": {"position": [x, y, 0]}}}
               for x, y in [(-2, 1.68), (2, 2.5), (4, 2.6)]]
    floor, scale, _, info = atlas.calibrate(trimesh.util.concatenate([room, local]), cameras, 1.6)
    assert floor == pytest.approx(0)
    assert scale == pytest.approx(1.0)
    assert info["reference"] == "local-floor"
    cameras[0]["camera"]["extrinsics"]["position"][0] = -12
    _, scale, _, info = atlas.calibrate(trimesh.util.concatenate([room, local]), cameras, 1.6)
    assert info["reference"] == "room-floor"
    assert scale == pytest.approx(1.6 / 1.68)


@pytest.mark.parametrize("preferred", [.1, .05])
def test_grid_selection_keeps_one_connected_map_in_metres(monkeypatch, preferred):
    def candidate(*args, cell_size, **kwargs):
        size = round(4 / cell_size)
        clear = np.ones((size, size), dtype=bool)
        if cell_size != preferred:
            clear[:, size // 2] = False
        return clear, np.zeros_like(clear, dtype=float), {"origin": [0, 0], "cell_size": cell_size}

    monkeypatch.setattr(atlas, "walkable_grid", candidate)
    mesh = trimesh.creation.box(extents=[4, .1, 4])
    _, _, reachable, path, meta, attempts = atlas.navigation_grid(
        mesh, None, [], np.array([[1., 1.], [3., 3.]]))
    assert meta["cell_size"] == preferred
    assert len(attempts) == 2 and all("rejected" not in a for a in attempts)
    assert reachable.shape == (round(4 / preferred),) * 2
    assert all(.25 <= coord <= 3.75 for point in path for coord in point)


def test_skip_oversized_fine_grid_before_allocating(monkeypatch):
    def candidate(*args, cell_size, **kwargs):
        assert cell_size == .1
        return np.ones((30, 30), bool), np.zeros((30, 30)), {"origin": [0, 0], "cell_size": cell_size}

    monkeypatch.setattr(atlas, "walkable_grid", candidate)
    mesh = trimesh.creation.box(extents=[110, .1, 110])
    *_, meta, attempts = atlas.navigation_grid(mesh, None, [], np.array([[1., 1.]]))
    assert meta["cell_size"] == .1
    assert attempts[1] == {"cellSize": .05, "rejected": "grid too large"}


@pytest.mark.parametrize("cell", [.1, .05])
def test_thin_legs_and_shelves_between_height_slices_are_occupied(cell):
    from backend.tools.atlas_obstacles import body_footprints, rasterize_obstacles
    # Thin horizontal shelf and crossbar miss all four of the original slices.
    shelf = trimesh.creation.box(extents=[1.2, .005, 1.2]).apply_translation([1, .73, 1])
    crossbar = trimesh.creation.box(extents=[.01, .01, 1.2]).apply_translation([2.31, .29, 1])
    leg = trimesh.creation.box(extents=[.01, .7, .01]).apply_translation([3.21, .35, 1.01])
    top = trimesh.creation.box(extents=[4, .1, 2]).apply_translation([2, 2, 1])
    mesh = trimesh.util.concatenate([shelf, crossbar, leg, top])
    shape = (round(2 / cell), round(4 / cell))
    mask = rasterize_obstacles(body_footprints(mesh), [0, 0], shape, cell)
    assert mask[int(1 / cell), int(1 / cell)]
    assert mask[int(1 / cell), int(2.31 / cell)]
    assert mask[int(1.01 / cell), int(3.21 / cell)]
    assert not mask[:, int(1.9 / cell)].any()


def test_clip_overhang_before_projecting_it():
    from backend.tools.atlas_obstacles import body_footprints, rasterize_obstacles
    # The sloping edge extends beyond the body only above the head.
    mesh = trimesh.Trimesh([[0, .6, .5], [2, 2.6, .5], [0, .6, 1]], [[0, 1, 2]], process=False)
    mask = rasterize_obstacles(body_footprints(mesh), [0, 0], (20, 40), .05)
    assert mask[11, 10] and not mask[:, 23:].any()


def test_small_thin_object_survives_collider_cleanup():
    from backend.tools.atlas_obstacles import clean_collider
    leg = trimesh.creation.box(extents=[.008, .62, .008])
    original = trimesh.util.concatenate([leg, leg.copy()])
    repaired, info = clean_collider(original)
    assert len(repaired.faces) == len(leg.faces)
    assert info == {"weldedVertices": 8, "removedFaces": 12}
    assert np.allclose(repaired.bounds, leg.bounds)


@pytest.mark.parametrize("reverse", [True, False])
def test_two_sided_floor_keeps_upward_winding(reverse):
    from backend.tools.atlas_obstacles import clean_collider
    faces = [[0, 1, 2], [2, 1, 0]]
    mesh = trimesh.Trimesh([[0, 0, 0], [1, 0, 0], [0, 0, 1]],
                           faces[::-1] if reverse else faces, process=False)
    cleaned, info = clean_collider(mesh)
    assert info["removedFaces"] == 1
    assert cleaned.face_normals[0, 1] == pytest.approx(1.0)
    assert atlas.floor_from_camera(cleaned, 1.6) == pytest.approx(0.0)
