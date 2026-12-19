# Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `IMAGEWORLD_NAV_PYTHON` | USD export venv, then `python` | Python executable for Atlas input and navigation checks |
| `IMAGEWORLD_BACKEND_URL` | `http://localhost:8000` | FastAPI address for Next.js server requests |
| `NEXT_PUBLIC_IMAGEWORLD_BACKEND_URL` | `http://localhost:8000` | FastAPI address for direct browser requests, including video jobs |
| `IMAGEWORLD_AUTH_SECRET` | unset | HMAC key for session cookies. Set **with** the password to require sign-in |
| `IMAGEWORLD_ACCESS_PASSWORD` | unset | The password that opens this instance. Set **with** the secret |
| `IMAGEWORLD_LOCAL_TOOLS` | unset | Re-opens the "open world folder" / "open terminal" **routes** in a production build |
| `NEXT_PUBLIC_IMAGEWORLD_LOCAL_TOOLS` | unset | Re-shows the **buttons** for them. Set both, or you get buttons that 404 |
| `IMAGEWORLD_SEGMENTER` | `sam2` | Segmentation backend for the retired object endpoints; `sam3` adds semantic labels |
| `IMAGEWORLD_BIND_HOST` | `127.0.0.1` | Which interfaces the backend listens on. `0.0.0.0` exposes it to your network |
| `IMAGEWORLD_ALLOWED_ORIGINS` | unset | Extra browser origins allowed to write to the backend, comma-separated |
| `IMAGEWORLD_DOCS` | unset | `true` serves the backend's `/docs` and `/openapi.json` |
| `IMAGEWORLD_MAX_UPLOAD_BYTES` | `1073741824` | Per-request upload allowance for the backend |

Set both backend URLs before starting Next.js if the backend address changes.
The browser sends video directly to FastAPI. Atlas jobs send the photos,
description and key to the Next.js host. Use a trusted host. The server calls
World Labs with the key. Image2World does not persist Atlas keys in browser
storage, job files or world files. Treat everything in `public/worlds` as public.

### Local access

Use a trusted local machine. The FastAPI backend has no login. Origin checks
help protect browser requests but do not authenticate other clients. Keep the
local tools disabled on shared servers. They can open programs and change
files on the host.

To enable the single-operator sign-in, set **both** variables in `.env.local`
and restart the app. Generate a random secret and use a separate long password.
With only one variable set, login stays disabled.

```dotenv
IMAGEWORLD_AUTH_SECRET=<your-random-secret>
IMAGEWORLD_ACCESS_PASSWORD=<your-password>
```

The session cookie is signed and HTTP-only. This is a local access control,
not a multi-user deployment configuration. Do not expose the app or the world
files directly to the internet.
