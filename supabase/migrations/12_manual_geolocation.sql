-- Where a detection is, as pinpointed by Command Staff.
--
-- DJI Fly's live stream carries no GPS, so most detections arrive with no
-- location. Command Staff place them on the map (PUT
-- /review/detections/{id}/location, api/routers/review.py).
--
-- These are columns, not part of `data`, because the server rewrites `data`
-- every few seconds while a casualty stays in view, and each screen saves its
-- own copy of it. Nothing but a location assignment writes these, so a pin can
-- never be lost to a later sighting or an out-of-date screen.
--
-- UNLOCATED          no coordinates
-- MANUALLY_ASSIGNED  pinpointed by Command Staff
-- AUTO_LOCATED       worked out from the drone's own GPS, altitude and camera
--                    angle (api/services/location/georef.py). The DJI Neo and
--                    Neo 2 send none of these, so it needs another drone.
--
-- Adds columns only; no existing row's content changes. Records saved before
-- this are read by api/services/detection/detection_location.py.
-- Run in the Supabase SQL editor BEFORE deploying the API that uses it. Safe to run twice.

BEGIN;

ALTER TABLE review_detection
  ADD COLUMN IF NOT EXISTS lat                  DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS lng                  DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "geolocationStatus"  TEXT NOT NULL DEFAULT 'UNLOCATED',
  ADD COLUMN IF NOT EXISTS "locationAssignedBy" INTEGER REFERENCES "user"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "locationAssignedAt" TIMESTAMPTZ;

ALTER TABLE review_detection
  DROP CONSTRAINT IF EXISTS review_detection_geolocation_status_check,
  DROP CONSTRAINT IF EXISTS review_detection_coordinates_check;

ALTER TABLE review_detection
  ADD CONSTRAINT review_detection_geolocation_status_check
    CHECK ("geolocationStatus" IN ('UNLOCATED', 'MANUALLY_ASSIGNED', 'AUTO_LOCATED')),
  -- Located means both coordinates, in range; unlocated means neither.
  ADD CONSTRAINT review_detection_coordinates_check CHECK (
    CASE WHEN "geolocationStatus" = 'UNLOCATED'
         THEN lat IS NULL AND lng IS NULL
         ELSE lat IS NOT NULL AND lng IS NOT NULL
              AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180
    END
  );

COMMIT;
