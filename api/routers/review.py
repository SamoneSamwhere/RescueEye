"""
Detections awaiting (or after) Command Staff review, saved per agency.

PUT /review/detections/{id}   save a detection's latest state (new, verdict refreshed, verified, rejected)
PUT /review/detections/{id}/location   pinpoint it on the map, or correct where it is (Command Staff)
GET /review/detections        the caller's agency's detections, newest first

The web app creates and reviews detections; this is where they persist, so a
refreshed browser or a second Command Staff screen sees the same queue
(supabase/migrations/08_detections_missions.sql). Demo-mode agencies are not
saved: their detections stay in the browser as before.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Body, Depends, HTTPException

from routers.deps import require_roles
from services.accounts import auth, validation
from services.detection import detection_location
from services.system import live_hub, supabase_db

logger = logging.getLogger("rescueeye.review")
router = APIRouter()

STAFF = require_roles("COMMAND_STAFF", "AGENCY_ADMIN")
STATUSES = {"PENDING", "VERIFIED", "REJECTED"}
MAX_LISTED = 500


def _real_agency(user: auth.Principal) -> int | None:
    return int(user.agency_id) if user.agency_id and user.agency_id.isdigit() else None


@router.put("/detections/{detection_id}")
async def save_detection(
    detection_id: str,
    body: dict = Body(...),
    user: auth.Principal = Depends(STAFF),
) -> dict:
    """Body: {"detection": {...src/types/detection.ts...}, "mediaAsset": {...} | null}."""
    detection = body.get("detection")
    if not isinstance(detection, dict) or str(detection.get("id")) != detection_id:
        raise HTTPException(422, "'detection' must be an object whose id matches the URL")
    status = detection.get("validationStatus")
    if status not in STATUSES:
        raise HTTPException(422, f"unknown validationStatus {status!r}")
    detected_at = detection.get("detectedAt")
    if not isinstance(detected_at, str) or not detected_at:
        raise HTTPException(422, "'detectedAt' is required")

    agency = _real_agency(user)
    if agency is None:
        return {"saved": False}  # demo mode: nothing to persist to

    existing = await _run(supabase_db.select("review_detection", id=detection_id))
    if existing and existing[0]["agencyId"] != agency:
        raise HTTPException(403, "This detection belongs to another agency.")
    if existing and existing[0]["validationStatus"] != "PENDING" and status == "PENDING":
        # A late verdict refresh from the live feed must not reopen a reviewed detection.
        return {"saved": False}

    # A screen may save an automatic location with a record, never replace one that was pinpointed.
    pinned = bool(existing) and existing[0].get("geolocationStatus") == detection_location.MANUALLY_ASSIGNED
    media = body.get("mediaAsset")
    await _run(supabase_db.upsert("review_detection", {
        "id": detection_id,
        "agencyId": agency,
        "validationStatus": status,
        "detectedAt": detected_at,
        "data": detection,
        "mediaAsset": media if isinstance(media, dict) else (existing[0]["mediaAsset"] if existing else None),
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        **({} if pinned else detection_location.columns(detection)),
    }))
    if status == "VERIFIED" and isinstance(detection.get("apiDetectionId"), str):
        from services.detection import detection_store
        try:
            detection_store.keep_snapshot(detection["apiDetectionId"], str(agency))
        except OSError as exc:      # the decision is saved; only its picture is not
            logger.warning(f"[review] picture of {detection_id} not kept: {exc}")
    # Keep the server's own casualty queue (services/detection/detection_persist.py) in
    # step with what screens save and decide.
    from services.detection import detection_persist
    if status != "PENDING":
        detection_persist.reviewed(str(agency), detection_id)
    elif detection.get("category") == "CASUALTY":
        detection_persist.screen_saved(str(agency), detection_id, detection)
    return {"saved": True}


@router.put("/detections/{detection_id}/location")
async def assign_location(
    detection_id: str,
    body: dict = Body(...),
    user: auth.Principal = Depends(require_roles("COMMAND_STAFF")),
) -> dict:
    """
    Body: {"lat", "lng"}: where Command Staff say the casualty or damage is.
    Updates the record in place, however often it is corrected. Once verified,
    its incident moves with it, so responders are sent to the corrected place.
    """
    try:
        lat, lng = validation.lat_lng(body.get("lat"), body.get("lng"))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    lat, lng = round(lat, 7), round(lng, 7)
    agency = _real_agency(user)
    if agency is None or user.db_id is None:
        return {"saved": False}  # demo mode: nothing to persist to

    rows = await _run(supabase_db.select("review_detection", id=detection_id, agencyId=agency))
    if not rows:
        raise HTTPException(404, "No such detection in your agency.")
    row = rows[0]
    if row["validationStatus"] == "REJECTED":
        raise HTTPException(409, "This detection was rejected, so it has no place on the map.")

    now = datetime.now(timezone.utc).isoformat()
    incident_id = str((row.get("data") or {}).get("incidentId") or "")
    incident = None
    if row["validationStatus"] == "VERIFIED" and incident_id.isdigit():
        found = await _run(supabase_db.select("incident", id=int(incident_id), agencyId=agency))
        incident = found[0] if found else None
        if incident and incident.get("status") in ("RESOLVED", "CLOSED"):
            raise HTTPException(409, "This incident is closed, so its location can no longer change.")

    # The detection first: before migration 12 this fails, and must not leave the incident moved alone.
    await _run(supabase_db.update_if("review_detection", detection_id, {
        "lat": lat, "lng": lng, "geolocationStatus": detection_location.MANUALLY_ASSIGNED,
        "locationAssignedBy": user.db_id, "locationAssignedAt": now, "updatedAt": now,
    }, agencyId=agency), "The location could not be saved. Has migration 12 been run?")
    if incident:
        await _run(supabase_db.update("incident", incident["id"], {"lat": lat, "lng": lng, "updatedAt": now}),
                   "The detection was moved but its incident was not. Please confirm the location again.")

    names = await _names([user.db_id])
    position = detection_location.manual(lat, lng, user.db_id, names.get(str(user.db_id)), now)
    from services.detection import detection_persist
    detection_persist.located(str(agency), detection_id, position)
    await live_hub.broadcast({"type": "detection_located", "detectionId": detection_id, "position": position},
                             str(agency))
    if incident:
        await live_hub.broadcast({"type": "incident_updated", "incidentId": incident_id, "lat": lat, "lng": lng},
                                 str(agency))
    return {"saved": True, "position": position}


async def _names(user_ids: list[int]) -> dict[str, str]:
    """Names by user id. Only for display: without them a location is still saved and shown."""
    if not user_ids:
        return {}
    try:
        rows = await supabase_db.select("user", id=user_ids)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[review] names not loaded: {exc}")
        return {}
    named = {str(r["id"]): " ".join(filter(None, (r.get("firstName"), r.get("lastName")))) or r.get("name")
             for r in rows}
    return {k: v for k, v in named.items() if v}


@router.get("/detections")
async def list_detections(user: auth.Principal = Depends(STAFF)) -> dict:
    agency = _real_agency(user)
    if agency is None:
        return {"detections": []}
    rows = await _run(supabase_db.select(
        "review_detection", agencyId=agency, order="detectedAt.desc", limit=MAX_LISTED,
    ))
    names = await _names(sorted({r["locationAssignedBy"] for r in rows if r.get("locationAssignedBy")}))
    return {"detections": [{"detection": detection_location.read(r, names), "mediaAsset": r.get("mediaAsset")}
                           for r in rows]}


async def _run(coro, failed: str = "The detection could not be saved. Has migration 08 been run?"):
    try:
        return await coro
    except supabase_db.DatabaseNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except supabase_db.DatabaseError as exc:
        logger.warning(f"[review] database error: {exc}")
        raise HTTPException(502, failed) from exc
