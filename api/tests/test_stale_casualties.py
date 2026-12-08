"""Old undecided casualties must not hide new ones, and a casualty in view keeps its record current."""
from datetime import datetime, timedelta, timezone

import pytest

from services.detection import detection_persist as dp
from test_functional_improvements import _cas, _Feed, _pending, _result, db, queue, quiet_hub, run  # noqa: F401


def _old(i, status="PENDING", minutes=60 * 24 * 30, rid=None, **data):
    at = (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()
    return {"id": rid or f"api-track-{i}", "agencyId": 16, "validationStatus": status, "detectedAt": at,
            "data": {"id": rid or f"api-track-{i}", "category": "CASUALTY", "confidence": 0.95, "detectedAt": at, **data}}


def _see(track, conf=0.8, lat=None, lng=None, feed="feed1", **extra):
    det = {**_cas(track, conf, lat, lng), **extra}
    run(dp.consider(_result(det), _Feed(feed)))


@pytest.fixture
def clock(monkeypatch):
    class Clock:
        mono, wall = 1000.0, datetime.now(timezone.utc).timestamp()

        def advance(self, s):
            self.mono += s
            self.wall += s
    c = Clock()

    class Time:
        monotonic = staticmethod(lambda: c.mono)
        time = staticmethod(lambda: c.wall)
    monkeypatch.setattr(dp, "time", Time)
    return c


def test_old_undecided_casualties_do_not_block_a_new_one(queue, quiet_hub):
    queue.tables["review_detection"] = [_old(i) for i in range(81)]
    _see(5)
    assert len(_pending(queue)) == 82                           # nothing deleted, the new one added
    assert [m["detection"]["id"] for _, m in quiet_hub] == [dp.track_key(5)]


def test_recent_ones_still_fill_the_queue(queue):
    queue.tables["review_detection"] = [_old(i, minutes=2) for i in range(3)]
    _see(5)
    assert len(_pending(queue)) == 3


def test_a_queued_casualty_stops_counting_once_it_is_old(queue, clock):
    for i in range(3):
        _see(i, lat=10.3 + i / 50, lng=123.9, feed=f"f{i}")
    _see(9, lat=10.5, lng=123.9, feed="f9")
    assert len(_pending(queue)) == 3
    clock.advance(dp.RECENT_S + 1)
    _see(9, lat=10.5, lng=123.9, feed="f9")
    assert len(_pending(queue)) == 4


@pytest.mark.parametrize("status", ["PENDING", "VERIFIED", "REJECTED"])
def test_a_reused_track_number_is_a_new_person(queue, status):
    queue.tables["review_detection"] = [_old(5, status)]
    _see(5)
    assert dp.track_key(5) in {r["id"] for r in _pending(queue)}


def test_an_old_casualty_at_the_same_place_does_not_absorb_a_new_one(queue):
    queue.tables["review_detection"] = [_old(1, location={"lat": 10.3, "lng": 123.9})]
    _see(2, lat=10.3, lng=123.9)
    assert len(_pending(queue)) == 2


def test_the_record_follows_a_casualty_that_stays_in_view(queue, quiet_hub, clock):
    _see(5, 0.9, 10.3, 123.9, id="first", timestamp="2026-12-07T10:00:00+00:00")
    clock.advance(1)
    _see(5, 0.8, id="second", timestamp="2026-12-07T10:00:01+00:00")
    assert len(quiet_hub) == 1                                  # no surer, and too soon
    clock.advance(dp.REFRESH_S)
    _see(5, 0.8, id="third", timestamp="2026-12-07T10:00:06+00:00")
    (row,) = _pending(queue)
    data = row["data"]
    assert (data["apiDetectionId"], data["confidence"]) == ("third", 0.8)
    assert row["detectedAt"] == data["detectedAt"] == "2026-12-07T10:00:06+00:00"
    assert data["firstDetectedAt"] == "2026-12-07T10:00:00+00:00"
    at = data["sourcePosition"]
    assert (at["lat"], at["lng"]) == (10.3, 123.9)              # kept: this sighting had none
    assert "location" not in data                               # where the drone was is not where the casualty is
    assert quiet_hub[-1][1]["detection"]["apiDetectionId"] == "third"


def test_a_refresh_never_undoes_a_decision(queue, quiet_hub, clock):
    _see(5)
    queue.tables["review_detection"][0]["validationStatus"] = "REJECTED"    # saved, the queue not told yet
    clock.advance(dp.REFRESH_S + 1)
    _see(5, 0.99)
    _see(5, 0.99)
    assert queue.tables["review_detection"][0]["validationStatus"] == "REJECTED"
    assert len(queue.tables["review_detection"]) == 1 and len(quiet_hub) == 1
