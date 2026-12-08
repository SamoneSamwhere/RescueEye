"""
Functions in the FDD that were missing or partial (2026-12-06):
  Set/Update Incident Priority on Map  -> PATCH /records/incidents/{id}
  Review/Verify Classification          -> damage findings saved for review (detection_persist)
  View Feed History                     -> services/video/feed_history.py, GET /stream/history
"""
import asyncio
import subprocess

import pytest
from fastapi.testclient import TestClient

from main import app
from services.accounts import auth
from services.detection import detection_persist, detection_store
from services.system import live_hub, supabase_db
from services.video import feed_history, feed_registry as registry, media_store
from test_functional_improvements import FakeDB


def run(coro):
    return asyncio.run(coro)


def headers(role="COMMAND_STAFF", agency="16", user="30"):
    return {"Authorization": f"Bearer {auth.issue_token(user, role, agency)}"}


_APP: TestClient | None = None


@pytest.fixture(scope="module", autouse=True)
def _started_app():
    global _APP
    with TestClient(app) as c:
        _APP = c
        yield
    _APP = None


@pytest.fixture
def client():
    return _APP


@pytest.fixture
def db(monkeypatch):
    fake = FakeDB()
    for name in ("select", "insert", "update", "upsert", "delete"):
        monkeypatch.setattr(supabase_db, name, getattr(fake, name))
    return fake


@pytest.fixture
def hub(monkeypatch):
    sent = []

    async def broadcast(message, agency_id):
        sent.append((agency_id, message))
    monkeypatch.setattr(live_hub, "broadcast", broadcast)
    return sent


# ── Incident priority ────────────────────────────────────────────────────────

def _incident(db, **kw):
    row = {"id": 501, "agencyId": 16, "incidentType": "FIRE", "severity": "MEDIUM", "status": "OPEN", **kw}
    db.tables.setdefault("incident", []).append(row)
    return row


def test_command_staff_reprioritise_their_incident(db, hub, client):
    _incident(db)
    res = client.patch("/records/incidents/501", json={"severity": "CRITICAL"}, headers=headers())
    assert res.status_code == 200 and db.tables["incident"][0]["severity"] == "CRITICAL"
    assert any(m["type"] == "incident_updated" and m["severity"] == "CRITICAL" for _, m in hub)


def test_priority_rules(db, hub, client):
    _incident(db)
    _incident(db, id=502, agencyId=99)
    _incident(db, id=503, status="CLOSED")
    _incident(db, id=504, incidentType="VICTIM_DETECTED")
    assert client.patch("/records/incidents/502", json={"severity": "LOW"}, headers=headers()).status_code == 404
    assert client.patch("/records/incidents/503", json={"severity": "LOW"}, headers=headers()).status_code == 409
    assert client.patch("/records/incidents/501", json={"severity": "URGENT"}, headers=headers()).status_code == 422
    assert client.patch("/records/incidents/501", json={}, headers=headers()).status_code == 422
    assert client.patch("/records/incidents/501", json={"severity": "LOW"},
                        headers=headers(role="FIELD_RESPONDER")).status_code == 403
    # Damage type can be corrected; a casualty has none.
    assert client.patch("/records/incidents/501", json={"incidentType": "FLOOD"}, headers=headers()).status_code == 200
    assert client.patch("/records/incidents/504", json={"incidentType": "FLOOD"}, headers=headers()).status_code == 422


def test_closing_an_incident_is_saved_and_final(db, hub, client):
    _incident(db)
    assert client.patch("/records/incidents/501", json={"status": "OPEN"}, headers=headers()).status_code == 422
    assert client.patch("/records/incidents/501", json={"status": "RESOLVED"}, headers=headers()).status_code == 200
    assert db.tables["incident"][0]["status"] == "RESOLVED"
    assert client.patch("/records/incidents/501", json={"severity": "LOW"}, headers=headers()).status_code == 409


