"""
Telling a tilted camera from a straight-down one by the picture itself.

The casualty gate judges posture differently for a nadir and an oblique
camera, and a wrong view is the most common cause of false casualty alarms
(walkers read as lying down). A drone's telemetry, or the flight log inside a
DJI recording, gives the real angle and is used instead of this. DJI Fly's live
stream carries neither, so there two things in the picture decide:

  - Sky. A straight-down camera never sees it. When the top of the frame is
    mostly smooth, bright, sky-coloured area in most recent passes, the camera
    is tilted. Measured on the library clips: straight-down footage scores
    0.00, clips with the horizon in view 0.23-0.40.
  - People on the move. Nobody walks lying down, so someone moving is upright,
    and how long their torso looks against their shoulders gives the camera
    away: full length and head-up means tilted, collapsed means overhead.
    People who are not moving are never used - a casualty lying along the
    picture looks just like a person standing in a tilted one.

The view follows the camera both ways. With no sign of a tilt for
ANGLED_EXPIRES_S it goes back to "down", because judging a straight-down
picture as tilted can miss a casualty, while the opposite mistake only raises
an alarm that Command Staff rejects.

A view set by hand through the API is kept; it only gets a hint
(camera_view_hint = "angled") when the picture disagrees.
"""
from __future__ import annotations

import math
import os
import time
from collections import deque
from dataclasses import dataclass, field

import cv2
import numpy as np

from services.detection import casualty

SKY_FRACTION = float(os.getenv("CAMERA_SKY_FRACTION", "0.20"))
WINDOW = 6          # recent passes (or sightings of people moving) considered
NEEDED = 5          # of which this many must agree

# Body lengths a second that counts as walking. A walker covers ~0.75; a body
# lying still read up to 0.31 under a climbing drone (services/detection/casualty.py).
WALKING_BODY_PER_S = float(os.getenv("CAMERA_WALKING_BODY_PER_S", "0.6"))
# Torso length over shoulder width of someone upright. Overhead it stays under
# ~0.85 even at the edge of the frame; a tilted camera shows it longer.
TILTED_TORSO_RATIO = float(os.getenv("CAMERA_TILTED_TORSO_RATIO", "1.1"))
TILTED_TORSO_MAX_DEG = 35.0         # from vertical in the picture
ANGLED_EXPIRES_S = float(os.getenv("CAMERA_ANGLED_EXPIRES_S", "60"))


@dataclass
class _Seen:
    sky: deque = field(default_factory=lambda: deque(maxlen=WINDOW))
    walkers: deque = field(default_factory=lambda: deque(maxlen=WINDOW))    # "angled" | "down"
    angled_at: float = 0.0          # last sign of a tilted camera


_history: dict[str, _Seen] = {}


def reset() -> None:
    _history.clear()


def forget(feed_id: str) -> None:
    _history.pop(feed_id, None)


def sky_fraction(image: np.ndarray, *, rgb: bool = False) -> float:
    """Share of the top quarter of the frame that looks like open sky (0..1). BGR unless `rgb`."""
    h, w = image.shape[:2]
    if h < 8 or w < 8:
        return 0.0
    top = image[: max(1, h // 4)]
    if rgb:
        top = top[..., ::-1]
    top = cv2.resize(top, (160, max(1, int(160 * top.shape[0] / w))), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(top, cv2.COLOR_BGR2HSV)
    hue, sat, val = (hsv[..., i].astype(np.int16) for i in range(3))
    gray = cv2.cvtColor(top, cv2.COLOR_BGR2GRAY)
    smooth = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3)) < 12
    skyish = (val > 140) & ((sat < 45) | ((hue >= 90) & (hue <= 130)))
    return float((skyish & smooth).mean())


def view_from_walker(keypoints, bbox: dict, motion: float | None) -> str | None:
    """"angled" or "down" from one person, or None when they cannot tell."""
    if motion is None or motion < WALKING_BODY_PER_S:
        return None
    kps = np.asarray(keypoints, dtype=np.float32)
    if kps.ndim != 2 or kps.shape[0] <= casualty.KP_R_HIP or kps.shape[1] < 3:
        return None
    joints = kps[[casualty.KP_L_SHOULDER, casualty.KP_R_SHOULDER, casualty.KP_L_HIP, casualty.KP_R_HIP]]
    if (joints[:, 2] < casualty.POSTURE_KP_MIN_CONF).any():
        return None
    if not all(casualty._inside_box(j[:2], bbox) for j in joints):
        return None
    left, right, left_hip, right_hip = joints[:, :2]
    shoulders = float(np.hypot(*(left - right)))
    down_body = (left_hip + right_hip) / 2 - (left + right) / 2     # shoulders to hips
    if shoulders < 1.0:
        return None
    ratio = float(np.hypot(*down_body)) / shoulders
    if ratio <= casualty.POSTURE_NADIR_UPRIGHT_RATIO:
        return "down"
    tilt = math.degrees(math.atan2(abs(float(down_body[0])), float(down_body[1])))
    return "angled" if ratio >= TILTED_TORSO_RATIO and tilt <= TILTED_TORSO_MAX_DEG else None


def observe_person(feed, keypoints, bbox: dict, motion: float | None) -> None:
    """Records what one tracked person says about the camera; `observe` acts on it."""
    view = view_from_walker(keypoints, bbox, motion)
    if view:
        _history.setdefault(feed.id, _Seen()).walkers.append(view)


def observe(feed, frame: np.ndarray, *, rgb: bool = True) -> None:
    """Records one pass of a feed (an RGB frame, as /detect decodes it) and adjusts its view or hint."""
    seen = _history.setdefault(feed.id, _Seen())
    seen.sky.append(sky_fraction(frame, rgb=rgb) >= SKY_FRACTION)
    sky = sum(seen.sky) >= NEEDED
    walkers_angled = seen.walkers.count("angled") >= NEEDED
    walkers_down = seen.walkers.count("down") >= NEEDED
    now = time.monotonic()

    if sky or walkers_angled:
        seen.angled_at = now
        if walkers_angled:
            seen.walkers.clear()        # used: the next ones must say so again
        _set(feed, "angled")
    elif walkers_down or now - seen.angled_at > ANGLED_EXPIRES_S:
        if walkers_down:
            seen.walkers.clear()
        _set(feed, "down")
    elif not any(seen.sky):
        feed.camera_view_hint = None


def _set(feed, view: str) -> None:
    if feed.camera_view_source == "operator":
        feed.camera_view_hint = "angled" if view == "angled" and feed.camera_view == "down" else None
    elif feed.camera_view != view:
        feed.camera_view, feed.camera_view_source, feed.camera_view_hint = view, "auto", None
