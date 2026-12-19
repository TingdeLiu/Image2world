"""Conservative collision footprints for Y-up Atlas interiors (metres)."""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw
import trimesh

from .build_walkable import CHARACTER_HEIGHT


def clean_collider(mesh: trimesh.Trimesh) -> tuple[trimesh.Trimesh, dict]:
    """Weld exact seams and remove coincident faces without thinning furniture.

    Preserve the upward winding of a two-sided floor for surface classification.
    A narrow, disconnected piece can be a chair leg, so avoid area cutoffs.
    """
    vertices, remap = np.unique(mesh.vertices, axis=0, return_inverse=True)
    faces = remap.ravel()[mesh.faces]
    preferred = np.argsort(mesh.face_normals[:, 1] < 0, kind="stable")
    _, indices = np.unique(np.sort(faces[preferred], axis=1), axis=0, return_index=True)
    first = preferred[indices]
    keep = np.sort(first[mesh.area_faces[first] > 0])
    if not len(keep):
        raise ValueError("Degenerate collision mesh")
    cleaned = trimesh.Trimesh(vertices=vertices, faces=faces[keep], process=False)
    cleaned.remove_unreferenced_vertices()
    return cleaned, {
        "weldedVertices": int(len(mesh.vertices) - len(vertices)),
        "removedFaces": int(len(faces) - len(keep)),
    }


def _clip(triangle, level, above):
    """Clip a convex polygon against one horizontal half-space."""
    result = []
    previous = triangle[-1]
    prev_in = previous[1] >= level if above else previous[1] <= level
    for point in triangle:
        inside = point[1] >= level if above else point[1] <= level
        if prev_in != inside:
            t = (level - previous[1]) / (point[1] - previous[1])
            result.append(previous + t * (point - previous))
        if inside:
            result.append(point)
        previous, prev_in = point, inside
    return np.asarray(result)


def body_footprints(mesh: trimesh.Trimesh) -> list[np.ndarray]:
    """Project the part of each face inside the body band, including edges.

    Horizontal shelves, low rails and diagonal struts can all lie between
    height slices. Clip before projection so the ends of tall, tilted faces
    do not block empty cells. The floor and headroom tests run separately.
    """
    bottom, top = 0.12, CHARACTER_HEIGHT
    triangles = mesh.triangles
    y = triangles[:, :, 1]
    lo, hi = y.min(axis=1), y.max(axis=1)
    whole = (lo >= bottom) & (hi <= top)
    polygons = list(triangles[whole][:, :, [0, 2]])
    for i in np.flatnonzero(~whole & (hi >= bottom) & (lo <= top)):
        poly = triangles[i]
        if lo[i] < bottom:
            poly = _clip(poly, bottom, True)
        if hi[i] > top:
            poly = _clip(poly, top, False)
        if len(poly):
            polygons.append(poly[:, [0, 2]])
    return polygons


def rasterize_obstacles(polygons, origin, shape, cell_size):
    """Cover sub-cell furniture and zero-width walls even on coarse grids."""
    image = Image.new("1", (shape[1], shape[0]))
    pen = ImageDraw.Draw(image)
    origin = np.asarray(origin)
    for polygon in polygons:
        points = ((polygon - origin) / cell_size).ravel().tolist()
        pen.polygon(points, fill=1)
    return np.asarray(image)
