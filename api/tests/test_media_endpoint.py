"""
HTTP contract tests for /media against a minimal app, with the store redirected
at a tmp_path so the real library is untouched.

Range handling gets its own tests because browser <video> seeking depends on a
correct 206 + Content-Range, and a plain 200 silently disables the scrubber.
"""
import io

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from auth_helpers import AUTH_HEADERS

from routers import media as media_router
from services.location import video_location
from services.video import feed_history, media_store

# UC Banilad, and a point about 2.6 km away in Cebu IT Park... far enough to refuse.
INCIDENT = {"incidentId": "inc-1", "incidentLat": "10.3385", "incidentLng": "123.9118", "droneId": "alpha"}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    media = tmp_path / "media"
    monkeypatch.setattr(media_store, "MEDIA_DIR", media)
    monkeypatch.setattr(media_store, "FRAMES_DIR", media / "frames")
    monkeypatch.setattr(media_store, "INDEX_FILE", media / "index.json")
    monkeypatch.setattr(media_store, "_probe", lambda _p: (10.0, 1280, 720))
    # Every test clip "was filmed" at the incident unless a test says otherwise.
    monkeypatch.setattr(video_location, "read_location",
                        lambda path, captions=None: video_location.VideoGeo(
                            lat=10.3386, lng=123.9119, source="video_metadata",
                            method="iso6709", accuracy_m=20.0))
    monkeypatch.setattr(media_store, "_extract_frame",
                        lambda v, t, dest: (dest.write_bytes(b"jpgbytes"), True)[1])
    app = FastAPI()
    app.include_router(media_router.router, prefix="/media")
    return TestClient(app, headers=AUTH_HEADERS)


def _upload(client, name="clip.mp4", data=b"0123456789" * 100, files=None, **form):
    return client.post("/media/upload",
                       files={"file": (name, io.BytesIO(data), "video/mp4"), **(files or {})},
                       data={**INCIDENT, **form})


def test_upload_records_where_it_was_filmed(client):
    body = _upload(client).json()
    assert body["incident_id"] == "inc-1" and body["drone_id"] == "alpha"
    assert (body["geo"]["lat"], body["geo"]["source"]) == (10.3386, "video_metadata")


def test_upload_far_from_the_incident_is_refused_and_not_kept(client, monkeypatch):
    monkeypatch.setattr(video_location, "read_location",
                        lambda path, captions=None: video_location.VideoGeo(
                            lat=10.3290, lng=123.9050, source="video_metadata",
                            method="dji_srt", accuracy_m=30.0, track=[[0, 10.3290, 123.9050, 40.0]]))
    r = _upload(client)
    assert r.status_code == 422 and "km from the incident" in r.json()["detail"]
    assert client.get("/media").json()["count"] == 0
    assert not list(media_store.MEDIA_DIR.glob("*.mp4"))


def test_a_track_that_passes_the_incident_is_accepted(client, monkeypatch):
    monkeypatch.setattr(video_location, "read_location",
                        lambda path, captions=None: video_location.VideoGeo(
                            lat=10.3290, lng=123.9050, source="video_metadata", method="dji_srt",
                            accuracy_m=30.0, track=[[0, 10.3290, 123.9050, 40.0], [60, 10.3384, 123.9117, 40.0]]))
    assert _upload(client).status_code == 201


def test_upload_without_gps_needs_simulation(client, monkeypatch):
    monkeypatch.setattr(video_location, "read_location", lambda path, captions=None: None)
    r = _upload(client)
    assert r.status_code == 422 and "no GPS" in r.json()["detail"]
    body = _upload(client, simulateLocation="true").json()
    assert body["geo"]["source"] == "simulated"
    assert (body["geo"]["lat"], body["geo"]["lng"]) == (10.3385, 123.9118)


def test_upload_needs_a_drone(client):
    assert _upload(client, droneId=" ").status_code == 422


def _survey(client, **form):
    return client.post("/media/upload", files={"file": ("survey.mp4", io.BytesIO(b"x" * 100), "video/mp4")},
                       data={"droneId": "alpha", **form})


def test_survey_footage_needs_no_incident_and_keeps_the_videos_location(client):
    r = _survey(client)
    assert r.status_code == 201
    body = r.json()
    assert body["incident_id"] is None and body["geo"]["lat"] == 10.3386


def test_survey_footage_without_gps_is_kept_with_location_unknown(client, monkeypatch):
    monkeypatch.setattr(video_location, "read_location", lambda path, captions=None: None)
    r = _survey(client)
    assert r.status_code == 201 and r.json()["geo"] is None


def test_an_incident_still_needs_its_location(client):
    assert _survey(client, incidentId="inc-1").status_code == 422


