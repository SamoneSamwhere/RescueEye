"""
Alert and Notification Management.

Trigger: Command Staff dispatch a *verified* incident to one or more Field
Responders. Incidents only exist in the database once a detection has been
verified, so raw AI output can never reach this code - there is no path from a
detection straight to an alert.

On dispatch, each responder gets three alert rows, one per channel:
  SMS        via the SMS gateway (reaches phones with no data coverage)
  PUSH       a notification on the phone. The Android app shows it itself when the
             mission reaches it over the live socket, then confirms it (push_shown);
             a device with a registered Expo token gets it through Expo instead
  DASHBOARD  the record shown in the responder's in-app notification history
The channels are independent: a failed SMS is marked FAILED and the PUSH and
DASHBOARD alerts still go out.

Status: SENT on creation -> DELIVERED or FAILED as the provider reports back ->
READ when the responder opens it. Every change is written to the alert row,
logged to audit_history (EntityType ALERT) and broadcast over the live
WebSocket so Command Staff see delivery as it happens.
"""
from __future__ import annotations

import asyncio
import os
import logging
from datetime import datetime, timezone

from services.location import geocode
from services.response import push_gateway
from services.system import live_hub, supabase_db
from services.response.sms_gateway import get_sms_gateway, normalize_ph_number

logger = logging.getLogger("rescueeye.alerts")

MAX_MESSAGE_LENGTH = 300
# One GSM-7 SMS. Longer messages are sent as several parts, each billed as one SMS.
SMS_SEGMENT_LENGTH = 160
CHANNELS = ("SMS", "PUSH", "DASHBOARD")
MAP_LINK = "maps.google.com/?q="

INCIDENT_TYPE_NAME = {
    "VICTIM_DETECTED": "Victim",
    "FIRE": "Fire",
    "FLOOD": "Flood",
    "STRUCTURAL": "Structural",
    "UNKNOWN": "Unclassified",
}
DEFAULT_LABEL = {
    "VICTIM_DETECTED": "Casualty Detected",
    "FIRE": "Fire Damage",
    "FLOOD": "Flood Damage",
    "STRUCTURAL": "Structural Damage",
    "UNKNOWN": "Incident Reported",
}

# Progress order; FAILED is terminal (except for push_shown) and READ is the end of the happy path.
_RANK = {"SENT": 0, "DELIVERED": 1, "READ": 2}

# Seconds after sending at which the provider is asked whether it delivered.
SMS_CHECKS_S = (10, 30, 60, 120, 300)
# A send the gateway refuses (network blip, gateway busy) is tried once more
# after this long before the alert is marked FAILED.
SMS_RETRY_S = float(os.getenv("SMS_RETRY_S", "20"))
PUSH_CHECKS_S = (15, 60, 300)
# How long the Android app has to confirm it showed the notification.
PUSH_CONFIRM_S = float(os.getenv("PUSH_CONFIRM_S", "30"))


class AlertError(ValueError):
    """A dispatch or update the caller asked for that is not allowed."""


class AlertForbidden(Exception):
    """The caller may not act on this alert or incident."""


class AlertNotFound(LookupError):
    pass


def _now() -> str:
    # The schema uses `timestamp without time zone` holding UTC.
    return datetime.now(timezone.utc).replace(tzinfo=None).isoformat(timespec="milliseconds")


def _utc(value: str | None) -> str | None:
    """DB timestamps carry no zone; mark them UTC so browsers do not read them as local time."""
    if not value or value.endswith("Z") or "+" in value[10:]:
        return value
    return value + "Z"


def to_client(alert: dict) -> dict:
    return {
        **alert,
        "sentAt": _utc(alert.get("sentAt")),
        "acknowledgedAt": _utc(alert.get("acknowledgedAt")),
        "updatedAt": _utc(alert.get("updatedAt")),
    }


# ── Message ──────────────────────────────────────────────────────────────────

