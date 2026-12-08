"""
System health warnings for Command Staff.

Problems that used to fail silently - a drone feed that stopped sending
video, an AI model that did not load, SMS alerts that keep failing, a
database that cannot be reached, background detection that stopped - are
checked every POLL_S seconds and pushed to every open Command Staff screen
("system_health", shown as a banner until fixed). Feed problems go only to
the feed's own agency.

  HEALTH_MONITOR   "true" (default) runs it
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from collections import deque

from services.video import feed_registry as registry
from services.system import live_hub, supabase_db

logger = logging.getLogger("rescueeye.health")

ENABLED = os.getenv("HEALTH_MONITOR", "true").strip().lower() == "true"
POLL_S = float(os.getenv("HEALTH_POLL_S", "30"))
FEED_STALL_S = float(os.getenv("FEED_STALL_S", "15"))
SMS_FAILURES_TO_WARN = 3
SMS_WINDOW_S = 30 * 60

_sms: deque = deque(maxlen=20)                  # (monotonic time, ok)
_feed_seen: dict[str, tuple[int, float]] = {}   # feed id -> (last frame seq, when it last changed)
_task: asyncio.Task | None = None
_stop: asyncio.Event | None = None


def sms_result(ok: bool) -> None:
    """alert_service reports each SMS send attempt here."""
    _sms.append((time.monotonic(), ok))


def reset() -> None:
    _sms.clear()
    _feed_seen.clear()


def _issue(key: str, severity: str, message: str) -> dict:
    return {"key": key, "severity": severity, "message": message}


def model_issues() -> list[dict]:
    from services.detection import yolo_model as ym
    issues = []
    if ym.get_victim_ort_session() is None and ym.get_victim_model() is None:
        issues.append(_issue("model:victim", "critical",
                             "The person-detection model is not loaded: no casualties can be found. Restart the API."))
    if ym.get_damage_ort_session() is None and ym.get_damage_model() is None:
        issues.append(_issue("model:damage", "warning", "The damage-classification model is not loaded."))
    return issues


def sms_issues(now: float | None = None) -> list[dict]:
    from services.response.sms_gateway import UnconfiguredGateway, get_sms_gateway
    if isinstance(get_sms_gateway(), UnconfiguredGateway):
        return [_issue("sms:unconfigured", "warning",
                       "SMS alerts are not set up: responders get app alerts only.")]
    now = now or time.monotonic()
    recent = [ok for t, ok in _sms if now - t <= SMS_WINDOW_S]
    tail = recent[-SMS_FAILURES_TO_WARN:]
    if len(tail) == SMS_FAILURES_TO_WARN and not any(tail):
        return [_issue("sms:failing", "critical",
                       "The last SMS alerts all failed to send. Check the SMS gateway's credit and settings.")]
    return []


def feed_issues(now: float | None = None) -> dict[str | None, list[dict]]:
    """Per agency (None = shared feeds): live feeds that stopped producing frames."""
    now = now or time.monotonic()
    out: dict[str | None, list[dict]] = {}
    live_ids = set()
    for feed in registry.list_feeds():
        if feed.kind != "live":
            continue
        live_ids.add(feed.id)
        seq, since = _feed_seen.get(feed.id, (-1, now))
        if feed.seq != seq:
            _feed_seen[feed.id] = (feed.seq, now)
            continue
        if now - since >= FEED_STALL_S:
            out.setdefault(feed.agency_id, []).append(_issue(
                f"feed:{feed.id}", "warning",
                f"Drone feed {feed.label} has sent no video for {int(now - since)} s. "
                "Check the drone's connection or the livestream in DJI Fly."))
    for gone in set(_feed_seen) - live_ids:
        _feed_seen.pop(gone, None)
    return out


async def database_issues() -> list[dict]:
    try:
        await supabase_db.select("agency", limit=1)
        return []
    except supabase_db.DatabaseNotConfigured:
        return [_issue("db:unconfigured", "critical", "The database is not configured: nothing can be saved.")]
    except Exception:  # noqa: BLE001 - any failure here means "cannot reach it"
        return [_issue("db:unreachable", "critical",
                       "The database cannot be reached: detections, missions and alerts may not be saved.")]


def detection_issues() -> list[dict]:
    from services.detection import detection_loop
    if detection_loop.ENABLED and not detection_loop.running():
        return [_issue("detect:stopped", "critical",
                       "Background detection has stopped: feeds are only analysed while a page shows them.")]
    return []


async def check_once() -> dict[str | None, list[dict]]:
    """Every agency's current issues (key None holds the ones that concern everyone)."""
    shared = model_issues() + sms_issues() + await database_issues() + detection_issues()
    by_agency = feed_issues()
    async with live_hub._lock:
        agencies = {a for a in live_hub._clients.values() if a is not None}
    result = {a: shared + by_agency.get(None, []) + by_agency.get(a, []) for a in agencies}
    for agency, issues in result.items():
        await live_hub.broadcast({"type": "system_health", "issues": issues}, agency)
    if shared:
        logger.warning("[health] " + "; ".join(i["message"] for i in shared))
    return result


async def _loop() -> None:
    assert _stop is not None
    while not _stop.is_set():
        try:
            await check_once()
        except Exception:  # noqa: BLE001
            logger.exception("[health] check failed")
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
