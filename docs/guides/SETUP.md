# Choose a setup

[English](../../README.md) · [简体中文](../../README.zh-CN.md) · [Open the office](https://tingdeliu.github.io/Image2world/)

| Goal | Install | Verify |
| --- | --- | --- |
| Follow the example route | A current browser with WebGL 2. A recorded preview is available without 3D. | Drag to turn around. The dot on the map moves with the distance slider. |
| Explore freely and edit | Node.js 24 and npm | Run `npm ci`, `npm run doctor`, then `npm run demo`. Open [the office](http://127.0.0.1:3000/demo-office). |
| Generate with Atlas | Node plus Python 3.10+ and a project key | Activate the environment below, then run `npm run doctor -- atlas`. |
| Reconstruct video locally | Node plus the [GPU backend](../../backend/README.md), FFmpeg, COLMAP and Nerfstudio | In the video environment run `npm run doctor -- video`. Start the backend and follow the [video guide](VIDEO_RECONSTRUCTION.md). |

## Isolate Atlas dependencies

After `npm ci`, use one shell for the commands below. The virtual environment
lives outside the checkout. Use a fresh path if you already have one there.

**Windows PowerShell**

```powershell
python -m venv "$HOME/.venvs/image2world-atlas"
$env:IMAGEWORLD_NAV_PYTHON = "$HOME/.venvs/image2world-atlas/Scripts/python.exe"
& $env:IMAGEWORLD_NAV_PYTHON -m pip install -r backend/requirements-navigation.txt
npm run doctor -- atlas
npm run demo
```

**macOS or Linux**

```bash
python3 -m venv "$HOME/.venvs/image2world-atlas"
export IMAGEWORLD_NAV_PYTHON="$HOME/.venvs/image2world-atlas/bin/python"
"$IMAGEWORLD_NAV_PYTHON" -m pip install -r backend/requirements-navigation.txt
npm run doctor -- atlas
npm run demo
```

Follow [Atlas](ATLAS.md) to submit photos. Cloud generation sends the selected
files to World Labs and may incur charges. The doctor checks local tools only.
It never sends photos, tests account credit or measures GPU capacity.

## Troubleshooting

- If Node is missing after installation, restart your terminal and check `node -v`.
- If a Python import fails, install the requirements using the same interpreter
  you assigned to `IMAGEWORLD_NAV_PYTHON`. Set the variable again in new shells.
- If the live tour stutters, open the [light version](https://tingdeliu.github.io/Image2world/?light).
  It uses 100k splats (1.3 MB). The default scene and recorded tour use
  the same 1.92 million splat office (29.2 MB). Switch with the header link.

## Reproduce the static demo

From the repository root after `npm ci`, use a Python environment with NumPy and Pillow.

```bash
python scripts/pages/build.py
python -m http.server 8080 --bind 127.0.0.1 --directory out/office
```

Visit [localhost](http://127.0.0.1:8080/). The build uses the same planner as
[the map check](../../README.md#plan-a-route). It exports a fixed route with
25 cm clearance from known obstacles. An unknown cell has no extra buffer.
The camera follows this route for visualization only. Check a physical space
independently before using it with a robot.

Pages builds from a clean checkout and publishes only the selected office assets,
viewer dependencies and licenses. Keep personal files out of the output folder.