def test_a_verified_detections_picture_outlives_the_buffer(db, hub, client):
    def save(rid, status):
        detection_store.add_frame(rid, b"jpeg of " + rid.encode(), "16")
        body = {"detection": {"id": rid, "apiDetectionId": rid, "category": "DAMAGE", "validationStatus": status,
                              "detectedAt": "2026-12-07T10:00:00Z"}}
        assert client.put(f"/review/detections/{rid}", json=body, headers=headers()).json() == {"saved": True}
    save("dmg-kept", "VERIFIED")
    save("dmg-rejected", "REJECTED")
    detection_store._frames.clear()         # pushed out by newer ones, or the server restarted
    res = client.get("/detections/dmg-kept/snapshot", headers=headers())
    assert (res.status_code, res.content) == (200, b"jpeg of dmg-kept")
    assert client.get("/detections/dmg-rejected/snapshot", headers=headers()).status_code == 404
    assert client.get("/detections/dmg-kept/snapshot", headers=headers(agency="17")).status_code == 404
    assert detection_store.get_snapshot("../16/dmg-kept", "16") is None


# ── Damage review ────────────────────────────────────────────────────────────

class _Feed:
    def __init__(self, fid="feed1", agency="16"):
        self.id, self.agency_id = fid, agency


@pytest.fixture
def damage(db, hub, monkeypatch):
    detection_persist.reset()
    monkeypatch.setattr(detection_persist, "DAMAGE_HOLD_S", 0)
    monkeypatch.setattr(detection_persist, "_where", lambda feed: (10.3, 123.9, "drone_gps", 5.0))
    yield db
    detection_persist.reset()


def _scene(label="fire_damage", conf=0.9, severity="CRITICAL", hazards=()):
    return {"scene": {"label": label, "confidence": conf, "severity": severity}, "hazards": list(hazards),
            "frameWidth": 1280, "frameHeight": 720}


def _pending(db):
    return [r for r in db.tables.get("review_detection", []) if r["validationStatus"] == "PENDING"]


def test_damage_is_saved_for_review_with_its_picture(damage, hub):
    rid = run(detection_persist.consider_damage(_scene(), _Feed(), jpeg=_jpeg()))
    rows = _pending(damage)
    assert len(rows) == 1 and rows[0]["data"]["category"] == "DAMAGE"
    assert rows[0]["data"]["sceneDamage"]["label"] == "fire_damage"
    # The drone's position is kept as that, never as the damage's own.
    assert "location" not in rows[0]["data"] and rows[0]["data"]["geolocationStatus"] == "UNLOCATED"
    assert rows[0]["data"]["sourcePosition"] == {"lat": 10.3, "lng": 123.9, "source": "drone_gps", "accuracyM": 5.0}
    assert detection_store.get_snapshot(rid, "16") is not None
    assert detection_store.get_snapshot(rid, "17") is None          # another agency
    assert hub[-1][1]["type"] == "damage_detected"


def test_the_same_damage_is_one_finding_and_not_raised_again_once_decided(damage):
    run(detection_persist.consider_damage(_scene(conf=0.7), _Feed()))
    run(detection_persist.consider_damage(_scene(conf=0.8), _Feed()))
    rows = _pending(damage)
    assert len(rows) == 1 and rows[0]["data"]["confidence"] == 0.8
    detection_persist.reviewed("16", rows[0]["id"])
    rows[0]["validationStatus"] = "REJECTED"
    assert run(detection_persist.consider_damage(_scene(conf=0.95), _Feed())) is None
    # A different kind of damage is a new finding.
    assert run(detection_persist.consider_damage(_scene("flood_damage"), _Feed())) is not None


def test_weak_or_no_damage_is_not_raised(damage):
    assert run(detection_persist.consider_damage(_scene("no_damage"), _Feed())) is None
    assert run(detection_persist.consider_damage(_scene(severity="MINOR"), _Feed())) is None
    assert run(detection_persist.consider_damage(_scene(conf=0.4), _Feed())) is None
    assert _pending(damage) == []


