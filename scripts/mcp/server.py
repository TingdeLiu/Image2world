"""Expose local Image2World inspection and export workflows over MCP.

The server uses stdio and only operates on worlds inside this checkout. It does
not expose arbitrary file access, shell commands, generation keys, or editing.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

ROOT = Path(__file__).resolve().parents[2]
WORLDS = ROOT / "public" / "worlds"
SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

mcp = FastMCP("image2world")


def world_directory(slug: str) -> Path:
    if not SLUG_PATTERN.fullmatch(slug):
        raise ValueError("World slug must contain lowercase letters, digits, and hyphens.")
    directory = (WORLDS / slug).resolve()
    if directory.parent != WORLDS.resolve() or not directory.is_dir():
        raise ValueError(f"World not found: {slug}")
    return directory


def read_json(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    with path.open(encoding="utf-8") as source:
        value = json.load(source)
    return value if isinstance(value, dict) else None


@mcp.tool()
def list_worlds() -> list[dict[str, str]]:
    """List local worlds that have a scene.json."""
    worlds = []
    if not WORLDS.is_dir():
        return worlds
    for directory in sorted(WORLDS.iterdir()):
        project = read_json(directory / "project.json") if directory.is_dir() else None
        if (directory.is_dir() and (directory / "scene.json").is_file()):
            worlds.append({
                "slug": directory.name,
                "name": str((project or {}).get("name") or directory.name),
            })
    return worlds


@mcp.tool()
def inspect_world(slug: str) -> dict[str, Any]:
    """Read a world's project and scene metadata and list its asset files."""
    directory = world_directory(slug)
    project = read_json(directory / "project.json")
    scene = read_json(directory / "scene.json")
    manifest_path = directory / "output" / "world" / "0-world.json"
    manifest = read_json(manifest_path)
    assets = []
    output = directory / "output"
    if output.is_dir():
        assets = [
            str(path.relative_to(directory)).replace(os.sep, "/")
            for path in sorted(output.rglob("*"))
            if path.is_file()
        ]
    return {"slug": slug, "project": project, "scene": scene,
            "world_manifest": manifest, "assets": assets}


@mcp.tool()
def assess_navigation_quality(slug: str) -> dict[str, Any]:
    """Run existing checks against the world's exported navigation map.

    This checks files already on disk. It does not rebuild the map or launch
    Isaac Sim, ROS, or a robot.
    """
    world_directory(slug)
    pipeline = ROOT / "scripts" / "isaac-sim" / "pipeline.py"
    with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as report_file:
        report_path = Path(report_file.name)
    try:
        completed = subprocess.run(
            [sys.executable, str(pipeline), slug,
             "--skip", "export,map,nav2,drive", "--json", str(report_path)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=600,
            check=False,
        )
        report = json.loads(report_path.read_text(encoding="utf-8"))
        return {
            "exit_code": completed.returncode,
            "stages": report.get(slug, {}),
            "output": completed.stdout[-6000:],
            "errors": completed.stderr[-3000:],
        }
    finally:
        report_path.unlink(missing_ok=True)


@mcp.tool()
def export_for_blender(slug: str) -> dict[str, Any]:
    """Export the world as a Z-up USDZ with meshes and physics for Blender.

    Gaussian splats are omitted because Blender's USD importer does not support
    the OpenUSD Gaussian splat prim used by Image2World.
    """
    world_directory(slug)
    node = "node.exe" if os.name == "nt" else "node"
    completed = subprocess.run(
        [node, "--experimental-strip-types", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
         "scripts/usd-export/run.mts", slug, "--no-splat", "--up-axis", "z"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=900,
        check=False,
    )
    export_path = WORLDS / slug / "export" / f"{slug}.usdz"
    return {
        "exit_code": completed.returncode,
        "path": str(export_path) if export_path.is_file() else None,
        "output": completed.stdout[-6000:],
        "errors": completed.stderr[-3000:],
    }


if __name__ == "__main__":
    mcp.run(transport="stdio")
