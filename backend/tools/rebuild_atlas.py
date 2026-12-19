"""Rebuild one unedited Atlas scene into a fresh local directory, without the API.

python -m backend.tools.rebuild_atlas <world> <output-parent> [--largest]
"""
from __future__ import annotations

import argparse
import json
import shutil
import tempfile
from pathlib import Path

from .atlas_navigation import prepare_navigation


def rebuild(source: Path, destination: Path, *, largest: bool = False) -> dict:
    """Leave the source intact. Publish only a complete, self-consistent copy."""
    source = source.resolve()
    target = destination.resolve() / source.name
    if target.is_relative_to(source) or target.exists():
        raise FileExistsError("Choose a new output directory outside the source scene")
    original = source / "output" / "world"
    manifest = json.loads((original / "0-world.json").read_text(encoding="utf-8"))
    scene = json.loads((source / "scene.json").read_text(encoding="utf-8"))
    project = json.loads((source / "project.json").read_text(encoding="utf-8"))
    if "atlas" not in manifest or scene.get("instances") or manifest.get("world_id") != source.name:
        raise ValueError("Expected an unedited Atlas scene with its original directory name")
    height = manifest["atlas"]["navigation"]["cameraHeight"]
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        staged = Path(tmp) / source.name
        out = staged / "output" / "world"
        out.mkdir(parents=True)
        for name in ("0-world.glb", "0-world-cameras.json", "0-world-full_res.spz"):
            shutil.copyfile(original / name, out / name)
        for photo in (source / "source").glob("*-source.*"):
            if photo.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
                (staged / "source").mkdir(exist_ok=True)
                shutil.copyfile(photo, staged / "source" / photo.name)

        nav = prepare_navigation(staged, height, largest=largest)
        manifest["atlas"]["navigation"] = nav
        manifest["assets"]["splats"]["semantics_metadata"].update(
            metric_scale_factor=nav["metricScaleFactor"], ground_plane_offset=nav["groundPlaneOffset"],
        )
        for field in ("metricScaleFactor", "groundPlaneOffset", "spawnPoint", "spawnYaw"):
            scene[field] = nav[field]
        if project.get("notes", "").startswith("World Labs Atlas · "):
            atlas = manifest["atlas"]
            project["notes"] = (f"World Labs Atlas · {atlas['captured']} photos · "
                                f"{atlas['generated']} generated views · {nav['routeLength']:.2f} m test route")
        for path, obj in ((out / "0-world.json", manifest), (staged / "project.json", project),
                          (staged / "scene.json", scene)):
            path.write_text(json.dumps(obj, indent=2, allow_nan=False, ensure_ascii=False), encoding="utf-8")
        staged.rename(target)
    return nav


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path, help="Parent for the new copy")
    parser.add_argument("--largest", action="store_true", help="Start in the largest region, even far from the camera")
    args = parser.parse_args()
    print(json.dumps(rebuild(args.source, args.destination, largest=args.largest), allow_nan=False, indent=2))