def test_survey_footage_can_be_filed_under_a_nearby_incident_later(client):
    mid = _survey(client).json()["id"]
    far = client.patch(f"/media/{mid}/incident", json={"incidentId": "inc-9", "incidentLat": 10.36, "incidentLng": 123.91})
    assert far.status_code == 422                                        # ~2.4 km away
    ok = client.patch(f"/media/{mid}/incident", json={"incidentId": "inc-1", **{
        "incidentLat": float(INCIDENT["incidentLat"]), "incidentLng": float(INCIDENT["incidentLng"])}})
    assert ok.status_code == 200 and ok.json()["incident_id"] == "inc-1"


def test_captions_file_is_passed_to_the_location_reader(client, monkeypatch):
    seen = {}
    def fake(path, captions=None):
        seen["captions"] = captions
        return video_location.simulated_at(10.3385, 123.9118)
    monkeypatch.setattr(video_location, "read_location", fake)
    _upload(client, files={"captions": ("DJI_0001.SRT", io.BytesIO(b"1\n00:00:00,000 --> 00:00:01,000\nx"), "text/plain")})
    assert "00:00:00,000" in seen["captions"]


def test_upload_returns_201_and_record(client):
    r = _upload(client, agencyId="agency-1", uploadedByName="Dana")
    assert r.status_code == 201
    body = r.json()
    assert body["original_name"] == "clip.mp4"
    assert body["agency_id"] == "agency-1"
    assert body["uploaded_by_name"] == "Dana"
    assert body["duration_sec"] == 10.0
    assert body["frame_count"] == 0


def test_upload_rejects_non_video(client):
    r = _upload(client, name="report.pdf")
    assert r.status_code == 422


def test_list_media_returns_uploaded_items(client):
    _upload(client, name="a.mp4")
    _upload(client, name="b.mp4")
    assert client.get("/media").json()["count"] == 2


def test_the_browser_cannot_choose_the_agency(client):
    # The upload claims agency-2 and the list asks for it; the signed-in user is agency-1.
    _upload(client, name="b.mp4", agencyId="agency-2", uploadedBy="someone-else")
    mine = client.get("/media", params={"agencyId": "agency-2"}).json()
    assert mine["count"] == 1
    assert mine["items"][0]["agency_id"] == "agency-1"
    assert mine["items"][0]["uploaded_by"] == "usr-1"

    from services.accounts import auth
    other = {"Authorization": f"Bearer {auth.issue_token('usr-2', 'COMMAND_STAFF', 'agency-2')}"}
    assert client.get("/media", headers=other).json()["count"] == 0
    assert client.get(f"/media/{mine['items'][0]['id']}", headers=other).status_code == 404


def test_get_media_404_for_unknown(client):
    assert client.get("/media/nope").status_code == 404


def test_file_download_full_body(client):
    data = b"abcdefghij" * 50
    mid = _upload(client, data=data).json()["id"]
    r = client.get(f"/media/{mid}/file")
    assert r.status_code == 200
    assert r.content == data
    assert r.headers["accept-ranges"] == "bytes"


def test_file_download_honours_range(client):
    data = bytes(range(256)) * 4          # 1024 bytes, index-addressable
    mid = _upload(client, data=data).json()["id"]

    r = client.get(f"/media/{mid}/file", headers={"Range": "bytes=10-19"})
    assert r.status_code == 206
    assert r.content == data[10:20]
    assert r.headers["content-range"] == f"bytes 10-19/{len(data)}"
    assert r.headers["content-length"] == "10"


def test_open_ended_range_runs_to_eof(client):
    data = b"x" * 500
    mid = _upload(client, data=data).json()["id"]
    r = client.get(f"/media/{mid}/file", headers={"Range": "bytes=400-"})
    assert r.status_code == 206
    assert len(r.content) == 100
    assert r.headers["content-range"] == "bytes 400-499/500"


def test_unsatisfiable_range_falls_back_to_full_body(client):
    data = b"y" * 50
    mid = _upload(client, data=data).json()["id"]
    r = client.get(f"/media/{mid}/file", headers={"Range": "bytes=999-1200"})
    assert r.status_code == 200
    assert r.content == data


def test_capture_frame_then_list_and_fetch(client):
    mid = _upload(client).json()["id"]

    created = client.post(f"/media/{mid}/frames", json={"tSec": 2.5, "note": "victim?"})
    assert created.status_code == 201
    fid = created.json()["id"]
    assert created.json()["t_sec"] == 2.5

    listed = client.get(f"/media/{mid}/frames").json()
    assert listed["count"] == 1
    assert listed["items"][0]["id"] == fid

    img = client.get(f"/media/{mid}/frames/{fid}")
    assert img.status_code == 200
    assert img.headers["content-type"] == "image/jpeg"

    assert client.get(f"/media/{mid}").json()["frame_count"] == 1


