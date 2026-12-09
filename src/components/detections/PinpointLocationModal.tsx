import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { latLng } from 'leaflet'
import type { Map as LeafletMap } from 'leaflet'
import { Loader2, LocateFixed, MapPin, Search } from 'lucide-react'
import { Button, FormError, Input, Modal } from '../ui'
import { LocationPickerMap } from '../map/LocationPickerMap'
import { GeolocationBadge } from './GeolocationBadge'
import { useCommandStaffData } from '../../features/command-staff'
import { useToast } from '../../features/toast'
import { apiErrorText } from '../../lib/apiClient'
import { locateDevice } from '../../lib/deviceLocation'
import type { DevicePosition } from '../../lib/deviceLocation'
import { formatDateTime } from '../../lib/formatDateTime'
import { formatPoint, geolocationStatusOf, isValidPoint } from '../../lib/detectionLocation'
import { DETECTION_CATEGORY_LABEL } from '../../lib/labels'
import { parseCoordinates, searchPlaces } from '../../lib/placeSearch'
import type { PlaceResult } from '../../lib/placeSearch'
import { hasLocation } from '../../types/detection'
import type { Detection, SourcePosition } from '../../types/detection'
import type { GeoPoint } from '../../types/geo'

function referenceLabel({ source }: SourcePosition): string {
  if (source === 'pilot') return 'The pilot was here, not the detection'
  if (source === 'simulated') return 'Simulated drone position (demo)'
  return 'The drone was here, not the detection'
}

interface PinpointLocationModalProps {
  detection: Detection
  onClose: () => void
  /** After the location is saved. */
  onSaved?: () => void
}

/**
 * Where Command Staff say a detection is. The pin starts where the camera was,
 * when that is known, as a suggestion to check and drag; otherwise they place
 * it. Nothing is saved until Confirm Location.
 * Mounted only while open, so each opening starts clean.
 */
