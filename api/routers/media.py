"""
/media — recorded drone footage uploaded by Command Staff, kept for later review.

  POST   /media/upload            store a recorded clip
  POST   /media/uploads           start sending a large clip in parts
  POST   /media/uploads/{id}      add one part (then /media/upload with uploadId)
  DELETE /media/uploads/{id}      give up on it
  GET    /media                   list stored clips (newest first)
  GET    /media/stats             library totals
  GET    /media/{id}              one clip's metadata
  GET    /media/{id}/file         play back the clip (supports Range seeking)
  GET    /media/{id}/thumbnail    poster frame
  POST   /media/{id}/frames       capture a still at a timestamp
  GET    /media/{id}/frames       list captured stills
  GET    /media/{id}/frames/{fid} fetch one captured still
  DELETE /media/{id}              remove clip, frames and index entry

Playback is served here rather than as a static mount so that byte-range
requests work: a browser <video> element seeks by asking for ranges, and
without a 206 response the scrubber cannot move.
"""
from __future__ import annotations

import logging
import mimetypes
import os
from pathlib import Path

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from routers.deps import current_user, require_roles
from services.accounts import auth
from services.video import feed_registry as registry
from services.location import dji_meta, video_location
from services.video import feed_history, media_store, upload_parts
from services.response.responder_registry import haversine_m
from services.video.feed_registry import FeedLimitReached
from services.video.media_store import MediaInUse, MediaNotFound, MediaTooLarge, UnsupportedMedia

logger = logging.getLogger("rescueeye.media")
router = APIRouter()

# Uploading, capturing, monitoring and deleting footage is for the people
# running the operation; anyone signed in to the agency may watch it.
MEDIA_MANAGER = Depends(require_roles("COMMAND_STAFF", "AGENCY_ADMIN"))


