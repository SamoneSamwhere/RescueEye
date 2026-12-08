# RescueEye

RescueEye is a web platform for drone-based search-and-rescue. Drone footage is
analysed by AI to flag possible casualties and damage; Command Staff verify what
the AI found, dispatch the nearest available Field Responders, and track each
incident to resolution.

The repo has two parts:

- **Web app** (`src/`) — React + TypeScript, backed by Supabase PostgreSQL for
  accounts, organizations and drones, with in-memory stores for the rest.
- **Detection API** (`api/`) — Python FastAPI service that runs the AI models
  over live and uploaded drone feeds (casualty detection, damage classification,
  fire/smoke detection).

## Roles

| Role | What they do |
|---|---|
| **System Admin** | Reviews and approves organization registrations; manages organization account status. |
| **Agency Admin** | Manages the organization's personnel (Add Personnel, activate/deactivate) and monitors response teams and incident history. |
| **Command Staff** | Watches live drone feeds, reviews AI detections, verifies casualties, dispatches responders, registers drones, uses the Damage Map. |
| **Field Responder** | Receives missions, views mission details and the map, updates status. |

Each role has its own route group in [src/app/router.tsx](src/app/router.tsx), gated by
[ProtectedRoute](src/features/auth/ProtectedRoute.tsx).

## Project structure

Looking for the code behind a feature? See [api/README.md](api/README.md).

```
src/                         Web app
  app/                       router, root layout, query client, role layouts
  pages/                     one component per screen, in a folder per role
  components/                UI, grouped by feature area
    ui/                      shared building blocks (Button, Panel, Table, …)
    landing/registration/    organization sign-up steps
    agency-admin/ command-staff/ detections/ map/ media/ …
  features/                  role data providers, auth, theming, media feeds
  db/                        Supabase data-access hooks (agencies, staff, drones, profiles)
  state/                     shared in-memory stores (detections, incidents, missions, …)
  hooks/                     general-purpose React hooks
  lib/                       utilities (Supabase client, labels, phone/address helpers, …)
  data/                      mock seed data for demo accounts
  types/                     shared domain types
  routes/                    route path definitions

api/                         Detection API (FastAPI)
  main.py                    app entry point
  routers/                   HTTP endpoints (/detect, /classify, /stream, /detections, …)
  services/                  the work behind them: detection/ video/ location/ response/ accounts/ system/
  models/                    weights the server loads (see AI models below)
    base/                    stock Ultralytics weights (COCO, pose, classifier)
  scripts/small_video.py     smaller copies of drone videos that keep their GPS
  scripts/training/          dataset preparation, training and evaluation scripts
  runs/                      training runs and candidate models (not in git)
  data/                      datasets, uploads and media (not in git)
  tests/                     pytest suite

supabase/migrations/         SQL to run in the Supabase SQL editor, in order
docs/                        data dictionary, database and Supabase guides
```

Model weights, datasets and training runs are **not in git** (see `.gitignore`) —
share them separately.

## Getting started

### Web app

Prerequisites: Node.js 18+, a Supabase project.

```bash
npm install
```

Create `.env` in the repo root:

```env
VITE_SUPABASE_URL=https://[YOUR-PROJECT].supabase.co
VITE_SUPABASE_ANON_KEY=[YOUR-ANON-KEY]
```

```bash
npm run dev      # http://localhost:5173
npm run build    # type-check and build for production
npm run lint     # oxlint
```

### Detection API

Prerequisites: Python 3.11, FFmpeg (bundled via `imageio-ffmpeg`).

