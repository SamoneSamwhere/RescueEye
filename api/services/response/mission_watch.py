"""
Follow-up when a dispatch goes unanswered.

A dispatched responder who never answers - phone off, no signal, SMS failed -
used to leave the casualty waiting until someone happened to notice. This
watches every mission and steps in once, per mission, when:

  - it is still PENDING ESCALATE_AFTER_S after dispatch (no answer);
  - it was DECLINED and nobody else is on that incident;
  - both its SMS and app alert failed (early: there is no point waiting).

Stepping in means: Command Staff of that agency are warned over the live
socket ("mission_unanswered"), and for a real agency the next nearest
available Field Responder is dispatched automatically - a new PENDING mission
plus SMS / app alerts (alert_service.dispatch) - up to MAX_AUTO_REDISPATCH
times per incident. Demo agencies get the warning only (their incidents and
responders live in the web app).

  MISSION_WATCH        "true" (default) runs it
  ESCALATE_AFTER_S     120
  MAX_AUTO_REDISPATCH  3
"""
from __future__ import annotations

import asyncio
import logging
import os
import uuid
from datetime import datetime, timezone

from services.accounts import agency_people
from services.response import mission_store, responder_registry
from services.system import live_hub, supabase_db

logger = logging.getLogger("rescueeye.mission_watch")

ENABLED = os.getenv("MISSION_WATCH", "true").strip().lower() == "true"
ESCALATE_AFTER_S = float(os.getenv("ESCALATE_AFTER_S", "120"))
MAX_AUTO_REDISPATCH = int(os.getenv("MAX_AUTO_REDISPATCH", "3"))
POLL_S = float(os.getenv("MISSION_WATCH_POLL_S", "15"))
ACTIVE = {"PENDING", "ACCEPTED", "EN_ROUTE", "ON_SITE"}

_escalated: set[str] = set()                 # mission ids already handled
_redispatched: dict[str, int] = {}           # incident id -> automatic dispatches made
_failed_channels: dict[tuple[str, str], set[str]] = {}   # (incident, responder) -> failed channels
# (agency, incident id) -> warning nobody else could be dispatched for, replayed to consoles that connect later.
_unattended: dict[tuple[str, str], dict] = {}
_task: asyncio.Task | None = None
_stop: asyncio.Event | None = None


def reset() -> None:
    """Test hook."""
    _escalated.clear()
    _redispatched.clear()
    _failed_channels.clear()
    _unattended.clear()


def unattended(agency_id) -> list[dict]:
    """The agency's incidents still left for Command Staff to assign, newest first."""
    mine = [w for (agency, _), w in _unattended.items() if agency == str(agency_id)]
    return sorted(mine, key=lambda w: w["at"], reverse=True)


def delivery_failed(incident_id, recipient_id, channel: str) -> None:
    """alert_service reports an alert that finally failed (SMS after its retry, or PUSH)."""
    _failed_channels.setdefault((str(incident_id), str(recipient_id)), set()).add(channel)


def delivery_confirmed(incident_id, recipient_id, channel: str) -> None:
    """An alert counted as failed did arrive after all."""
    _failed_channels.get((str(incident_id), str(recipient_id)), set()).discard(channel)


def _age_s(mission: dict, now: datetime) -> float:
    try:
        sent = datetime.fromisoformat(str(mission.get("dispatchedAt")).replace("Z", "+00:00"))
    except ValueError:
        return 0.0
    if sent.tzinfo is None:
        sent = sent.replace(tzinfo=timezone.utc)
    return (now - sent).total_seconds()


def due(missions: list[dict], now: datetime | None = None) -> list[tuple[dict, str]]:
    """The missions to step in on now, each with the reason."""
    now = now or datetime.now(timezone.utc)
    # Someone is on it, or the rescue is over: an earlier decline needs no follow-up.
    covered = {str(m.get("incidentId")) for m in missions if m.get("status") in ACTIVE | {"COMPLETED"}}
    out = []
    for m in missions:
        mid = str(m.get("id"))
        if mid in _escalated:
            continue
        status = m.get("status")
        key = (str(m.get("incidentId")), str(m.get("responderUserId")))
        if status == "PENDING" and {"SMS", "PUSH"} <= _failed_channels.get(key, set()):
            out.append((m, "alerts_failed"))
        elif status == "PENDING" and _age_s(m, now) >= ESCALATE_AFTER_S:
            out.append((m, "no_answer"))
        elif status == "DECLINED":
            others = [o for o in missions if str(o.get("incidentId")) == key[0] and o is not m
                      and o.get("status") in ACTIVE]
            if not others and key[0] not in covered:
                out.append((m, "declined"))
    return out


async def _incident(incident_id: str) -> dict | None:
    if not str(incident_id).isdigit():
        return None
    rows = await supabase_db.select("incident", id=int(incident_id))
    return rows[0] if rows else None


