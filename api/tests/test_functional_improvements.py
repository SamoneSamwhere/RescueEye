"""
The ten functional improvements of 2026-12-04, one group per item:
1 server-side detection, 2 follow-up on unanswered dispatches, 3 drone position
from the assigned operator, 4 writes through the API, 5 tiling (benchmarked,
not unit-tested), 6 automatic camera angle, 7 merging the casualty queue,
8 answering by SMS, 9 the after-action report, 10 health warnings.
"""
import asyncio
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
from fastapi.testclient import TestClient

from main import app
from services.accounts import agency_people, auth
from services.detection import camera_view_auto, detection_loop, detection_persist
from services.location import drone_locations
from services.response import alert_service, mission_store, mission_watch, responder_registry
from services.system import health_monitor, live_hub, supabase_db
from services.video import feed_registry as registry


def run(coro):
    return asyncio.run(coro)


def headers(role="COMMAND_STAFF", agency="16", user="30"):
    return {"Authorization": f"Bearer {auth.issue_token(user, role, agency)}"}


_APP: TestClient | None = None


@pytest.fixture(scope="module", autouse=True)
def _started_app():
    """One app start for the module: each start loads the AI models."""
    global _APP
    with TestClient(app) as c:
        _APP = c
        yield
    _APP = None


@pytest.fixture
def client():
    return _APP


class FakeDB:
    """A tiny in-memory stand-in for services/system/supabase_db."""

    def __init__(self, tables=None):
        self.tables = {k: [dict(r) for r in v] for k, v in (tables or {}).items()}
        self.next_id = 1000

    async def select(self, table, **filters):
        rows = self.tables.get(table, [])
        filters = {k: v for k, v in filters.items() if k not in ("order", "limit")}

        def ok(r):
            for k, v in filters.items():
                if isinstance(v, list):
                    if r.get(k) not in v:
                        return False
                elif r.get(k) != v:
                    return False
            return True
        return [dict(r) for r in rows if ok(r)]

    async def insert(self, table, rows):
        rows = rows if isinstance(rows, list) else [rows]
        out = []
        for r in rows:
            r = dict(r)
            r.setdefault("id", self.next_id)
            self.next_id += 1
            self.tables.setdefault(table, []).append(r)
            out.append(dict(r))
        return out

    async def update(self, table, row_id, patch):
        for r in self.tables.get(table, []):
            if r.get("id") == row_id:
                r.update(patch)
                return dict(r)
        return None

    async def update_if(self, table, row_id, patch, **conditions):
        if not await self.select(table, id=row_id, **conditions):
            return None
        return await self.update(table, row_id, patch)

    async def upsert(self, table, rows):
        rows = rows if isinstance(rows, list) else [rows]
        for row in rows:
            existing = [r for r in self.tables.setdefault(table, []) if r.get("id") == row["id"]]
            if existing:
                existing[0].update(row)
            else:
                self.tables[table].append(dict(row))
        return rows

    async def delete(self, table, row_id):
        self.tables[table] = [r for r in self.tables.get(table, []) if r.get("id") != row_id]


@pytest.fixture
def db(monkeypatch):
    fake = FakeDB()
    for name in ("select", "insert", "update", "update_if", "upsert", "delete"):
        monkeypatch.setattr(supabase_db, name, getattr(fake, name))
    return fake


@pytest.fixture
def quiet_hub(monkeypatch):
    sent = []

    async def broadcast(message, agency_id):
        sent.append((agency_id, message))
    monkeypatch.setattr(live_hub, "broadcast", broadcast)
    return sent


@pytest.fixture
def no_feeds(monkeypatch):
    registry.shutdown_all()
    monkeypatch.setattr(registry, "_start_producer", lambda feed: None)
    yield
    registry.shutdown_all()


# ── 1: detection runs on the server ──────────────────────────────────────────

def test_1_every_feed_is_analysed_without_a_page_open(no_feeds, monkeypatch):
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-1", agency_id="16")
    feed.current_frame = b"jpeg"
    calls, saved = [], []

    async def fake_detect(jpeg, stream_key=None, annotate=True, force_mode=None, agency_id=None):
        calls.append((stream_key, agency_id))
        return {"detections": [], "frameWidth": 1280, "frameHeight": 720}

    async def fake_consider(result, f):
        saved.append(f.id)
    import routers.detect as detect
    monkeypatch.setattr(detect, "run_detection", fake_detect)
    monkeypatch.setattr(detection_persist, "consider", fake_consider)
    assert run(detection_loop.run_once()) == 1
    assert calls == [(feed.id, "16")] and saved == [feed.id]
    assert detection_loop.latest(feed.id) is not None


