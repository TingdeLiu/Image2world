"""Audit one or more planned Atlas paths without changing the saved world."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

from .route_confidence import RouteEvaluator, captured_views


def load_evaluator(root: Path):
    out = root / "output" / "world"
    root = root.resolve()
    base = root.name + "-navmap"
    meta = json.loads((out / "0-world-walkable.json").read_text(encoding="utf-8"))
    report = json.loads((root / "export" / (base + ".json")).read_text(encoding="utf-8"))
    cameras = json.loads((out / "0-world-cameras.json").read_text(encoding="utf-8"))["cameras"]
    with Image.open(root / "export" / (base + ".png")) as image:
        raster = np.asarray(image.convert("L"))
    if raster.shape != (meta["rows"], meta["cols"]):
        raise ValueError("Navigation raster does not match the saved world")
    scale = report["metricScaleFactor"]
    cell = meta["cell_size"]
    if scale != meta["metric_scale_factor"] or report.get("cellSize", cell) != cell:
        raise ValueError("Rebuild the map at the current scale")
    views = captured_views(root, cameras, scale, report["groundPlaneOffset"])
    evaluator = RouteEvaluator(raster == 254, raster == 0, meta, views,
                               report.get("calibration", {}), report["radius"])
    return evaluator, meta


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("world", type=Path)
    cli.add_argument("--routes", type=Path, help='JSON object mapping route names to [[x,z], ...] in viewer metres')
    args = cli.parse_args()
    evaluator, meta = load_evaluator(args.world)
    routes = (json.loads(args.routes.read_text(encoding="utf-8")) if args.routes
              else {"initial": meta["route_xz"]})
    if not isinstance(routes, dict) or not routes:
        cli.error("--routes must contain a nonempty object of named paths")
    output = {key: evaluator.assess(path) for key, path in routes.items()}
    print(json.dumps(output, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
