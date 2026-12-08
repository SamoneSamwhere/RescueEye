"""
Drone feeds — MJPEG multipart streaming for up to four concurrent sources.

Each feed is an independent entry in `services.video.feed_registry` with its own
FFmpeg process and frame buffer, so adding an uploaded clip or a live RTSP URL
opens a new panel instead of replacing the one that was already running.

FFmpeg stores native-resolution frames; the MJPEG generator downscales for the
browser. The detection pipeline runs client-side — the browser grabs frames
from each panel and posts them to /detect — so per-feed inference needs nothing
extra here.

The legacy single-feed endpoints (/stream/feed3, /stream/status, /stream/source,
/stream/upload) are kept as aliases onto the primary (oldest) feed: the mobile
app's STREAM_URL and the existing docs still point at them.
"""
import asyncio
import io
import logging
import math
import os
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from fastapi import APIRouter, Body, Depends, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse

from routers.deps import current_user, require_roles, websocket_user
from services.accounts import auth
from services.system import supabase_db
from services.video import drone_ingest
from services.video import feed_registry as registry
from services.video.feed_registry import (
    FeedLimitReached,
    FeedNotFound,
    MAX_FEEDS,
    _downscale_jpeg,
)

logger = logging.getLogger("rescueeye.stream")
router = APIRouter()
# WebSocket routes. Mounted without the router-level sign-in guard, which reads
# an HTTP request: each socket checks its own ?token= instead.
ws_router = APIRouter()

UPLOAD_DIR = Path(__file__).parent.parent / "data" / "uploads"
MEDIA_DIR = Path(__file__).parent.parent / "data" / "media"
ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".ts", ".webm", ".m4v"}
# Largest video accepted by upload. A 4K drone clip runs ~25 MB per 10 s.
MAX_UPLOAD_BYTES = int(float(os.getenv("MAX_UPLOAD_MB", "2048")) * 1024 * 1024)
# Video protocols a drone or ground station sends. Everything else FFmpeg can
# open (file:, http:, concat:, hls+...) could read files or reach internal
# services on the server's behalf, so it is refused.
ALLOWED_STREAM_SCHEMES = {"rtmp", "rtmps", "rtsp", "rtsps", "srt"}

# Adding, changing and stopping feeds is for the people running the operation.
FEED_MANAGER = Depends(require_roles("COMMAND_STAFF", "AGENCY_ADMIN"))


def _feed_for(feed_id: str, user: auth.Principal):
    """The feed, if this user's agency may see it. Another agency's feed is a 404, as if absent."""
    try:
        feed = registry.get_feed(feed_id)
    except FeedNotFound:
        raise HTTPException(404, f"No such feed '{feed_id}'")
    if not registry.visible_to(feed, user.agency_id):
        raise HTTPException(404, f"No such feed '{feed_id}'")
    return feed


def _local_video(source: str) -> Path:
    """
    A file the API may play: an existing video inside its own uploads or media
    library folders. Any other path - another drive, ../ tricks, a system
    file - is refused, so a client can never point FFmpeg at arbitrary files.
    """
    try:
        path = Path(source).resolve(strict=True)
    except (OSError, RuntimeError):
        raise HTTPException(400, "Recordings are added through the Media Library or by uploading the file.")
    roots = [UPLOAD_DIR.resolve(), MEDIA_DIR.resolve()]
    if not path.is_file() or path.suffix.lower() not in ALLOWED_VIDEO_EXTS \
            or not any(path.is_relative_to(r) for r in roots):
        raise HTTPException(400, "Recordings are added through the Media Library or by uploading the file.")
    return path


def _check_stream_url(source: str) -> None:
    scheme = source.split("://", 1)[0].strip().lower()
    if scheme not in ALLOWED_STREAM_SCHEMES:
        raise HTTPException(400, f"Unsupported stream address. Use one of: "
                                 f"{', '.join(sorted(ALLOWED_STREAM_SCHEMES))}.")


def _encode_pil(img: Image.Image, quality: int = 75) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


