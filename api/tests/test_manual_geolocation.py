"""Pinpointing a detection by hand: what is saved, who may, and what later sightings may not undo."""
import pytest
from fastapi.testclient import TestClient

from main import app
from services.detection import detection_location, detection_persist as dp
from test_functional_improvements import _cas, _Feed, _pending, _result, db, headers, queue, quiet_hub, run  # noqa: F401
from test_stale_casualties import clock  # noqa: F401

HERE = {"lat": 10.3157, "lng": 123.8854}
_APP = None


@pytest.fixture(scope="module", autouse=True)
def _started_app():
    global _APP
    with TestClient(app) as c:
        _APP = c
        yield
    _APP = None


def _see(track=5, conf=0.8, lat=None, lng=None, **extra):
    run(dp.consider(_result({**_cas(track, conf, lat, lng), **extra}), _Feed()))


def _pin(rid, point=HERE, **who):
    return _APP.put(f"/review/detections/{rid}/location", json=point, headers=headers(**who))


def _listed(rid):
    items = _APP.get("/review/detections", headers=headers()).json()["detections"]
    return next(i["detection"] for i in items if i["detection"]["id"] == rid)


def _row(rid="d1", status="PENDING", agency=16, **data):
    return {"id": rid, "agencyId": agency, "validationStatus": status, "detectedAt": "2026-12-08T08:00:00+00:00",
            "geolocationStatus": "UNLOCATED", "lat": None, "lng": None, "mediaAsset": None,
            "data": {"id": rid, "category": "CASUALTY", "confidence": 0.9, "detectedAt": "2026-12-08T08:00:00+00:00",
                     "validationStatus": status, **data}}


# ── New detections ───────────────────────────────────────────────────────────

def test_a_detection_with_no_gps_is_unlocated(queue):
    _see()
    data = _pending(queue)[0]["data"]
    assert data["geolocationStatus"] == "UNLOCATED" and "location" not in data and "sourcePosition" not in data
    assert data["feedId"] == "feed1"


@pytest.mark.parametrize("source", ["drone_gps", "pilot", "video_metadata", "simulated"])
def test_the_drones_or_pilots_position_is_never_the_casualtys(queue, source):
    _see(lat=10.3, lng=123.9, location_source=source, location_accuracy_m=30, subject_located=False)
    data = _pending(queue)[0]["data"]
    assert data["geolocationStatus"] == "UNLOCATED" and "location" not in data
    assert data["sourcePosition"] == {"lat": 10.3, "lng": 123.9, "source": source, "accuracyM": 30}


def test_a_position_worked_out_for_the_subject_is_marked_automatic(queue):
    _see(lat=10.3, lng=123.9, location_source="drone_gps", subject_located=True)
    (row,) = _pending(queue)
    assert row["data"]["geolocationStatus"] == row["geolocationStatus"] == "AUTO_LOCATED"
    assert row["data"]["location"] == {"lat": 10.3, "lng": 123.9} and row["lat"] == 10.3


# ── Assigning ────────────────────────────────────────────────────────────────

def test_pinpointing_saves_where_who_and_when_on_the_same_record(queue, quiet_hub):
    queue.tables["user"] = [{"id": 30, "firstName": "Ana", "lastName": "Cruz"}]
    _see()
    rid = dp.track_key(5)
    before = dict(_pending(queue)[0]["data"])
    assert _pin(rid).status_code == 200
    (row,) = queue.tables["review_detection"]                       # no duplicate
    assert (row["lat"], row["lng"], row["geolocationStatus"]) == (10.3157, 123.8854, "MANUALLY_ASSIGNED")
    assert row["locationAssignedBy"] == 30 and row["locationAssignedAt"]
    assert row["data"] == before                                    # what the AI found is untouched
    shown = _listed(rid)
    assert shown["location"] == HERE and shown["locationAssignedByName"] == "Ana Cruz"
    assert shown["confidence"] == before["confidence"] and shown["boundingBox"] == before["boundingBox"]
    agency, sent = quiet_hub[-1]
    assert (agency, sent["type"], sent["detectionId"]) == ("16", "detection_located", rid)


def test_it_can_be_corrected(queue):
    queue.tables["review_detection"] = [_row()]
    _pin("d1")
    assert _pin("d1", {"lat": 10.4, "lng": 123.95}, user="31").status_code == 200
    (row,) = queue.tables["review_detection"]
    assert (row["lat"], row["lng"], row["locationAssignedBy"]) == (10.4, 123.95, 31)


@pytest.mark.parametrize("point", [{}, {"lat": 91, "lng": 0}, {"lat": 0, "lng": -181}, {"lat": "x", "lng": 1},
                                   {"lat": "nan", "lng": 1}, {"lat": 10.3}])
def test_bad_coordinates_are_refused(queue, point):
    queue.tables["review_detection"] = [_row()]
    assert _pin("d1", point).status_code == 422
    assert queue.tables["review_detection"][0]["lat"] is None


