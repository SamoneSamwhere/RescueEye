"""
GET /reports/incidents/{id}.csv - the after-action timeline of one incident.

Everything that happened to it, in time order, with who did it: the incident
being recorded (verified by Command Staff), each dispatch, every alert sent
and how it was delivered (SENT -> DELIVERED / FAILED -> READ), each
responder's answer and progress (accepted, en route, on site, completed),
and automatic follow-ups. For LDRRMO reporting and reviews after an
operation. Command Staff and Agency Admins, own agency only.
"""
from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from routers.deps import require_roles
from services.accounts import auth
from services.response import mission_store
from services.system import supabase_db

router = APIRouter()

READER = Depends(require_roles("COMMAND_STAFF", "AGENCY_ADMIN"))
MISSION_STEPS = (("dispatchedAt", "Mission dispatched"), ("acceptedAt", "Mission accepted"),
                 ("declinedAt", "Mission declined"), ("enRouteAt", "Responder en route"),
                 ("onSiteAt", "Responder on site"), ("completedAt", "Rescue completed"),
                 ("cancelledAt", "Alert cancelled, rescue already complete"))


def _name(users: dict, uid) -> str:
    u = users.get(str(uid)) if uid is not None else None
    if not u:
        return "System" if uid in (None, "") else f"User {uid}"
    return " ".join(x for x in (u.get("firstName"), u.get("lastName")) if x) or u.get("email") or f"User {uid}"


async def timeline(incident_id: int, agency_id: str) -> tuple[dict, list[dict]]:
    """(incident, events) - events are {at, event, by, to, details}, oldest first."""
    rows = await supabase_db.select("incident", id=incident_id)
    if not rows or str(rows[0].get("agencyId")) != str(agency_id):
        raise HTTPException(404, "No such incident in your agency.")
    incident = rows[0]
    users = {str(u["id"]): u for u in await supabase_db.select("user", agencyId=int(agency_id))}
    events: list[dict] = [{
        "at": incident.get("createdAt"), "event": "Incident recorded (detection verified)",
        "by": _name(users, incident.get("reportedBy")), "to": "",
        "details": f"{incident.get('incidentType')} / {incident.get('severity')} at "
                   f"{incident.get('lat')}, {incident.get('lng')}"
                   + (f" - {incident['description']}" if incident.get("description") else ""),
    }]

    await mission_store.load_agency(agency_id)
    for m in mission_store.all_missions(agency_id):
        if str(m.get("incidentId")) != str(incident_id):
            continue
        auto = str(m.get("id", "")).startswith("mission-auto-")
        for field, label in MISSION_STEPS:
            if not m.get(field):
                continue
            by = (_name(users, m.get("dispatchedByUserId")) + (" (automatic follow-up)" if auto else "")
                  if field == "dispatchedAt" else "System" if field == "cancelledAt"
                  else _name(users, m.get("responderUserId")))
            events.append({"at": m[field], "event": label, "by": by,
                           "to": _name(users, m.get("responderUserId")) if field in ("dispatchedAt", "cancelledAt") else "",
                           "details": f"mission {m.get('id')}" + (f", team {m['teamId']}" if m.get("teamId") else "")})

    alerts = await supabase_db.select("alert", incidentId=incident_id)
    for a in alerts:
        events.append({"at": a.get("sentAt"), "event": f"{a.get('alertType')} alert sent", "by": "System",
                       "to": _name(users, a.get("recipientId")), "details": f"alert {a.get('id')}"})
        if a.get("acknowledgedAt"):
            events.append({"at": a["acknowledgedAt"], "event": f"{a.get('alertType')} alert acknowledged",
                           "by": _name(users, a.get("recipientId")), "to": "", "details": f"alert {a.get('id')}"})
    if alerts:
        changes = await supabase_db.select("audit_history", entityType="ALERT")
        ids = {a["id"] for a in alerts}
        kinds = {a["id"]: a.get("alertType") for a in alerts}
        recipients = {a["id"]: a.get("recipientId") for a in alerts}
        for c in changes:
            if c.get("entityId") in ids and c.get("fieldChanged") == "status" and c.get("oldValue"):
                events.append({"at": c.get("changedAt"),
                               "event": f"{kinds[c['entityId']]} alert {str(c.get('newValue')).lower()}",
                               "by": "System", "to": _name(users, recipients[c["entityId"]]),
                               "details": f"{c.get('oldValue')} -> {c.get('newValue')}"})
    if incident.get("status") == "RESOLVED":
        events.append({"at": incident.get("updatedAt"), "event": "Incident resolved", "by": "", "to": "",
                       "details": ""})
    events.sort(key=lambda e: str(e.get("at") or ""))
    return incident, events


@router.get("/incidents/{incident_id}.csv")
async def incident_report(incident_id: int, user: auth.Principal = READER) -> Response:
    if not (user.agency_id or "").isdigit():
        raise HTTPException(403, "Reports cover real incidents; demo incidents are not saved.")
    try:
        _, events = await timeline(incident_id, user.agency_id)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        raise HTTPException(503, f"Could not read the incident's history: {exc}") from exc
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Time (UTC)", "Event", "By", "To", "Details"])
    for e in events:
        writer.writerow([e["at"], e["event"], e["by"], e["to"], e["details"]])
    return Response(
        content="﻿" + out.getvalue(),            # BOM, so Excel reads the names correctly
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="incident-{incident_id}-report.csv"'},
    )
