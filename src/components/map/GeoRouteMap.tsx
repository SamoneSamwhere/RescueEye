import { useEffect } from 'react'
import { MapContainer, CircleMarker, Polyline, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { cn } from '../../lib/cn'
import { BaseTileLayer } from './BaseTileLayer'
import type { GeoPoint } from '../../types/geo'

export interface GeoRouteMapProps {
  /** The responder's own position. Undefined when location sharing has nothing to report yet. */
  origin?: GeoPoint
  /** The incident being responded to. */
  destination: GeoPoint
  originLabel?: string
  destinationLabel?: string
  className?: string
}

const ORIGIN_COLOR = '#00ff9c'
const DESTINATION_COLOR = '#ff3b3b'

/**
 * Frames both ends of the route, or just the destination when there is no fix on the responder.
 * Only once, and again if the incident moves: refitting on every GPS fix would undo the
 * responder's own zooming and dragging within a second.
 */
function FitRoute({ origin, destination }: { origin?: GeoPoint; destination: GeoPoint }) {
  const map = useMap()

  useEffect(() => {
    if (!origin) {
      map.setView([destination.lat, destination.lng], 16)
      return
    }
    map.fitBounds(
      [
        [origin.lat, origin.lng],
        [destination.lat, destination.lng],
      ],
      // Close enough to tell the two apart once the responder is on site.
      { padding: [56, 56], maxZoom: 18 },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!origin, destination.lat, destination.lng])

  useEffect(() => {
    // The map's box changes with the buttons under it, which Leaflet does not notice by itself.
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])

  return null
}

/**
 * Point-to-point map for a single mission: where the responder is, where the
 * incident is, and the straight-line bearing between them on a real basemap.
 *
 * The connecting line is deliberately dashed — it is a direct bearing, not a
 * routed path down actual streets, and a solid line would read as turn-by-turn
 * guidance the platform does not provide.
 */
export function GeoRouteMap({
  origin,
  destination,
  originLabel = 'You',
  destinationLabel = 'Incident',
  className,
}: GeoRouteMapProps) {
  const routeLine: [number, number][] = origin
    ? [
        [origin.lat, origin.lng],
        [destination.lat, destination.lng],
      ]
    : []

  // The northern point is labelled above and the southern below, so the labels
  // never cover each other however close the two are.
  const above = { direction: 'top' as const, offset: [0, -6] as [number, number] }
  const below = { direction: 'bottom' as const, offset: [0, 6] as [number, number] }
  const labels =
    origin && origin.lat > destination.lat
      ? { origin: above, destination: below }
      : { origin: below, destination: above }

  return (
    <div className={cn('overflow-hidden rounded-md border border-border', className ?? 'h-56')}>
      <MapContainer
        center={[destination.lat, destination.lng]}
        zoom={15}
        className="h-full w-full"
        style={{ background: 'var(--color-surface-inverse)' }}
      >
        <BaseTileLayer />
        <FitRoute origin={origin} destination={destination} />

        {origin ? (
          // Drawn twice: a pale casing under a dark dashed line. A single
          // stroke in either colour disappears against half the basemap —
          // white vanishes over pale streets, dark over shadowed terrain —
          // and this is the one line on the map a responder must be able to
          // follow.
          <>
            <Polyline positions={routeLine} pathOptions={{ color: '#ffffff', weight: 6, opacity: 0.9 }} />
            <Polyline
              positions={routeLine}
              pathOptions={{ color: '#1f2937', weight: 2.5, opacity: 0.95, dashArray: '6 6' }}
            />
          </>
        ) : null}

        {origin ? (
          <CircleMarker
            center={[origin.lat, origin.lng]}
            radius={8}
            pathOptions={{ color: ORIGIN_COLOR, weight: 3, fillColor: ORIGIN_COLOR, fillOpacity: 0.75 }}
          >
            <Tooltip key={labels.origin.direction} {...labels.origin} permanent>
              {originLabel}
            </Tooltip>
          </CircleMarker>
        ) : null}

        <CircleMarker
          center={[destination.lat, destination.lng]}
          radius={10}
          pathOptions={{
            color: DESTINATION_COLOR,
            weight: 3,
            fillColor: DESTINATION_COLOR,
            fillOpacity: 0.75,
          }}
        >
          <Tooltip key={labels.destination.direction} {...labels.destination} permanent>
            {destinationLabel}
          </Tooltip>
        </CircleMarker>
      </MapContainer>
    </div>
  )
}
