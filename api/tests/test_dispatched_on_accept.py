"""An incident counts as dispatched (ASSIGNED) when a responder accepts, not when one is alerted."""
import pytest

from services.response import mission_store
from test_functional_improvements import (  # noqa: F401 - fixtures
    _m, _started_app, client, db, headers, quiet_hub, watch,
)

RESPONDER = headers("FIELD_RESPONDER", user="41")


@pytest.fixture
def sent(db, quiet_hub, watch):  # noqa: F811
    """Responder 41 has been alerted to incident 900."""
    db.tables["incident"] = [{"id": 900, "agencyId": 16, "lat": 10.3, "lng": 123.9, "status": "OPEN"}]
    mission_store._loaded_agencies.add("16")
    mission_store.upsert(_m("m1", "PENDING", 1), "16")
    return db


def _answer(client, status):  # noqa: F811
    res = client.put("/missions/m1", json={**mission_store.get("m1"), "status": status}, headers=RESPONDER)
    assert res.status_code == 200, res.text


def _status(db):  # noqa: F811
    return db.tables["incident"][0]["status"]


def test_alerting_a_responder_leaves_the_incident_open(client, sent):  # noqa: F811
    res = client.put("/missions/m2", json=_m("m2", "PENDING", 0, responder="42"), headers=headers())
    assert res.status_code == 200, res.text
    assert _status(sent) == "OPEN"


def test_declining_leaves_the_incident_open(client, sent):  # noqa: F811
    _answer(client, "DECLINED")
    assert _status(sent) == "OPEN"


def test_accepting_dispatches_the_incident(client, sent):  # noqa: F811
    _answer(client, "ACCEPTED")
    assert _status(sent) == "ASSIGNED"


def test_a_closed_incident_is_not_reopened(client, sent):  # noqa: F811
    sent.tables["incident"][0]["status"] = "RESOLVED"
    _answer(client, "ACCEPTED")
    assert _status(sent) == "RESOLVED"


def test_another_agencys_incident_is_left_alone(client, sent):  # noqa: F811
    sent.tables["incident"][0]["agencyId"] = 17
    _answer(client, "ACCEPTED")
    assert _status(sent) == "OPEN"


def test_accepting_by_sms_dispatches_it_too(client, sent, monkeypatch):  # noqa: F811
    import routers.sms_inbound as sms_inbound
    from services.response import sms_gateway

    class Quiet:
        async def send(self, number, message):
            return sms_gateway.SendResult(ok=True, provider_id=None)
    monkeypatch.setattr(sms_inbound, "get_sms_gateway", lambda: Quiet())
    monkeypatch.setenv("SMS_INBOUND_KEY", "secret-key")
    sent.tables["user"] = [{"id": 41, "role": "FIELD_RESPONDER", "active": True, "agencyId": 16, "phone": "09171234567"}]
    res = client.post("/sms/inbound", json={"from": "+639171234567", "message": "1"}, headers={"X-SMS-Key": "secret-key"})
    assert res.json()["status"] == "ACCEPTED"
    assert _status(sent) == "ASSIGNED"
