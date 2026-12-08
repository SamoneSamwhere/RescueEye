"""
PUT /missions/{id} - write a mission's latest state back and push it live.
GET /missions      - every mission state held, for a client that needs to catch up.

Every mission change in the web app (dispatch, accept, decline, start
navigation, arrive on-site, rescue complete) is written here as it happens,
then broadcast over WebSocket so Command Staff and the responder see it at once.
"""
from __future__ import annotations

import logging
import os

from fastapi import APIRouter, Body, Depends, HTTPException

from routers.deps import current_user
from services.accounts import auth
from services.response import mission_store, responder_registry
from services.system import live_hub, supabase_db

logger = logging.getLogger("rescueeye.missions")

# "Arrive On-Site" is allowed this close to the incident (src/lib/navigation.ts
# ARRIVE_RADIUS_M), plus slack for the server's copy of the position being a
# few seconds older than the phone's.
ARRIVE_RADIUS_M = float(os.getenv("ARRIVE_RADIUS_M", "100"))
ARRIVE_SLACK_M = float(os.getenv("ARRIVE_SLACK_M", "50"))


async def _incident_location(incident_id: str, agency_id: str | None) -> tuple[float, float] | None:
    """Where a real agency's incident is, or None when it is not known here (demo data, no database)."""
    if not agency_id or not str(agency_id).isdigit():
        return None
    try:
        rows = await supabase_db.select("incident", id=incident_id)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[missions] could not read incident {incident_id}: {exc}")
        return None
    if not rows or rows[0].get("lat") is None or rows[0].get("lng") is None:
        return None
    return float(rows[0]["lat"]), float(rows[0]["lng"])


async def _check_arrival(mission: dict, user: auth.Principal) -> None:
    """ON_SITE needs the responder's last reported position within reach of the incident."""
    where = await _incident_location(str(mission.get("incidentId")), user.agency_id)
    if where is None:
        return
    me = next((p for p in responder_registry.active(user.agency_id) if p.responder_id == user.user_id), None)
    if me is None:
        raise HTTPException(422, "Your location is not known yet. Turn on location and try again.")
    distance = responder_registry.haversine_m(me.lat, me.lng, where[0], where[1])
    if distance > ARRIVE_RADIUS_M + ARRIVE_SLACK_M:
        raise HTTPException(422, f"You are {distance:.0f} m from the incident. "
                                 f"Arrive On-Site unlocks within {ARRIVE_RADIUS_M:.0f} m.")

router = APIRouter()


@router.put("/{mission_id}")
async def put_mission(
    mission_id: str, mission: dict = Body(...), user: auth.Principal = Depends(current_user),
) -> dict:
    if str(mission.get("id")) != mission_id:
        raise HTTPException(422, "mission id in the body does not match the URL")
    await mission_store.load_agency(user.agency_id)
    existing = mission_store.get(mission_id)
    if existing is not None and mission_store.agency_of(mission_id) not in (None, user.agency_id):
        raise HTTPException(403, "This mission belongs to another agency.")
    try:
        if user.role == "FIELD_RESPONDER":
            # Responders move their own missions along, one step at a time.
            own = existing is not None and str(existing.get("responderUserId")) == user.user_id
            if not own or str(mission.get("responderUserId")) != user.user_id:
                raise HTTPException(403, "You can only update your own missions.")
            update = mission_store.next_state(existing, mission)
            if update["status"] == "ON_SITE" and existing.get("status") != "ON_SITE":
                await _check_arrival(update, user)
        elif user.role in ("COMMAND_STAFF", "AGENCY_ADMIN"):
            # Command Staff dispatch; the responder takes it from there.
            if existing is not None:
                if str(mission.get("status")) == str(existing.get("status")):
                    return existing            # a repeated write-back of the same dispatch
                raise HTTPException(403, "Only the assigned responder can move a mission along.")
            update = mission_store.new_dispatch(mission, user.user_id)
            if mission_store.is_finished(update.get("incidentId", ""), user.agency_id):
                raise HTTPException(409, "The rescue is complete and the incident is closed.")
        else:
            raise HTTPException(403, "Your role is not allowed to do this.")
        stored = mission_store.upsert(update, user.agency_id)
    except mission_store.InvalidMission as exc:
        raise HTTPException(422, str(exc)) from exc
    await mission_store.persist(stored, user.agency_id)
    await live_hub.broadcast({"type": "mission", "mission": stored}, user.agency_id)
    await mission_store.mark_dispatched(stored, user.agency_id)
    for cancelled in await mission_store.finish_incident(stored, user.agency_id):
        await live_hub.broadcast({"type": "mission", "mission": cancelled}, user.agency_id)
    return stored


@router.get("")
async def list_missions(user: auth.Principal = Depends(current_user)) -> dict:
    await mission_store.load_agency(user.agency_id)
    return {"missions": mission_store.all_missions(user.agency_id)}
