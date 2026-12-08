"""
Input-validation audit fixes, 2026-12-04 (V1-V12). One test group per finding,
named after it, so a regression points straight back at what it reopens.
"""
import io

import pytest
from fastapi.testclient import TestClient

from main import app
from services.accounts import agency_documents, agency_people, auth, login_limiter, validation
from services.detection import detection_store
from services.response import mission_store, responder_registry
from services.system import supabase_db
from services.video import feed_registry as registry


_APP: TestClient | None = None


@pytest.fixture(scope="module", autouse=True)
def _started_app():
    """Start the app once for this module: a fresh start per test loads the AI models each time."""
    global _APP
    with TestClient(app) as c:
        _APP = c
        yield
    _APP = None


class _As:
    """The shared client, signed in as someone else for one block."""

    def __init__(self, headers: dict):
        self.headers = headers

    def __enter__(self):
        self._saved = dict(_APP.headers)
        _APP.headers.clear()
        _APP.headers.update(self.headers)
        return _APP

    def __exit__(self, *exc):
        _APP.headers.clear()
        _APP.headers.update(self._saved)


def _client(role="COMMAND_STAFF", agency="agency-1", user="usr-1"):
    return _As({"Authorization": f"Bearer {auth.issue_token(user, role, agency)}"})


def _anon():
    return _As({})


@pytest.fixture
def no_feeds(monkeypatch):
    registry.shutdown_all()
    monkeypatch.setattr(registry, "_start_producer", lambda feed: None)
    yield
    registry.shutdown_all()


# ── V1: what a feed may be opened from ───────────────────────────────────────

@pytest.mark.parametrize("source", [
    "file:///C:/Windows/win.ini",
    "http://169.254.169.254/latest/meta-data",
    "concat:a.mp4|b.mp4",
    "C:/Windows/win.ini",
    "../../.env",
])
def test_v1_feed_sources_outside_drones_and_the_library_are_refused(no_feeds, source):
    with _client() as c:
        res = c.post("/stream/feeds", json={"source": source, "droneId": "7"})
    assert res.status_code == 400
    assert registry.count() == 0


def test_v1_the_legacy_source_endpoint_follows_the_same_rules(no_feeds):
    with _client() as c:
        assert c.post("/stream/source", json={"source": "C:/Windows/win.ini"}).status_code == 400
        assert c.post("/stream/source", json={"source": "rtsp://10.0.0.5/live"}).status_code == 400  # no drone
    assert registry.count() == 0


def test_v1_field_responders_cannot_open_feeds(no_feeds):
    with _client(role="FIELD_RESPONDER") as c:
        assert c.post("/stream/feeds", json={"source": "rtsp://10.0.0.5/live", "droneId": "1"}).status_code == 403


def test_v1_a_library_video_is_accepted(no_feeds, tmp_path, monkeypatch):
    from routers import stream
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"\x00" * 16)
    monkeypatch.setattr(stream, "UPLOAD_DIR", tmp_path)
    with _client() as c:
        res = c.post("/stream/feeds", json={"source": str(clip)})
        assert res.status_code == 201
        assert registry.get_feed(res.json()["id"]).agency_id == "agency-1"


# ── V2: feeds belong to one agency ───────────────────────────────────────────

def test_v2_another_agencys_feed_is_invisible_and_untouchable(no_feeds):
    theirs = registry.add_feed(source="rtsp://10.0.0.9/live", label="Theirs", agency_id="agency-2")
    with _client(agency="agency-1") as c:
        assert all(f["id"] != theirs.id for f in c.get("/stream/feeds").json()["feeds"])
        assert c.delete(f"/stream/feeds/{theirs.id}").status_code == 404
        assert c.patch(f"/stream/feeds/{theirs.id}", json={"cameraView": "angled"}).status_code == 404
        assert c.get(f"/stream/feeds/{theirs.id}/snapshot").status_code == 404
        assert registry.get_feed(theirs.id).camera_view == "down"


def test_v2_own_agency_sees_its_feed_and_shared_ones(no_feeds):
    mine = registry.add_feed(source="", label="Mine", agency_id="agency-1")
    shared = registry.add_feed(source="", label="Shared")
    with _client(agency="agency-1") as c:
        ids = {f["id"] for f in c.get("/stream/feeds").json()["feeds"]}
    assert {mine.id, shared.id} <= ids


def test_v2_responders_can_watch_but_not_stop_a_feed(no_feeds):
    mine = registry.add_feed(source="", label="Mine", agency_id="agency-1")
    with _client(role="FIELD_RESPONDER", agency="agency-1") as c:
        assert any(f["id"] == mine.id for f in c.get("/stream/feeds").json()["feeds"])
        assert c.delete(f"/stream/feeds/{mine.id}").status_code == 403


