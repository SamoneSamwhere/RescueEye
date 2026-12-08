"""The flight log DJI Neo drones keep in the video (services/location/dji_meta.py)."""
import math
import struct

import pytest

from scripts.small_video import to_srt
from services.location import dji_meta, video_location


def _varint(n):
    out = b""
    while n > 0x7F:
        out += bytes([n & 0x7F | 0x80])
        n >>= 7
    return out + bytes([n])


def _field(number, value):
    if isinstance(value, bytes):
        return _varint(number << 3 | 2) + _varint(len(value)) + value
    if isinstance(value, int):
        return _varint(number << 3) + _varint(value)
    return _varint(number << 3 | 1) + struct.pack("<d", value)


def _nest(path, value):
    for number in reversed(path):
        value = _field(number, value)
    return value


def _message(lat, lng, height_m, *, schema=None, status=0, pitch=None):
    coords = _field(1, _field(2, lat) + _field(3, lng))
    gps = coords + (_field(3, status) if status else b"")
    height = _varint(1 << 3 | 5) + struct.pack("<f", height_m * 1000)
    body = _field(3, _field(4, _field(4, gps) + _field(5, height)))
    if pitch is not None:
        gimbal = _nest((5, 2), _field(1, round(pitch * 10) % (1 << 64)))
        body = _field(3, _field(4, _field(4, gps) + _field(5, height)) + gimbal)
    return (_nest((1, 1, 1), schema.encode()) if schema else b"") + body


def _box(kind, body):
    return struct.pack(">I4s", len(body) + 8, kind) + body


def _table(*rows, fmt):
    return bytes(4) + struct.pack(">I", len(rows)) + b"".join(struct.pack(fmt, *r) for r in rows)


def _mp4(path, messages, fps=2):
    """A file holding only a djmd track, two messages to a chunk."""
    data = b"".join(messages)
    offsets, at = [], 8
    for i, m in enumerate(messages):
        if i % 2 == 0:
            offsets.append((at,))
        at += len(m)
    layout = [(1, 2, 1)]
    if len(messages) % 2:
        layout.append((len(offsets), 1, 1))
    stbl = _box(b"stbl", b"".join([
        _box(b"stsd", bytes(4) + struct.pack(">I", 1) + _box(b"djmd", bytes(8))),
        _box(b"stts", _table((len(messages), 1000 // fps), fmt=">II")),
        _box(b"stsc", _table(*layout, fmt=">III")),
        _box(b"stsz", bytes(4) + _table(*[(len(m),) for m in messages], fmt=">I")),
        _box(b"stco", _table(*offsets, fmt=">I")),
    ]))
    mdhd = _box(b"mdhd", bytes(12) + struct.pack(">II", 1000, 0) + bytes(4))
    moov = _box(b"moov", _box(b"trak", _box(b"mdia", mdhd + _box(b"minf", stbl))))
    path.write_bytes(_box(b"mdat", data) + moov)
    return path


NEO, NEO2 = "dvtm_dji_neo.proto", "dvtm_NEO2.proto"


def test_neo2_degrees_one_point_a_second(tmp_path):
    msgs = [_message(10.3588 + i / 1e4, 123.9105, 6.3 + i, schema=NEO2 if i == 0 else None) for i in range(5)]
    assert dji_meta.read_track(_mp4(tmp_path / "a.mp4", msgs)) == [
        [0.0, 10.3588, 123.9105, 6.3], [1.0, 10.359, 123.9105, 8.3], [2.0, 10.3592, 123.9105, 10.3]]


def test_neo2_camera_tilt_follows_the_clip(tmp_path):
    msgs = [_message(10.3588, 123.9105, 6.0, schema=NEO2 if i == 0 else None, pitch=p)
            for i, p in enumerate((-41.1, -56.9, -90.0))]
    geo = video_location.read_location(_mp4(tmp_path / "a.mp4", msgs, fps=1))
    assert [geo.pitch_at(t) for t in (0.5, 1.5, 9)] == [-41.1, -56.9, -90.0]
    assert video_location.parse_srt(to_srt(geo.track)) == geo.track     # kept in the small copy


def test_tilt_is_not_guessed_for_a_model_nobody_checked(tmp_path):
    msgs = [_message(math.radians(10.3592), math.radians(123.91), 1.3, schema=NEO, pitch=-41.1)]
    assert video_location.read_location(_mp4(tmp_path / "a.mp4", msgs)).pitch_at(0) is None


def test_neo_radians_become_degrees(tmp_path):
    msgs = [_message(math.radians(10.3592), math.radians(123.91), 1.3, schema=NEO)]
    assert dji_meta.read_track(_mp4(tmp_path / "a.mp4", msgs)) == [[0.0, 10.3592, 123.91, 1.3]]


def test_messages_without_a_fix_are_skipped(tmp_path):
    msgs = [_message(0.0, 0.0, 0.0, schema=NEO2), _message(10.1, 123.9, 2.0, status=1), _message(10.3588, 123.9105, 3.0)]
    assert dji_meta.read_track(_mp4(tmp_path / "a.mp4", msgs)) == [[1.0, 10.3588, 123.9105, 3.0]]


def test_never_a_fix_means_no_location(tmp_path):
    assert dji_meta.read_track(_mp4(tmp_path / "a.mp4", [_message(0.0, 0.0, 0.0, schema=NEO)])) == []


def test_a_model_nobody_checked_is_not_guessed_at(tmp_path):
    msgs = [_message(10.3588, 123.9105, 3.0, schema="dvtm_other.proto")]
    assert dji_meta.read_track(_mp4(tmp_path / "a.mp4", msgs)) == []


@pytest.mark.parametrize("cut", [0.0, 0.02, 0.15, 0.4, 0.6, 0.8, 0.95])
def test_a_damaged_file_is_no_location_not_an_error(tmp_path, cut):
    whole = _mp4(tmp_path / "a.mp4", [_message(10.3588, 123.9105, 3.0, schema=NEO2)]).read_bytes()
    cut = int(len(whole) * cut)
    bad = tmp_path / "b.mp4"
    bad.write_bytes(whole[:cut])
    assert dji_meta.read_track(bad) == []
    bad.write_bytes(whole[:cut] + b"\xff" * 30 + whole[cut + 30:])
    dji_meta.read_track(bad)            # whatever it makes of it, it must not raise


def test_read_location_uses_the_log_but_an_uploaded_srt_wins(tmp_path):
    clip = _mp4(tmp_path / "a.mp4", [_message(10.3588, 123.9105, 3.0, schema=NEO2)])
    geo = video_location.read_location(clip)
    assert (geo.method, geo.source, geo.lat, geo.lng) == ("dji_meta", "video_metadata", 10.3588, 123.9105)
    srt = to_srt([[0.0, 10.5, 123.5, None]])
    assert video_location.read_location(clip, srt).method == "srt_file"


def test_small_copy_captions_read_back_the_same():
    # 29.97 fps: points are 1.001 s apart, and none may be lost to rounding.
    track = [[round(i * 1.001, 2), 10.3588 + i / 1e5, 123.9105, 6.3 if i % 2 else None] for i in range(70)]
    back = video_location.parse_srt(to_srt(track))
    assert [[p[0], round(p[1], 6), *p[2:]] for p in back] == [[p[0], round(p[1], 6), *p[2:]] for p in track]


def test_the_last_caption_does_not_outlast_the_video():
    # It would stretch the copy's length past its last frame.
    assert "00:00:01,000 --> 00:00:01,010" in to_srt([[0.0, 10.3, 123.9, 1.0], [1.0, 10.3, 123.9, 1.0]])