def _record_for(media_id: str, user: auth.Principal):
    """The clip, if the caller's agency owns it (or it predates agencies). Anything else is a 404."""
    try:
        record = media_store.get_media(media_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    if record.agency_id is not None and record.agency_id != user.agency_id:
        raise HTTPException(404, f"No such media '{media_id}'")
    return record

# 1 MiB per chunk — large enough to keep syscall overhead low, small enough
# that a seek to the end of a long clip doesn't buffer the whole file.
_CHUNK = 1024 * 1024


def _parse_range(header: str, size: int) -> tuple[int, int] | None:
    """'bytes=start-end' -> (start, end) inclusive, or None when unusable."""
    if not header or not header.startswith("bytes="):
        return None
    spec = header[len("bytes="):].split(",")[0].strip()
    start_s, _, end_s = spec.partition("-")
    try:
        if not start_s:                      # suffix form: bytes=-500
            length = int(end_s)
            if length <= 0:
                return None
            start, end = max(size - length, 0), size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else size - 1
    except ValueError:
        return None
    if start > end or start >= size:
        return None
    return start, min(end, size - 1)


def _ranged_file_response(path: Path, request: Request, content_type: str) -> Response:
    size = path.stat().st_size
    rng = _parse_range(request.headers.get("range", ""), size)

    if rng is None:
        return FileResponse(path, media_type=content_type,
                            headers={"Accept-Ranges": "bytes"})

    start, end = rng
    length = end - start + 1

    def _iter():
        with path.open("rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(_CHUNK, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(
        _iter(),
        status_code=206,
        media_type=content_type,
        headers={
            "Content-Range":  f"bytes {start}-{end}/{size}",
            "Accept-Ranges":  "bytes",
            "Content-Length": str(length),
        },
    )


# ── Upload ────────────────────────────────────────────────────────────────────

# Footage must have been filmed this close to the incident it is filed under.
# A drone surveying a site ranges a few hundred metres from it; past this the
# clip is of somewhere else.
MEDIA_MAX_DISTANCE_M = float(os.getenv("MEDIA_MAX_DISTANCE_M", "1000"))
_MAX_CAPTIONS_BYTES = 20 * 1024 * 1024


def _distance_to(geo: video_location.VideoGeo, lat: float, lng: float) -> float:
    """Closest the footage came to a point: a drone track only has to pass by it."""
    points = [(p[1], p[2]) for p in geo.track] or [(geo.lat, geo.lng)]
    return min(haversine_m(a, b, lat, lng) for a, b in points)


class StartUpload(BaseModel):
    name: str
    size: int
    contentType: str = "video/mp4"


@router.post("/uploads", status_code=201)
async def start_upload(body: StartUpload, user: auth.Principal = MEDIA_MANAGER):
    """Opens an upload sent in parts, for clips over the tunnel's 100 MB request limit."""
    if user.agency_id is None:
        raise HTTPException(403, "Only agency staff can add footage.")
    try:
        upload = upload_parts.start(user.user_id, body.name, body.contentType or "video/mp4", body.size)
    except MediaTooLarge as exc:
        raise HTTPException(413, str(exc))
    except UnsupportedMedia as exc:
        raise HTTPException(422, str(exc))
    return {"uploadId": upload.id, "partBytes": upload_parts.PART_BYTES}


@router.post("/uploads/{upload_id}")
async def add_upload_part(upload_id: str, offset: int = Form(...), part: UploadFile = File(...),
                          user: auth.Principal = MEDIA_MANAGER):
    try:
        received = await run_in_threadpool(upload_parts.add_part, upload_id, user.user_id, offset, part.file)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    except UnsupportedMedia as exc:
        raise HTTPException(422, str(exc))
    return {"received": received}


@router.delete("/uploads/{upload_id}")
async def cancel_upload(upload_id: str, user: auth.Principal = MEDIA_MANAGER):
    try:
        upload_parts.cancel(upload_id, user.user_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    return {"ok": True}


@router.post("/upload", status_code=201)
async def upload_media(
    file: UploadFile | None = File(None),
    uploadId: str | None = Form(None),      # instead of `file`: a clip already sent in parts
    incidentId: str | None = Form(None),
    incidentLat: float | None = Form(None),
    incidentLng: float | None = Form(None),
    droneId: str = Form(...),
    captions: UploadFile | None = File(None),
    simulateLocation: bool = Form(False),
    agencyId: str | None = Form(None),      # ignored: always the uploader's own agency
    uploadedBy: str | None = Form(None),    # ignored: always the signed-in user
    uploadedByName: str | None = Form(None),
    note: str = Form(""),
    user: auth.Principal = MEDIA_MANAGER,
):
    """
    Stores a recorded clip, optionally filed under the incident it was filmed at.

    Where it was filmed is read from the video (services/location/video_location.py),
    or from DJI's .SRT flight captions uploaded as `captions`.

    With an incident: footage filmed more than MEDIA_MAX_DISTANCE_M from it is
    refused, and so is footage with no position at all - unless
    `simulateLocation` is set, which places it at the incident and marks it
    as simulated, for demos.

    Without one, it is survey footage: a flight recorded before anyone knew
    there was a casualty, uploaded so the AI can look for one. It keeps the
    position the video carries, or none ("location unknown") - a casualty
    found in it can still be verified with a location entered by hand. It can
    be filed under an incident later (PATCH /media/{id}/incident).
    """
    if (file is None) == (not uploadId):
        raise HTTPException(422, "Choose a video file.")
    if not droneId.strip():
        raise HTTPException(422, "Choose the drone that recorded this video.")
    has_incident = bool((incidentId or "").strip())
    if has_incident:
        if incidentLat is None or incidentLng is None:
            raise HTTPException(422, "The incident's location is required.")
        if not (-90 <= incidentLat <= 90 and -180 <= incidentLng <= 180):
            raise HTTPException(422, "The incident's location is out of range.")
    if user.agency_id is None:
        raise HTTPException(403, "Only agency staff can add footage.")
    captions_text = None
    if captions is not None and captions.filename:
        raw = await captions.read(_MAX_CAPTIONS_BYTES + 1)
        if len(raw) > _MAX_CAPTIONS_BYTES:
            raise HTTPException(422, "The caption file is too large to be a DJI .SRT log.")
        captions_text = raw.decode("utf-8", errors="replace")

    def locate(path: Path) -> dict | None:
        geo = video_location.read_location(path, captions_text)
        if not has_incident:
            return geo.to_dict() if geo else None          # survey footage: whatever the video says
        if geo is None:
            if not simulateLocation:
                raise UnsupportedMedia(
                    "This video has no GPS location in it, so there is no way to tell it was filmed "
                    "at the incident. For DJI footage, turn on Video Captions in DJI Fly and upload "
                    "the .SRT file with it - or simulate the location for a demo.")
            geo = video_location.simulated_at(incidentLat, incidentLng)
        else:
            distance = _distance_to(geo, incidentLat, incidentLng)
            if distance > MEDIA_MAX_DISTANCE_M:
                raise UnsupportedMedia(
                    f"This video was filmed {distance / 1000:.1f} km from the incident "
                    f"(at {geo.lat:.5f}, {geo.lng:.5f}). Only footage from within "
                    f"{MEDIA_MAX_DISTANCE_M / 1000:g} km of the incident can be filed under it.")
        return geo.to_dict()

    def store(source, name: str | None, content_type: str | None):
        return media_store.save_upload(
            source,
            name or "upload.mp4",
            content_type=content_type or "video/mp4",
            agency_id=user.agency_id,
            drone_id=droneId.strip()[:64],
            uploaded_by=user.user_id,
            uploaded_by_name=(uploadedByName or "").strip()[:120] or None,
            note=note[:1000],
            incident_id=(incidentId or "").strip()[:64] or None,
            locate=locate,
        )

    def store_parts():
        sent = upload_parts.take(uploadId, user.user_id)
        try:
            with sent.path.open("rb") as source:
                return store(source, sent.name, sent.content_type)
        finally:
            sent.path.unlink(missing_ok=True)

    try:
        if file is not None:
            record = store(file.file, file.filename, file.content_type)
        else:
            # Large by definition: copied off the event loop so live feeds keep running.
            record = await run_in_threadpool(store_parts)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    except MediaTooLarge as exc:
        raise HTTPException(413, str(exc))
    except UnsupportedMedia as exc:
        raise HTTPException(422, str(exc))
    return record.to_dict()


class AttachIncident(BaseModel):
    incidentId: str | None = None
    incidentLat: float | None = None
    incidentLng: float | None = None


@router.patch("/{media_id}/incident")
async def file_under_incident(media_id: str, body: AttachIncident, user: auth.Principal = MEDIA_MANAGER):
    """
    Files survey footage under the incident it turned out to show (or takes it
    off one with incidentId null). Footage whose own position is more than
    MEDIA_MAX_DISTANCE_M from the incident is refused, as at upload.
    """
    record = _record_for(media_id, user)
    incident_id = (body.incidentId or "").strip()[:64] or None
    if incident_id is not None:
        if body.incidentLat is None or body.incidentLng is None:
            raise HTTPException(422, "The incident's location is required.")
        geo = video_location.VideoGeo.from_dict(record.geo)
        if geo is not None and geo.source != "simulated":
            distance = _distance_to(geo, body.incidentLat, body.incidentLng)
            if distance > MEDIA_MAX_DISTANCE_M:
                raise HTTPException(422, f"This video was filmed {distance / 1000:.1f} km from that incident. "
                                         f"Only footage from within {MEDIA_MAX_DISTANCE_M / 1000:g} km can be filed under it.")
    try:
        return media_store.set_incident(media_id, incident_id).to_dict()
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc)) from exc


