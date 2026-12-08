"""
Saves casualties the server finds (services/detection/detection_loop.py) into Detection
Review, and decides what counts as the same casualty.

For real agencies this is the one place that decision is made: open Command
Staff screens get the records over the live socket ("casualty_detected") and
show them as they are, so the queue is the same on every screen and
survives a page being closed. Records keep the web app's shape and id scheme
(src/features/media/useLiveDetections.ts toDetection), with ids
"api-track-<run>-<id>": track numbers start at 0 again each time the API starts,
so without the run a new person could be taken for an old record.

A sighting is the same casualty as one already pending review when:

  - the tracker kept the same subject (same track id);
  - both have a position and they are within SAME_CASUALTY_RADIUS_M (the
    position is often the drone's, which keeps moving, hence the generous
    radius - the web app used the same 120 m);
  - or the same feed lost that subject's track and picked a new one up
    within REACQUIRE_S (a re-acquire after a turn, an occlusion or a clip
    looping), with no position to compare.

Otherwise it is a new casualty, up to MAX_PENDING_CASUALTIES pending per
agency (3; it used to be 1, which hid a second real casualty until the first
was decided). Only casualties seen in the last RECENT_S count, towards the limit
and for merging by place or feed: ones left undecided for weeks used to fill the
queue for good and hide every new casualty. They stay in Detection Review. Past that, new ones wait - logged - rather than flood the queue.
A record a commander already verified or rejected is never reopened.

A record's own location is where the casualty is, not where the drone was
(services/detection/detection_location.py). One Command Staff pinpointed is kept
through every later sighting.

While a casualty stays in view its record follows it: at once for a surer
sighting, otherwise every REFRESH_S.

Only casualties the detector is >= CASUALTY_REVIEW_CONFIDENCE sure of are
considered. Only real agencies (numeric ids) are saved; demo agencies' open
screens are still told.
"""
from __future__ import annotations

import logging
import math
import os
import secrets
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone

from services.detection import detection_location as where
from services.system import live_hub, supabase_db

logger = logging.getLogger("rescueeye.detect_persist")

CASUALTY_REVIEW_CONFIDENCE = float(os.getenv("CASUALTY_REVIEW_CONFIDENCE", "0.75"))
MAX_PENDING_CASUALTIES = int(os.getenv("MAX_PENDING_CASUALTIES", "3"))
SAME_CASUALTY_RADIUS_M = float(os.getenv("SAME_CASUALTY_RADIUS_M", "120"))
REACQUIRE_S = float(os.getenv("REACQUIRE_S", "15"))
# The pop-up uses the same 10 minutes (src/components/detections/currentCasualty.ts).
RECENT_S = float(os.getenv("CASUALTY_RECENT_S", "600"))
REFRESH_S = float(os.getenv("CASUALTY_REFRESH_S", "5"))

RUN_ID = secrets.token_hex(3)


@dataclass
class _Pending:
    confidence: float
    feed_id: str | None = None
    track_key: str | None = None
    last_seen: float = 0.0
    lat: float | None = None
    lng: float | None = None
    seen_at: float = 0.0            # wall clock, so it still means something after a restart
    saved_at: float = 0.0           # monotonic
    first_detected_at: str | None = None
    position: dict = field(default_factory=dict)   # the record's location fields, kept if a later sighting has none
    source_position: dict | None = None            # where the camera was, likewise


# agency id -> {record id: what is known of that pending casualty}
_pending: dict[str, dict[str, _Pending]] = {}
# agency id -> {track key: record id} - later tracks merged into a record
_alias: dict[str, dict[str, str]] = {}


def reset() -> None:
    """Test hook."""
    _pending.clear()
    _alias.clear()
    _damage_pending.clear()
    _damage_decided.clear()
    _damage_seen.clear()


def track_key(track_id) -> str:
    return f"api-track-{RUN_ID}-{track_id}"