# ── Synthetic fallback frame ──────────────────────────────────────────────────
def synthetic_frame(tick: int, width: int = 1280, height: int = 720,
                    label: str = "SIM FEED") -> bytes:
    """Placeholder frame for a feed with no playable source. `label` identifies
    which panel it belongs to once several are on screen at once."""
    img_array = np.zeros((height, width, 3), dtype=np.uint8)
    for x in range(0, width, 40):
        img_array[:, x] = [0, 25, 35]
    for y in range(0, height, 40):
        img_array[y, :] = [0, 25, 35]
    cx, cy = width // 2, height // 2
    radius = int(60 + 15 * math.sin(tick * 0.12))
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy <= radius * radius:
                px, py = cx + dx, cy + dy
                if 0 <= px < width and 0 <= py < height:
                    dist = math.sqrt(dx * dx + dy * dy)
                    intensity = int(180 * (1 - dist / radius))
                    img_array[py, px] = [0, intensity // 3, intensity]
    img = Image.fromarray(img_array, "RGB")
    draw = ImageDraw.Draw(img)
    ts = time.strftime("%H:%M:%S")
    draw.text((8, 8),           f"{label}  {ts}",                  fill=(0, 212, 255))
    draw.text((8, height - 20), "NO SOURCE FILE — SYNTHETIC MODE", fill=(255, 80, 80))
    scan_y = int((tick * 3) % height)
    draw.line([(0, scan_y), (width, scan_y)], fill=(0, 212, 255, 40), width=1)
    return _encode_pil(img, quality=70)


# Kept for backwards compatibility with anything importing the private name.
_synthetic_frame = synthetic_frame


# ── Lifecycle ─────────────────────────────────────────────────────────────────
def startup():
    """Opens the primary feed from DRONE_FEED_PATH_3, as the single-feed build did."""
    source = os.getenv("DRONE_FEED_PATH_3", "")
    registry.add_feed(source=source, label="Feed 1",
                      kind="live" if source else "synthetic")


def shutdown():
    registry.shutdown_all()


# ── MJPEG generation ──────────────────────────────────────────────────────────
def _mjpeg_generator(feed_id: str):
    boundary = f"--rescueeye_{feed_id}\r\n".encode()
    last_seq = 0
    last_sent = 0.0
    min_gap = 1.0 / registry.MJPEG_MAX_FPS if registry.MJPEG_MAX_FPS > 0 else 0.0
    while True:
        try:
            feed = registry.get_feed(feed_id)
        except FeedNotFound:
            # The feed was removed while a client was still streaming it -
            # ending the generator closes the response cleanly.
            return
        # Wait for a frame this client has not seen yet. The old fixed-interval
        # sleep ran on its own clock: it could sit on a finished frame for most
        # of a frame period before sending it, and re-sent unchanged frames
        # whenever the producer was slower than the timer. Blocking on the
        # producer removes that delay, and the wasted bytes with it.
        frame, seq = feed.wait_for_frame(last_seq)
        if frame is None or seq == last_seq:
            continue                      # timed out - re-check the feed exists
        # Cap what each viewer is sent (see feed_registry.MJPEG_MAX_FPS): a frame
        # arriving sooner than that after the last one sent is skipped, and the
        # next newer frame goes instead, so the view never falls behind.
        now = time.monotonic()
        if now - last_sent < min_gap:
            time.sleep(min_gap - (now - last_sent))
            frame, seq = feed.wait_for_frame(last_seq, timeout=0)
            if frame is None:
                continue
        last_seq = seq
        last_sent = time.monotonic()
        # Converted on the feed, so every viewer of this feed shares one
        # conversion per frame instead of repeating it per connection.
        display = feed.display_jpeg() or frame
        yield (boundary
               + b"Content-Type: image/jpeg\r\n"
               + b"Content-Length: " + str(len(display)).encode() + b"\r\n\r\n"
               + display + b"\r\n")


def _mjpeg_response(feed_id: str) -> StreamingResponse:
    return StreamingResponse(
        _mjpeg_generator(feed_id),
        media_type=f"multipart/x-mixed-replace; boundary=rescueeye_{feed_id}",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _save_upload(file: UploadFile) -> Path:
    """
    Saves an uploaded video under a name of its own (never over an existing
    file), refusing it once it passes MAX_UPLOAD_BYTES.
    """
    import uuid

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTS:
        raise HTTPException(422, f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_VIDEO_EXTS))}")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    stem = "".join(c if c.isalnum() or c in "-_." else "_" for c in Path(file.filename).stem)[:80] or "upload"
    dest = UPLOAD_DIR / f"{uuid.uuid4().hex[:12]}_{stem}{ext}"
    written = 0
    try:
        with dest.open("wb") as f:
            while chunk := file.file.read(1024 * 1024):
                written += len(chunk)
                if written > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, f"File too large. The limit is {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
                f.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    logger.info(f"[stream] Uploaded {dest} ({written // 1024} KB)")
    return dest


