import type { GeoPoint } from '../types/geo'

export interface DevicePosition {
  point: GeoPoint
  accuracyM: number
}

/** Where this device is, asked once. It stays in the browser. Rejects with a message to show. */
export function locateDevice(): Promise<DevicePosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new Error('This device cannot share its location.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          point: { lat: coords.latitude, lng: coords.longitude },
          accuracyM: Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
        }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? 'Location is blocked. Allow it for this site, then try again.'
              : 'Your location could not be found. Check that location is turned on.',
          ),
        ),
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 10_000 },
    )
  })
}
