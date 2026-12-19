"""Run after npm run build with backend/requirements-navigation.txt installed.

Run the bundled upload, poll and cancel routes in a private working directory.
The real SDK uses a test-only transport. No credentials, uploads or GPU needed.
"""

import http.client
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from PIL import Image
import trimesh

ROOT = Path(__file__).resolve().parents[1]
KEY = "offline-test-key"
PROMPT = "明亮的工作室"


def wait_for(check, seconds=45):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if result := check():
            return result
        time.sleep(0.2)
    raise AssertionError(f"Timed out waiting for {check.__name__}")


def request(port, path, method="GET", body=None, expected=200):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    headers = {"x-imageworld-app": "1"}
    if body is not None:
        headers["Content-Type"] = "multipart/form-data; boundary=atlas-test"
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        data = response.read()
        assert response.status == expected, (path, response.status, data[:240])
        return json.loads(data) if path.startswith("/api/") else data
    finally:
        connection.close()


def submit(port, *, prompt="", invalid=False, expected=202):
    fields = {"name": "Offline test", "provider": "atlas", "atlasApiKey": KEY, "prompt": prompt}
    parts = [f'--atlas-test\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
             for k, v in fields.items()]
    for i, fmt in enumerate(["WEBP", "PNG"]):
        photo = io.BytesIO()
        Image.new("RGB", (320, 240), (i * 100, 120, 80)).save(photo, format=fmt)
        # One deliberately misleading suffix, like the bundled Demo Office source.
        parts.append(b'--atlas-test\r\nContent-Disposition: form-data; name="file"; filename="view.png"\r\n'
                     b'Content-Type: image/png\r\n\r\n')
        parts.append(b"invalid" if invalid and i else photo.getvalue())
        parts.append(b"\r\n")
    parts.append(b"--atlas-test--\r\n")
    return request(port, "/api/generate", "POST", b"".join(parts), expected)


def finish(port, **options):
    job_id = submit(port, **options)["job"]["id"]

    def terminal_job():
        job = request(port, f"/api/generate/jobs/{job_id}")["job"]
        return job if job["status"] != "running" else None

    return wait_for(terminal_job)