# ── Multi-feed endpoints ──────────────────────────────────────────────────────
DEFAULT_RTMP_PORT = int(os.getenv("RTMP_LISTEN_PORT", "1935"))


def _source_port(source: str, default: int = DEFAULT_RTMP_PORT) -> int:
    """Port out of an rtmp://host:port/path source."""
    try:
        hostpart = source.split("//", 1)[1].split("/", 1)[0]
        return int(hostpart.rsplit(":", 1)[1])
    except (IndexError, ValueError):
        return default


def _port_in_use(port: int) -> bool:
    """
    Whether an existing feed already listens on this port.

    Deliberately *not* a socket probe. FFmpeg's `-listen 1` accepts exactly one
    connection, so dialling the port to test it consumes the very slot the
    drone needs and kills the feed - the check would cause the failure it
    exists to prevent. The registry already knows every listening feed, so ask
    it instead.
    """
    return any(
        registry._is_listen_source(f.source) and _source_port(f.source) == port
        for f in registry.list_feeds()
    )



def _lan_addresses() -> list[str]:
    """
    This machine's LAN IPv4 addresses, best guess first.

    The pilot has to type a publish URL into the DJI app by hand, and the one
    address that will never work there is the one the dashboard is most likely
    showing them - 127.0.0.1 means "the phone", not "this server". So resolve
    real interface addresses and let the UI show them.
    """
    import socket

    def is_lan(ip: str) -> bool:
        """
        Only addresses a phone on the same Wi-Fi could actually dial.

        Loopback is meaningless to another device; 169.254.x is a link with no
        DHCP; and a VPN adapter (Radmin, Tailscale, Hamachi) hands out a
        routable-looking address on a network the phone is not a member of.
        Offering one of those to the pilot produces a "livestream error" with
        nothing wrong on this end, so they are filtered rather than ranked.
        """
        if ip.startswith(("127.", "169.254.")):
            return False
        if ip.startswith(("192.168.", "10.")):
            return True
        if ip.startswith("172."):
            second = int(ip.split(".")[1])
            return 16 <= second <= 31
        return False

    addrs: list[str] = []
    # A UDP connect to a public address picks the interface that actually
    # carries traffic without sending anything, which beats hostname lookup
    # on machines with several adapters (VPN, WSL, Docker, Hyper-V).
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("8.8.8.8", 80))
        addrs.append(probe.getsockname()[0])
    except Exception:
        pass
    finally:
        probe.close()

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in addrs:
                addrs.append(ip)
    except Exception:
        pass
    return [ip for ip in addrs if is_lan(ip)]



async def _registered_drone(drone_id, user: auth.Principal) -> dict:
    """The caller's agency's `drone` row for this id; anything else is refused."""
    if drone_id in (None, ""):
        raise HTTPException(400, "Choose a registered drone to connect.")
    try:
        rows = await supabase_db.select("drone", id=int(drone_id))
    except (TypeError, ValueError):
        raise HTTPException(400, "Choose a registered drone to connect.")
    except supabase_db.DatabaseNotConfigured as exc:
        raise HTTPException(503, str(exc))
    except supabase_db.DatabaseError:
        raise HTTPException(502, "Could not check the drone registry. Try again.")
    if not rows:
        raise HTTPException(404, "That drone is not registered. Register it first.")
    drone = rows[0]
    if user.agency_id is None or str(drone.get("agencyId")) != str(user.agency_id):
        raise HTTPException(403, "That drone is registered to another agency.")
    return drone


