"""
Latest known state of every mission, as written back by the clients.

The web app owns the mission workflow (which transitions are allowed, who may
make them); this store only records the result of each change so it can be
pushed to every other screen and handed to a page that connects later. Held in
memory for the live snapshot, and saved to the database (see persist /
load_agency below) so a restart does not lose a dispatch's progress.

Missions are stored as the client sends them (camelCase, matching
src/types/mission.ts) so the web app can apply them without translation.
"""
from __future__ import annotations

import threading

VALID_STATUSES = {"PENDING", "ACCEPTED", "DECLINED", "EN_ROUTE", "ON_SITE", "COMPLETED", "CANCELLED"}
REQUIRED_FIELDS = ("id", "incidentId", "responderUserId", "status", "dispatchedAt")

_missions: dict[str, dict] = {}
_agency: dict[str, str | None] = {}  # mission id -> agency it belongs to
_lock = threading.Lock()


class InvalidMission(ValueError):
    pass


# The only moves a mission can make, in order (mirrors the Field Responder
# app, src/features/field-responder/FieldResponderDataProvider.tsx).
TRANSITIONS = {
    "PENDING":   {"ACCEPTED", "DECLINED"},
    "ACCEPTED":  {"EN_ROUTE"},
    "EN_ROUTE":  {"ON_SITE"},
    "ON_SITE":   {"COMPLETED"},
    "DECLINED":  set(),
    "COMPLETED": set(),
    "CANCELLED": set(),  # set only by finish_incident: the rescue ended before they answered
}
WORKING = {"ACCEPTED", "EN_ROUTE", "ON_SITE"}
# The time each status is stamped with.
STATUS_TIME_FIELD = {"ACCEPTED": "acceptedAt", "DECLINED": "declinedAt", "EN_ROUTE": "enRouteAt",
                     "ON_SITE": "onSiteAt", "COMPLETED": "completedAt",
                     "CANCELLED": "cancelledAt"}
# Set by Command Staff at dispatch; the responder can never change them.
DISPATCH_FIELDS = ("id", "incidentId", "responderUserId", "dispatchedByUserId", "dispatchedAt", "teamId")
_KNOWN_FIELDS = set(DISPATCH_FIELDS) | {"status"} | set(STATUS_TIME_FIELD.values())


def new_dispatch(mission: dict, dispatcher_id: str) -> dict:
    """A mission as Command Staff creates it: PENDING, known fields only, dispatched by the caller."""
    if mission.get("status") != "PENDING":
        raise InvalidMission("a new mission starts as PENDING")
    sent_by = mission.get("dispatchedByUserId")
    if sent_by not in (None, "") and str(sent_by) != str(dispatcher_id):
        raise InvalidMission("a mission can only be dispatched in your own name")
    clean = {k: mission[k] for k in DISPATCH_FIELDS if mission.get(k) not in (None, "")}
    clean.update(status="PENDING", dispatchedByUserId=str(dispatcher_id))
    for f in ("id", "incidentId", "responderUserId", "dispatchedAt", "teamId"):
        if f in clean:
            clean[f] = str(clean[f])[:100]
    return clean


def next_state(existing: dict, update: dict) -> dict:
    """
    The responder's update applied to the stored mission: only the next step
    in TRANSITIONS, with only that step's time. Re-sending the current status
    (a retry) changes nothing. Anything else raises InvalidMission.
    """
    for f in DISPATCH_FIELDS:
        sent, kept = update.get(f), existing.get(f)
        if f in update and sent not in (None, "") and str(sent) != str(kept):
            raise InvalidMission(f"'{f}' is set at dispatch and cannot be changed")
    unknown = set(update) - _KNOWN_FIELDS
    if unknown:
        raise InvalidMission(f"unknown mission field(s): {', '.join(sorted(unknown))}")
    old, new = existing.get("status"), update.get("status")
    if new == old:
        return dict(existing)
    if new not in TRANSITIONS.get(old, set()):
        raise InvalidMission(f"a {old} mission cannot become {new}")
    stamp = update.get(STATUS_TIME_FIELD[new])
    if not isinstance(stamp, str) or not stamp or len(stamp) > 40:
        from datetime import datetime, timezone
        stamp = datetime.now(timezone.utc).isoformat()
    return {**existing, "status": new, STATUS_TIME_FIELD[new]: stamp}


def get(mission_id: str) -> dict | None:
    with _lock:
        return _missions.get(str(mission_id))


def agency_of(mission_id: str) -> str | None:
    with _lock:
        return _agency.get(str(mission_id))


def upsert(mission: dict, agency_id: str | None = None) -> dict:
    """Records a mission's latest state, replacing whatever was held for it."""
    missing = [f for f in REQUIRED_FIELDS if not mission.get(f)]
    if missing:
        raise InvalidMission(f"mission is missing {', '.join(missing)}")
    if mission["status"] not in VALID_STATUSES:
        raise InvalidMission(f"unknown mission status {mission['status']!r}")
    stored = dict(mission)
    with _lock:
        _missions[str(stored["id"])] = stored
        if agency_id is not None or str(stored["id"]) not in _agency:
            _agency[str(stored["id"])] = agency_id
    return stored