def verify(port, work):
    log = work / "requests.log"
    worlds = work / "public/worlds"
    staging = work / ".artifacts/photo-staging"
    assert finish(port, invalid=True)["errorCode"] == "atlas_preflight"
    assert not log.exists(), "Invalid photos reached the SDK"

    # Cancel an in-flight operation from a different Next route bundle.
    pause = work / "pause"
    pause.touch()
    job = submit(port)["job"]
    wait_for(lambda: log.exists() and "tasks:images2PosedRGBD" in log.read_text())
    assert submit(port, expected=409)["jobId"] == job["id"]
    canceled = request(port, "/api/generate/jobs/" + job["id"], "DELETE")
    assert canceled["job"]["status"] == "canceled"
    wait_for(lambda: "operations/paused:cancel" in log.read_text() and not any(staging.iterdir()))
    assert not any(worlds.iterdir())
    pause.unlink()

    # Too little clear floor must leave paid outputs private and recoverable.
    failed = finish(port)
    assert failed["errorCode"] == "atlas_navigation" and not any(worlds.iterdir()), failed
    assert len(list(staging.glob("*/output/world/0-world-full_res.spz"))) == 1
    assert "tasks:atlasGenerate" not in log.read_text()

    floor = trimesh.creation.box(extents=[6, 0.1, 6]).apply_translation([0, -1.65, 0])
    wall = trimesh.creation.box(extents=[0.1, 3, 4]).apply_translation([0, -0.1, 0])
    trimesh.util.concatenate([floor, wall]).export(work / "atlas-test-room.glb")
    job = finish(port, prompt=PROMPT)
    assert job["status"] == "complete", job
    slug = job["slug"]
    root = worlds / slug
    assert [p.name for p in sorted((root / "source").iterdir())] == ["0-source.webp", "1-source.png"]
    out = root / "output/world"
    atlas = json.loads((out / "0-world.json").read_text(encoding="utf-8"))["atlas"]
    assert (atlas["captured"], atlas["generated"], atlas["prompt"]) == (2, 7, PROMPT)
    nav = atlas["navigation"]
    assert nav["calibration"]["capturedViews"] == 2
    assert nav["calibration"]["viewsUsed"] == 1  # Fixture returns two identical captured poses.
    assert nav["calibration"]["independentViews"] == 1
    assert nav["calibration"]["reference"] == "room-floor"
    assert {grid["cellSize"] for grid in nav["grids"]} == {0.05, 0.1}
    assert nav["cellSize"] == json.loads((out / "0-world-walkable.json").read_text())["cell_size"]
    assert nav["floorRepair"]["maxAdjustmentM"] <= 0.08 and nav["spawnPolicy"] == "camera"
    scene = request(port, "/api/scene-project?slug=" + slug)
    assert scene["metricScaleFactor"] == nav["metricScaleFactor"]
    entry = next(world for world in request(port, "/api/worlds") if world["slug"] == slug)
    route = entry["world"]["assets"]["walkable"]["route"]
    confidence = route["confidence"]
    assert confidence == nav["routeConfidence"] and confidence["level"] == "review"
    assert confidence["views"] <= 1 and "few-views" in confidence["reasons"]
    assert route["points"][0] == scene["spawnPoint"] and route["length"] >= 1
    assert any(abs(z) > 2.2 for x, z in route["points"] if abs(x) < 0.1), "Route crossed the wall"
    for filename in ["0-world-full_res.spz", "0-world.glb", "0-world-walkable.png"]:
        assert request(port, f"/worlds/{slug}/output/world/{filename}") == (out / filename).read_bytes()
    for folder in [worlds, work / ".artifacts"]:
        for file in folder.rglob("*.json"):
            text = file.read_text(encoding="utf-8")
            assert KEY not in text and "storage.invalid" not in text, file
    subprocess.run([sys.executable, str(ROOT / "scripts/isaac-sim/check_navmap.py"),
                    str(root / "export" / f"{slug}-navmap.yaml"), "--robot-radius", "0.25"], check=True)
    print("Atlas offline checks passed: preflight, cancellation, recovery, publishing and routing.")


def run(work):
    shutil.copytree(ROOT / ".next", work / ".next", ignore=shutil.ignore_patterns("cache", "standalone"))
    for rel in ["backend/tools/atlas_navigation.py", "backend/tools/atlas_obstacles.py",
                "backend/tools/route_confidence.py",
                "backend/tools/build_collider.py",
                "backend/tools/build_walkable.py", "scripts/isaac-sim/navmap.py"]:
        (work / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / rel, work / rel)
    (work / "public/worlds").mkdir(parents=True)
    trimesh.creation.box(extents=[0.5, 0.1, 0.5]).apply_translation([0, -1.65, 0]).export(work / "atlas-test-room.glb")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("IMAGEWORLD_", "NEXT_PUBLIC_IMAGEWORLD_"))}
    env.update(IMAGEWORLD_NAV_PYTHON=sys.executable, NEXT_TELEMETRY_DISABLED="1")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    command = ["node", "--import", (ROOT / "scripts/fixtures/atlas-transport.mjs").as_uri(),
               str(ROOT / "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", str(port)]
    server = subprocess.Popen(command, cwd=work, env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        def ready():
            assert server.poll() is None, "Next.js exited during startup"
            try:
                request(port, "/api/generate/jobs")
                return True
            except ConnectionRefusedError:
                return False

        wait_for(ready)
        verify(port, work)
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    if not (ROOT / ".next/BUILD_ID").is_file():
        raise SystemExit("Run npm run build first.")
    (ROOT / ".artifacts").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="atlas-ci-", dir=ROOT / ".artifacts") as folder:
        run(Path(folder))
