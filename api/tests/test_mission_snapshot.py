"""A responder sees the picture of the casualty they were sent to, and nobody else's."""
import pytest

from services.detection import detection_store
from services.response import mission_store
from test_functional_improvements import (  # noqa: F401 - fixtures
    _m, _started_app, client, db, headers, quiet_hub, watch,
)


@pytest.fixture
def mission(db, quiet_hub, watch, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(detection_store, "EVIDENCE_DIR", tmp_path)
    (tmp_path / "16").mkdir()
    (tmp_path / "16" / "seen-1.jpg").write_bytes(b"the casualty")
    (tmp_path / "16" / "seen-2.jpg").write_bytes(b"someone else")
    db.tables["review_detection"] = [
        {"id": f"d{n}", "agencyId": 16, "validationStatus": "VERIFIED",
         "data": {"incidentId": incident, "apiDetectionId": f"seen-{n}"}}
        for n, incident in ((2, "901"), (1, "900"))
    ]
    mission_store._loaded_agencies.add("16")
    mission_store.upsert(_m("m1", "PENDING", 1, responder="41"), "16")
    return db


def _get(client, user="41", role="FIELD_RESPONDER", **kw):  # noqa: F811
    return client.get("/missions/m1/snapshot", headers=headers(role, user=user, **kw))


def test_the_responder_gets_their_own_incidents_picture(client, mission):  # noqa: F811
    r = _get(client)
    assert r.status_code == 200 and r.content == b"the casualty"
    assert r.headers["content-type"] == "image/jpeg"


def test_another_responder_or_agency_does_not(client, mission):  # noqa: F811
    assert _get(client, user="42").status_code == 404
    assert _get(client, user="30", role="COMMAND_STAFF").status_code == 200
    assert _get(client, user="50", role="COMMAND_STAFF", agency="17").status_code == 404
    assert client.get("/missions/m1/snapshot", headers={"Authorization": ""}).status_code == 401


def test_no_picture_kept_is_a_404(client, mission):  # noqa: F811
    mission.tables["review_detection"] = []
    assert _get(client).status_code == 404
