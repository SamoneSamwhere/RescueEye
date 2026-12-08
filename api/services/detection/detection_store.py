"""
In-memory circular buffer for recent detections.
Shared across detect, classify, and the /detections/recent endpoint.
Phase 3 will replace this with Firestore persistence.
"""
import io
import re
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Deque

# Cebu City bounding box for simulated GPS coordinates

MAX_STORED = 200


@dataclass
class StoredDetection:
    id: str
    cls: str
    confidence: float
    bbox: dict
    timestamp: str
    # None when nothing knew where the drone was (services/location/drone_locations.py).
    lat: float | None
    lng: float | None
    inference_time_ms: float
    # Size of the frame the bbox was measured in. Without it a consumer cannot
    # turn pixel boxes into the percentages the review UI draws with, and the
    # frame size varies by source (a 1080p feed vs a 4K upload).
    frame_width: int = 0
    frame_height: int = 0
    # SORT track id: the same physical subject keeps this across frames, so a
    # consumer can collapse a hundred sightings of one casualty into one thing
    # to act on instead of a hundred rows.
    track_id: int | None = None
    # Why the casualty gate promoted this person (services/detection/casualty.py). Stored
    # because the review screen asks a commander to act on the verdict, and a
    # verdict with no reasoning behind it is just a number to take on faith.
    casualty_score: float | None = None
    casualty_reasons: list[str] | None = None
    # What the damage classifier made of the whole frame this subject was seen
    # in — {"label", "confidence", "severity"}, e.g. fire_damage / CRITICAL.
    # A casualty in a burning building and one in an open field are different
    # rescues, and the incident is the only place that difference survives.
    scene: dict | None = None
    # A JPEG crop of the subject, kept in memory alongside the record so the
    # review screen can show what the model actually saw. It rides the same
    # bounded deque, so old crops are evicted with their detection and nothing
    # accumulates on disk.
    snapshot: bytes | None = None
    # Where `lat`/`lng` came from - drone_gps | pilot | simulated - and how far
    # off it may be, so the map can draw the uncertainty instead of a false pin.
    location_source: str | None = None
    location_accuracy_m: float | None = None
    # True when lat/lng is where the subject is; False when it is only where the drone was.
    subject_located: bool = False
    drone_id: str | None = None
    # The agency whose feed or browser produced it. Only that agency reads it back.
    agency_id: str | None = None


# Context kept around the box so a reviewer can see where the subject is,
# as a fraction of the box's own size.
SNAPSHOT_PADDING = 0.6
SNAPSHOT_MAX_EDGE = 360


def _crop_snapshot(frame, bbox: dict) -> bytes | None:
    """JPEG crop around one detection, with context padding. None on failure."""
    try:
        from PIL import Image

        fh, fw = frame.shape[:2]
        pad_x = int(bbox["w"] * SNAPSHOT_PADDING)
        pad_y = int(bbox["h"] * SNAPSHOT_PADDING)
        x1 = max(0, int(bbox["x"]) - pad_x)
        y1 = max(0, int(bbox["y"]) - pad_y)
        x2 = min(fw, int(bbox["x"] + bbox["w"]) + pad_x)
        y2 = min(fh, int(bbox["y"] + bbox["h"]) + pad_y)
        if x2 <= x1 or y2 <= y1:
            return None
        img = Image.fromarray(frame[y1:y2, x1:x2])
        img.thumbnail((SNAPSHOT_MAX_EDGE, SNAPSHOT_MAX_EDGE), Image.BILINEAR)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=80)
        return buf.getvalue()
    except Exception:
        # A missing thumbnail must never cost us the detection itself.
        return None


_store: Deque[StoredDetection] = deque(maxlen=MAX_STORED)
# Demo casualties (POST /detections/demo) are kept apart and always listed
# first. A live feed adds a casualty sighting every few seconds, and the web
# app reads only the newest 50: a demo in the main buffer was pushed out of
# view within ~5 minutes, before anyone had opened the page to see it.
_demos: Deque[StoredDetection] = deque(maxlen=20)


