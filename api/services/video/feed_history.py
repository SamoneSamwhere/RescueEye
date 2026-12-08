"""
Feed history: every feed an agency opened, when it ran, and - for a drone's
live stream - the recording of it, kept in the Media Library.

A session starts when a feed opens (services/video/feed_registry.add_feed) and ends
when it closes (remove_feed). Drone streams are recorded by MediaMTX while
they are live (services/video/drone_ingest.py, RECORD_LIVE); when the stream ends,
its segments are joined into one MP4 and stored in the Media Library as
"LIVE_FEED" footage, so the flight can be watched again, filed under an
incident and have frames captured like any upload.

  RECORD_LIVE            true (default): record drone streams
  RECORDINGS_MAX_GB      5: raw recordings kept on disk before the oldest go
  FEED_HISTORY_MAX       500 sessions kept

History lives in api/data/feed_history.json (one server; nothing secret in it).
"""
from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger("rescueeye.feed_history")

API_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = API_DIR / "data"
HISTORY_FILE = DATA_DIR / "feed_history.json"
RECORDINGS_DIR = DATA_DIR / "recordings"

RECORD_LIVE = os.getenv("RECORD_LIVE", "true").strip().lower() == "true"
RECORDINGS_MAX_BYTES = int(float(os.getenv("RECORDINGS_MAX_GB", "5")) * 1024 ** 3)
HISTORY_MAX = int(os.getenv("FEED_HISTORY_MAX", "500"))
# A recording shorter than this is a reconnect blip, not footage worth keeping.
MIN_RECORDING_S = float(os.getenv("MIN_RECORDING_S", "5"))

_lock = threading.Lock()
_open: dict[str, dict] = {}        # feed id -> its session while it runs


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _read() -> list[dict]:
    try:
        return json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _write(sessions: list[dict]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = HISTORY_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(sessions[-HISTORY_MAX:], indent=1), encoding="utf-8")
    os.replace(tmp, HISTORY_FILE)


def _save(session: dict) -> None:
    with _lock:
        sessions = [s for s in _read() if s["id"] != session["id"]]
        sessions.append(session)
        _write(sessions)


def recording_removed(media_id: str) -> None:
    """A clip was deleted from the Media Library: its session stays, without a link to it."""
    with _lock:
        sessions = _read()
        gone = [s for s in sessions if s.get("mediaId") == media_id]
        for s in gone:
            s["mediaId"], s["recording"] = None, "removed"
        if gone:
            _write(sessions)


def _source_name(feed) -> str:
    if feed.ingest_path:
        return "Drone live stream"
    if feed.kind == "upload":
        return f"Video: {Path(feed.source).name}"
    return "Stream URL"


def _drone_db_id(feed) -> str | None:
    """'live/sentinel-1-7' -> '7': the registry id at the end of a drone's stream name."""
    m = re.search(r"-(\d+)$", feed.ingest_path or "")
    return m.group(1) if m else None


def opened(feed) -> None:
    """A feed started. Feeds no agency owns (the startup demo clip) are not logged."""
    if feed.agency_id is None:
        return
    session = {
        "id": uuid.uuid4().hex[:12],
        "feedId": feed.id,
        "agencyId": str(feed.agency_id),
        "label": feed.label,
        "kind": feed.kind,
        "source": _source_name(feed),
        "ingestPath": feed.ingest_path,
        "droneId": _drone_db_id(feed),
        "startedAt": _now(),
        "endedAt": None,
        "durationS": None,
        "recording": "recording" if (feed.ingest_path and RECORD_LIVE) else None,
        "mediaId": None,
    }
    _open[feed.id] = {**session, "_t0": time.time()}
    _save(session)


def closed(feed) -> None:
    """A feed stopped: close its session, and store the stream's recording if there is one."""
    live = _open.pop(feed.id, None)
    if live is None:
        return
    t0 = live.pop("_t0")
    session = {**live, "endedAt": _now(), "durationS": round(time.time() - t0, 1)}
    if session["recording"]:
        session["recording"] = "saving"
        threading.Thread(target=_store_recording, args=(session, t0), daemon=True,
                         name=f"recording-{feed.id}").start()
    _save(session)