def test_1_a_feed_no_agency_owns_is_not_analysed_in_the_background(no_feeds, monkeypatch):
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Startup demo")    # no agency
    feed.current_frame = b"jpeg"

    async def must_not_run(*a, **k):
        raise AssertionError("the unowned feed should be skipped")
    import routers.detect as detect
    monkeypatch.setattr(detect, "run_detection", must_not_run)
    assert run(detection_loop.run_once()) == 0


def test_1_the_page_reads_the_cached_pass_instead_of_running_another(no_feeds, monkeypatch, client):
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-1", agency_id="16")
    monkeypatch.setattr(detection_loop, "running", lambda: True)
    monkeypatch.setattr(detection_loop, "latest", lambda fid: {"detections": [], "cached": True})
    res = client.post(f"/stream/feeds/{feed.id}/detect", headers=headers())
    assert res.status_code == 200 and res.json()["cached"] is True


# ── 7: one queue entry per casualty, up to three ─────────────────────────────

def _result(*dets):
    return {"detections": list(dets), "frameWidth": 1000, "frameHeight": 500}


def _cas(track, conf=0.8, lat=None, lng=None):
    return {"id": f"d{track}-{conf}", "class": "casualty", "confidence": conf, "track_id": track,
            "bbox": {"x": 100, "y": 100, "w": 50, "h": 20}, "lat": lat, "lng": lng}


class _Feed:
    def __init__(self, fid="feed1", agency="16"):
        self.id, self.agency_id = fid, agency


@pytest.fixture
def queue(db, quiet_hub):
    detection_persist.reset()
    yield db
    detection_persist.reset()


_key = detection_persist.track_key


def _pending(db):
    return [r for r in db.tables.get("review_detection", []) if r["validationStatus"] == "PENDING"]


def test_7_the_same_track_stays_one_casualty(queue):
    run(detection_persist.consider(_result(_cas(5, 0.8)), _Feed()))
    run(detection_persist.consider(_result(_cas(5, 0.9)), _Feed()))
    (row,) = _pending(queue)
    assert row["id"] == _key(5) and row["data"]["confidence"] == 0.9


def test_7_nearby_sightings_merge_and_distant_ones_do_not(queue):
    run(detection_persist.consider(_result(_cas(1, 0.8, 10.3000, 123.9000)), _Feed()))
    run(detection_persist.consider(_result(_cas(2, 0.9, 10.3005, 123.9000)), _Feed("feed2")))   # ~55 m away
    run(detection_persist.consider(_result(_cas(3, 0.8, 10.3200, 123.9000)), _Feed("feed2")))   # ~2 km away
    assert sorted(r["id"] for r in _pending(queue)) == [_key(1), _key(3)]


def test_7_a_lost_and_reacquired_track_on_the_same_feed_is_the_same_casualty(queue):
    run(detection_persist.consider(_result(_cas(1)), _Feed()))
    run(detection_persist.consider(_result(_cas(2)), _Feed()))      # no tracker holds track 1 any more
    assert [r["id"] for r in _pending(queue)] == [_key(1)]


def test_7_up_to_three_wait_and_a_decision_frees_a_slot(queue):
    for i, lat in enumerate((10.30, 10.32, 10.34, 10.36)):
        run(detection_persist.consider(_result(_cas(10 + i, 0.8, lat, 123.9)), _Feed(f"f{i}")))
    assert len(_pending(queue)) == 3
    detection_persist.reviewed("16", _key(10))
    queue.tables["review_detection"][0]["validationStatus"] = "VERIFIED"
    run(detection_persist.consider(_result(_cas(20, 0.8, 10.38, 123.9)), _Feed("f9")))
    assert _key(20) in {r["id"] for r in _pending(queue)}


def test_7_a_decided_casualty_is_never_reopened(queue):
    queue.tables["review_detection"] = [{"id": _key(7), "agencyId": 16, "validationStatus": "REJECTED",
                                         "data": {"category": "CASUALTY"}}]
    run(detection_persist.consider(_result(_cas(7)), _Feed()))
    assert _pending(queue) == []


# ── 2: follow-up on unanswered dispatches ────────────────────────────────────