def add_detections(detections: list[dict], inference_time_ms: float,
                   frame_width: int = 0, frame_height: int = 0,
                   frame=None, scene: dict | None = None, agency_id: str | None = None) -> None:
    """`scene` is the frame's damage classification, stamped on every detection in it."""
    scene_fields = (
        {k: scene[k] for k in ("label", "confidence", "severity") if k in scene} if scene else None
    )
    for det in detections:
        # The coordinate the detect pass stamped on, or None. This used to
        # invent a random point in Cebu when there was none, which put
        # casualties on streets they were never on.
        lat, lng = det.get("lat"), det.get("lng")
        _store.append(
            StoredDetection(
                id=det.get("id", ""),
                cls=det["class"],
                confidence=det["confidence"],
                bbox=det["bbox"],
                timestamp=det.get("timestamp", datetime.now(timezone.utc).isoformat()),
                lat=lat,
                lng=lng,
                inference_time_ms=inference_time_ms,
                frame_width=frame_width,
                frame_height=frame_height,
                snapshot=_crop_snapshot(frame, det["bbox"]) if frame is not None else None,
                track_id=det.get("track_id"),
                casualty_score=det.get("casualty_score"),
                casualty_reasons=det.get("casualty_reasons"),
                scene=scene_fields,
                location_source=det.get("location_source"),
                location_accuracy_m=det.get("location_accuracy_m"),
                subject_located=bool(det.get("subject_located")),
                drone_id=det.get("drone_id"),
                agency_id=str(agency_id) if agency_id is not None else None,
            )
        )


def _visible(d: StoredDetection, agency_id: str | None) -> bool:
    return d.agency_id is not None and d.agency_id == str(agency_id)


def get_recent(limit: int = 20, agency_id: str | None = None, *, all_agencies: bool = False) -> list[dict]:
    """
    Newest detections of one agency (demos first). `all_agencies` is for
    internal callers and tests only; the HTTP endpoint always passes the
    caller's agency, and a detection never crosses to another agency.
    """
    keep = (lambda d: True) if all_agencies else (lambda d: _visible(d, agency_id))
    items = [d for d in _store if keep(d)][-limit:] + [d for d in _demos if keep(d)]
    return [
        {
            "id": d.id,
            "class": d.cls,
            "confidence": d.confidence,
            "bbox": d.bbox,
            "timestamp": d.timestamp,
            "lat": d.lat,
            "lng": d.lng,
            "inference_time_ms": d.inference_time_ms,
            "frame_width": d.frame_width,
            "frame_height": d.frame_height,
            "has_snapshot": d.snapshot is not None,
            "track_id": d.track_id,
            "casualty_score": d.casualty_score,
            "casualty_reasons": d.casualty_reasons,
            "scene": d.scene,
            "location_source": d.location_source,
            "location_accuracy_m": d.location_accuracy_m,
            "subject_located": d.subject_located,
            "drone_id": d.drone_id,
        }
        for d in reversed(items)
    ]


# Whole-frame pictures behind damage findings (services/detection/detection_persist.py),
# keyed by record id: damage is a scene, not a box to crop around. Bounded like
# the crops: the oldest go first.
_frames: dict[str, tuple[str, bytes]] = {}
MAX_FRAMES = 40
FRAME_MAX_EDGE = 960


def add_frame(record_id: str, jpeg: bytes, agency_id: str) -> None:
    """Keeps a (downscaled) frame as the picture for a damage record."""
    try:
        from PIL import Image

        img = Image.open(io.BytesIO(jpeg)).convert("RGB")
        img.thumbnail((FRAME_MAX_EDGE, FRAME_MAX_EDGE), Image.BILINEAR)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=80)
        jpeg = buf.getvalue()
    except Exception:  # noqa: BLE001 - keep the original rather than nothing
        pass
    _frames.pop(record_id, None)
    _frames[record_id] = (str(agency_id), jpeg)
    while len(_frames) > MAX_FRAMES:
        _frames.pop(next(iter(_frames)))


# Pictures of verified detections, kept on disk as their incident's evidence:
# everything above is in memory, and gone once newer detections push it out.
EVIDENCE_DIR = Path(__file__).resolve().parents[2] / "data" / "evidence"


def _evidence_path(detection_id: str, agency_id: str | None) -> Path | None:
    # Both become part of a path, so nothing but plain ids.
    if not re.fullmatch(r"[\w-]{1,100}", detection_id) or not re.fullmatch(r"\d+", str(agency_id)):
        return None
    return EVIDENCE_DIR / str(agency_id) / f"{detection_id}.jpg"


def keep_snapshot(detection_id: str, agency_id: str) -> bool:
    """Saves a detection's picture for good. False when there is none to save."""
    path = _evidence_path(detection_id, agency_id)
    jpeg = get_snapshot(detection_id, agency_id) if path else None
    if path is None or jpeg is None:
        return False
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(jpeg)
    return True


def get_snapshot(detection_id: str, agency_id: str | None = None, *, all_agencies: bool = False) -> bytes | None:
    """JPEG crop for one of the agency's detections, or None once it has aged out unverified (or is not theirs)."""
    framed = _frames.get(detection_id)
    if framed is not None:
        return framed[1] if (all_agencies or framed[0] == str(agency_id)) else None
    for d in (*_demos, *_store):
        if d.id == detection_id:
            return d.snapshot if (all_agencies or _visible(d, agency_id)) else None
    path = _evidence_path(detection_id, agency_id)
    return path.read_bytes() if path and path.is_file() else None