def test_only_command_staff_of_the_same_agency(queue):
    queue.tables["review_detection"] = [_row()]
    for role in ("FIELD_RESPONDER", "AGENCY_ADMIN", "SYSTEM_ADMIN"):
        assert _pin("d1", role=role).status_code == 403
    assert _pin("d1", agency="17").status_code == 404
    assert _pin("missing").status_code == 404
    assert queue.tables["review_detection"][0]["lat"] is None


def test_a_rejected_detection_cannot_be_placed(queue):
    queue.tables["review_detection"] = [_row(status="REJECTED")]
    assert _pin("d1").status_code == 409


# ── Later sightings and other screens ────────────────────────────────────────

@pytest.mark.parametrize("restarted", [False, True])
@pytest.mark.parametrize("extra", [{}, {"lat": 10.5, "lng": 124.0},
                                   {"lat": 10.5, "lng": 124.0, "subject_located": True}])
def test_a_pin_survives_later_sightings(queue, quiet_hub, clock, restarted, extra):
    _see()
    rid = dp.track_key(5)
    _pin(rid)
    if restarted:
        dp.reset()
    clock.advance(dp.REFRESH_S + 1)
    _see(conf=0.95, **extra)
    (row,) = queue.tables["review_detection"]
    assert row["data"]["confidence"] == 0.95                        # the sighting did get through
    assert (row["lat"], row["geolocationStatus"]) == (10.3157, "MANUALLY_ASSIGNED")
    assert _listed(rid)["location"] == HERE
    assert quiet_hub[-1][1]["detection"]["location"] == HERE        # and screens are not told otherwise


def test_a_damage_pin_survives_a_surer_sighting(queue, monkeypatch, quiet_hub):
    monkeypatch.setattr(dp, "DAMAGE_HOLD_S", 0)
    monkeypatch.setattr(dp, "_where", lambda feed: (10.3, 123.9, "pilot", 170.0))

    def seen(conf):
        return run(dp.consider_damage({"scene": {"label": "fire_damage", "confidence": conf, "severity": "CRITICAL"},
                                       "hazards": [], "frameWidth": 1280, "frameHeight": 720}, _Feed()))
    rid = seen(0.7)
    assert _pin(rid).status_code == 200
    assert seen(0.9) == rid
    assert _listed(rid)["location"] == HERE and quiet_hub[-1][1]["detection"]["location"] == HERE


def test_an_out_of_date_screen_saving_the_record_keeps_the_pin(queue):
    queue.tables["review_detection"] = [_row()]
    _pin("d1")
    stale = {**_row()["data"], "geolocationStatus": "AUTO_LOCATED", "location": {"lat": 1.0, "lng": 2.0}}
    assert _APP.put("/review/detections/d1", json={"detection": stale}, headers=headers()).json() == {"saved": True}
    assert _listed("d1")["location"] == HERE


# ── Its incident ─────────────────────────────────────────────────────────────

def test_correcting_a_verified_detection_moves_its_incident(queue, quiet_hub):
    queue.tables["review_detection"] = [_row(status="VERIFIED", incidentId="900")]
    queue.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 1.0, "lng": 2.0, "status": "ASSIGNED"}]
    assert _pin("d1").status_code == 200
    assert (queue.tables["incident"][0]["lat"], queue.tables["incident"][0]["lng"]) == (10.3157, 123.8854)
    assert quiet_hub[-1][1] == {"type": "incident_updated", "incidentId": "900", **HERE}


def test_a_closed_incident_stays_where_it_was(queue):
    queue.tables["review_detection"] = [_row(status="VERIFIED", incidentId="900")]
    queue.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 1.0, "lng": 2.0, "status": "RESOLVED"}]
    assert _pin("d1").status_code == 409
    assert queue.tables["incident"][0]["lat"] == 1.0 and queue.tables["review_detection"][0]["lat"] is None


# ── Records from before ──────────────────────────────────────────────────────

def test_older_records_are_read_by_the_new_rule():
    at = {"lat": 10.3, "lng": 123.9}

    def read(status, **data):
        row = _row(status=status, **data)
        for column in ("geolocationStatus", "lat", "lng"):          # also before migration 12 is run
            row.pop(column)
        return detection_location.read(row)
    assert read("PENDING")["geolocationStatus"] == "UNLOCATED"
    waiting = read("PENDING", location=at, locationSource="video_metadata", locationAccuracyM=30)
    assert waiting["geolocationStatus"] == "UNLOCATED" and "location" not in waiting
    assert waiting["sourcePosition"] == {**at, "source": "video_metadata", "accuracyM": 30}
    decided = read("VERIFIED", location=at, locationSource="video_metadata")
    assert decided["location"] == at and decided["geolocationStatus"] == "AUTO_LOCATED"
    assert read("VERIFIED", location=at, locationSource="manual")["geolocationStatus"] == "MANUALLY_ASSIGNED"
