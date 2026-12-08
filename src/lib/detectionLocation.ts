import type { Detection, GeolocationStatus } from '../types/detection'
import type { GeoPoint } from '../types/geo'

export const GEOLOCATION_STATUS_LABEL: Record<GeolocationStatus, string> = {
  UNLOCATED: 'Unlocated',
  MANUALLY_ASSIGNED: 'Manually assigned',
  AUTO_LOCATED: 'Automatic',
}

/** Demo records, and incidents rebuilt from the database, carry a location but no status. */
export function geolocationStatusOf(detection: Detection): GeolocationStatus {
  if (!detection.location) return 'UNLOCATED'
  if (detection.geolocationStatus && detection.geolocationStatus !== 'UNLOCATED') return detection.geolocationStatus
  return detection.locationSource === 'manual' ? 'MANUALLY_ASSIGNED' : 'AUTO_LOCATED'
}

/** A refreshed sighting's location fields: one Command Staff pinpointed is never replaced by a later sighting. */
export function mergedLocation(known: Detection, incoming: Detection): Partial<Detection> {
  const keepKnown =
    !incoming.location ||
    (geolocationStatusOf(known) === 'MANUALLY_ASSIGNED' && geolocationStatusOf(incoming) !== 'MANUALLY_ASSIGNED')
  const from = keepKnown ? known : incoming
  return {
    geolocationStatus: geolocationStatusOf(from),
    location: from.location,
    locationSource: from.locationSource,
    locationAccuracyM: from.locationAccuracyM,
    locationAssignedBy: from.locationAssignedBy,
    // The server does not always know the name when it repeats a pin it loaded back.
    locationAssignedByName:
      from.locationAssignedByName ??
      (from.locationAssignedBy === known.locationAssignedBy ? known.locationAssignedByName : undefined),
    locationAssignedAt: from.locationAssignedAt,
    sourcePosition: incoming.sourcePosition ?? known.sourcePosition,
  }
}

export function isValidPoint({ lat, lng }: GeoPoint): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

export function formatPoint({ lat, lng }: GeoPoint, digits = 5): string {
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`
}

/**
 * How trustworthy an automatic position is, in words a dispatcher acts on:
 * "±4 m (drone GPS)". Empty for a manual location and for demo records.
 */
export function locationAccuracyText(detection: Pick<Detection, 'locationSource' | 'locationAccuracyM'>): string {
  const { locationSource: source, locationAccuracyM: accuracy } = detection
  if (!source || source === 'manual') return ''
  if (source === 'simulated') return 'simulated position (demo)'
  const metres = accuracy != null ? `±${Math.round(accuracy)} m` : ''
  const from = source === 'pilot' ? 'near pilot' : 'drone GPS'
  return metres ? `${metres} (${from})` : from
}