# ── Listing ───────────────────────────────────────────────────────────────────

@router.get("")
async def list_media(agencyId: str | None = None, sourceType: str | None = None,
                     user: auth.Principal = Depends(current_user)):
    # Always the caller's own agency, whatever `agencyId` the browser sends.
    items = media_store.list_media(agency_id=user.agency_id, source_type=sourceType) if user.agency_id else []
    return {"items": [m.to_dict() for m in items], "count": len(items)}


@router.get("/stats")
async def media_stats(user: auth.Principal = Depends(current_user)):
    return media_store.stats(user.agency_id)


@router.get("/{media_id}")
async def get_media(media_id: str, user: auth.Principal = Depends(current_user)):
    return _record_for(media_id, user).to_dict()


# ── Playback ──────────────────────────────────────────────────────────────────

@router.get("/{media_id}/file")
async def get_media_file(media_id: str, request: Request, user: auth.Principal = Depends(current_user)):
    record = _record_for(media_id, user)
    try:
        path = media_store.media_path(media_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    guessed = record.content_type or mimetypes.guess_type(path.name)[0] or "video/mp4"
    return _ranged_file_response(path, request, guessed)


@router.get("/{media_id}/thumbnail")
async def get_media_thumbnail(media_id: str, user: auth.Principal = Depends(current_user)):
    _record_for(media_id, user)
    try:
        path = media_store.thumbnail_path(media_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    except UnsupportedMedia as exc:
        raise HTTPException(422, str(exc))
    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=3600"})


# ── Captured frames ───────────────────────────────────────────────────────────

@router.post("/{media_id}/frames", status_code=201)
async def capture_media_frame(media_id: str, payload: dict = Body(default={}),
                              user: auth.Principal = MEDIA_MANAGER):
    """Extracts a still at `tSec` and keeps it with the clip for later review."""
    _record_for(media_id, user)
    try:
        t = float(payload.get("tSec", 0) or 0)
    except (TypeError, ValueError):
        raise HTTPException(400, "'tSec' must be a number.")
    if not (0 <= t < 24 * 3600):
        raise HTTPException(400, "'tSec' must be a time within the clip.")
    try:
        frame = media_store.capture_frame(media_id, t, note=str(payload.get("note", ""))[:1000])
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    except UnsupportedMedia as exc:
        raise HTTPException(422, str(exc))
    return frame.__dict__


@router.get("/{media_id}/frames")
async def list_media_frames(media_id: str, user: auth.Principal = Depends(current_user)):
    record = _record_for(media_id, user)
    return {"items": [f.__dict__ for f in record.frames], "count": len(record.frames)}


@router.get("/{media_id}/frames/{frame_id}")
async def get_media_frame(media_id: str, frame_id: str, user: auth.Principal = Depends(current_user)):
    _record_for(media_id, user)
    try:
        path = media_store.frame_path(media_id, frame_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=3600"})


# ── Hand-off to Live Monitoring ───────────────────────────────────────────────

@router.post("/{media_id}/monitor", status_code=201)
async def monitor_media(media_id: str, user: auth.Principal = MEDIA_MANAGER):
    """
    Opens a stored clip as a feed so it plays on Live Monitoring and the AI can
    run against it, exactly as a live drone feed would.

    The feed is created from the file's path on the server rather than having
    the browser supply one — the media id is the only handle a client needs,
    and the on-disk layout stays private to the API.

    Re-monitoring a clip that is already open returns the existing feed instead
    of opening a duplicate panel for the same footage.
    """
    record = _record_for(media_id, user)
    try:
        path = media_store.media_path(media_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))

    for feed in registry.list_feeds():
        if feed.source == str(path) and registry.visible_to(feed, user.agency_id):
            return {"feed": feed.to_dict(), "mediaId": media_id, "reused": True}

    try:
        feed = registry.add_feed(source=str(path), label=record.original_name, kind="upload",
                                 agency_id=user.agency_id)
    except FeedLimitReached as exc:
        raise HTTPException(409, str(exc))
    # Detections from this clip are placed where the video says it was filmed.
    feed.media_id = media_id
    feed.media_drone_id = record.drone_id
    feed.geo = video_location.VideoGeo.from_dict(record.geo)
    if feed.geo and feed.geo.method == "dji_meta" and feed.geo.pitch_at(0.0) is None:
        # Stored before the camera's tilt was read from the flight log.
        feed.geo.track = await run_in_threadpool(dji_meta.read_track, path) or feed.geo.track
    feed.duration_sec = record.duration_sec
    return {"feed": feed.to_dict(), "mediaId": media_id, "reused": False}


# ── Removal ───────────────────────────────────────────────────────────────────

@router.delete("/{media_id}")
async def delete_media(media_id: str, user: auth.Principal = MEDIA_MANAGER):
    _record_for(media_id, user)
    # Close any feed still playing this clip first: on Windows the running
    # FFmpeg process holds the file open, and the unlink would fail.
    try:
        path = str(media_store.media_path(media_id))
        for feed in registry.list_feeds():
            if feed.source == path:
                registry.remove_feed(feed.id)
    except MediaNotFound:
        pass          # no file to release; delete_media below reports the 404

    try:
        # Off the event loop: it waits for a locked file to be let go, and a
        # playback response can only let go of it while the loop is running.
        await run_in_threadpool(media_store.delete_media, media_id)
    except MediaNotFound as exc:
        raise HTTPException(404, str(exc))
    except MediaInUse as exc:
        raise HTTPException(409, str(exc))
    feed_history.recording_removed(media_id)
    return {"ok": True, "removed": media_id}