@router.get("/publish-target")
async def publish_target(port: int = DEFAULT_RTMP_PORT, key: str = "dji", drone_id: int | None = None,
                         user: auth.Principal = Depends(current_user)):
    """
    Where a push-only aircraft should send its stream.

    With always-on ingest (services/video/drone_ingest.py, mode "server") each
    registered drone (`drone_id`) gets its own address, and the feed opens by
    itself when the drone goes live; streams to any other address are ignored. `publishUrls` are what the pilot
    puts into the drone app, which must name a routable address rather than
    localhost.

    Without it (mode "listener") `listenSource` is what goes to POST
    /stream/feeds - a wildcard bind on one port, armed before the drone goes live.
    """
    addrs = _lan_addresses()
    if drone_ingest.is_running():
        drone = await _registered_drone(drone_id, user)
        path = drone_ingest.remember(drone["id"], drone.get("callsign") or "drone", drone.get("agencyId"))
        return {
            "mode":         "server",
            "listenSource": None,
            "publishUrls":  [f"rtmp://{a}:{drone_ingest.RTMP_PORT}/{path}" for a in addrs],
            "addresses":    addrs,
            "port":         drone_ingest.RTMP_PORT,
            "streamPath":   path,
            "streamKey":    path.split("/", 1)[1],
            "live":         path in drone_ingest.status()["live"],
        }
    return {
        "mode":         "listener",
        "listenSource": f"rtmp://0.0.0.0:{port}/live/{key}",
        "publishUrls":  [f"rtmp://{a}:{port}/live/{key}" for a in addrs],
        "addresses":    addrs,
        "port":         port,
        "streamKey":    key,
    }


@router.get("/history")
async def feed_history_list(user: auth.Principal = Depends(current_user)):
    """The caller's agency's past (and running) feeds, newest first, with their recordings."""
    from services.video import feed_history
    return {"sessions": feed_history.list_for(user.agency_id)}


@router.get("/feeds")
async def list_feeds(user: auth.Principal = Depends(current_user)):
    """The caller's agency's feeds (and shared ones), plus the detection cadence the browser should use."""
    return {
        "feeds":                     [f.to_dict() for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)],
        "max":                       MAX_FEEDS,
        "count":                     registry.count(),
        "suggestedDetectIntervalMs": registry.detect_interval_ms(),
    }


@router.post("/feeds", status_code=201)
async def add_live_feed(payload: dict = Body(...), user: auth.Principal = FEED_MANAGER):
    """
    Adds a feed from a drone's live stream (rtmp/rtsp/srt) or a recording
    already on the server (uploads or media library).

    A live URL is a drone, so it needs `droneId`: only the caller's agency's
    registered drones connect. The feed belongs to the caller's agency.
    """
    source = str(payload.get("source") or "").strip()
    label = str(payload.get("label") or "").strip()[:120] or None
    if not source:
        raise HTTPException(400, "A 'source' URL or path is required.")
    if "://" in source:
        _check_stream_url(source)
        drone = await _registered_drone(payload.get("droneId"), user)
        label = drone.get("callsign") or label
    else:
        source = str(_local_video(source))
    if registry._is_listen_source(source) and _port_in_use(_source_port(source)):
        # Windows lets a second socket bind the same port, so this would
        # otherwise "succeed" and then lose the race for incoming streams to
        # whatever got there first — usually an FFmpeg orphaned by a hard kill
        # of the API. The drone then reports a livestream error while the
        # dashboard shows a healthy feed, which is a miserable thing to debug.
        raise HTTPException(
            409,
            f"Port {_source_port(source)} is already in use. A previous feed may still be "
            "holding it — remove that feed, or end the leftover FFmpeg process, then retry.",
        )
    try:
        feed = registry.add_feed(source=source, label=label, kind="live", agency_id=user.agency_id)
    except FeedLimitReached as exc:
        raise HTTPException(409, str(exc))
    return feed.to_dict()


@router.post("/feeds/upload", status_code=201)
async def add_uploaded_feed(file: UploadFile = File(...), label: str | None = None,
                            user: auth.Principal = FEED_MANAGER):
    """Adds a feed from an uploaded video file."""
    # Check capacity before writing the file to disk, so a rejected upload
    # doesn't leave an orphan behind.
    if registry.count() >= MAX_FEEDS:
        raise HTTPException(409, f"Maximum of {MAX_FEEDS} feeds reached — remove one before adding another.")
    dest = _save_upload(file)
    try:
        feed = registry.add_feed(source=str(dest), label=(label or Path(file.filename or dest.name).stem)[:120],
                                 kind="upload", agency_id=user.agency_id)
    except FeedLimitReached as exc:
        raise HTTPException(409, str(exc))
    return feed.to_dict()