def record_id(det: dict) -> str:
    tid = det.get("track_id")
    return track_key(tid) if tid is not None else f"api-one-{det.get('id')}"


def _distance_m(a_lat, a_lng, b_lat, b_lng) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def to_record(det: dict, result: dict, agency_id: str) -> tuple[dict, dict]:
    """(detection, mediaAsset) shaped like the web app's Detection and MediaAsset."""
    fw, fh = result.get("frameWidth") or 0, result.get("frameHeight") or 0
    b = det.get("bbox") or {}
    box = ({"x": b.get("x", 0) / fw * 100, "y": b.get("y", 0) / fh * 100,
            "width": b.get("w", 0) / fw * 100, "height": b.get("h", 0) / fh * 100}
           if fw and fh else {"x": 40, "y": 40, "width": 20, "height": 20})
    scene = result.get("scene")
    detection = {
        "id": record_id(det),
        "mediaAssetId": f"media-live-{agency_id}",
        "category": "CASUALTY",
        "confidence": det.get("confidence"),
        "boundingBox": box,
        "detectedAt": det.get("timestamp") or datetime.now(timezone.utc).isoformat(),
        "validationStatus": "PENDING",
        # The crop is served by GET /detections/{id}/snapshot; the web app adds
        # its own session token to that path when it shows it.
        "apiDetectionId": det.get("id"),
        "casualtyScore": det.get("casualty_score"),
        "casualtyReasons": det.get("casualty_reasons"),
        "sceneDamage": {k: scene[k] for k in ("label", "confidence", "severity") if k in scene} if scene else None,
        "foundBy": "server",
    }
    where.place(detection, det.get("lat"), det.get("lng"), det.get("location_source"),
                det.get("location_accuracy_m"), is_subject=bool(det.get("subject_located")))
    media = {"id": f"media-live-{agency_id}", "agencyId": str(agency_id), "sourceType": "LIVE_FEED",
             "url": "live://drone-feed", "capturedAt": detection["detectedAt"]}
    return detection, media


def _source(feed) -> dict:
    """Which feed, and so which drone, a detection was seen on."""
    return {"feedId": feed.id, "feedLabel": getattr(feed, "label", None),
            "droneId": getattr(feed, "drone_id", None) or getattr(feed, "media_drone_id", None)}


async def _load(agency_id: str) -> dict[str, _Pending]:
    if agency_id not in _pending:
        rows = await supabase_db.select("review_detection", agencyId=int(agency_id), validationStatus="PENDING")
        _pending[agency_id] = {}
        for r in rows:
            data = where.read(r)
            if data.get("category") != "CASUALTY":
                continue
            lat, lng = where.seen_from(data)
            _pending[agency_id][r["id"]] = _Pending(
                confidence=float(data.get("confidence") or 0), lat=lat, lng=lng,
                seen_at=_wall_time(data.get("detectedAt") or r.get("detectedAt")),
                first_detected_at=data.get("firstDetectedAt") or data.get("detectedAt"), position=where.fields(data),
                source_position=data.get("sourcePosition"))
    return _pending[agency_id]