def test_v2_a_drone_feed_belongs_to_the_drones_agency():
    from services.video import drone_ingest
    drone_ingest.set_registered([{"id": 7, "callsign": "Sentinel-1", "agencyId": 16}])
    assert drone_ingest._agency_for_path["live/sentinel-1-7"] == "16"


# ── V3: detections stay inside their agency ──────────────────────────────────

def test_v3_recent_detections_and_crops_are_per_agency():
    detection_store._store.clear()
    det = {"id": "d-other", "class": "casualty", "confidence": 0.9, "bbox": {"x": 0, "y": 0, "w": 1, "h": 1}}
    detection_store.add_detections([det], 1.0, agency_id="agency-2")
    detection_store._store[-1].snapshot = b"jpeg"
    with _client(agency="agency-1") as c:
        assert c.get("/detections/recent").json()["detections"] == []
        assert c.get("/detections/d-other/snapshot").status_code == 404
    with _client(agency="agency-2") as c:
        assert [d["id"] for d in c.get("/detections/recent").json()["detections"]] == ["d-other"]
        assert c.get("/detections/d-other/snapshot").status_code == 200
    detection_store._store.clear()


# ── V4: missions move one step at a time ─────────────────────────────────────

def _mission(status="PENDING", **kw):
    m = {"id": "m1", "incidentId": "i1", "responderUserId": "usr-9", "dispatchedByUserId": "usr-1",
         "status": status, "dispatchedAt": "2026-12-04T00:00:00Z"}
    m.update(kw)
    return m


def test_v4_a_mission_cannot_skip_steps():
    with pytest.raises(mission_store.InvalidMission):
        mission_store.next_state(_mission("PENDING"), _mission("COMPLETED"))
    with pytest.raises(mission_store.InvalidMission):
        mission_store.next_state(_mission("ACCEPTED"), _mission("ON_SITE"))
    with pytest.raises(mission_store.InvalidMission):
        mission_store.next_state(_mission("COMPLETED"), _mission("PENDING"))


def test_v4_each_allowed_step_goes_through_and_is_stamped():
    m = _mission("PENDING")
    for step in ("ACCEPTED", "EN_ROUTE", "ON_SITE", "COMPLETED"):
        m = mission_store.next_state(m, {**m, "status": step})
        assert m["status"] == step
        assert m[mission_store.STATUS_TIME_FIELD[step]]


def test_v4_a_responder_cannot_rewrite_the_dispatch():
    with pytest.raises(mission_store.InvalidMission):
        mission_store.next_state(_mission("PENDING"), _mission("ACCEPTED", incidentId="somewhere-else"))
    with pytest.raises(mission_store.InvalidMission):
        mission_store.next_state(_mission("PENDING"), {**_mission("ACCEPTED"), "priority": "LOW"})


def test_v4_a_new_dispatch_must_be_pending_and_in_your_own_name():
    with pytest.raises(mission_store.InvalidMission):
        mission_store.new_dispatch(_mission("COMPLETED"), "usr-1")
    with pytest.raises(mission_store.InvalidMission):
        mission_store.new_dispatch(_mission(dispatchedByUserId="someone-else"), "usr-1")
    assert mission_store.new_dispatch(_mission(), "usr-1")["status"] == "PENDING"


def test_v4_endpoint_refuses_a_jump_to_completed():
    mission_store.reset()
    with _client(role="COMMAND_STAFF", agency="agency-1", user="usr-1") as c:
        assert c.put("/missions/m1", json=_mission()).status_code == 200
    with _client(role="FIELD_RESPONDER", agency="agency-1", user="usr-9") as c:
        assert c.put("/missions/m1", json=_mission("COMPLETED")).status_code == 422
        assert c.put("/missions/m1", json=_mission("ACCEPTED")).status_code == 200
    with _client(role="COMMAND_STAFF", agency="agency-1", user="usr-1") as c:
        assert c.put("/missions/m1", json=_mission("COMPLETED")).status_code == 403
    mission_store.reset()


# ── V5: size limits ──────────────────────────────────────────────────────────

def test_v5_an_oversized_json_body_is_refused_before_it_is_read(monkeypatch):
    import main
    monkeypatch.setattr(main, "MAX_JSON_BODY_BYTES", 64)
    with _client() as c:
        res = c.post("/review/detections/x", json={"detection": {"id": "x", "pad": "y" * 500}})
    assert res.status_code == 413