def test_flames_alone_are_raised_as_fire_damage(damage):
    flames = {"class": "fire", "confidence": 0.8, "bbox": {"x": 100, "y": 100, "w": 200, "h": 100}}
    run(detection_persist.consider_damage(_scene("no_damage", hazards=[flames]), _Feed()))
    row = _pending(damage)[0]["data"]
    assert row["sceneDamage"]["label"] == "fire_damage" and row["boundingBox"]["width"] == pytest.approx(15.625)


def test_damage_must_hold_before_it_is_raised(damage, monkeypatch):
    monkeypatch.setattr(detection_persist, "DAMAGE_HOLD_S", 60)
    assert run(detection_persist.consider_damage(_scene(), _Feed())) is None
    assert _pending(damage) == []


def _jpeg():
    import io
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (200, 80, 20)).save(buf, format="JPEG")
    return buf.getvalue()


# ── Feed history ─────────────────────────────────────────────────────────────

@pytest.fixture
def no_producers(monkeypatch):
    registry.shutdown_all()
    monkeypatch.setattr(registry, "_start_producer", lambda feed: None)
    yield
    registry.shutdown_all()


def test_each_feed_is_a_session_in_its_agencys_history(no_producers, client):
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-1", agency_id="16")
    registry.add_feed(source="rtsp://10.0.0.2/live", label="Other", agency_id="99")
    sessions = client.get("/stream/history", headers=headers()).json()["sessions"]
    assert [s["label"] for s in sessions] == ["Sentinel-1"] and sessions[0]["live"] is True
    registry.remove_feed(feed.id)
    done = client.get("/stream/history", headers=headers()).json()["sessions"][0]
    assert done["live"] is False and done["endedAt"] and done["durationS"] is not None


def test_unowned_feeds_are_not_logged(no_producers):
    registry.add_feed(source="rtsp://10.0.0.1/live", label="Demo")
    assert feed_history.list_for("16") == []


def test_a_drone_streams_recording_lands_in_the_media_library(tmp_path, monkeypatch):
    ff = registry._ffmpeg_binary()
    seg_dir = feed_history.RECORDINGS_DIR / "live" / "sentinel-1-7"
    seg_dir.mkdir(parents=True)
    # A fragmented MP4 segment, as MediaMTX writes them.
    subprocess.run([ff, "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", "3",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov",
                    str(seg_dir / "2026-12-06_10-00-00-000000.mp4")], check=True, timeout=60)
    media = tmp_path / "media"
    monkeypatch.setattr(media_store, "MEDIA_DIR", media)
    monkeypatch.setattr(media_store, "FRAMES_DIR", media / "frames")
    monkeypatch.setattr(media_store, "INDEX_FILE", media / "index.json")
    monkeypatch.setattr(feed_history, "MIN_RECORDING_S", 0)
    monkeypatch.setattr(feed_history.time, "sleep", lambda s: None)

    session = {"id": "s1", "feedId": "feed9", "agencyId": "16", "label": "Sentinel-1", "kind": "live",
               "source": "Drone live stream", "ingestPath": "live/sentinel-1-7", "droneId": "7",
               "startedAt": "2026-12-06T10:00:00+00:00", "endedAt": "2026-12-06T10:00:03+00:00",
               "durationS": 3.0, "recording": "saving", "mediaId": None}
    feed_history._store_recording(session, since=0)
    assert session["recording"] == "saved"
    record = media_store.get_media(session["mediaId"])
    assert record.source_type == media_store.SOURCE_LIVE and record.agency_id == "16" and record.drone_id == "7"
    assert not list(seg_dir.glob("*.mp4"))                       # the raw segment is gone once filed
    assert feed_history.list_for("16")[0]["mediaId"] == record.id
