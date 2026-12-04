"""
Telling a tilted camera from a straight-down one by the picture itself.

The casualty gate judges posture differently for a nadir and an oblique
camera, and DJI Fly's stream carries no gimbal angle, so the operator sets
"down"/"angled" per feed - and a wrong setting is the most common cause of
false casualty alarms (walkers read as lying down).

A straight-down camera never sees the sky. When the top of the frame is
mostly smooth, bright, sky-coloured area (sky_fraction >= SKY_FRACTION) in
most recent passes, the camera is tilted:

  - a feed nobody has set by hand ("default") is switched to "angled";
  - a feed an operator set to "down" keeps it, but carries a hint
    (camera_view_hint = "angled") that the page shows as a warning.

Measured on the library clips: straight-down footage scores 0.00, clips with
the horizon in view 0.23-0.40. Oblique footage that shows only ground (most of
the team's DJI clips) is not caught - telemetry or the operator still decide
those.
"""
from __future__ import annotations

import os
from collections import deque

import cv2
import numpy as np

SKY_FRACTION = float(os.getenv("CAMERA_SKY_FRACTION", "0.20"))
WINDOW = 6          # recent passes considered
NEEDED = 5          # of which this many must show sky

_history: dict[str, deque] = {}


def reset() -> None:
    _history.clear()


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


def observe(feed, frame: np.ndarray, *, rgb: bool = True) -> None:
    """Records one pass of a feed (an RGB frame, as /detect decodes it) and adjusts its view or hint."""
    seen = _history.setdefault(feed.id, deque(maxlen=WINDOW))
    seen.append(sky_fraction(frame, rgb=rgb) >= SKY_FRACTION)
    tilted = len(seen) >= NEEDED and sum(seen) >= NEEDED
    if feed.camera_view == "down" and tilted:
        if getattr(feed, "camera_view_source", "default") == "operator":
            feed.camera_view_hint = "angled"
        else:
            feed.camera_view = "angled"
            feed.camera_view_source = "auto"
            feed.camera_view_hint = None
    elif not tilted and sum(seen) == 0:
        feed.camera_view_hint = None