def _m(mid, status, minutes_ago, responder="41", incident="900"):
    at = (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat()
    return {"id": mid, "incidentId": incident, "responderUserId": responder, "dispatchedByUserId": "30",
            "status": status, "dispatchedAt": at}


@pytest.fixture
def watch():
    mission_watch.reset()
    mission_store.reset()
    yield
    mission_watch.reset()
    mission_store.reset()


def test_2_an_unanswered_dispatch_is_followed_up_only_after_the_wait(watch):
    reasons = {m["id"]: r for m, r in mission_watch.due([_m("old", "PENDING", 5), _m("new", "PENDING", 0.5)])}
    assert reasons == {"old": "no_answer"}


def test_2_a_decline_with_nobody_else_on_the_incident_is_followed_up(watch):
    assert [r for _, r in mission_watch.due([_m("a", "DECLINED", 1)])] == ["declined"]
    assert mission_watch.due([_m("a", "DECLINED", 1), _m("b", "ACCEPTED", 1, responder="42")]) == []


def test_2_both_alerts_failing_is_followed_up_at_once(watch):
    mission_watch.delivery_failed("900", "41", "SMS")
    mission_watch.delivery_failed("900", "41", "PUSH")
    assert [r for _, r in mission_watch.due([_m("a", "PENDING", 0.1)])] == ["alerts_failed"]


def test_2_the_next_nearest_free_responder_is_dispatched(watch, db, quiet_hub, monkeypatch):
    db.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 10.30, "lng": 123.90, "status": "ASSIGNED"}]

    async def own(agency):
        return {"41", "42", "43"}
    monkeypatch.setattr(agency_people, "responder_ids", own)
    dispatched = []

    async def fake_dispatch(incident_id, ids, by, label=None, *, agency_id=None):
        dispatched.append((incident_id, ids, by))
    monkeypatch.setattr(alert_service, "dispatch", fake_dispatch)
    responder_registry.reset()
    responder_registry.report("42", 10.40, 123.90, source="device", agency_id="16")     # ~11 km
    responder_registry.report("43", 10.301, 123.90, source="device", agency_id="16")    # ~110 m
    mission_store.upsert(_m("first", "PENDING", 5), "16")
    assert run(mission_watch.check_once()) == 1
    assert dispatched == [(900, [43], 30)]
    assert any(m["type"] == "mission_unanswered" and m["redispatchedTo"] == "43" for _, m in quiet_hub)
    assert run(mission_watch.check_once()) == 0        # handled once, not every poll
    responder_registry.reset()


def test_2_a_warning_with_nobody_to_dispatch_is_kept_for_later_consoles(watch, db, quiet_hub, monkeypatch):
    db.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 10.30, "lng": 123.90, "status": "ASSIGNED"}]

    async def own(agency):
        return {"41"}                       # only the one who declines
    monkeypatch.setattr(agency_people, "responder_ids", own)
    mission_store.upsert(_m("first", "DECLINED", 1), "16")
    assert run(mission_watch.check_once()) == 1
    assert [(w["incidentId"], w["reason"]) for w in mission_watch.unattended("16")] == [("900", "declined")]
    assert mission_watch.unattended("17") == []      # another agency never sees it


def test_2_a_refused_sms_is_retried_before_it_counts_as_failed(monkeypatch, db, quiet_hub):
    from services.response import sms_gateway
    attempts = []

    class Flaky:
        async def send(self, number, message):
            attempts.append(number)
            return sms_gateway.SendResult(ok=len(attempts) > 1, provider_id=None, error="busy")
    monkeypatch.setattr(alert_service, "get_sms_gateway", lambda: Flaky())
    monkeypatch.setattr(alert_service, "SMS_RETRY_S", 0)
    db.tables["alert"] = [{"id": 1, "status": "SENT", "alertType": "SMS", "incidentId": 900, "recipientId": 41,
                           "message": "x"}]

    async def go():
        row = await alert_service._deliver_sms(dict(db.tables["alert"][0]), "09171234567", 30)
        await asyncio.sleep(0.05)
        return row
    row = run(go())
    assert row["status"] == "SENT" and len(attempts) == 2
    assert db.tables["alert"][0]["status"] == "SENT"          # the retry got through


# ── 3: the assigned operator's phone places the drone ────────────────────────