@router.delete("/feeds/{feed_id}")
async def delete_feed(feed_id: str, user: auth.Principal = FEED_MANAGER):
    _feed_for(feed_id, user)
    try:
        registry.remove_feed(feed_id)
    except FeedNotFound:
        raise HTTPException(404, f"No such feed '{feed_id}'")
    from routers.detect import drop_stream
    from services.detection import detection_loop
    drop_stream(feed_id)
    detection_loop.forget(feed_id)
    return {"ok": True, "removed": feed_id, "count": registry.count()}


@router.patch("/feeds/{feed_id}")
async def update_feed(feed_id: str, payload: dict = Body(...), user: auth.Principal = FEED_MANAGER):
    """Operator settings for a feed. Today only `cameraView`: "down" | "angled"."""
    _feed_for(feed_id, user)
    try:
        feed = registry.set_camera_view(feed_id, str(payload.get("cameraView", "")))
    except FeedNotFound:
        raise HTTPException(404, f"No such feed '{feed_id}'")
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return feed.to_dict()


@router.get("/feeds/{feed_id}/mjpeg")
async def stream_feed(feed_id: str, user: auth.Principal = Depends(current_user)):
    _feed_for(feed_id, user)
    return _mjpeg_response(feed_id)


@ws_router.websocket("/feeds/{feed_id}/video")
async def feed_video(ws: WebSocket, feed_id: str):
    """
    The feed as H.264 for the live view (services/video/video_stream.py): 1.2
    Mbit/s at 30 fps where the MJPEG view needs ~9 at 15. The browser falls
    back to /mjpeg when it cannot decode it.
    """
    from services.video import video_stream

    user = websocket_user(ws)
    if user is None:
        await ws.close(code=4401, reason="sign in required")
        return
    try:
        feed = registry.get_feed(feed_id)
    except FeedNotFound:
        feed = None
    if feed is None or not registry.visible_to(feed, user.agency_id):
        await ws.close(code=4404, reason="no such feed")
        return
    await ws.accept()
    video = video_stream.for_feed(feed)
    viewer = video.join(asyncio.get_running_loop())

    async def watch_for_close() -> None:
        # The client sends the send time of the newest frame it has (see
        # video_stream.MAX_LAG_MS); receiving is also how a closed tab shows up.
        try:
            while True:
                message = await ws.receive()
                if message["type"] == "websocket.disconnect":
                    return
                try:
                    viewer.ack(float(message.get("text") or ""))
                except ValueError:
                    pass
        except (WebSocketDisconnect, RuntimeError):
            pass

    closed = asyncio.create_task(watch_for_close())
    try:
        while not closed.done():
            get = asyncio.create_task(viewer.queue.get())
            done, _ = await asyncio.wait({get, closed}, timeout=5, return_when=asyncio.FIRST_COMPLETED)
            if get not in done:
                get.cancel()
                if feed.stop_event.is_set():
                    break                     # the feed was stopped
                continue
            await ws.send_bytes(get.result())
    except (WebSocketDisconnect, RuntimeError, ConnectionError):
        pass
    finally:
        closed.cancel()
        video.leave(viewer)
        try:
            await ws.close()
        except RuntimeError:
            pass


@router.post("/feeds/{feed_id}/detect")
async def detect_on_feed(feed_id: str, after: int | None = None, user: auth.Principal = Depends(current_user)):
    """
    Run detection on this feed's current frame, server-side.

    The browser-side loop costs two round trips per cycle (fetch the snapshot,
    post it back base64-encoded) and can only analyse the downscaled 1280x720
    preview. Detecting here skips both: no image crosses the wire, and the
    model sees the feed's native-resolution frame, which measurably improves
    accuracy on small subjects.

    The client-side path via /detect is unchanged, so anything already using it
    keeps working.
    """
    feed = _feed_for(feed_id, user)
    # With server-side detection running (services/detection/detection_loop.py) the
    # page reads the latest pass instead of starting another: feeding the same
    # frame to the tracker twice would distort motion and stillness.
    from services.detection import detection_loop
    if detection_loop.running():
        # `after`: the pass the page already shows. Wait for the next one and
        # answer the moment it lands, so the page never sits on a timer.
        if after is not None and feed.agency_id is not None:   # feeds the loop analyses
            newer = await detection_loop.next_after(feed_id, after)
            if newer is not None:
                return newer
        cached = detection_loop.latest(feed_id)
        if cached is not None:
            return cached
    jpeg = feed.snapshot()
    if jpeg is None:
        raise HTTPException(503, "No frame available yet.")

    # Imported lazily: routers.detect pulls in the model stack, and importing it
    # at module load would make stream.py depend on it for every endpoint here.
    from routers.detect import run_detection
    # Keyed by feed so each one keeps its own tracks and motion history. The
    # result carries frameWidth/frameHeight: boxes are in the analysed frame's
    # pixel space, and the caller renders the MJPEG stream at whatever size.
    try:
        return await run_detection(jpeg, stream_key=feed_id, annotate=False,
                                   agency_id=feed.agency_id or user.agency_id)
    except (ValueError, OSError) as exc:
        raise HTTPException(502, f"Feed frame could not be decoded: {exc}")