def all_missions(agency_id: str | None = None) -> list[dict]:
    with _lock:
        if agency_id is None:
            return list(_missions.values())
        return [m for mid, m in _missions.items() if _agency.get(mid) == str(agency_id)]


def reset() -> None:
    """Test hook."""
    with _lock:
        _missions.clear()
        _agency.clear()
        _loaded_agencies.clear()


# ── Database persistence (supabase/migrations/08_detections_missions.sql) ─────
# Memory stays the working copy - it serves the live snapshot instantly - and
# the database is what survives an API restart. Only real agencies (numeric
# ids) are saved; demo-mode missions stay in memory as before.

import logging  # noqa: E402

logger = logging.getLogger("rescueeye.missions")
_loaded_agencies: set[str] = set()


async def persist(mission: dict, agency_id: str | None) -> None:
    """Saves a mission's latest state. A failed write is logged, never raised: the dispatch already happened."""
    if not agency_id or not str(agency_id).isdigit():
        return
    from services.system import supabase_db
    try:
        await supabase_db.upsert("mission", {
            "id": str(mission["id"]),
            "agencyId": int(agency_id),
            "status": mission["status"],
            "data": mission,
            "updatedAt": mission.get("updatedAt") or _utc_now(),
        })
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[missions] could not save mission {mission.get('id')}: {exc}")


async def mark_dispatched(mission: dict, agency_id: str | None) -> None:
    """
    A responder took the mission, so its incident goes from OPEN to ASSIGNED
    (shown as Dispatched). Being alerted is not enough. A failed write is
    logged, never raised; the mission's next step tries again.
    """
    incident_id = str(mission.get("incidentId"))
    if mission.get("status") not in WORKING or not incident_id.isdigit():
        return
    if not agency_id or not str(agency_id).isdigit():
        return
    from services.system import supabase_db
    try:
        rows = await supabase_db.select("incident", id=int(incident_id))
        if rows and str(rows[0]["agencyId"]) == str(agency_id) and rows[0]["status"] == "OPEN":
            await supabase_db.update("incident", int(incident_id), {"status": "ASSIGNED", "updatedAt": _utc_now()})
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[missions] could not mark incident {incident_id} dispatched: {exc}")


def is_finished(incident_id: str, agency_id: str | None) -> bool:
    """Every responder who accepted has completed, and at least one did. Unanswered alerts do not count."""
    if not agency_id:
        return False
    statuses = {m["status"] for m in all_missions(agency_id) if str(m.get("incidentId")) == str(incident_id)}
    return "COMPLETED" in statuses and not statuses & WORKING


async def finish_incident(mission: dict, agency_id: str | None) -> list[dict]:
    """
    Closes the incident when this completed mission was the last one being
    worked, and cancels alerts nobody answered so those responders are free
    again. Returns the cancelled missions, for the caller to broadcast.
    """
    incident_id = str(mission.get("incidentId"))
    if mission.get("status") != "COMPLETED" or not is_finished(incident_id, agency_id):
        return []
    # Before any await, so nobody can accept in between.
    now = _utc_now()
    cancelled = [upsert({**m, "status": "CANCELLED", "cancelledAt": now}, agency_id)
                 for m in all_missions(agency_id)
                 if str(m.get("incidentId")) == incident_id and m["status"] == "PENDING"]
    for m in cancelled:
        await persist(m, agency_id)
    if incident_id.isdigit() and str(agency_id).isdigit():
        from services.system import supabase_db
        try:
            rows = await supabase_db.select("incident", id=int(incident_id))
            if rows and str(rows[0]["agencyId"]) == str(agency_id) and rows[0]["status"] != "RESOLVED":
                await supabase_db.update("incident", int(incident_id), {"status": "RESOLVED", "updatedAt": now})
                logger.info(f"[missions] incident {incident_id} closed: the rescue is complete")
        except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
            logger.warning(f"[missions] could not close incident {incident_id}: {exc}")
    return cancelled


async def load_agency(agency_id: str | None) -> None:
    """Loads an agency's saved missions into memory, once per API run."""
    if not agency_id or not str(agency_id).isdigit() or str(agency_id) in _loaded_agencies:
        return
    from services.system import supabase_db
    try:
        rows = await supabase_db.select("mission", agencyId=int(agency_id))
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[missions] could not load agency {agency_id}'s missions: {exc}")
        return
    with _lock:
        for row in rows:
            # Anything changed since startup is newer than the saved copy.
            _missions.setdefault(str(row["id"]), row["data"])
            _agency.setdefault(str(row["id"]), str(agency_id))
        _loaded_agencies.add(str(agency_id))
    logger.info(f"[missions] loaded {len(rows)} saved mission(s) for agency {agency_id}")


def _utc_now() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()