```bash
cd api
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

- On Windows with any GPU, install `onnxruntime-directml` so models run on the GPU.
- `torch` must stay below 2.6 (pinned in `requirements.txt`).
- Put the trained weights in `api/models/` and the stock ones in `api/models/base/`.
  (Older checkouts with the stock weights loose in `api/` still work.)
- Tests: `.venv\Scripts\python.exe -m pytest -q`

#### Alerts (SMS, push, in-app)

When Command Staff dispatch a verified incident, the API sends each responder an
SMS, a push notification and an in-app alert, and records them in the `alert` and
`audit_history` tables ([api/services/response/alert_service.py](api/services/response/alert_service.py)).
Add these to `api/.env`:

```env
SUPABASE_URL=https://[YOUR-PROJECT].supabase.co
SUPABASE_SERVICE_ROLE_KEY=[service-role key — server only, never in the web app]
SEMAPHORE_API_KEY=[Semaphore API key]
# SEMAPHORE_SENDER_NAME=RescueEye   # a sender name registered with Semaphore
# EXPO_ACCESS_TOKEN=                # only if push security is on in the Expo project
```

For testing without paid credits, SMS can go through **textbee** instead: an
Android phone running the [textbee](https://textbee.dev) app sends each alert
from its own SIM. Set `SMS_PROVIDER=textbee`, `TEXTBEE_API_KEY` and
`TEXTBEE_DEVICE_ID` (both from the textbee dashboard). textbee alerts stay SENT —
it reports when the phone has queued the text, not a carrier delivery receipt.

Without credentials for the selected provider every SMS alert is recorded as FAILED; without a
registered Expo push token on the responder's `user` row every PUSH alert is.
The in-app alert is sent either way. Alerts go only to accounts in the database —
the built-in demo logins have no `user` row.

### Connecting drones

The API runs an always-on video receiver, [MediaMTX](https://github.com/bluenviron/mediamtx)
([api/services/video/drone_ingest.py](api/services/video/drone_ingest.py)). Install it once:

```bash
cd api && .venv/Scripts/python.exe -m scripts.get_mediamtx
```

Then, per drone, **once**: Drones → Connect Drone on the drone's card →
scan the QR code (or copy the address) into **DJI Fly → Transmission → Live
Streaming Platforms → RTMP**. The address is `rtmp://<this computer>:1935/live/<name>`.
After that the pilot only presses **Go Live**: the feed opens on Live Monitoring
by itself, with detection running (about 3 seconds from Go Live to video), and
closes 10 seconds after the drone stops. Several drones share port 1935.

- The phone must reach this computer (same Wi-Fi or hotspot). Video is
  accepted from the network but only readable on this computer.
- Without MediaMTX, Connect Drone falls back to arming one listener per connection.

### Drone location on the map

Video streams (RTMP/RTSP) carry no GPS, so each drone's position is gathered
separately and the most accurate source wins
([api/services/location/drone_locations.py](api/services/location/drone_locations.py)). Drones show
on the Damage Map with an accuracy circle; each Live Monitoring panel says where
its drone's position comes from. Uploaded videos are different: their GPS is read
from the file ([api/services/location/video_location.py](api/services/location/video_location.py)).
A drone is identified by its stream name
(`rtmp://…/live/rescue-one` is drone `rescue-one`).

1. **Drone GPS (1–5 m):** anything that can read the aircraft's GPS posts it,
   about once a second, with the same drone id:
   ```bash
   curl -X POST http://<api>:8000/drone/telemetry -H "X-Device-Key: <DRONE_INGEST_KEY>"      -H "Content-Type: application/json"      -d '{"droneId":"rescue-one","lat":10.3796,"lng":123.9338,"altitudeM":40,"headingDeg":90,"accuracyM":2.5,"method":"sdk"}'
   ```
   `method` is `sdk` (DJI Mobile SDK app), `remote_id` (Remote ID receiver),
   `mavlink` or `gps`. ArduPilot/PX4 need no bridge: set `MAVLINK_CONNECTION`
   (and `DRONE_ID` to the stream name). With altitude and heading, detections
   are placed at the person, not under the drone.
2. **Pilot's phone (±150 m and up):** in the Field Responder app's Map tab, the
   pilot enters the drone's name under **Drone pilot → I'm flying it**. Their
   phone then stands in for the drone, drawn as a wide dashed circle.
   `PILOT_STANDOFF_M` (default 150) is how far a drone is assumed to fly from its pilot.
3. **Unknown:** the drone is listed as "location unknown". Its detections still
   enter Detection Review; Command Staff enter the location when they verify one.

Outside demo mode nothing is simulated: the built-in flight model only runs with `DEMO_MODE=true`.

### Sign-in and security

Sign-in runs on the API, not in the browser ([api/services/accounts/auth.py](api/services/accounts/auth.py)).
The API checks the password (bcrypt; old SHA-256 hashes are upgraded on the
next sign-in) and returns a signed session token. The web app sends it with
every API call, on media URLs and the live WebSocket, and to Supabase, where
row-level security uses it ([07_security_rls.sql](supabase/migrations/07_security_rls.sql)).

- Every API endpoint except `/auth/login`, `/auth/register`, `/auth/demo` and
  `/health` requires a token. Only Command Staff dispatch; a responder reports
  only their own location and sees only their own alerts; live updates stay
  within the agency.
- `api/.env` needs `SUPABASE_SERVICE_ROLE_KEY` (the real service_role key) and
  `SUPABASE_JWT_SECRET` (Project Settings > JWT Keys > Legacy JWT secret) **before**
  migration 07 is run. Without the JWT secret, everyone must sign in again
  after each API restart.
- Reset any account's password from the server:
  `cd api && .venv/Scripts/python.exe -m scripts.admin.set_password someone@agency.org`
- `POST /drone/telemetry` also accepts `X-Device-Key: <DRONE_INGEST_KEY>` for drone bridges.

### Demo mode