def compose_message(incident: dict, label: str | None = None, place: str | None = None) -> str:
    """
    The alert text: what, where (place name, coordinates and a map link), and
    what to do, one item per line. Plain ASCII so it stays in the GSM charset
    (a single non-GSM character switches the whole message to 70-char segments).

    Sized to one SMS (160 characters) when it can be: the least needed parts go
    first - the "Open RescueEye" line, then the description - but the location
    never does. Only a very long label or place name can push it past one SMS,
    and never past MAX_MESSAGE_LENGTH.
    """
    incident_type = incident.get("incidentType") or "UNKNOWN"
    type_name = INCIDENT_TYPE_NAME.get(incident_type, "Unclassified")
    full_label = (label or "").strip()[:60] or DEFAULT_LABEL.get(incident_type, "Incident Reported")
    severity = incident.get("severity") or "UNKNOWN"
    lat, lng = float(incident["lat"]), float(incident["lng"])

    head = f"RescueEye {severity} ALERT - {type_name}: {full_label}"
    location = f"Location: {place}" if place else None
    gps = f"GPS: {lat:.5f}, {lng:.5f}"
    # No https:// - phones still make it a tappable link, and it saves 8 characters.
    map_link = f"{MAP_LINK}{lat:.5f},{lng:.5f}"
    # With replies forwarded to the API (routers/sms_inbound.py), a responder
    # with no data can answer by text.
    tail = ("Reply 1 to accept, 2 to decline." if os.getenv("SMS_INBOUND_KEY", "").strip()
            else "Open RescueEye to accept or decline.")

    description = " ".join((incident.get("description") or "").split())
    if description and not description.endswith((".", "!", "?")):
        description += "."

    def build(with_description: bool, with_tail: bool) -> str:
        lines = [head]
        if with_description and description:
            lines.append(description)
        lines += [x for x in (location, gps, map_link) if x]
        if with_tail:
            lines.append(tail)
        return "\n".join(lines)

    for with_description, with_tail in ((True, True), (True, False), (False, False)):
        message = build(with_description, with_tail)
        if len(message) <= SMS_SEGMENT_LENGTH:
            return message
    # Even the essentials exceed one SMS: send them in two rather than lose the location.
    return build(False, False)[:MAX_MESSAGE_LENGTH]


def without_map_link(message: str) -> str:
    """The alert with its map link line left out; the GPS line still says where."""
    return "\n".join(line for line in message.splitlines() if not line.startswith(MAP_LINK))


# ── Persistence helpers ──────────────────────────────────────────────────────

async def _audit(alert_id: int, field: str, old: str | None, new: str | None, actor_id: int) -> None:
    try:
        await supabase_db.insert("audit_history", {
            "entityType": "ALERT",
            "entityId": alert_id,
            "fieldChanged": field,
            "oldValue": old,
            "newValue": new,
            "changedBy": actor_id,
            "changedByType": "USER",
            "changedAt": _now(),
        })
    except supabase_db.DatabaseError:
        # The alert itself already went out; a lost audit line must not undo it.
        logger.exception(f"[alerts] audit write failed for alert {alert_id}")


# incident id -> agency id, so a live alert update reaches only that agency's screens.
_incident_agency: dict[int, str] = {}


async def incident_agency(incident_id: int) -> str | None:
    if incident_id not in _incident_agency:
        rows = await supabase_db.select("incident", id=incident_id)
        if not rows:
            return None
        _incident_agency[incident_id] = str(rows[0]["agencyId"])
    return _incident_agency[incident_id]


async def _publish(alert: dict) -> None:
    agency = await incident_agency(alert["incidentId"])
    await live_hub.broadcast({"type": "alert", "alert": to_client(alert)}, agency)


async def set_status(alert: dict, new_status: str, actor_id: int, *, acknowledge: bool = False) -> dict:
    """Moves an alert forward (never backward), audits each changed field, and broadcasts it."""
    old_status = alert["status"]
    patch: dict = {}
    if old_status != new_status:
        allowed = old_status != "FAILED" and (
            new_status == "FAILED" and old_status != "READ"
            or _RANK.get(new_status, -1) > _RANK.get(old_status, -1)
        )
        if allowed:
            patch["status"] = new_status
    if acknowledge and not alert.get("acknowledgedAt"):
        patch["acknowledgedAt"] = _now()
    if not patch:
        return alert

    patch["updatedAt"] = _now()
    updated = await supabase_db.update("alert", alert["id"], patch) or {**alert, **patch}
    if "status" in patch:
        await _audit(alert["id"], "status", old_status, patch["status"], actor_id)
    if "acknowledgedAt" in patch:
        await _audit(alert["id"], "acknowledgedAt", None, patch["acknowledgedAt"], actor_id)
    await _publish(updated)
    if patch.get("status") == "FAILED" and alert.get("alertType") in ("SMS", "PUSH"):
        # Both failing means the responder never heard: services/response/mission_watch.py steps in early.
        from services.response import mission_watch
        mission_watch.delivery_failed(alert.get("incidentId"), alert.get("recipientId"), alert["alertType"])
    return updated


# ── Delivery ─────────────────────────────────────────────────────────────────

async def _follow_delivery(alert: dict, check, provider_id: str, schedule: tuple[int, ...], actor_id: int) -> None:
    """Asks the provider until it settles DELIVERED or FAILED, then records that once."""
    waited = 0
    for at in schedule:
        await asyncio.sleep(at - waited)
        waited = at
        try:
            state = await check(provider_id)
        except Exception:  # noqa: BLE001 - a status lookup failing is retried at the next check
            logger.warning(f"[alerts] delivery check failed for alert {alert['id']}", exc_info=True)
            continue
        if state != "SENT":
            current = (await supabase_db.select("alert", id=alert["id"]))
            await set_status(current[0] if current else alert, state, actor_id)
            return