@router.get("/feeds/{feed_id}/snapshot")
async def feed_snapshot(feed_id: str, user: auth.Principal = Depends(current_user)):
    feed = _feed_for(feed_id, user)
    frame = feed.snapshot()
    if frame is None:
        return Response(status_code=503, content="No frame available yet")
    try:
        # A still someone may save or review: kept sharper than the live view.
        return Response(content=_downscale_jpeg(frame, max_width=1280, quality=85), media_type="image/jpeg")
    except Exception:
        return Response(content=frame, media_type="image/jpeg")


# ── Legacy single-feed endpoints (primary feed) ───────────────────────────────
# The mobile app's STREAM_URL and existing docs point at these. "Primary" is the
# oldest feed the caller's agency can see; they follow the same rules as /feeds.

def _require_primary(user: auth.Principal):
    feed = next((f for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)), None)
    if feed is None:
        raise HTTPException(503, "No feeds are running.")
    return feed


@router.get("/feed3")
async def stream_feed3(user: auth.Principal = Depends(current_user)):
    return _mjpeg_response(_require_primary(user).id)


@router.post("/source")
async def set_stream_source(payload: dict = Body(...), user: auth.Principal = FEED_MANAGER):
    """
    Replaces the caller's primary feed with a new source, checked exactly as
    POST /feeds checks it (a registered drone's stream, or a recording already
    on the server). Retained for the old single-feed contract.
    """
    source = str(payload.get("source") or "").strip()
    if not source:
        raise HTTPException(400, "A 'source' URL or path is required.")
    if "://" in source:
        _check_stream_url(source)
        await _registered_drone(payload.get("droneId"), user)
    else:
        source = str(_local_video(source))
    primary = next((f for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)), None)
    if primary is not None:
        registry.remove_feed(primary.id)
    try:
        feed = registry.add_feed(source=source, label="Feed 1", kind="live", agency_id=user.agency_id)
    except FeedLimitReached as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True, "source": source, "feedId": feed.id}


@router.post("/upload")
async def upload_drone_feed(file: UploadFile = File(...), user: auth.Principal = FEED_MANAGER):
    """
    Uploads a video and plays it on the caller's primary feed, replacing its
    source. POST /feeds/upload is what adds it as an additional panel instead.
    """
    dest = _save_upload(file)
    primary = next((f for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)), None)
    if primary is not None:
        registry.remove_feed(primary.id)
    feed = registry.add_feed(source=str(dest), label=Path(file.filename or dest.name).stem[:120],
                             kind="upload", agency_id=user.agency_id)
    return {"ok": True, "filename": dest.name, "feedId": feed.id}


@router.get("/status")
async def stream_status(user: auth.Principal = Depends(current_user)):
    feed = next((f for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)), None)
    return {
        "active":        feed.active if feed else False,
        "fps":           float(os.getenv("FRAME_RATE", "8")),
        "source":        feed.producer if feed else "none",
        "has_frame":     bool(feed and feed.current_frame is not None),
        "feedCount":     sum(1 for f in registry.list_feeds() if registry.visible_to(f, user.agency_id)),
        "maxFeeds":      MAX_FEEDS,
    }


@router.get("/snapshot")
async def stream_snapshot(user: auth.Principal = Depends(current_user)):
    return await feed_snapshot(_require_primary(user).id, user)