def _segments(ingest_path: str, since: float) -> list[Path]:
    folder = RECORDINGS_DIR / ingest_path
    if not folder.is_dir():
        return []
    # A segment belongs to this session when it was still being written after it began.
    return sorted(p for p in folder.glob("*.mp4") if p.stat().st_mtime >= since - 5)


def _ffmpeg() -> str:
    from services.video.feed_registry import _ffmpeg_binary
    return _ffmpeg_binary()


def _store_recording(session: dict, since: float) -> None:
    """Joins the session's segments into one MP4 and adds it to the Media Library."""
    from services.video import media_store

    time.sleep(2)   # MediaMTX closes the last segment once the stream is gone
    parts = _segments(session["ingestPath"], since)
    if not parts or (session["durationS"] or 0) < MIN_RECORDING_S:
        session["recording"] = None
        _save(session)
        return
    out = RECORDINGS_DIR / f"{session['id']}.mp4"
    try:
        if len(parts) == 1:
            cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-i", str(parts[0])]
        else:
            listing = RECORDINGS_DIR / f"{session['id']}.txt"
            listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
            cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing)]
        # Copy, don't re-encode: the drone's H.264 as it arrived, with the index
        # up front so the browser can start playing before it has it all.
        cmd += ["-c", "copy", "-movflags", "+faststart", str(out)]
        subprocess.run(cmd, check=True, timeout=600,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        started = session["startedAt"][:16].replace("T", " ")
        with out.open("rb") as f:
            record = media_store.save_upload(
                f, f"{session['label']} {started.replace(':', '-')}.mp4",
                agency_id=session["agencyId"], drone_id=session["droneId"],
                uploaded_by_name="Live recording", source_type=media_store.SOURCE_LIVE,
                note=f"Recorded live from {session['label']} ({started} UTC).",
                # Our own recording, not an upload: a long flight may pass the upload cap.
                max_bytes=out.stat().st_size + 1,
            )
        session["mediaId"], session["recording"] = record.id, "saved"
        for p in parts:
            p.unlink(missing_ok=True)
        logger.info(f"[feed-history] {session['label']}: recording saved as media {record.id}")
    except Exception as exc:  # noqa: BLE001 - a failed recording must not lose the session
        logger.warning(f"[feed-history] {session['label']}: recording not saved ({exc})")
        session["recording"] = "failed"
    finally:
        out.unlink(missing_ok=True)
        (RECORDINGS_DIR / f"{session['id']}.txt").unlink(missing_ok=True)
        _save(session)
        _prune()


def _prune() -> None:
    """Keeps raw recordings under RECORDINGS_MAX_GB, oldest first out."""
    if not RECORDINGS_DIR.is_dir():
        return
    files = sorted((p for p in RECORDINGS_DIR.rglob("*.mp4")), key=lambda p: p.stat().st_mtime)
    total = sum(p.stat().st_size for p in files)
    for p in files:
        if total <= RECORDINGS_MAX_BYTES:
            break
        total -= p.stat().st_size
        p.unlink(missing_ok=True)


def list_for(agency_id: str | None, limit: int = 100) -> list[dict]:
    """An agency's sessions, newest first; the ones still running say so."""
    if agency_id is None:
        return []
    running = {s["id"] for s in _open.values()}
    rows = [s for s in _read() if s.get("agencyId") == str(agency_id)]
    out = []
    for s in reversed(rows[-limit:]):
        s = dict(s)
        s["live"] = s["id"] in running
        if s["live"]:
            s["durationS"] = round(time.time() - _open[s["feedId"]]["_t0"], 1)
        out.append(s)
    return out


def reset() -> None:
    """Test hook."""
    _open.clear()
