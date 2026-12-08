"""
POST /sms/inbound - a responder answers a dispatch by text message.

For responders without mobile data: the alert SMS says "Reply 1 to accept,
2 to decline", and the SMS provider forwards the reply here. The reply moves
that responder's newest PENDING mission to ACCEPTED or DECLINED, under the
same rules as the app (services/response/mission_store.next_state), and they get a
short confirmation text.

Off unless SMS_INBOUND_KEY is set; the provider must send it in the
X-SMS-Key header (or ?key=). Works with any provider that can POST received
messages to a URL - textbee (an Android phone as the gateway) does; check
whether your plan with another provider includes inbound messages.

Body: {"from": "+639171234567", "message": "1"}. The keys "sender",
"phoneNumber", "text" and "body" are accepted too, as providers name them
differently.
"""
from __future__ import annotations

import hmac
import logging
import os
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Body, HTTPException, Request

from services.response import mission_store
from services.system import live_hub, supabase_db
from services.response.sms_gateway import get_sms_gateway, normalize_ph_number

logger = logging.getLogger("rescueeye.sms_inbound")
router = APIRouter()

ACCEPT_WORDS = {"1", "yes", "y", "accept", "accepted", "ok", "oo", "go"}
DECLINE_WORDS = {"2", "no", "n", "decline", "declined", "hindi", "cannot", "cant"}


def enabled() -> bool:
    return bool(os.getenv("SMS_INBOUND_KEY", "").strip())


def parse_reply(text: str) -> str | None:
    """'ACCEPTED', 'DECLINED', or None when the reply is not an answer."""
    words = re.findall(r"[a-z0-9]+", (text or "").lower())
    if not words:
        return None
    first = words[0]
    if first in ACCEPT_WORDS:
        return "ACCEPTED"
    if first in DECLINE_WORDS:
        return "DECLINED"
    return None


async def _responder_by_phone(number: str) -> dict | None:
    """The active Field Responder whose phone is this number."""
    rows = await supabase_db.select("user", role="FIELD_RESPONDER")
    for row in rows:
        if row.get("active") and normalize_ph_number(row.get("phone")) == number:
            return row
    return None


@router.post("/inbound")
async def inbound(request: Request, payload: dict = Body(...)) -> dict:
    key = os.getenv("SMS_INBOUND_KEY", "").strip()
    if not key:
        raise HTTPException(404, "Not Found")
    sent = request.headers.get("x-sms-key") or request.query_params.get("key") or ""
    if not hmac.compare_digest(key, sent):
        raise HTTPException(401, "Bad key.")

    sender = str(payload.get("from") or payload.get("sender") or payload.get("phoneNumber") or "")
    text = str(payload.get("message") or payload.get("text") or payload.get("body") or "")[:500]
    number = normalize_ph_number(sender)
    answer = parse_reply(text)
    if not number or answer is None:
        return {"handled": False, "reason": "not an answer to a dispatch"}

    user = await _responder_by_phone(number)
    if user is None:
        logger.info("[sms-in] reply from a number that is not an active responder - ignored")
        return {"handled": False, "reason": "unknown number"}
    agency = str(user["agencyId"])
    await mission_store.load_agency(agency)
    mine = [m for m in mission_store.all_missions(agency)
            if str(m.get("responderUserId")) == str(user["id"]) and m.get("status") == "PENDING"]
    if not mine:
        await _reply(number, "RescueEye: you have no mission waiting for an answer.")
        return {"handled": False, "reason": "no pending mission"}
    mission = max(mine, key=lambda m: str(m.get("dispatchedAt") or ""))
    stamp = datetime.now(timezone.utc).isoformat()
    try:
        update = mission_store.next_state(mission, {"status": answer,
                                                    mission_store.STATUS_TIME_FIELD[answer]: stamp})
    except mission_store.InvalidMission as exc:
        return {"handled": False, "reason": str(exc)}
    stored = mission_store.upsert(update, agency)
    await mission_store.persist(stored, agency)
    await live_hub.broadcast({"type": "mission", "mission": stored}, agency)
    await mission_store.mark_dispatched(stored, agency)
    if str(mission.get("incidentId", "")).isdigit():  # answered either way: the alerts are acknowledged
        from services.response import alert_service
        try:
            await alert_service.acknowledge(int(mission["incidentId"]), int(user["id"]))
        except Exception:  # noqa: BLE001 - the mission is accepted either way
            logger.warning("[sms-in] could not mark the alerts acknowledged", exc_info=True)
    await _reply(number, "RescueEye: mission ACCEPTED. Open the app for directions when you have signal."
                 if answer == "ACCEPTED" else "RescueEye: mission DECLINED. Command Staff will send someone else.")
    logger.info(f"[sms-in] responder {user['id']} {answer.lower()} mission {mission['id']} by SMS")
    return {"handled": True, "missionId": mission["id"], "status": answer}


async def _reply(number: str, message: str) -> None:
    try:
        await get_sms_gateway().send(number, message)
    except Exception:  # noqa: BLE001 - a confirmation that fails to send changes nothing
        logger.warning("[sms-in] confirmation SMS failed", exc_info=True)