def test_3_the_assigned_operators_phone_places_the_drone():
    drone_locations.reset()
    responder_registry.reset()
    drone_locations.set_operators({"sentinel-1-7": "41"})
    responder_registry.report("41", 10.31, 123.89, name="Lena", source="device", agency_id="16")
    loc = drone_locations.locate("sentinel-1-7", allow_simulated=False)
    assert (loc.source, loc.method, loc.lat) == ("pilot", "assigned_operator", 10.31)
    assert loc.accuracy_m > 100                     # "near the pilot", said honestly
    drone_locations.reset()
    responder_registry.reset()


# ── 4: writes go through the API ─────────────────────────────────────────────

def test_4_only_a_system_admin_reviews_agencies(db, client):
    db.tables["agency"] = [{"id": 5, "createdBy": 50, "registrationStatus": "PENDING"}]
    db.tables["user"] = [{"id": 50, "active": False}]
    assert client.post("/records/agencies/5/review", json={"action": "approve"},
                       headers=headers()).status_code == 403
    res = client.post("/records/agencies/5/review", json={"action": "approve"},
                      headers=headers(role="SYSTEM_ADMIN", agency=None, user="15"))
    assert res.status_code == 200
    assert db.tables["agency"][0]["registrationStatus"] == "APPROVED" and db.tables["user"][0]["active"] is True


def test_4_a_rejection_needs_a_reason(db, client):
    db.tables["agency"] = [{"id": 5, "createdBy": 50}]
    res = client.post("/records/agencies/5/review", json={"action": "reject"},
                      headers=headers(role="SYSTEM_ADMIN", agency=None, user="15"))
    assert res.status_code == 422


def test_4_staff_toggling_stays_in_the_admins_agency_and_not_on_themselves(db, client):
    db.tables["user"] = [{"id": 60, "agencyId": 17, "role": "FIELD_RESPONDER", "active": True},
                         {"id": 61, "agencyId": 16, "role": "FIELD_RESPONDER", "active": True}]
    admin = headers(role="AGENCY_ADMIN", agency="16", user="70")
    assert client.patch("/records/staff/60/active", json={"active": False}, headers=admin).status_code == 404
    assert client.patch("/records/staff/70/active", json={"active": False}, headers=admin).status_code == 409
    assert client.patch("/records/staff/61/active", json={"active": False}, headers=admin).status_code == 200


def test_4_drone_serials_are_unique_and_drones_stay_in_their_agency(db, client):
    db.tables["drone"] = [{"id": 3, "serialNumber": "SN-1", "agencyId": 17}]
    body = {"callsign": "Alpha", "manufacturer": "DJI", "model": "Mini 4 Pro", "droneType": "QUADCOPTER",
            "serialNumber": "SN-1", "dateAcquired": "2026-01-10"}
    assert client.post("/records/drones", json=body, headers=headers()).status_code == 409
    assert client.post("/records/drones", json={**body, "serialNumber": "SN-2"}, headers=headers()).status_code == 201
    assert client.delete("/records/drones/3", headers=headers()).status_code == 404     # another agency's


def test_4_a_drone_needs_only_a_name_and_serial_number(db, client):
    # What the form sends when "More details" is left alone.
    body = {"callsign": "Alpha", "manufacturer": "", "model": "", "droneType": "QUADCOPTER",
            "serialNumber": "TEST-1", "dateAcquired": "2026-01-10"}
    assert client.post("/records/drones", json=body, headers=headers()).status_code == 201
    assert client.post("/records/drones", json={**body, "callsign": "", "serialNumber": "TEST-2"},
                       headers=headers()).status_code == 422
    db.tables["drone"] = [{"id": 3, "serialNumber": "SN-1", "agencyId": 16}]
    assert client.patch("/records/drones/3", json={"manufacturer": "", "model": ""},
                        headers=headers()).status_code == 200


def test_4_an_incident_needs_real_coordinates_and_command_staff(db, client):
    body = {"incidentType": "VICTIM_DETECTED", "severity": "CRITICAL", "lat": 95, "lng": 123.9}
    assert client.post("/records/incidents", json=body, headers=headers()).status_code == 422
    assert client.post("/records/incidents", json={**body, "lat": 10.3},
                       headers=headers(role="FIELD_RESPONDER")).status_code == 403
    res = client.post("/records/incidents", json={**body, "lat": 10.3}, headers=headers())
    assert res.status_code == 201 and res.json()["agencyId"] == 16 and res.json()["reportedBy"] == 30


