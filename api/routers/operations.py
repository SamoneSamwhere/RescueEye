"""
/operations - organizations working the same area (services/response/operations_registry.py).

  PUT    /operations/mine     share this agency's open incidents and responder positions
  DELETE /operations/mine     stop sharing (the console closed or the operation ended)
  GET    /operations/nearby   other agencies near this agency's open incidents, lead marked
  POST   /operations/demo     place a sample organization near a point (rehearsal)
  DELETE /operations/demo     end the sample organization's operation
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException

from routers.deps import require_roles
from services.accounts import auth, validation
from services.response import operations_registry as ops
from services.system import supabase_db

router = APIRouter()
COMMAND = require_roles("COMMAND_STAFF", "AGENCY_ADMIN", "SYSTEM_ADMIN")


def _agency(user: auth.Principal) -> str:
    if not user.agency_id:
        raise HTTPException(403, "Only an agency's staff can share or see operations.")
    return str(user.agency_id)


async def _registered_name(agency_id: str | None) -> str | None:
    """
    A real agency is always shown under its registered name, never one the
    browser sends - otherwise an agency could appear to others as someone else.
    Demo agencies have no database row and keep the name they send.
    """
    if not agency_id or not str(agency_id).isdigit():
        return None
    try:
        rows = await supabase_db.select("agency", id=int(agency_id))
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured):
        rows = []
    if not rows or not rows[0].get("name"):
        raise HTTPException(503, "Could not confirm your agency's name. Try again.")
    return str(rows[0]["name"])


@router.put("/mine")
async def share_operation(payload: dict = Body(...), user: auth.Principal = Depends(COMMAND)):
    """Body: {"agencyName", "incidents": [{id, lat, lng, verifiedAt}], "responders": [{lat, lng, busy}]}."""
    name = await _registered_name(user.agency_id) or str(payload.get("agencyName") or "")
    snap = ops.report(_agency(user), name, payload.get("incidents"), payload.get("responders"))
    return {"ok": True, "incidents": len(snap.incidents), "responders": len(snap.responders)}


@router.delete("/mine")
async def stop_sharing(user: auth.Principal = Depends(COMMAND)):
    ops.withdraw(_agency(user))
    return {"ok": True}


@router.get("/nearby")
async def nearby_agencies(user: auth.Principal = Depends(COMMAND)):
    return ops.nearby(_agency(user))


def _offset(lat: float, lng: float, east_m: float, north_m: float) -> dict:
    return {"lat": lat + north_m / 111_320,
            "lng": lng + east_m / (111_320 * math.cos(math.radians(lat)))}


@router.post("/demo")
async def place_demo_agency(payload: dict = Body(...), user: auth.Principal = Depends(COMMAND)):
    """
    A sample second organization ~400 m from a point (your incident), for
    rehearsing a multi-agency response. {"lat", "lng", "lead": true} makes it
    the lead (its incident predates yours); false makes it a supporting one.

    Like the demo casualty, it needs no demo mode: it is shown only to the
    agency that placed it, so no other organization ever sees it.
    """
    me = _agency(user)
    if payload.get("lat") is None or payload.get("lng") is None:
        raise HTTPException(422, "'lat' and 'lng' are required.")
    try:
        lat, lng = validation.lat_lng(payload["lat"], payload["lng"])
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    lead = bool(payload.get("lead", True))
    try:
        slot = int(payload.get("slot", 1))
    except (TypeError, ValueError):
        slot = 1
    if slot not in (1, 2):
        raise HTTPException(422, "'slot' must be 1 or 2.")
    # Leading means its incident predates every one of yours here; supporting, that it came after.
    mine = [a for a in ops.nearby(me)["agencies"] if a["isSelf"]]
    times = []
    for i in (mine[0]["incidents"] if mine else []):
        try:
            t = datetime.fromisoformat(str(i.get("verifiedAt")).replace("Z", "+00:00"))
            times.append(t if t.tzinfo else t.replace(tzinfo=timezone.utc))
        except ValueError:
            pass
    now = datetime.now(timezone.utc)
    if lead:
        when = (min(times) if times else now) - timedelta(hours=1)
    else:
        when = max([*times, now]) + timedelta(minutes=1)
    offset = (300, 250) if slot == 1 else (-300, -250)
    incident = {**_offset(lat, lng, *offset), "id": f"demo-{slot}", "verifiedAt": when.isoformat()}
    responder_offsets = (
        ((260, 180, True), (340, 300, True), (380, 140, True), (-200, 420, False))
        if slot == 1
        else ((-260, -180, True), (-340, -300, True), (-380, -140, True), (200, -420, False))
    )
    responders = [{**_offset(lat, lng, e, n), "busy": b} for e, n, b in responder_offsets]
    names = ("Banilad Volunteer Rescue Unit (demo)", "Cebu Central Rescue Team (demo)")
    ops.report(ops.demo_agency_id(me, slot), names[slot - 1], [incident], responders,
               demo=True, visible_to=me)
    return ops.nearby(me)

@router.delete("/demo")
async def end_demo_agency(slot: int | None = None, user: auth.Principal = Depends(COMMAND)):
    me = _agency(user)
    if slot is not None:
        if slot not in (1, 2):
            raise HTTPException(422, "'slot' must be 1 or 2.")
        ops.withdraw(ops.demo_agency_id(me, slot))
    else:
        ops.withdraw(ops.demo_agency_id(me, 1))
        ops.withdraw(ops.demo_agency_id(me, 2))
    return ops.nearby(me)
