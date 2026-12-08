"""
Where a detection is, and who says so.

A drone's position is not a casualty's. Nor is its pilot's, or the GPS track of
an uploaded video: each says where the camera was. So a detection's `location`
is set only when

  AUTO_LOCATED       the subject itself was placed, from the drone's own GPS,
                     altitude and camera angle (services/location/georef.py); or
  MANUALLY_ASSIGNED  Command Staff pinpointed it on the map.

Otherwise it is UNLOCATED. Where the camera was, when known, is kept as
`sourcePosition`: the map opens there when someone pinpoints the detection, and
repeat sightings are compared by it.

A manual location lives in review_detection's own columns
(supabase/migrations/12_manual_geolocation.sql). `read` puts it back into the
record the web app uses.
"""
from __future__ import annotations

UNLOCATED = "UNLOCATED"
AUTO_LOCATED = "AUTO_LOCATED"
MANUALLY_ASSIGNED = "MANUALLY_ASSIGNED"

_FIELDS = ("geolocationStatus", "location", "locationSource", "locationAccuracyM",
           "locationAssignedBy", "locationAssignedByName", "locationAssignedAt")


def place(detection: dict, lat: float | None, lng: float | None, source: str | None,
          accuracy_m: float | None, *, is_subject: bool) -> None:
    """Records a position on a new sighting: the subject's own, or only where the camera was."""
    detection["geolocationStatus"] = UNLOCATED
    if lat is None or lng is None:
        return
    if is_subject:
        detection.update(geolocationStatus=AUTO_LOCATED, location={"lat": lat, "lng": lng},
                         locationSource=source, locationAccuracyM=accuracy_m)
    else:
        detection["sourcePosition"] = {"lat": lat, "lng": lng, "source": source, "accuracyM": accuracy_m}


def manual(lat: float, lng: float, user_id: int | str | None, user_name: str | None, at: str) -> dict:
    """The record fields of a location Command Staff assigned."""
    return {"geolocationStatus": MANUALLY_ASSIGNED, "location": {"lat": lat, "lng": lng},
            "locationSource": "manual", "locationAccuracyM": None,
            "locationAssignedBy": str(user_id) if user_id is not None else None,
            "locationAssignedByName": user_name, "locationAssignedAt": at}


def fields(detection: dict) -> dict:
    """The location part of a record, or {} when it is not located."""
    return {k: detection[k] for k in _FIELDS if k in detection} if detection.get("location") else {}


def is_manual(detection: dict) -> bool:
    return detection.get("geolocationStatus") == MANUALLY_ASSIGNED


def seen_from(detection: dict) -> tuple[float | None, float | None]:
    """The position a sighting is compared by. Never a manual pin: that is not where a camera was."""
    at = detection.get("sourcePosition") or (None if is_manual(detection) else detection.get("location")) or {}
    return at.get("lat"), at.get("lng")


def columns(detection: dict) -> dict:
    """The columns an automatic location fills in. A manual one is only ever written by its own endpoint."""
    if detection.get("geolocationStatus") != AUTO_LOCATED or not detection.get("location"):
        return {}
    return {"geolocationStatus": AUTO_LOCATED, **detection["location"]}


def read(row: dict, names: dict[str, str] | None = None) -> dict:
    """A saved row's record, with its assigned location. `names` maps user ids to names."""
    detection = dict(row.get("data") or {})
    if row.get("geolocationStatus") == MANUALLY_ASSIGNED:
        by = row.get("locationAssignedBy")
        detection.update(manual(row["lat"], row["lng"], by, (names or {}).get(str(by)), row.get("locationAssignedAt")))
    elif "geolocationStatus" not in detection:
        _read_older(detection, row.get("validationStatus"))
    return detection


def _read_older(detection: dict, validation_status: str | None) -> None:
    """
    Records saved before locations had a status used the camera's position as
    the detection's. One still awaiting review becomes unlocated, so someone
    pinpoints it; one already decided on keeps the place its incident was given.
    """
    if not detection.get("location"):
        detection["geolocationStatus"] = UNLOCATED
    elif detection.get("locationSource") == "manual":
        detection["geolocationStatus"] = MANUALLY_ASSIGNED
    elif validation_status == "PENDING":
        at = detection.pop("location")
        place(detection, at.get("lat"), at.get("lng"), detection.pop("locationSource", None),
              detection.pop("locationAccuracyM", None), is_subject=False)
    else:
        detection["geolocationStatus"] = AUTO_LOCATED