# ── 6: automatic camera angle ────────────────────────────────────────────────

def _sky_frame():
    frame = np.full((720, 1280, 3), (60, 120, 60), dtype=np.uint8)     # RGB ground
    frame[:200] = (135, 190, 235)                                        # RGB sky
    return frame


def test_6_the_horizon_in_view_switches_a_default_feed_to_angled(no_feeds):
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-1")
    for _ in range(camera_view_auto.NEEDED):
        camera_view_auto.observe(feed, _sky_frame())
    assert (feed.camera_view, feed.camera_view_source) == ("angled", "auto")


def test_6_an_operators_choice_is_kept_but_flagged(no_feeds):
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-2")
    registry.set_camera_view(feed.id, "down")
    for _ in range(camera_view_auto.NEEDED):
        camera_view_auto.observe(feed, _sky_frame())
    assert (feed.camera_view, feed.camera_view_hint) == ("down", "angled")


def test_6_ground_only_frames_change_nothing(no_feeds):
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-3")
    ground = np.full((720, 1280, 3), (60, 120, 60), dtype=np.uint8)
    for _ in range(8):
        camera_view_auto.observe(feed, ground)
    assert feed.camera_view == "down"


BOX = {"x": 100, "y": 100, "w": 60, "h": 160}


def _person(torso, shoulders=30):
    """Keypoints of someone head-up in the picture, with that torso length."""
    kps = np.zeros((17, 3), dtype=np.float32)
    for i, x, y in ((5, 130 - shoulders / 2, 130), (6, 130 + shoulders / 2, 130),
                    (11, 122, 130 + torso), (12, 138, 130 + torso)):
        kps[i] = (x, y, 0.9)
    return kps


def _see(feed, torso, motion):
    ground = np.full((720, 1280, 3), (60, 120, 60), dtype=np.uint8)
    for _ in range(camera_view_auto.NEEDED):
        camera_view_auto.observe_person(feed, _person(torso), BOX, motion)
    camera_view_auto.observe(feed, ground)
    return feed.camera_view


def test_6_people_walking_give_the_angle_away_both_ways(no_feeds):
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-4")
    assert _see(feed, torso=45, motion=0.8) == "angled"
    assert _see(feed, torso=15, motion=0.8) == "down"
    assert _see(feed, torso=45, motion=0.8) == "angled"


def test_6_someone_lying_still_never_changes_the_angle(no_feeds):
    # Seen from overhead, a body lying along the picture looks like a standing person.
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-5")
    assert _see(feed, torso=45, motion=0.3) == "down"
    assert _see(feed, torso=45, motion=None) == "down"


def test_6_angled_wears_off_without_any_sign_of_it(no_feeds, monkeypatch):
    camera_view_auto.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-6")
    assert _see(feed, torso=45, motion=0.8) == "angled"
    ground = np.full((720, 1280, 3), (60, 120, 60), dtype=np.uint8)
    camera_view_auto.observe(feed, ground)
    assert feed.camera_view == "angled"
    monkeypatch.setattr(camera_view_auto, "ANGLED_EXPIRES_S", -1.0)
    camera_view_auto.observe(feed, ground)
    assert feed.camera_view == "down"


# ── 8: answering by SMS ──────────────────────────────────────────────────────

@pytest.mark.parametrize("text, answer", [("1", "ACCEPTED"), ("Yes po", "ACCEPTED"), ("oo", "ACCEPTED"),
                                          ("2", "DECLINED"), ("hindi", "DECLINED"), ("where?", None)])
def test_8_replies_are_understood(text, answer):
    from routers import sms_inbound
    assert sms_inbound.parse_reply(text) == answer


def test_8_off_without_a_key(client, monkeypatch):
    monkeypatch.delenv("SMS_INBOUND_KEY", raising=False)
    assert client.post("/sms/inbound", json={"from": "09171234567", "message": "1"}).status_code == 404