`VITE_DEMO_MODE=true` (web, `.env`) and `DEMO_MODE=true` (API, `api/.env`) turn
on the built-in demo accounts and the mock incidents, detections and drones,
for presentations. **Leave both off for a real deployment** such as an LDRRMO
pilot: demo passwords are published in this README, and mock incidents would
sit beside real ones. The Android app is always built without demo mode.

### Database migrations

Run each file in [supabase/migrations/](supabase/migrations/) **in order** in the
Supabase SQL editor. They are plain SQL — there is no migration tool. The live
schema is whatever Supabase has; [docs/data-dictionary.md](docs/data-dictionary.md)
describes it.

## Android app (Field Responders)

The Field Responder side also ships as an installable Android app (Capacitor),
so responders don't need Expo Go or a browser. It contains only sign-in and
the Field Responder screens; other roles are signed out and sent to the website.

```bash
npm run android:apk   # builds dist/ with .env.mobile, syncs, runs Gradle
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

- Needs Android Studio with the Android 36 SDK platform. The script finds its JDK 17 and
  SDK in their usual places; set `JAVA_HOME` and `ANDROID_HOME` if yours are elsewhere.
- `.env.mobile` sets the API address the phone uses. `127.0.0.1` means the phone
  itself, so use the laptop's Wi-Fi IP (or a hosted/tunnelled URL) and rebuild when it changes.
- Run the API with `--host 0.0.0.0` so the phone can reach it, on the same Wi-Fi.

**Updates.** Installed apps update themselves from the website
([src/lib/appUpdate.ts](src/lib/appUpdate.ts)): they check when opened, download a newer
version in the background and switch to it the next time they are opened. A version that
fails to start is rolled back.

```bash
npm run android:update   # no Android Studio needed
git add public/downloads && git commit -m "Release app update" && git push
```

- Run it after changing anything the Field Responder app shows. Pushing without it updates
  only the website.
- A change to the Android side (a Capacitor plugin, permission, icon, anything in `android/`)
  needs a new APK: raise `native` in `mobile-version.json`, run `npm run android:apk` and push
  `public/downloads/`. Installed apps then show a Download card.
- Android installs an APK over an existing app only if both were signed with the same key.
  The APK is signed with the building laptop's `~/.android/debug.keystore`, so always build it
  on the same laptop (or copy that file privately; never commit it). With another key,
  responders must uninstall the old app first. `android:update` is not affected.

**Website download.** `npm run android:apk` also copies the APK to
`public/downloads/RescueEye-FieldResponder.apk`, which the landing page's
"Download Field Responder App" button links to. Commit that file (or upload it
with the deploy) so Vercel serves it; `vercel.json` keeps `/downloads/` out of
the SPA rewrite, so a missing APK is a 404 rather than index.html saved as
`.apk`. To host the APK elsewhere (e.g. a GitHub release asset), set
`VITE_APK_DOWNLOAD_URL` for the website build instead.

## AI models

| Model | File | Trained on | Used for |
|---|---|---|---|
| Person detector (YOLOv8s) | `models/victim_best.pt/.onnx`, `victim_fast.onnx` | VisDrone, HERIDAL, SeaDronesSee, Okutama-Action | finding people; a separate casualty check (posture + stillness) decides who is a casualty |
| Posture detector | `models/casualty_best.onnx` | Okutama-Action, VisDrone and composites | upright or down, when the camera is tilted |
| Partly buried person (YOLOv8n) | `models/buried_best.onnx` | composites and the team's staged clips | people partly hidden by debris; only proven on scenes like the staged ones |
| Damage classifier (YOLOv8n-cls) | `models/damage_best.pt/.onnx` | AIDER + demo clips | labelling a frame as fire / flood / structural / no damage |
| Fire/smoke detector (YOLOv8n) | `models/fire_best.pt/.onnx` | D-Fire | boxes around fire and smoke |

Training and evaluation scripts are in [api/scripts/training/](api/scripts/training/)
and run in a separate GPU venv (`api/.venv-train`, CUDA PyTorch). Each script's
header explains its data sources and usage. Outputs go to `api/runs/`; a model
only replaces one in `api/models/` after it beats it on the evaluation script.

## Demo accounts

Only with demo mode on (see above). All use password `password123`. Demo
accounts are local mock logins — they cannot register drones or add personnel,
and nothing they create is saved.

| Role | Email |
|---|---|
| System Admin | admin@rescueeye.io (demo mode; the real System Admin account of the same email needs its password set with `set_password`) |
| Agency Admin | agencyadmin@rescueeye.io |
| Command Staff | commandstaff@rescueeye.io |
| Field Responder | responder@rescueeye.io |

More guides: [docs/SUPABASE_INTEGRATION.md](docs/SUPABASE_INTEGRATION.md),
[docs/DATABASE_MIGRATION_GUIDE.md](docs/DATABASE_MIGRATION_GUIDE.md).
