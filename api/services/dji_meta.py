"""
The flight log inside a DJI Neo / Neo 2 recording.

These drones save no subtitles and no GPS tag. They write a data track named
"djmd" into the MP4: one protobuf message per video frame, with the aircraft's
position and height. DJI publishes no schema, so the field numbers below were
worked out from the team's own clips (17 Nov 2026) and only the models checked
that way are read: another model may keep something else in the same fields.

Only the MP4 index and one small message per second are read, never the video.
"""
from __future__ import annotations

import logging
import math
import struct
from pathlib import Path
from typing import BinaryIO, Iterator

logger = logging.getLogger("rescueeye.dji_meta")

# The schema name each clip gives in its first message.
SUPPORTED = {"dvtm_dji_neo.proto", "dvtm_neo2.proto"}

_SCHEMA = (1, 1, 1)
_GPS = (3, 4, 4)            # .1 coordinates (.2 lat, .3 lng), .3 status
_HEIGHT_MM = (3, 4, 5, 1)   # above the take-off point
_GPS_INVALID = 1
# Camera tilt in tenths of a degree, 0 = level, -900 = straight down. Worked out
# from a Neo 2 clip only (-41.1, then -56.9 as the pilot tilted down; the yaw
# beside it follows the aircraft's), so other models are not read.
_GIMBAL_PITCH = (3, 5, 2, 1)
_GIMBAL_MODELS = {"dvtm_neo2.proto"}

_MAX_INDEX_BYTES = 64 * 1024 * 1024
_MAX_MESSAGE_BYTES = 256 * 1024


# --- MP4 ---------------------------------------------------------------------