def test_v5_an_oversized_frame_is_refused(monkeypatch):
    from routers import detect
    monkeypatch.setattr(detect, "MAX_FRAME_B64_CHARS", 100)
    with _client() as c:
        assert c.post("/detect", json={"frame": "A" * 200}).status_code == 413


def test_v5_an_upload_past_the_limit_is_refused_and_not_kept(no_feeds, tmp_path, monkeypatch):
    from routers import stream
    monkeypatch.setattr(stream, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(stream, "MAX_UPLOAD_BYTES", 1024)
    with _client() as c:
        res = c.post("/stream/feeds/upload", files={"file": ("big.mp4", b"\x00" * 4096, "video/mp4")})
    assert res.status_code == 413
    assert list(tmp_path.iterdir()) == []


def test_v5_uploads_never_overwrite_each_other(no_feeds, tmp_path, monkeypatch):
    from routers import stream
    monkeypatch.setattr(stream, "UPLOAD_DIR", tmp_path)
    with _client() as c:
        c.post("/stream/feeds/upload", files={"file": ("same.mp4", b"\x00" * 10, "video/mp4")})
        c.post("/stream/feeds/upload", files={"file": ("same.mp4", b"\x01" * 10, "video/mp4")})
    assert len(list(tmp_path.iterdir())) == 2


# ── V6: sign-in attempts ─────────────────────────────────────────────────────

def test_v6_an_email_is_locked_after_repeated_wrong_passwords():
    for _ in range(login_limiter.LOGIN_MAX_FAILURES):
        assert login_limiter.retry_after("a@b.co", "1.2.3.4") == 0
        login_limiter.record_failure("a@b.co", "1.2.3.4")
    assert login_limiter.retry_after("A@B.co ", "5.6.7.8") > 0     # case and spacing don't dodge it


def test_v6_the_login_endpoint_answers_429_when_locked(monkeypatch):
    async def nobody(*a, **k):
        return None
    from routers import auth as auth_router
    monkeypatch.setattr(auth_router, "_user_by_email", nobody)
    with _anon() as c:
        codes = [c.post("/auth/login", json={"email": "x@y.co", "password": "wrong"}).status_code
                 for _ in range(login_limiter.LOGIN_MAX_FAILURES + 1)]
    assert codes[:-1] == [401] * login_limiter.LOGIN_MAX_FAILURES
    assert codes[-1] == 429


# ── V7: emails and phone numbers on the server ───────────────────────────────

@pytest.mark.parametrize("raw, mobile_only, expected", [
    ("09171234567", True, "0917 123 4567"),
    ("+63 917-123-4567", True, "0917 123 4567"),
    ("(032) 234 5678", False, "(032) 234 5678"),
    ("02 8123 4567", False, "(02) 8123 4567"),
])
def test_v7_valid_ph_numbers_are_standardised(raw, mobile_only, expected):
    assert validation.ph_phone(raw, mobile_only=mobile_only) == expected


@pytest.mark.parametrize("raw, mobile_only", [
    ("(032) 234 5678", True),      # a landline where a responder must be paged
    ("+1 415 555 0100", False),    # not Philippine
    ("0917-ABC-4567", True),
    ("12345", False),
])
def test_v7_invalid_numbers_are_refused(raw, mobile_only):
    with pytest.raises(ValueError):
        validation.ph_phone(raw, mobile_only=mobile_only)


@pytest.mark.parametrize("bad", ["no-at-sign", "a@b", "a b@c.co", "@c.co"])
def test_v7_invalid_emails_are_refused(bad):
    with pytest.raises(ValueError):
        validation.email(bad)


def test_v7_registration_with_a_bad_phone_is_refused_before_anything_is_saved(monkeypatch):
    async def must_not_be_called(*a, **k):
        raise AssertionError("nothing should be written")
    monkeypatch.setattr(supabase_db, "insert", must_not_be_called)
    body = {"agencyName": "Org", "agencyType": "LGU", "agencyAddress": "Cebu", "agencyPhone": "(032) 234 5678",
            "agencyEmail": "org@example.ph", "adminFirstName": "A", "adminLastName": "B", "adminPosition": "Head",
            "adminEmail": "a@example.ph", "adminPhone": "(032) 234 5678", "adminPassword": "secret123"}
    with _anon() as c:
        res = c.post("/auth/register", json=body)
    assert res.status_code == 422
    assert "mobile" in res.json()["detail"]


# ── V8: registration documents ───────────────────────────────────────────────

@pytest.fixture
def doc_root(tmp_path, monkeypatch):
    monkeypatch.setattr(agency_documents, "ROOT", tmp_path)
    return tmp_path


PDF = b"%PDF-1.4\n%fake but well-formed enough\n"


def test_v8_documents_upload_with_the_registration_pass_and_a_system_admin_reads_them(doc_root):
    upload = auth.issue_document_upload_token(42)
    with _anon() as c:
        res = c.post("/agencies/42/documents", headers={"Authorization": f"Bearer {upload}"},
                     data={"docId": "registration"}, files={"file": ("cert.pdf", PDF, "application/pdf")})
        assert res.status_code == 201
    with _client(role="SYSTEM_ADMIN", agency=None) as c:
        items = c.get("/agencies/42/documents").json()["items"]
        assert [d["id"] for d in items] == ["registration"]
        f = c.get("/agencies/42/documents/registration/file")
        assert f.status_code == 200 and f.content == PDF
        assert f.headers["content-type"] == "application/pdf"


def test_v8_a_file_is_judged_by_its_contents_not_its_name(doc_root):
    with pytest.raises(agency_documents.InvalidDocument):
        agency_documents.save("42", "registration", "cert.pdf", io.BytesIO(b"<script>alert(1)</script>"))


def test_v8_a_pass_only_works_for_its_own_agency(doc_root):
    upload = auth.issue_document_upload_token(42)
    with _anon() as c:
        res = c.post("/agencies/43/documents", headers={"Authorization": f"Bearer {upload}"},
                     data={"docId": "registration"}, files={"file": ("cert.pdf", PDF, "application/pdf")})
    assert res.status_code == 403


def test_v8_the_pass_is_not_a_session():
    upload = auth.issue_document_upload_token(42)
    with pytest.raises(auth.InvalidToken):
        auth.read_token(upload)


def test_v8_other_agencies_cannot_read_documents(doc_root):
    agency_documents.save("42", "registration", "cert.pdf", io.BytesIO(PDF))
    with _client(role="AGENCY_ADMIN", agency="43", user="5") as c:
        assert c.get("/agencies/42/documents").status_code == 403
    with _client(role="COMMAND_STAFF", agency="42", user="6") as c:
        assert c.get("/agencies/42/documents").status_code == 403


# ── V9: responder positions from the console ─────────────────────────────────

def test_v9_impossible_coordinates_and_other_agencies_responders_are_skipped():
    responder_registry.reset()
    responder_registry.report("theirs", 10.3, 123.9, agency_id="agency-2")
    with _client(agency="agency-1") as c:
        res = c.post("/responders/positions", json={"responders": [
            {"id": "r1", "lat": 999, "lng": 123.9},
            {"id": "r2", "lat": "nan", "lng": 123.9},
            {"id": "theirs", "lat": 10.31, "lng": 123.91},
            {"id": "r3", "lat": 10.3, "lng": 123.9},
        ]})
    assert res.json()["accepted"] == 1
    assert responder_registry.owner_agency("theirs") == "agency-2"
    responder_registry.reset()


# ── V10: team members ────────────────────────────────────────────────────────

def test_v10_a_team_cannot_include_another_agencys_responders(monkeypatch):
    async def own(agency_id):
        return {"11", "12"}
    monkeypatch.setattr(agency_people, "responder_ids", own)
    with _client(agency="16") as c:
        res = c.post("/teams", json={"members": [{"id": "11"}, {"id": "99"}], "size": 3})
    assert res.status_code == 422


def test_v10_a_team_centre_must_be_a_real_place():
    with _client() as c:
        res = c.post("/teams", json={"members": [], "size": 3, "centre": {"lat": 200, "lng": 0}})
    assert res.status_code == 422


# ── V11: shared operations use the registered name ───────────────────────────

def test_v11_a_real_agency_is_shown_under_its_registered_name(monkeypatch):
    from services.response import operations_registry as ops

    async def agency_row(table, **filters):
        return [{"id": 16, "name": "Cebu City DRRMO"}]
    monkeypatch.setattr(supabase_db, "select", agency_row)
    with _client(agency="16") as c:
        c.put("/operations/mine", json={"agencyName": "Philippine Red Cross", "incidents": [], "responders": []})
    assert ops._snapshots["16"].name == "Cebu City DRRMO"
    ops.withdraw("16")


# ── V12: password rule ───────────────────────────────────────────────────────

@pytest.mark.parametrize("password, ok", [
    ("short1", False),
    ("allletters", False),
    ("12345678", False),
    ("letters123", True),
])
def test_v12_passwords_need_length_a_letter_and_a_number(password, ok):
    assert (auth.password_problem(password) is None) == ok


def test_v12_the_password_cannot_be_the_email():
    assert auth.password_problem("me1@x.co", "ME1@x.co") is not None