async def _deliver_sms(alert: dict, phone: str | None, actor_id: int) -> dict:
    number = normalize_ph_number(phone)
    if not number:
        logger.info(f"[alerts] SMS alert {alert['id']} failed: no valid mobile number on file")
        return await set_status(alert, "FAILED", actor_id)
    gateway = get_sms_gateway()
    result = await gateway.send(number, alert["message"])
    plain = without_map_link(alert["message"])
    if not result.ok and plain != alert["message"]:
        # Some SMS providers refuse texts with links (anti-scam filters), so try once without it.
        refused = result.error
        result = await gateway.send(number, plain)
        logger.warning(f"[alerts] SMS alert {alert['id']} refused ({refused}); "
                       f"without the map link: {'accepted' if result.ok else 'refused too'}")
    from services.system import health_monitor
    health_monitor.sms_result(result.ok)
    if not result.ok:
        logger.warning(f"[alerts] SMS alert {alert['id']} failed ({result.error}); retrying in {SMS_RETRY_S:g}s")
        asyncio.create_task(_retry_sms(alert, number, actor_id))
        return alert
    if result.provider_id:
        asyncio.create_task(_follow_delivery(alert, gateway.delivery_state, result.provider_id, SMS_CHECKS_S, actor_id))
    return alert


async def _retry_sms(alert: dict, number: str, actor_id: int) -> None:
    """The last try of a refused SMS, without the map link; FAILED only if that fails too."""
    await asyncio.sleep(SMS_RETRY_S)
    gateway = get_sms_gateway()
    try:
        result = await gateway.send(number, without_map_link(alert["message"]))
    except Exception as exc:  # noqa: BLE001
        logger.warning(f"[alerts] SMS alert {alert['id']} retry raised: {exc}")
        result = None
    from services.system import health_monitor
    health_monitor.sms_result(result is not None and result.ok)
    if result is None or not result.ok:
        logger.warning(f"[alerts] SMS alert {alert['id']} failed after retry ({result.error if result else 'error'})")
        current = await supabase_db.select("alert", id=alert["id"])
        await set_status(current[0] if current else alert, "FAILED", actor_id)
        return
    if result.provider_id:
        asyncio.create_task(_follow_delivery(alert, gateway.delivery_state, result.provider_id, SMS_CHECKS_S, actor_id))


async def _expect_push_shown(alert: dict, actor_id: int) -> None:
    """FAILED unless the responder's app confirms in time that it showed the notification."""
    await asyncio.sleep(PUSH_CONFIRM_S)
    current = await supabase_db.select("alert", id=alert["id"])
    if current and current[0]["status"] == "SENT":
        logger.info(f"[alerts] PUSH alert {alert['id']} failed: the app did not confirm it")
        await set_status(current[0], "FAILED", actor_id)


async def _deliver_push(alert: dict, token: str | None, actor_id: int) -> dict:
    if not push_gateway.is_expo_token(token):
        # The Android app has no Expo token: it shows the notification itself and confirms it.
        asyncio.create_task(_expect_push_shown(alert, actor_id))
        return alert
    result = await push_gateway.send(
        token, "RescueEye mission alert", alert["message"],
        {"incidentId": alert["incidentId"], "alertId": alert["id"]},
    )
    if not result.ok:
        logger.warning(f"[alerts] PUSH alert {alert['id']} failed: {result.error}")
        return await set_status(alert, "FAILED", actor_id)
    if result.provider_id:
        asyncio.create_task(_follow_delivery(alert, push_gateway.delivery_state, result.provider_id, PUSH_CHECKS_S, actor_id))
    return alert


# ── Public operations ────────────────────────────────────────────────────────

