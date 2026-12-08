"""A casualty's incident closes by itself once every responder who accepted has completed."""
import pytest

from services.response import mission_store, mission_watch
from test_functional_improvements import (  # noqa: F401 - fixtures
    _m, _started_app, client, db, headers, quiet_hub, watch,
)


@pytest.fixture
def rescue(db, quiet_hub, watch):  # noqa: F811
    db.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 10.3, "lng": 123.9, "status": "ASSIGNED"}]
    mission_store._loaded_agencies.add("16")
    mission_store.upsert(_m("m1", "ON_SITE", 30, responder="41"), "16")
    return db


def _move(client, mid, status, user):  # noqa: F811
    return client.put(f"/missions/{mid}", json={**mission_store.get(mid), "status": status},
                      headers=headers("FIELD_RESPONDER", user=user))


def _status(db):  # noqa: F811
    return db.tables["incident"][0]["status"]


def test_the_only_responder_completing_closes_it(client, rescue):  # noqa: F811
    assert _move(client, "m1", "COMPLETED", "41").status_code == 200
    assert _status(rescue) == "RESOLVED"


@pytest.mark.parametrize("other", ["ACCEPTED", "EN_ROUTE", "ON_SITE"])
def test_it_waits_for_everyone_who_accepted(client, rescue, other):  # noqa: F811
    mission_store.upsert(_m("m2", other, 20, responder="42"), "16")
    _move(client, "m1", "COMPLETED", "41")
    assert _status(rescue) == "ASSIGNED"


def test_declines_do_not_hold_it_open_or_get_followed_up(client, rescue):  # noqa: F811
    mission_store.upsert(_m("m2", "DECLINED", 20, responder="42"), "16")
    _move(client, "m1", "COMPLETED", "41")
    assert _status(rescue) == "RESOLVED"
    assert mission_watch.due(mission_store.all_missions("16")) == []


def test_unanswered_alerts_are_cancelled_and_cannot_be_accepted(client, rescue):  # noqa: F811
    mission_store.upsert(_m("m2", "PENDING", 1, responder="42"), "16")
    mission_store.upsert(_m("other", "PENDING", 1, responder="43", incident="901"), "16")
    _move(client, "m1", "COMPLETED", "41")
    assert _status(rescue) == "RESOLVED"
    assert mission_store.get("m2")["status"] == "CANCELLED" and mission_store.get("m2")["cancelledAt"]
    assert mission_store.get("other")["status"] == "PENDING"
    assert _move(client, "m2", "ACCEPTED", "42").status_code == 422


def test_a_responder_cannot_cancel_a_mission(client, rescue):  # noqa: F811
    assert _move(client, "m1", "CANCELLED", "41").status_code == 422


def test_nobody_is_sent_to_a_finished_rescue(client, rescue):  # noqa: F811
    _move(client, "m1", "COMPLETED", "41")
    res = client.put("/missions/m3", json=_m("m3", "PENDING", 0, responder="43"), headers=headers())
    assert res.status_code == 409


def test_another_agencys_incident_is_left_alone(client, rescue):  # noqa: F811
    rescue.tables["incident"][0]["agencyId"] = 17
    _move(client, "m1", "COMPLETED", "41")
    assert _status(rescue) == "ASSIGNED"