def test_capture_frame_rejects_bad_tsec(client):
    mid = _upload(client).json()["id"]
    r = client.post(f"/media/{mid}/frames", json={"tSec": "halfway"})
    assert r.status_code == 400


def test_capture_frame_404_for_unknown_media(client):
    assert client.post("/media/nope/frames", json={"tSec": 1}).status_code == 404


def test_thumbnail_is_served(client):
    mid = _upload(client).json()["id"]
    r = client.get(f"/media/{mid}/thumbnail")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/jpeg"


def test_delete_removes_from_listing(client):
    mid = _upload(client).json()["id"]
    assert client.delete(f"/media/{mid}").status_code == 200
    assert client.get("/media").json()["count"] == 0
    assert client.get(f"/media/{mid}").status_code == 404
    assert client.delete(f"/media/{mid}").status_code == 404


def test_delete_unlinks_the_recording_from_feed_history(client):
    mid = _upload(client).json()["id"]
    feed_history._save({"id": "s1", "agencyId": "16", "recording": "saved", "mediaId": mid})
    feed_history._save({"id": "s2", "agencyId": "16", "recording": "saved", "mediaId": "other"})
    assert client.delete(f"/media/{mid}").status_code == 200
    by_id = {s["id"]: s for s in feed_history.list_for("16")}
    assert (by_id["s1"]["recording"], by_id["s1"]["mediaId"]) == ("removed", None)
    assert (by_id["s2"]["recording"], by_id["s2"]["mediaId"]) == ("saved", "other")


def test_stats_reports_totals(client):
    _upload(client, data=b"z" * 300)
    mid = client.get("/media").json()["items"][0]["id"]
    client.post(f"/media/{mid}/frames", json={"tSec": 1})
    s = client.get("/media/stats").json()
    assert s["count"] == 1
    assert s["bytes"] == 300
    assert s["frame_count"] == 1


# ── Live Monitoring hand-off ──────────────────────────────────────────────────

@pytest.fixture()
def registry_stub(monkeypatch):
    """Stands in for the feed registry so no FFmpeg process is started."""
    from routers import media as media_router

    class _Feed:
        def __init__(self, fid, source, label, agency_id=None):
            self.id, self.source, self.label, self.agency_id = fid, source, label, agency_id

        def to_dict(self):
            return {"id": self.id, "source": self.source, "label": self.label}

    class _Registry:
        def __init__(self):
            self.feeds: list[_Feed] = []
            self.limit = 4

        def list_feeds(self):
            return list(self.feeds)

        @staticmethod
        def visible_to(feed, agency_id):
            return feed.agency_id is None or feed.agency_id == str(agency_id)

        def add_feed(self, source, label=None, kind="upload", agency_id=None):
            if len(self.feeds) >= self.limit:
                from services.video.feed_registry import FeedLimitReached
                raise FeedLimitReached("Maximum of 4 feeds reached")
            feed = _Feed(f"feed{len(self.feeds) + 1}", source, label, agency_id)
            self.feeds.append(feed)
            return feed

        def remove_feed(self, feed_id):
            self.feeds = [f for f in self.feeds if f.id != feed_id]

    stub = _Registry()
    monkeypatch.setattr(media_router, "registry", stub)
    return stub


def test_monitor_opens_a_feed_for_the_clip(client, registry_stub):
    mid = _upload(client, name="patrol.mp4").json()["id"]
    r = client.post(f"/media/{mid}/monitor")
    assert r.status_code == 201
    body = r.json()
    assert body["reused"] is False
    assert body["mediaId"] == mid
    assert body["feed"]["label"] == "patrol.mp4"
    assert len(registry_stub.feeds) == 1


def test_monitor_is_idempotent_for_the_same_clip(client, registry_stub):
    mid = _upload(client).json()["id"]
    first = client.post(f"/media/{mid}/monitor").json()
    second = client.post(f"/media/{mid}/monitor").json()
    assert second["reused"] is True
    assert second["feed"]["id"] == first["feed"]["id"]
    assert len(registry_stub.feeds) == 1


def test_monitor_404_for_unknown_media(client, registry_stub):
    assert client.post("/media/nope/monitor").status_code == 404


def test_monitor_409_when_feed_limit_reached(client, registry_stub):
    registry_stub.limit = 0
    mid = _upload(client).json()["id"]
    assert client.post(f"/media/{mid}/monitor").status_code == 409


def test_delete_releases_a_monitoring_feed_first(client, registry_stub):
    mid = _upload(client).json()["id"]
    client.post(f"/media/{mid}/monitor")
    assert len(registry_stub.feeds) == 1

    assert client.delete(f"/media/{mid}").status_code == 200
    # the feed must be closed, or the file would still be held open on Windows
    assert registry_stub.feeds == []
    assert client.get("/media").json()["count"] == 0