def _wall_time(iso: str | None) -> float:
    try:
        return datetime.fromisoformat((iso or "").replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def _recent(pending: dict[str, _Pending]) -> dict[str, _Pending]:
    """The pending casualties seen lately; older ones still await review but no longer hold up new ones."""
    cutoff = time.time() - RECENT_S
    return {rid: p for rid, p in pending.items() if p.seen_at >= cutoff}


def _active_tracks(feed_id: str) -> set[str]:
    """Track keys the feed's tracker still holds."""
    try:
        from routers.detect import _streams
        stream = _streams.get(feed_id)
        return {track_key(t.id) for t in stream.tracker._tracks} if stream else set()
    except Exception:  # noqa: BLE001 - no tracker means nothing is still being followed
        return set()


def match(pending: dict[str, _Pending], key: str, det: dict, feed_id: str, now: float) -> str | None:
    """The pending record this sighting belongs to, or None for a new casualty."""
    for rid, p in pending.items():
        if p.track_key == key or rid == key:
            return rid
    pending = _recent(pending)
    lat, lng = det.get("lat"), det.get("lng")
    if lat is not None and lng is not None:
        for rid, p in pending.items():
            if p.lat is not None and p.lng is not None and \
                    _distance_m(lat, lng, p.lat, p.lng) <= SAME_CASUALTY_RADIUS_M:
                return rid
    live = _active_tracks(feed_id)
    for rid, p in pending.items():
        # Only when positions cannot settle it: two far-apart positions are
        # two casualties, however recently the feed lost a track.
        comparable = lat is not None and lng is not None and p.lat is not None and p.lng is not None
        if (not comparable and p.feed_id == feed_id and now - p.last_seen <= REACQUIRE_S
                and (p.track_key is None or p.track_key not in live)):
            return rid
    return None


async def consider(result: dict, feed) -> None:
    """Saves the reviewable casualties in one detection pass of `feed`."""
    agency = feed.agency_id
    if not agency:
        return
    casualties = [d for d in result.get("detections") or []
                  if d.get("class") == "casualty" and (d.get("confidence") or 0) >= CASUALTY_REVIEW_CONFIDENCE]
    for det in sorted(casualties, key=lambda d: -(d.get("confidence") or 0)):
        await _one(det, result, feed, str(agency))


async def _one(det: dict, result: dict, feed, agency: str) -> None:
    detection, media = to_record(det, result, agency)
    detection.update(_source(feed))
    key = detection["id"]
    if not agency.isdigit():
        # Demo agency: nothing is saved, but open screens still hear about it.
        await live_hub.broadcast({"type": "casualty_detected", "detection": detection}, agency)
        return

    now = time.monotonic()
    pending = await _load(agency)
    aliases = _alias.setdefault(agency, {})
    rid = aliases.get(key) or match(pending, key, det, feed.id, now)
    if rid is not None:
        p = pending.get(rid)
        if p is None:                    # decided meanwhile; the alias is stale
            aliases.pop(key, None)
            return
        aliases[key] = rid
        p.feed_id, p.track_key, p.last_seen, p.seen_at = feed.id, key, now, time.time()
        if (detection["confidence"] or 0) > p.confidence or now - p.saved_at >= REFRESH_S:
            await _refresh(p, rid, detection, agency, now)
        return
    else:
        waiting = len(_recent(pending))
        if waiting >= MAX_PENDING_CASUALTIES:
            logger.info(f"[detect-persist] agency {agency}: {waiting} casualties already await review; "
                        f"{key} waits")
            return
        existing = await supabase_db.select("review_detection", id=key)
        if existing and existing[0].get("validationStatus") != "PENDING":
            return                       # already decided by a commander
        rid = key
    detection["firstDetectedAt"] = detection["detectedAt"]
    await supabase_db.upsert("review_detection", {
        "id": rid, "agencyId": int(agency), "validationStatus": "PENDING",
        "detectedAt": detection["detectedAt"], "data": detection, "mediaAsset": media,
        "updatedAt": datetime.now(timezone.utc).isoformat(), **where.columns(detection),
    })
    lat, lng = where.seen_from(detection)
    pending[rid] = _Pending(confidence=float(detection["confidence"] or 0), feed_id=feed.id, track_key=key,
                            last_seen=now, lat=lat, lng=lng, seen_at=time.time(), saved_at=now,
                            first_detected_at=detection["firstDetectedAt"], position=where.fields(detection),
                            source_position=detection.get("sourcePosition"))
    logger.info(f"[detect-persist] agency {agency}: casualty {rid} queued for review "
                f"({detection['confidence']:.0%}) from {feed.id}")
    await live_hub.broadcast({"type": "casualty_detected", "detection": detection}, agency)


async def _refresh(p: _Pending, rid: str, detection: dict, agency: str, now: float) -> None:
    """Brings a pending record up to its latest sighting."""
    detection["id"] = rid
    detection["firstDetectedAt"] = p.first_detected_at or detection["detectedAt"]
    if where.is_manual(p.position) or not detection.get("location"):
        detection.update(p.position)
    if p.source_position and not detection.get("sourcePosition"):
        detection["sourcePosition"] = p.source_position
    p.saved_at = now                     # before the write: a failing database is retried later, not every pass
    # Only while still pending: a commander may be deciding on it at this moment.
    saved = await supabase_db.update_if("review_detection", rid, {
        "detectedAt": detection["detectedAt"], "data": detection,
        "updatedAt": datetime.now(timezone.utc).isoformat(), **where.columns(detection),
    }, validationStatus="PENDING")
    if saved is None:
        reviewed(agency, rid)
        return
    p.confidence = float(detection["confidence"] or 0)
    if not where.is_manual(p.position):  # pinpointed while this was being saved: keep the pin
        p.position = where.fields(detection)
    p.lat, p.lng = where.seen_from(detection)
    p.source_position = detection.get("sourcePosition")
    await live_hub.broadcast({"type": "casualty_detected", "detection": detection}, agency)


def reviewed(agency_id: str, record_id_: str) -> None:
    """A commander decided on this record: it leaves the queue, making room for the next."""
    _pending.get(str(agency_id), {}).pop(record_id_, None)
    done = _damage_pending.get(str(agency_id), {}).pop(record_id_, None)
    if done is not None:
        # The same damage seen again soon after is the one just decided on.
        done.last_seen = time.monotonic()
        _damage_decided.setdefault(str(agency_id), []).append(done)
    aliases = _alias.get(str(agency_id), {})
    for k in [k for k, v in aliases.items() if v == record_id_]:
        aliases.pop(k)


def located(agency_id: str, record_id_: str, position: dict) -> None:
    """Command Staff pinpointed this record: later sightings keep its location."""
    for queue in (_pending, _damage_pending):
        entry = queue.get(str(agency_id), {}).get(record_id_)
        if entry is not None:
            entry.position = position


def screen_saved(agency_id: str, record_id_: str, detection: dict) -> None:
    """A screen saved a pending casualty itself (demo path, or an older client): track it too."""
    pending = _pending.get(str(agency_id))
    if pending is None or record_id_ in pending:
        return
    lat, lng = where.seen_from(detection)
    pending[record_id_] = _Pending(confidence=float(detection.get("confidence") or 0),
                                   lat=lat, lng=lng,
                                   seen_at=_wall_time(detection.get("detectedAt")),
                                   first_detected_at=detection.get("firstDetectedAt") or detection.get("detectedAt"),
                                   position=where.fields(detection),
                                   source_position=detection.get("sourcePosition"))


# ── Damage ──────────────────────────────────────────────────────────────────
#
# The damage classifier labels each feed's whole frame (fire / flood /
# structural / no damage) and the fire detector boxes flames. Damage that
# holds on a feed for DAMAGE_HOLD_S is saved for review like a casualty, so
# Command Staff can confirm it, correct the label, prioritise it and dispatch
# to it. Damage is a place, not a person: the same label within
# SAME_DAMAGE_RADIUS_M (or from the same feed, with no position) is one
# finding, and once decided it is not raised again there for DAMAGE_COOLDOWN_S.

DAMAGE_REVIEW = os.getenv("DAMAGE_REVIEW", "true").strip().lower() == "true"
DAMAGE_REVIEW_CONFIDENCE = float(os.getenv("DAMAGE_REVIEW_CONFIDENCE", "0.6"))
# Detection Review hides anything under 60% (src/pages/command-staff/CommandStaffDetectionReviewPage.tsx).
FIRE_REVIEW_CONFIDENCE = float(os.getenv("FIRE_REVIEW_CONFIDENCE", "0.6"))
DAMAGE_HOLD_S = float(os.getenv("DAMAGE_HOLD_S", "6"))
SAME_DAMAGE_RADIUS_M = float(os.getenv("SAME_DAMAGE_RADIUS_M", "150"))
DAMAGE_COOLDOWN_S = float(os.getenv("DAMAGE_COOLDOWN_S", "600"))
MAX_PENDING_DAMAGE = int(os.getenv("MAX_PENDING_DAMAGE", "3"))

# The web app's coarse damage classes (src/types/detection.ts DamageClassification).
DAMAGE_CLASS = {"structural_damage": "STRUCTURAL", "fire_damage": "PROPERTY", "flood_damage": "PROPERTY"}


@dataclass
class _Damage:
    label: str
    confidence: float
    feed_id: str | None
    lat: float | None
    lng: float | None
    last_seen: float = 0.0
    position: dict = field(default_factory=dict)   # set when Command Staff pinpointed it


_damage_pending: dict[str, dict[str, _Damage]] = {}   # agency -> {record id: finding}
_damage_decided: dict[str, list[_Damage]] = {}        # agency -> recently reviewed findings
_damage_seen: dict[str, tuple[str, float]] = {}       # feed id -> (label, since when)


def damage_finding(result: dict) -> dict | None:
    """What damage this pass shows, or None: {"label", "confidence", "severity", "box"}."""
    scene = result.get("scene") or {}
    fires = [h for h in result.get("hazards") or []
             if h.get("class") == "fire" and (h.get("confidence") or 0) >= FIRE_REVIEW_CONFIDENCE]
    label = scene.get("label")
    if (label and label != "no_damage" and scene.get("severity") in ("CRITICAL", "MODERATE")
            and (scene.get("confidence") or 0) >= DAMAGE_REVIEW_CONFIDENCE):
        best_fire = max(fires, key=lambda h: h["confidence"]) if fires and label == "fire_damage" else None
        return {"label": label, "confidence": float(scene["confidence"]), "severity": scene["severity"],
                "box": best_fire["bbox"] if best_fire else None}
    if fires:
        # Flames the scene classifier did not call: still fire damage to check.
        best = max(fires, key=lambda h: h["confidence"])
        return {"label": "fire_damage", "confidence": float(best["confidence"]),
                "severity": "CRITICAL" if best["confidence"] >= 0.6 else "MODERATE", "box": best["bbox"]}
    return None


def _same_place(a: _Damage, lat, lng, feed_id: str) -> bool:
    if lat is not None and lng is not None and a.lat is not None and a.lng is not None:
        return _distance_m(lat, lng, a.lat, a.lng) <= SAME_DAMAGE_RADIUS_M
    return a.feed_id == feed_id


async def _load_damage(agency_id: str) -> dict[str, _Damage]:
    if agency_id not in _damage_pending:
        rows = await supabase_db.select("review_detection", agencyId=int(agency_id), validationStatus="PENDING")
        _damage_pending[agency_id] = {}
        for r in rows:
            data = where.read(r)
            if data.get("category") != "DAMAGE":
                continue
            lat, lng = where.seen_from(data)
            _damage_pending[agency_id][r["id"]] = _Damage(
                label=(data.get("sceneDamage") or {}).get("label", ""),
                confidence=float(data.get("confidence") or 0), feed_id=data.get("feedId"),
                lat=lat, lng=lng, position=where.fields(data))
    return _damage_pending[agency_id]


def _where(feed) -> tuple[float | None, float | None, str | None, float | None]:
    try:
        from routers.detect import _drone_location
        loc = _drone_location(feed.id)
    except Exception:  # noqa: BLE001 - no position is a supported state
        loc = None
    if loc is None:
        return None, None, None, None
    return loc.lat, loc.lng, loc.source, loc.accuracy_m


async def consider_damage(result: dict, feed, jpeg: bytes | None = None) -> str | None:
    """Saves damage that held on `feed` for review. Returns the record id when one was saved or refreshed."""
    agency = str(feed.agency_id) if feed.agency_id else None
    if not DAMAGE_REVIEW or not agency:
        return None
    found = damage_finding(result)
    now = time.monotonic()
    if found is None:
        _damage_seen.pop(feed.id, None)
        return None
    seen = _damage_seen.get(feed.id)
    if seen is None or seen[0] != found["label"]:
        _damage_seen[feed.id] = (found["label"], now)
        if DAMAGE_HOLD_S > 0:
            return None
    elif now - seen[1] < DAMAGE_HOLD_S:
        return None

    lat, lng, source, accuracy = _where(feed)
    decided = _damage_decided.setdefault(agency, [])
    decided[:] = [d for d in decided if now - d.last_seen <= DAMAGE_COOLDOWN_S]
    if any(d.label == found["label"] and _same_place(d, lat, lng, feed.id) for d in decided):
        return None

    real = agency.isdigit()
    pending = await _load_damage(agency) if real else _damage_pending.setdefault(agency, {})
    rid = next((k for k, d in pending.items()
                if d.label == found["label"] and _same_place(d, lat, lng, feed.id)), None)
    if rid is not None:
        d = pending[rid]
        d.last_seen, d.feed_id = now, feed.id
        if found["confidence"] <= d.confidence:
            return None                  # the record under review is at least as good
    else:
        if len(pending) >= MAX_PENDING_DAMAGE:
            return None
        rid = f"api-damage-{int(time.time() * 1000)}"

    fw, fh = result.get("frameWidth") or 0, result.get("frameHeight") or 0
    b = found["box"]
    box = ({"x": b["x"] / fw * 100, "y": b["y"] / fh * 100, "width": b["w"] / fw * 100, "height": b["h"] / fh * 100}
           if b and fw and fh else {"x": 0, "y": 0, "width": 100, "height": 100})
    detected_at = datetime.now(timezone.utc).isoformat()
    detection = {
        "id": rid,
        "mediaAssetId": f"media-live-{agency}",
        "category": "DAMAGE",
        "damageClassification": DAMAGE_CLASS.get(found["label"]),
        "confidence": round(found["confidence"], 3),
        "boundingBox": box,
        "detectedAt": detected_at,
        "validationStatus": "PENDING",
        "apiDetectionId": rid if jpeg else None,
        "sceneDamage": {"label": found["label"], "confidence": round(found["confidence"], 3),
                        "severity": found["severity"]},
        **_source(feed),
        "foundBy": "server",
    }
    # The whole frame was judged, so nothing says where in it the damage is.
    where.place(detection, lat, lng, source, accuracy, is_subject=False)
    position = pending[rid].position if rid in pending else {}
    detection.update(position)
    if jpeg:
        from services.detection import detection_store
        detection_store.add_frame(rid, jpeg, agency)

    is_new = rid not in pending
    pending[rid] = _Damage(label=found["label"], confidence=found["confidence"], feed_id=feed.id,
                           lat=lat, lng=lng, last_seen=now, position=position)
    if real:
        media = {"id": f"media-live-{agency}", "agencyId": agency, "sourceType": "LIVE_FEED",
                 "url": "live://drone-feed", "capturedAt": detected_at}
        await supabase_db.upsert("review_detection", {
            "id": rid, "agencyId": int(agency), "validationStatus": "PENDING",
            "detectedAt": detected_at, "data": detection, "mediaAsset": media,
            "updatedAt": detected_at,
        })
    if is_new:
        logger.info(f"[detect-persist] agency {agency}: {found['label']} {rid} queued for review "
                    f"({found['confidence']:.0%}) from {feed.id}")
    await live_hub.broadcast({"type": "damage_detected", "detection": detection}, agency)
    return rid