def _boxes(buf: bytes, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    while start + 8 <= end:
        size, kind = struct.unpack_from(">I4s", buf, start)
        header = 8
        if size == 1:
            size, header = struct.unpack_from(">Q", buf, start + 8)[0], 16
        elif size == 0:
            size = end - start
        if size < header or start + size > end:
            return
        yield kind, start + header, start + size
        start += size


def _find(buf: bytes, span: tuple[int, int], *path: bytes) -> tuple[int, int] | None:
    for name in path:
        span = next(((s, e) for kind, s, e in _boxes(buf, *span) if kind == name), None)
        if span is None:
            return None
    return span


def _read_index(f: BinaryIO) -> bytes | None:
    """The file's "moov" box: where every sample of every track is."""
    end = f.seek(0, 2)
    at = 0
    while at + 8 <= end:
        f.seek(at)
        head = f.read(16)
        size, kind = struct.unpack_from(">I4s", head)
        header = 8
        if size == 1 and len(head) == 16:
            size, header = struct.unpack_from(">Q", head, 8)[0], 16
        elif size == 0:
            size = end - at
        if size < header:
            return None
        if kind == b"moov":
            if size > _MAX_INDEX_BYTES:
                return None
            f.seek(at + header)
            return f.read(size - header)
        at += size
    return None


def _table(buf: bytes, span: tuple[int, int], fmt: str) -> list[tuple]:
    """An MP4 table: version/flags, a row count, then the rows."""
    count = struct.unpack_from(">I", buf, span[0] + 4)[0]
    start = span[0] + 8
    size = struct.calcsize(fmt) * count
    if start + size > span[1]:
        raise ValueError("table runs past its box")
    return list(struct.iter_unpack(fmt, buf[start:start + size]))


def _samples(buf: bytes) -> list[tuple[float, int, int]]:
    """(seconds into the clip, file offset, size) for each djmd message."""
    for kind, start, end in _boxes(buf, 0, len(buf)):
        if kind != b"trak":
            continue
        stbl = _find(buf, (start, end), b"mdia", b"minf", b"stbl")
        stsd = stbl and _find(buf, stbl, b"stsd")
        if not stsd or buf[stsd[0] + 12:stsd[0] + 16] != b"djmd":
            continue

        mdhd = _find(buf, (start, end), b"mdia", b"mdhd")
        stsz, stts, stsc = (_find(buf, stbl, n) for n in (b"stsz", b"stts", b"stsc"))
        stco, co64 = _find(buf, stbl, b"stco"), _find(buf, stbl, b"co64")
        if not (mdhd and stsz and stts and stsc and (stco or co64)):
            return []
        timescale = struct.unpack_from(">I", buf, mdhd[0] + (20 if buf[mdhd[0]] == 1 else 12))[0]
        if not timescale:
            return []

        same_size = struct.unpack_from(">I", buf, stsz[0] + 4)[0]
        if same_size:
            return []           # messages vary in length; a fixed size is not this track
        sizes = [r[0] for r in _table(buf, (stsz[0] + 4, stsz[1]), ">I")]
        chunks = [r[0] for r in (_table(buf, stco, ">I") if stco else _table(buf, co64, ">Q"))]
        layout = _table(buf, stsc, ">III")          # first chunk, samples per chunk, _

        times: list[float] = []
        ticks = 0
        for count, delta in _table(buf, stts, ">II"):
            for _ in range(min(count, len(sizes) - len(times))):
                times.append(ticks / timescale)
                ticks += delta

        out: list[tuple[float, int, int]] = []
        row = 0
        for number, offset in enumerate(chunks, start=1):
            while row + 1 < len(layout) and layout[row + 1][0] <= number:
                row += 1
            for _ in range(layout[row][1]):
                if len(out) >= len(times):
                    return out
                size = sizes[len(out)]
                out.append((times[len(out)], offset, size))
                offset += size
        return out
    return []


# --- protobuf ----------------------------------------------------------------

def _fields(msg: bytes) -> dict[int, object]:
    """One protobuf message, undecoded below this level. The last of a repeated field wins."""
    out: dict[int, object] = {}
    at = 0

    def varint() -> int:
        nonlocal at
        value = 0
        for shift in range(0, 70, 7):
            byte = msg[at]
            at += 1
            value |= (byte & 0x7F) << shift
            if byte < 0x80:
                return value
        raise ValueError("varint too long")

    while at < len(msg):
        key = varint()
        wire = key & 7
        if wire == 0:
            out[key >> 3] = varint()
        elif wire == 1:
            out[key >> 3] = struct.unpack_from("<d", msg, at)[0]
            at += 8
        elif wire == 5:
            out[key >> 3] = struct.unpack_from("<f", msg, at)[0]
            at += 4
        elif wire == 2:
            size = varint()
            if at + size > len(msg):
                raise ValueError("field runs past its message")
            out[key >> 3] = msg[at:at + size]
            at += size
        else:
            raise ValueError(f"unknown wire type {wire}")
    return out


def _get(msg: bytes, path: tuple[int, ...]) -> object | None:
    value: object | None = msg
    for number in path:
        if not isinstance(value, bytes):
            return None
        value = _fields(value).get(number)
    return value


def _position(msg: bytes) -> tuple[float, float, float | None] | None:
    """(lat, lng, height above take-off) in one message, or None without a GPS fix."""
    gps = _get(msg, _GPS)
    if not isinstance(gps, bytes):
        return None
    lat, lng = _get(gps, (1, 2)), _get(gps, (1, 3))
    if not (isinstance(lat, float) and isinstance(lng, float)
            and math.isfinite(lat) and math.isfinite(lng)):
        return None
    if _get(gps, (3,)) == _GPS_INVALID:
        return None
    height = _get(msg, _HEIGHT_MM)
    return lat, lng, height / 1000 if isinstance(height, float) and math.isfinite(height) else None


def _gimbal_pitch(msg: bytes) -> float | None:
    """Camera tilt in degrees (-90 = straight down), or None."""
    raw = _get(msg, _GIMBAL_PITCH)
    if not isinstance(raw, int):
        return None
    if raw >= 1 << 63:          # a negative number, as protobuf writes it
        raw -= 1 << 64
    return raw / 10 if -950 <= raw <= 900 else None


def read_track(video: Path) -> list[list]:
    """
    [[t_sec, lat, lng, height_m], ...], one point per second; empty if there is
    no log. Where the camera's tilt is known it follows as a fifth value.
    """
    try:
        with video.open("rb") as f:
            index = _read_index(f)
            samples = _samples(index) if index else []
            if not samples:
                return []

            def message(offset: int, size: int) -> bytes:
                if size > _MAX_MESSAGE_BYTES:
                    raise ValueError("message too large")
                f.seek(offset)
                return f.read(size)

            schema = _get(message(*samples[0][1:]), _SCHEMA)
            name = schema.decode("ascii", "replace") if isinstance(schema, bytes) else "unknown"
            if name.lower() not in SUPPORTED:
                logger.info(f"[dji-meta] {video.name}: flight log format {name!r} is not one we can read")
                return []

            has_gimbal = name.lower() in _GIMBAL_MODELS
            track: list[list] = []
            for t, offset, size in samples:
                if track and t - track[-1][0] < 1.0:
                    continue
                msg = message(offset, size)
                here = _position(msg)
                # 0,0 is what a drone writes before it has a GPS fix.
                if here and not (abs(here[0]) < 1e-6 and abs(here[1]) < 1e-6):
                    pitch = _gimbal_pitch(msg) if has_gimbal else None
                    track.append([t, *here] + ([] if pitch is None else [pitch]))
    except (OSError, ValueError, IndexError, struct.error) as exc:
        logger.warning(f"[dji-meta] could not read the flight log in {video.name}: {exc}")
        return []

    # The Neo writes radians and the Neo 2 degrees, with nothing in the message
    # to say which. Radians never pass pi/2 and pi; degrees that small are only
    # in the sea off West Africa.
    if all(abs(p[1]) <= math.pi / 2 and abs(p[2]) <= math.pi for p in track):
        for p in track:
            p[1], p[2] = math.degrees(p[1]), math.degrees(p[2])
    return [[round(t, 2), round(lat, 7), round(lng, 7), None if h is None else round(h, 1), *pitch]
            for t, lat, lng, h, *pitch in track if abs(lat) <= 90 and abs(lng) <= 180]
