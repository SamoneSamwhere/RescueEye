import type { GeoPoint } from './geo'

/**
 * PENDING = raw AI output, not yet reviewed by a human.
 * VERIFIED = Command Staff confirmed it; this is the only status that may
 *            back an Incident (see Incident.detectionId).
 * REJECTED = Command Staff dismissed it; it must never become an Incident.
 */
export type DetectionValidationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED'

export type DetectionCategory = 'CASUALTY' | 'DAMAGE'

/** Only meaningful when category is DAMAGE — a finer-grained AI classification of the damage. */
export type DamageClassification = 'STRUCTURAL' | 'UTILITY' | 'PROPERTY'

/** The damage classifier's own classes (api/routers/classify.py), kept as-is so fire and flood stay distinct. */
export type SceneDamageLabel = 'fire_damage' | 'flood_damage' | 'structural_damage' | 'no_damage'
export type SceneDamageSeverity = 'CRITICAL' | 'MODERATE' | 'MINOR' | 'CLEAR'

/** What the damage classifier made of the whole frame a detection was seen in. */
export interface SceneDamage {
  label: SceneDamageLabel
  confidence: number
  severity: SceneDamageSeverity
}

/** Normalized (0-100) box within the source frame, as produced by the AI model. */
export interface BoundingBox {
  x: number
  y: number
  width: number
  height: number
}

export type DetectionLocation = GeoPoint

/**
 * UNLOCATED: no coordinates, so it is not on the map.
 * MANUALLY_ASSIGNED: Command Staff pinpointed it.
 * AUTO_LOCATED: worked out from the drone's own GPS, altitude and camera angle.
 */
export type GeolocationStatus = 'UNLOCATED' | 'MANUALLY_ASSIGNED' | 'AUTO_LOCATED'

/** Where the camera was when a detection was seen: the drone, or the pilot's phone. Not where the detection is. */
export interface SourcePosition extends GeoPoint {
  source?: 'drone_gps' | 'pilot' | 'simulated' | 'video_metadata' | null
  accuracyM?: number | null
}

/**
 * Raw AI output on a media asset. A Detection is a suggestion, not an
 * operational fact — it never becomes an Incident automatically. Only after
 * a Command Staff member sets validationStatus to VERIFIED can an Incident
 * reference it (see incident.ts).
 */
export interface Detection {
  id: string
  mediaAssetId: string
  category: DetectionCategory
  damageClassification?: DamageClassification
  confidence: number
  boundingBox: BoundingBox
  /**
   * Where the subject is. Absent until Command Staff pinpoint it, or it could
   * be worked out (api/services/detection/detection_location.py): it is still
   * raised for review, but cannot be mapped or dispatched to. Never the
   * drone's or pilot's own position, which is `sourcePosition`.
   */
  location?: DetectionLocation
  /** Read it with geolocationStatusOf (lib/detectionLocation.ts): demo records have none. */
  geolocationStatus?: GeolocationStatus
  /** Who pinpointed it, and when. Only with a MANUALLY_ASSIGNED location. */
  locationAssignedBy?: string | null
  locationAssignedByName?: string | null
  locationAssignedAt?: string | null
  sourcePosition?: SourcePosition
  /** The feed, and so the drone, it was seen on. */
  feedId?: string | null
  feedLabel?: string | null
  droneId?: string | null
  /** When the subject was last seen: a pending casualty's record is refreshed while it stays in view. */
  detectedAt: string
  /** When it was first found. Only on casualties queued by the server. */
  firstDetectedAt?: string
  validationStatus: DetectionValidationStatus
  /**
   * Absolute URL of a JPEG crop of what the model saw. Only present on
   * detections ingested from the API — mock detections have no real frame
   * behind them, so the preview falls back to its placeholder.
   */
  snapshotUrl?: string
  /** The API's id for that picture. Saved instead of the URL, which carries the viewer's session token. */
  apiDetectionId?: string
  /**
   * How strongly the casualty gate believed this person was a casualty, 0-1,
   * and which signals it used. Only present on detections ingested from the
   * API: mock detections never went through the gate. See
   * api/services/detection/casualty.py — the detector finds people, and this is the
   * evidence that promoted one of them to a casualty.
   */
  casualtyScore?: number
  casualtyReasons?: string[]
  /**
   * The scene around the subject when it was detected — a casualty in a
   * burning building is a different rescue from one in an open field. Only on
   * detections ingested from the API; absent means the frame was not classified.
   */
  sceneDamage?: SceneDamage
  reviewedByUserId?: string
  reviewedAt?: string
  reviewerNotes?: string
  /** The incident it became when verified, so the two find each other again after a reload. */
  incidentId?: string
  /** Damage only: what the classifier said, kept when Command Staff corrected it at review. */
  aiDamageLabel?: SceneDamageLabel
  /**
   * Where `location` came from ('manual': Command Staff; 'simulated': a demo
   * casualty) and how far off it may be. Older verified records may carry the
   * drone's or pilot's position here. Mock detections have neither.
   */
  locationSource?: 'drone_gps' | 'pilot' | 'simulated' | 'video_metadata' | 'manual'
  locationAccuracyM?: number | null
}

/** A detection that can be mapped and dispatched to. */
export type LocatedDetection = Detection & { location: DetectionLocation }

export function hasLocation(detection: Detection): detection is LocatedDetection {
  return detection.location !== undefined
}

/**
 * The detection behind an incident. Verification refuses a detection with no
 * location (see verifyDetection), so every incident's detection has one; this
 * states that for the type checker and skips anything that somehow lacks it.
 */
export function incidentDetection(detections: Detection[], detectionId: string): LocatedDetection | undefined {
  const detection = detections.find((d) => d.id === detectionId)
  return detection && hasLocation(detection) ? detection : undefined
}
