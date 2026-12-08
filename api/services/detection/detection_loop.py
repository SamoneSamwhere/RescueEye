"""
Server-side detection: every live feed is analysed continuously, whether or
not anyone has Live Monitoring open.

Before this, the browser drove detection (it asked for a pass on each feed it
was showing), so a drone could fly over a casualty while the page was closed,
on another tab or offline, and nothing was flagged. Now the API runs the
passes itself and keeps the latest result per feed; the page only reads it
(POST /stream/feeds/{id}/detect returns the cached result while this runs, so
a frame is never fed to the tracker twice).

Casualties found here are also saved for review by the server
(services/detection/detection_persist.py), so they wait in Detection Review even if no
Command Staff screen was open when they were seen.

  SERVER_DETECTION   "true" (default) runs the loop; "false" goes back to
                     browser-driven detection.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time

from services.video import feed_registry as registry

logger = logging.getLogger("rescueeye.detect_loop")

ENABLED = os.getenv("SERVER_DETECTION", "true").strip().lower() == "true"
# A cached result older than this is not served; the endpoint runs a pass instead.
FRESH_S = float(os.getenv("SERVER_DETECTION_FRESH_S", "5"))

_latest: dict[str, tuple[float, dict]] = {}      # feed id -> (monotonic time, result)
_seq: dict[str, int] = {}                         # feed id -> number of the newest pass
_fresh: dict[str, asyncio.Event] = {}             # feed id -> set when a newer pass lands
_task: asyncio.Task | None = None
_stop: asyncio.Event | None = None


def running() -> bool:
    return _task is not None and not _task.done()


def latest(feed_id: str) -> dict | None:
    """The newest result for a feed if it is still fresh, else None."""
    hit = _latest.get(feed_id)
    if hit is None or time.monotonic() - hit[0] > FRESH_S:
        return None
    return hit[1]


def forget(feed_id: str) -> None:
    _latest.pop(feed_id, None)
    _seq.pop(feed_id, None)
    _fresh.pop(feed_id, None)


def _publish(feed_id: str, result: dict) -> None:
    """Stores a pass and wakes every page waiting for one newer than it had."""
    _seq[feed_id] = _seq.get(feed_id, 0) + 1
    _latest[feed_id] = (time.monotonic(), {**result, "passSeq": _seq[feed_id]})
    event = _fresh.pop(feed_id, None)
    if event is not None:
        event.set()


async def next_after(feed_id: str, after: int, timeout: float = 2.0) -> dict | None:
    """
    The first pass of this feed newer than `after`, as soon as it exists, or
    None after `timeout`. Answering the moment a pass lands - rather than the
    page asking again on a timer - is what keeps the boxes close to the video.
    """
    deadline = time.monotonic() + timeout
    while True:
        hit = _latest.get(feed_id)
        if hit is not None and _seq.get(feed_id, 0) > after and time.monotonic() - hit[0] <= FRESH_S:
            return hit[1]
        left = deadline - time.monotonic()
        if left <= 0:
            return None
        event = _fresh.setdefault(feed_id, asyncio.Event())
        try:
            await asyncio.wait_for(event.wait(), timeout=left)
        except asyncio.TimeoutError:
            return None


async def run_once() -> int:
    """One pass over every feed that has a frame. Returns how many were analysed."""
    from routers.detect import run_detection
    from services.detection import detection_persist

    done = 0
    live_ids = set()
    for feed in registry.list_feeds():
        live_ids.add(feed.id)
        if feed.kind == "synthetic":
            continue
        # A feed no agency owns (the demo clip opened at startup) has nobody to
        # alert or save for: analysing it non-stop only took the GPU from real
        # drone feeds. A page showing it still gets passes on request.
        if feed.agency_id is None:
            continue
        jpeg = feed.snapshot()
        if jpeg is None:
            continue
        try:
            result = await run_detection(jpeg, stream_key=feed.id, annotate=False, agency_id=feed.agency_id)
        except (ValueError, OSError) as exc:
            logger.debug(f"[detect-loop] {feed.id}: frame not decodable ({exc})")
            continue
        except Exception:  # noqa: BLE001 - one bad pass must not stop the loop
            logger.exception(f"[detect-loop] {feed.id}: detection failed")
            continue
        _publish(feed.id, result)
        done += 1
        try:
            await detection_persist.consider(result, feed)
        except Exception:  # noqa: BLE001 - saving is best effort; the loop goes on
            logger.exception(f"[detect-loop] {feed.id}: could not save casualties")
        try:
            await detection_persist.consider_damage(result, feed, jpeg)
        except Exception:  # noqa: BLE001
            logger.exception(f"[detect-loop] {feed.id}: could not save damage")
    for gone in set(_latest) - live_ids:
        forget(gone)
    return done


async def _loop() -> None:
    assert _stop is not None
    logger.info("[detect-loop] server-side detection running")
    while not _stop.is_set():
        started = time.monotonic()
        try:
            await run_once()
        except Exception:  # noqa: BLE001
            logger.exception("[detect-loop] pass failed")
        # The cadence the browser used to be told to keep (feed_registry), so
        # the total load stays what it was with the page open.
        wait = max(0.05, registry.detect_interval_ms() / 1000 - (time.monotonic() - started))
        try:
            await asyncio.wait_for(_stop.wait(), timeout=wait)
        except asyncio.TimeoutError:
            pass


def start() -> None:
    global _task, _stop
    if not ENABLED or running():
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
        await asyncio.wait_for(_task, timeout=10)
    except (asyncio.TimeoutError, asyncio.CancelledError):
        _task.cancel()
    _task = None
    _latest.clear()