async def next_responder(agency_id: str, incident: dict, missions: list[dict]) -> str | None:
    """The nearest of the agency's Field Responders who is free and not yet tried for this incident."""
    own = await agency_people.responder_ids(agency_id)
    if not own:
        return None
    busy = {str(m.get("responderUserId")) for m in missions if m.get("status") in ACTIVE}
    tried = {str(m.get("responderUserId")) for m in missions
             if str(m.get("incidentId")) == str(incident["id"])}
    free = own - busy - tried
    if not free:
        return None
    positions = {p.responder_id: p for p in responder_registry.active(agency_id)}
    lat, lng = float(incident["lat"]), float(incident["lng"])

    def distance(rid: str) -> float:
        p = positions.get(rid)
        return responder_registry.haversine_m(p.lat, p.lng, lat, lng) if p else float("inf")

    # Nearest with a known position first; anyone free is better than no one.
    return min(sorted(free), key=distance)


async def escalate(mission: dict, reason: str) -> dict | None:
    """Warns Command Staff and, for a real agency, dispatches the next responder. Returns the new mission."""
    _escalated.add(str(mission.get("id")))
    agency = mission_store.agency_of(str(mission.get("id")))
    if not agency:
        return None
    incident_id = str(mission.get("incidentId"))
    new_mission = None
    if str(agency).isdigit() and _redispatched.get(incident_id, 0) < MAX_AUTO_REDISPATCH:
        incident = await _incident(incident_id)
        if incident and incident.get("status") != "RESOLVED":
            missions = mission_store.all_missions(agency)
            rid = await next_responder(agency, incident, missions)
            if rid is not None:
                new_mission = await _dispatch(agency, incident, mission, rid)
    if new_mission:
        _unattended.pop((str(agency), incident_id), None)
    else:
        _unattended[(str(agency), incident_id)] = {
            "incidentId": incident_id, "missionId": str(mission.get("id")), "reason": reason,
            "at": datetime.now(timezone.utc).isoformat(),
        }
    await live_hub.broadcast({
        "type": "mission_unanswered", "reason": reason, "mission": mission,
        "redispatchedTo": new_mission.get("responderUserId") if new_mission else None,
    }, agency)
    logger.warning(f"[mission-watch] mission {mission.get('id')} ({reason}) - "
                   + (f"re-dispatched to {new_mission['responderUserId']}" if new_mission
                      else "Command Staff warned, no automatic re-dispatch"))
    return new_mission


async def _dispatch(agency: str, incident: dict, previous: dict, responder_id: str) -> dict | None:
    from services.response import alert_service

    dispatcher = str(previous.get("dispatchedByUserId") or "")
    mission = {
        "id": f"mission-auto-{uuid.uuid4().hex[:10]}",
        "incidentId": str(incident["id"]),
        "responderUserId": responder_id,
        "dispatchedByUserId": dispatcher,
        "status": "PENDING",
        "dispatchedAt": datetime.now(timezone.utc).isoformat(),
    }
    if previous.get("teamId"):
        mission["teamId"] = previous["teamId"]
    stored = mission_store.upsert(mission, agency)
    await mission_store.persist(stored, agency)
    await live_hub.broadcast({"type": "mission", "mission": stored}, agency)
    _redispatched[str(incident["id"])] = _redispatched.get(str(incident["id"]), 0) + 1
    if dispatcher.isdigit() and responder_id.isdigit():
        try:
            await alert_service.dispatch(int(incident["id"]), [int(responder_id)], int(dispatcher),
                                         agency_id=agency)
        except Exception:  # noqa: BLE001 - the mission stands; the alert failure is logged
            logger.exception(f"[mission-watch] alerts for automatic mission {mission['id']} failed")
    return stored


async def check_once(now: datetime | None = None) -> int:
    handled = 0
    for mission, reason in due(mission_store.all_missions(), now):
        try:
            await escalate(mission, reason)
            handled += 1
        except Exception:  # noqa: BLE001
            logger.exception(f"[mission-watch] could not follow up mission {mission.get('id')}")
    return handled


async def _loop() -> None:
    assert _stop is not None
    while not _stop.is_set():
        await check_once()
        try:
            await asyncio.wait_for(_stop.wait(), timeout=POLL_S)
        except asyncio.TimeoutError:
            pass


def start() -> None:
    global _task, _stop
    if not ENABLED or (_task is not None and not _task.done()):
        return
    _stop = asyncio.Event()
    _task = asyncio.create_task(_loop())


async def stop() -> None:
    global _task
    if _task is None:
        return
    assert _stop is not None
    _stop.set()
    try:
        await asyncio.wait_for(_task, timeout=5)
    except (asyncio.TimeoutError, asyncio.CancelledError):
        _task.cancel()
    _task = None
