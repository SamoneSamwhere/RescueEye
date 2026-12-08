"""
Large uploads, received in parts.

The online site reaches this API through a Cloudflare tunnel, which refuses any
request over 100 MB. A bigger clip is sent as a series of small requests, each
naming the byte offset it starts at, and put together in data/media/incoming/.
POST /media/upload then takes the finished file by its upload id.

Which uploads are open is kept in memory: after an API restart an unfinished
one has to be started again.
"""
from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import BinaryIO

from services.video import media_store
from services.video.media_store import MediaNotFound, MediaTooLarge, UnsupportedMedia

# Small enough that a slow connection finishes one well inside Cloudflare's
# time limits, and that a dropped one costs little to send again.
PART_BYTES = 8 * 1024 * 1024
# An upload with no new part for this long was abandoned.
STALE_S = 2 * 3600


@dataclass
class PartialUpload:
    id: str
    user_id: str
    name: str
    content_type: str
    size: int
    path: Path
    received: int = 0
    touched: float = field(default_factory=time.time)


_lock = threading.Lock()
_open: dict[str, PartialUpload] = {}


def _remove_stale(folder: Path) -> None:
    """Drops abandoned uploads, and files left by an earlier run of the API."""
    cutoff = time.time() - STALE_S
    for upload in [u for u in _open.values() if u.touched < cutoff]:
        del _open[upload.id]
    for path in folder.glob("*.part"):
        try:
            if path.stem not in _open and path.stat().st_mtime < cutoff:
                path.unlink()
        except OSError:
            pass        # still held open; the next upload tries again


def start(user_id: str, name: str, content_type: str, size: int) -> PartialUpload:
    ext = Path(name).suffix.lower()
    if ext not in media_store.ALLOWED_VIDEO_EXTS:
        raise UnsupportedMedia(f"Unsupported file type '{ext or 'unknown'}'. "
                               f"Allowed: {', '.join(sorted(media_store.ALLOWED_VIDEO_EXTS))}")
    if size <= 0:
        raise UnsupportedMedia("Uploaded file is empty.")
    if size > media_store.MAX_UPLOAD_BYTES:
        raise MediaTooLarge(f"File too large. The limit is {media_store.MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")

    folder = media_store.MEDIA_DIR / "incoming"
    folder.mkdir(parents=True, exist_ok=True)
    upload_id = secrets.token_hex(16)
    upload = PartialUpload(upload_id, user_id, name, content_type, size, folder / f"{upload_id}.part")
    with _lock:
        _remove_stale(folder)
        upload.path.touch()
        _open[upload_id] = upload
    return upload


def _get(upload_id: str, user_id: str) -> PartialUpload:
    upload = _open.get(upload_id)
    if upload is None or upload.user_id != user_id:
        raise MediaNotFound("This upload is no longer open on the server. Please upload the video again.")
    return upload


def add_part(upload_id: str, user_id: str, offset: int, part: BinaryIO) -> int:
    """
    Writes one part and returns how many bytes have arrived so far.

    Sending a part again is harmless: the browser does so when the connection
    drops before it hears that the part arrived.
    """
    data = part.read(PART_BYTES + 1)
    with _lock:
        upload = _get(upload_id, user_id)
        if not data or len(data) > PART_BYTES or offset < 0 or offset + len(data) > upload.size:
            raise UnsupportedMedia("This part does not fit the video being uploaded.")
        if offset > upload.received:
            raise UnsupportedMedia("A part of the video is missing. Please upload it again.")
        with upload.path.open("r+b") as out:
            out.seek(offset)
            out.write(data)
        upload.received = max(upload.received, offset + len(data))
        upload.touched = time.time()
        return upload.received


def take(upload_id: str, user_id: str) -> PartialUpload:
    """Closes a complete upload and hands over its file, which the caller must delete."""
    with _lock:
        upload = _get(upload_id, user_id)
        if upload.received != upload.size:
            raise UnsupportedMedia("The video has not fully arrived. Please upload it again.")
        return _open.pop(upload_id)


def cancel(upload_id: str, user_id: str) -> None:
    with _lock:
        upload = _get(upload_id, user_id)
        del _open[upload_id]
        upload.path.unlink(missing_ok=True)