export function PinpointLocationModal({ detection, onClose, onSaved }: PinpointLocationModalProps) {
  const { detections, incidents, missions, assignDetectionLocation } = useCommandStaffData()
  const toast = useToast()
  const original = detection.location ?? null
  const [suggested] = useState<GeoPoint | null>(() => {
    const at = detection.sourcePosition
    return !original && at ? { lat: Number(at.lat.toFixed(6)), lng: Number(at.lng.toFixed(6)) } : null
  })
  const [point, setPoint] = useState<GeoPoint | null>(original ?? suggested)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<PlaceResult[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [me, setMe] = useState<DevicePosition | null>(null)
  const [locating, setLocating] = useState(false)
  const [pictureGone, setPictureGone] = useState(false)

  const map = useRef<LeafletMap | null>(null)
  const mapRef = useCallback((next: LeafletMap | null) => {
    map.current = next
  }, [])
  const search = useRef<AbortController | null>(null)
  useEffect(() => () => search.current?.abort(), [])

  const pick = useCallback((next: GeoPoint) => {
    setPoint(next)
    setError(null)
  }, [])

  // Once they move the map themselves, a late position must not pull it away.
  const moved = useRef(false)
  const markMoved = () => {
    moved.current = true
  }

  const focusOn = useCallback(({ point: centre, accuracyM }: DevicePosition) => {
    // Street level, or wider when the device is only roughly sure where it is.
    map.current?.fitBounds(latLng(centre.lat, centre.lng).toBounds(Math.max(accuracyM * 2, 100)), { maxZoom: 17 })
  }, [])

  // With no pin yet, the map opens on where Command Staff are. If that is not shared, it stays at `start`.
  // With one, it stays on the pin: they must see the spot they are confirming.
  const placed = !!original || !!suggested
  useEffect(() => {
    if (placed) return
    let closed = false
    locateDevice().then(
      (position) => {
        if (closed) return
        setMe(position)
        if (!moved.current) focusOn(position)
      },
      () => {
        // Not asked for, so no error: My Location says why when pressed.
      },
    )
    return () => {
      closed = true
    }
  }, [placed, focusOn])

  async function goToMe() {
    setLocating(true)
    setSearchError(null)
    try {
      const position = await locateDevice()
      setMe(position)
      focusOn(position)
    } catch (err) {
      setSearchError((err as Error).message)
    } finally {
      setLocating(false)
    }
  }

  // Where the map opens until then: its own place, else where the camera was, else the last place this agency worked.
  const [start] = useState(() => {
    if (original) return { point: original, zoom: 17 }
    if (detection.sourcePosition) return { point: detection.sourcePosition, zoom: 17 }
    const latest = detections.filter(hasLocation).sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))[0]
    return latest ? { point: latest.location, zoom: 14 } : undefined
  })
  const reference = useMemo(
    () =>
      detection.sourcePosition
        ? {
            point: detection.sourcePosition,
            label: referenceLabel(detection.sourcePosition),
            accuracyM: detection.sourcePosition.accuracyM,
          }
        : undefined,
    [detection.sourcePosition],
  )

  const incident = incidents.find((i) => i.detectionId === detection.id)
  const camera = detection.sourcePosition?.source === 'pilot' ? 'pilot' : 'drone'
  const isSuggestion = !!suggested && point?.lat === suggested.lat && point?.lng === suggested.lng
  const respondersSent = !!incident && missions.some((m) => m.incidentId === incident.id && m.status !== 'DECLINED')
  // An automatic position may be confirmed as it is; one already assigned has nothing to save.
  const unchanged =
    geolocationStatusOf(detection) === 'MANUALLY_ASSIGNED' && point?.lat === original?.lat && point?.lng === original?.lng

  async function handleSearch(event: FormEvent) {
    event.preventDefault()
    const text = query.trim()
    if (!text) return
    markMoved()
    search.current?.abort()
    setSearchError(null)
    setResults(null)
    const typed = parseCoordinates(text)
    if (typed) {
      setSearching(false)
      if (!isValidPoint(typed)) {
        setSearchError('Latitude must be from -90 to 90, and longitude from -180 to 180.')
        return
      }
      pick(typed)
      map.current?.setView([typed.lat, typed.lng], Math.max(map.current.getZoom(), 17))
      return
    }
    const controller = new AbortController()
    search.current = controller
    setSearching(true)
    try {
      const view = map.current?.getBounds()
      const found = await searchPlaces(
        text,
        {
          west: view?.getWest() ?? 123.87,
          north: view?.getNorth() ?? 10.35,
          east: view?.getEast() ?? 123.92,
          south: view?.getSouth() ?? 10.28,
        },
        controller.signal,
      )
      if (!controller.signal.aborted) setResults(found)
    } catch {
      if (!controller.signal.aborted) setSearchError('Place search is not available right now. You can still move the map yourself.')
    } finally {
      if (!controller.signal.aborted) setSearching(false)
    }
  }

  function goTo(place: PlaceResult) {
    // Moves the map only: the place searched for is rarely the exact spot.
    map.current?.setView([place.location.lat, place.location.lng], 17)
    setResults(null)
  }

  async function handleConfirm() {
    if (!point || saving) return
    setSaving(true)
    setError(null)
    try {
      await assignDetectionLocation(detection.id, point)
    } catch (err) {
      setError(apiErrorText(err))
      setSaving(false)
      return
    }
    toast.success(`${DETECTION_CATEGORY_LABEL[detection.category]} placed at ${formatPoint(point)}.`, original ? 'Location updated' : 'Location assigned')
    onClose()
    onSaved?.()
  }

  const close = () => {
    if (!saving) onClose()
  }

  return (
    <Modal
      open
      onClose={close}
      title={original ? 'Edit Location' : 'Pinpoint Location'}
      description={
        suggested
          ? `The pin starts where the ${camera} was. Move it if the detection is somewhere else, then confirm.`
          : 'Click the map where it is, then drag the pin to adjust.'
      }
      className="max-w-5xl"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={!point || unchanged || saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
            {saving ? 'Saving…' : 'Confirm Location'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-2">
          <form onSubmit={handleSearch} role="search" className="relative flex gap-2">
            <Input
              aria-label="Search for a place, or type coordinates"
              placeholder="Search a place, or type 10.3157, 123.8854"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setSearchError(null)
              }}
            />
            <Button type="submit" variant="outline" disabled={searching || !query.trim()}>
              {searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              Search
            </Button>
            {results ? (
              <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-md border border-border-strong bg-surface shadow-modal">
                {results.length === 0 ? (
                  <p role="status" className="px-3 py-2 text-sm text-foreground-secondary">
                    No place found. Try a street, barangay or landmark.
                  </p>
                ) : (
                  <ul aria-label="Places found">
                    {results.map((place) => (
                      <li key={place.id}>
                        <button
                          type="button"
                          onClick={() => goTo(place)}
                          className="w-full px-3 py-2 text-left text-sm text-foreground hover:bg-surface-secondary focus-visible:bg-surface-secondary focus-visible:outline-none"
                        >
                          {place.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </form>
          {searchError ? (
            <p role="alert" className="text-xs text-red-400">
              {searchError}
            </p>
          ) : null}
          <div
            className="relative h-[min(50dvh,30rem)] min-h-64"
            onPointerDownCapture={markMoved}
            onWheelCapture={markMoved}
            onKeyDownCapture={markMoved}
          >
            <LocationPickerMap value={point} onChange={pick} start={start} reference={reference} me={me} mapRef={mapRef} />
            {/* The outline button is see-through, so it needs a solid back over the map. */}
            <div className="absolute right-3 top-3 z-[1] rounded-md bg-surface shadow-modal">
              <Button variant="outline" size="sm" onClick={goToMe} disabled={locating}>
                {locating ? <Loader2 className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
                My Location
              </Button>
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          {detection.snapshotUrl && !pictureGone ? (
            <img
              src={detection.snapshotUrl}
              alt="What the drone saw"
              onError={() => setPictureGone(true)}
              className="order-last max-h-44 w-full rounded-md border border-border bg-surface-inverse object-contain lg:order-none"
            />
          ) : null}
          <div>
            <p className="font-semibold">
              {DETECTION_CATEGORY_LABEL[detection.category]} · {Math.round(detection.confidence * 100)}%
            </p>
            <p className="text-xs text-foreground-secondary">{formatDateTime(detection.detectedAt)}</p>
          </div>
          <dl aria-live="polite" className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface-secondary px-3 py-2">
            {(['lat', 'lng'] as const).map((axis) => (
              <div key={axis}>
                <dt className="text-xs text-foreground-secondary">{axis === 'lat' ? 'Latitude' : 'Longitude'}</dt>
                <dd className="font-medium tabular-nums">{point ? point[axis].toFixed(6) : 'Not set'}</dd>
              </div>
            ))}
          </dl>
          {original ? (
            <div className="flex items-center gap-2 text-xs text-foreground-secondary">
              Now: <GeolocationBadge status={geolocationStatusOf(detection)} />
            </div>
          ) : null}
          {isSuggestion ? (
            <p className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-fg">
              Suggested location, not confirmed yet. Check it against the picture.
            </p>
          ) : null}
          {reference ? (
            <p className="text-xs text-foreground-secondary">
              The purple circle is where the {camera} was. Use it only as a guide.{' '}
              <button
                type="button"
                onClick={() => {
                  markMoved()
                  map.current?.setView([reference.point.lat, reference.point.lng], 17)
                }}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Show it
              </button>
            </p>
          ) : null}
          {respondersSent ? (
            <p className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-fg">
              Responders were already sent. Their map will change, but no new SMS is sent, so tell them too.
            </p>
          ) : null}
          {error ? <FormError id="pinpoint-error" message={error} /> : null}
        </div>
      </div>
    </Modal>
  )
}
