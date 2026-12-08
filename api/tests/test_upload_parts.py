"""Clips over the tunnel's 100 MB request limit, sent in parts (services/video/upload_parts.py)."""
import io
import os
import time

import pytest

from services.video import media_store, upload_parts
from test_media_endpoint import INCIDENT, client  # noqa: F401  (fixture)

DATA = bytes(range(256)) * 10      # 2560 bytes: three parts of 1000, the last one short


@pytest.fixture(autouse=True)
def _small_parts(monkeypatch):
    monkeypatch.setattr(upload_parts, "PART_BYTES", 1000)
    upload_parts._open.clear()
    yield
    upload_parts._open.clear()


def _start(client, name="big.mp4", size=len(DATA)):
    return client.post("/media/uploads", json={"name": name, "size": size, "contentType": "video/mp4"})


def _part(client, uid, offset, data=None):
    data = DATA[offset:offset + 1000] if data is None else data
    return client.post(f"/media/uploads/{uid}", data={"offset": str(offset)}, files={"part": ("part", io.BytesIO(data))})


def _finish(client, uid):
    return client.post("/media/upload", data={**INCIDENT, "uploadId": uid})


def _leftovers():
    return list((media_store.MEDIA_DIR / "incoming").glob("*"))


def test_parts_become_the_original_clip(client):
    started = _start(client).json()
    assert started["partBytes"] == 1000
    uid = started["uploadId"]
    for offset in (0, 1000, 2000):
        assert _part(client, uid, offset).status_code == 200
    r = _finish(client, uid)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["original_name"] == "big.mp4" and body["size_bytes"] == len(DATA)
    assert client.get(f"/media/{body['id']}/file").content == DATA
    assert _leftovers() == []
    assert _finish(client, uid).status_code == 404      # used up


def test_a_part_sent_twice_is_harmless(client):
    uid = _start(client).json()["uploadId"]
    for offset in (0, 1000, 0, 1000, 2000):
        assert _part(client, uid, offset).status_code == 200
    assert client.get(f"/media/{_finish(client, uid).json()['id']}/file").content == DATA


def test_gaps_overruns_and_unfinished_uploads_are_refused(client):
    uid = _start(client).json()["uploadId"]
    assert _part(client, uid, 1000).status_code == 422                 # skips the first part
    assert _part(client, uid, 0, b"x" * 1001).status_code == 422       # larger than a part
    assert _part(client, uid, 0).status_code == 200
    assert _finish(client, uid).status_code == 422
    assert client.get("/media").json()["count"] == 0
    assert _part(client, uid, 1000).status_code == 200                 # can still carry on
    assert _part(client, uid, 2000, b"x" * 561).status_code == 422     # past the declared size


def test_bad_files_are_refused_before_anything_is_sent(client, monkeypatch):
    assert _start(client, name="notes.txt").status_code == 422
    assert _start(client, size=0).status_code == 422
    monkeypatch.setattr(media_store, "MAX_UPLOAD_BYTES", 1000)
    assert _start(client).status_code == 413


def test_cancelling_removes_the_file(client):
    uid = _start(client).json()["uploadId"]
    _part(client, uid, 0)
    assert client.delete(f"/media/uploads/{uid}").status_code == 200
    assert _leftovers() == []
    assert _part(client, uid, 1000).status_code == 404


def test_another_user_cannot_touch_the_upload(client):
    uid = _start(client).json()["uploadId"]
    with pytest.raises(media_store.MediaNotFound):
        upload_parts.add_part(uid, "someone-else", 0, io.BytesIO(b"x"))
    with pytest.raises(media_store.MediaNotFound):
        upload_parts.cancel(uid, "someone-else")


def test_abandoned_uploads_are_cleared_by_the_next_one(client):
    uid = _start(client).json()["uploadId"]
    old = time.time() - upload_parts.STALE_S - 10
    upload_parts._open[uid].touched = old
    os.utime(upload_parts._open[uid].path, (old, old))
    new = _start(client).json()["uploadId"]
    assert [p.stem for p in _leftovers()] == [new]


def test_upload_needs_exactly_one_source(client):
    assert client.post("/media/upload", data=INCIDENT).status_code == 422