def test_8_a_reply_accepts_the_responders_pending_mission(client, monkeypatch, db, quiet_hub, watch):
    from services.response import sms_gateway
    monkeypatch.setenv("SMS_INBOUND_KEY", "secret-key")
    db.tables["user"] = [{"id": 41, "role": "FIELD_RESPONDER", "active": True, "agencyId": 16,
                          "phone": "0917 123 4567"}]

    class Quiet:
        async def send(self, number, message):
            return sms_gateway.SendResult(ok=True, provider_id=None)
    import routers.sms_inbound as sms_inbound
    monkeypatch.setattr(sms_inbound, "get_sms_gateway", lambda: Quiet())
    mission_store.upsert(_m("m1", "PENDING", 1), "16")
    mission_store._loaded_agencies.add("16")
    assert client.post("/sms/inbound", json={"from": "+639171234567", "message": "1"},
                       headers={"X-SMS-Key": "wrong"}).status_code == 401
    res = client.post("/sms/inbound", json={"from": "+639171234567", "message": "1"},
                      headers={"X-SMS-Key": "secret-key"})
    assert res.json() == {"handled": True, "missionId": "m1", "status": "ACCEPTED"}
    assert mission_store.get("m1")["status"] == "ACCEPTED"


# ── 9: the after-action report ───────────────────────────────────────────────

def test_9_the_report_is_a_time_ordered_timeline(client, db, watch):
    db.tables["incident"] = [{"id": 900, "agencyId": 16, "incidentType": "VICTIM_DETECTED", "severity": "CRITICAL",
                              "lat": 10.3, "lng": 123.9, "reportedBy": 30, "createdAt": "2026-12-04T01:00:00+00:00",
                              "status": "ASSIGNED"}]
    db.tables["user"] = [{"id": 30, "agencyId": 16, "firstName": "Morgan", "lastName": "Reyes"},
                         {"id": 41, "agencyId": 16, "firstName": "Lena", "lastName": "Marquez"}]
    db.tables["alert"] = [{"id": 1, "incidentId": 900, "recipientId": 41, "alertType": "SMS",
                           "sentAt": "2026-12-04T01:02:00+00:00"}]
    db.tables["audit_history"] = [{"entityType": "ALERT", "entityId": 1, "fieldChanged": "status",
                                   "oldValue": "SENT", "newValue": "DELIVERED",
                                   "changedAt": "2026-12-04T01:02:30+00:00"}]
    m = {**_m("m1", "ACCEPTED", 0), "dispatchedAt": "2026-12-04T01:01:00+00:00",
         "acceptedAt": "2026-12-04T01:03:00+00:00", "incidentId": "900"}
    mission_store.upsert(m, "16")
    mission_store._loaded_agencies.add("16")
    res = client.get("/reports/incidents/900.csv", headers=headers())
    assert res.status_code == 200 and "attachment" in res.headers["content-disposition"]
    lines = res.text.lstrip("﻿").strip().splitlines()
    events = [line.split(",")[1] for line in lines[1:]]
    assert events == ["Incident recorded (detection verified)", "Mission dispatched", "SMS alert sent",
                      "SMS alert delivered", "Mission accepted"]
    assert "Lena Marquez" in res.text
    assert client.get("/reports/incidents/900.csv", headers=headers(agency="17")).status_code == 404


# ── 10: health warnings ──────────────────────────────────────────────────────

def test_10_repeated_sms_failures_raise_a_warning(monkeypatch):
    from services.response import sms_gateway
    monkeypatch.setattr(sms_gateway, "get_sms_gateway", lambda: object())
    health_monitor.reset()
    for _ in range(3):
        health_monitor.sms_result(False)
    assert [i["key"] for i in health_monitor.sms_issues()] == ["sms:failing"]
    health_monitor.sms_result(True)
    assert health_monitor.sms_issues() == []


def test_10_a_feed_that_stops_sending_video_is_reported_to_its_agency(no_feeds):
    health_monitor.reset()
    feed = registry.add_feed(source="rtsp://10.0.0.1/live", label="Sentinel-1", agency_id="16")
    health_monitor.feed_issues(now=1000.0)
    assert health_monitor.feed_issues(now=1000.0 + health_monitor.FEED_STALL_S + 1) == {
        "16": [{"key": f"feed:{feed.id}", "severity": "warning",
                "message": health_monitor.feed_issues(now=1000.0 + health_monitor.FEED_STALL_S + 1)["16"][0]["message"]}]}
    feed.seq += 1
    assert health_monitor.feed_issues(now=1100.0) == {}


def test_10_an_unreachable_database_is_reported(monkeypatch):
    async def down(*a, **k):
        raise supabase_db.DatabaseError("connection refused")
    monkeypatch.setattr(supabase_db, "select", down)
    assert [i["key"] for i in run(health_monitor.database_issues())] == ["db:unreachable"]