async def dispatch(incident_id: int, recipient_ids: list[int], dispatched_by: int, label: str | None = None,
                   *, agency_id: str | None = None) -> list[dict]:
    """
    Records the assignment and sends SMS, PUSH and DASHBOARD alerts to every recipient.
    `agency_id` is the dispatcher's agency; the incident must belong to it.
    """
    incidents = await supabase_db.select("incident", id=incident_id)
    if not incidents:
        raise AlertNotFound(f"incident {incident_id} not found - only verified incidents can be dispatched")
    incident = incidents[0]
    if agency_id is not None and str(incident["agencyId"]) != str(agency_id):
        raise AlertForbidden(f"incident {incident_id} belongs to another agency")
    _incident_agency[incident_id] = str(incident["agencyId"])
    if incident["status"] == "RESOLVED":
        raise AlertError(f"incident {incident_id} is resolved")

    recipient_ids = list(dict.fromkeys(recipient_ids))
    if not recipient_ids:
        raise AlertError("no recipients")
    users = {u["id"]: u for u in await supabase_db.select("user", id=recipient_ids)}
    for uid in recipient_ids:
        user = users.get(uid)
        if not user:
            raise AlertNotFound(f"user {uid} not found")
        if user["role"] != "FIELD_RESPONDER" or not user["active"]:
            raise AlertError(f"user {uid} is not an active Field Responder")
        if user["agencyId"] != incident["agencyId"]:
            raise AlertError(f"user {uid} belongs to a different agency than incident {incident_id}")

    now = _now()
    await supabase_db.insert("response", [
        {"incidentId": incident_id, "userId": uid, "responseStatus": "ASSIGNED", "assignedAt": now, "updatedAt": now}
        for uid in recipient_ids
    ])
    # The incident stays OPEN: it counts as dispatched once a responder accepts (mission_store.mark_dispatched).

    # The place name is looked up once per dispatch; if it can't be found
    # quickly the alert goes out with coordinates and the map link alone.
    place = await geocode.place_name(float(incident["lat"]), float(incident["lng"]))
    message = compose_message(incident, label, place)
    rows = await supabase_db.insert("alert", [
        {"incidentId": incident_id, "recipientId": uid, "alertType": channel, "message": message,
         "status": "SENT", "sentAt": now, "updatedAt": now}
        for uid in recipient_ids
        for channel in CHANNELS
    ])
    for row in rows:
        await _audit(row["id"], "status", None, "SENT", dispatched_by)
        await _publish(row)

    async def deliver(row: dict) -> dict:
        user = users[row["recipientId"]]
        if row["alertType"] == "SMS":
            return await _deliver_sms(row, user.get("phone"), dispatched_by)
        if row["alertType"] == "PUSH":
            return await _deliver_push(row, user.get("pushToken"), dispatched_by)
        return row  # DASHBOARD: delivered by the history endpoint and the live socket

    delivered = await asyncio.gather(*(deliver(row) for row in rows))
    logger.info(f"[alerts] incident {incident_id}: {len(rows)} alerts to {len(recipient_ids)} responder(s)")
    return [to_client(a) for a in delivered]


async def list_alerts(recipient_id: int | None = None, incident_id: int | None = None) -> list[dict]:
    filters: dict = {"order": "sentAt.desc", "limit": 500}
    if recipient_id is not None:
        filters["recipientId"] = recipient_id
    if incident_id is not None:
        filters["incidentId"] = incident_id
    return [to_client(a) for a in await supabase_db.select("alert", **filters)]


async def mark_read(alert_id: int, user_id: int) -> dict:
    """The responder opened the alert: READ, and acknowledged if it was not already."""
    rows = await supabase_db.select("alert", id=alert_id)
    if not rows:
        raise AlertNotFound(f"alert {alert_id} not found")
    alert = rows[0]
    if alert["recipientId"] != user_id:
        raise AlertError("only the recipient can mark an alert read")
    return to_client(await set_status(alert, "READ", user_id, acknowledge=True))


async def push_shown(alert_id: int, user_id: int) -> dict:
    """
    The responder's phone showed the notification: DELIVERED. The one case where
    FAILED is taken back: it only meant no confirmation yet, and a phone that was
    out of signal confirms late.
    """
    rows = await supabase_db.select("alert", id=alert_id)
    if not rows:
        raise AlertNotFound(f"alert {alert_id} not found")
    alert = rows[0]
    if alert["recipientId"] != user_id:
        raise AlertForbidden("only the recipient can confirm an alert")
    if alert["alertType"] != "PUSH":
        raise AlertError("only a push alert is confirmed by the phone")
    if alert["status"] == "FAILED":
        from services.response import mission_watch
        mission_watch.delivery_confirmed(alert["incidentId"], alert["recipientId"], "PUSH")
        patch = {"status": "DELIVERED", "updatedAt": _now()}
        updated = await supabase_db.update("alert", alert_id, patch) or {**alert, **patch}
        await _audit(alert_id, "status", "FAILED", "DELIVERED", user_id)
        await _publish(updated)
        return to_client(updated)
    return to_client(await set_status(alert, "DELIVERED", user_id))


async def acknowledge(incident_id: int, user_id: int) -> list[dict]:
    """The responder accepted or declined the mission: stamp acknowledgedAt on their alerts for it."""
    rows = await supabase_db.select("alert", incidentId=incident_id, recipientId=user_id)
    updated = [await set_status(row, row["status"], user_id, acknowledge=True) for row in rows]
    return [to_client(a) for a in updated]


async def register_push_token(user_id: int, token: str) -> None:
    if not push_gateway.is_expo_token(token):
        raise AlertError("not an Expo push token")
    if not await supabase_db.update("user", user_id, {"pushToken": token}):
        raise AlertNotFound(f"user {user_id} not found")
