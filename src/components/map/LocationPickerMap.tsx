import { useEffect, useMemo } from 'react'
import { Circle, CircleMarker, MapContainer, Marker, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { BaseTileLayer } from './BaseTileLayer'
import { MARKER_COLOR } from './markerStyle'
import { FALLBACK_AOI } from '../../lib/mapViewport'
import type { DevicePosition } from '../../lib/deviceLocation'
import type { GeoPoint } from '../../types/geo'

const ME_COLOR = '#2563eb'

const PIN = L.divIcon({
  className: '',
  html: '<svg role="img" aria-label="Selected location" width="36" height="36" viewBox="0 0 24 24" fill="#ff3b3b" stroke="#ffffff" stroke-width="1.5" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3" fill="#ffffff"/></svg>',
  iconSize: [36, 36],
  iconAnchor: [18, 33],
})

/** About 10 cm, and back within ±180° when the map was panned around the world. */
function toPoint(latLng: L.LatLng): GeoPoint {
  const { lat, lng } = latLng.wrap()
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
}

function Behaviour({ onPick, mapRef }: { onPick: (point: GeoPoint) => void; mapRef: (map: L.Map | null) => void }) {
  const map = useMap()
  useMapEvents({ click: (event) => onPick(toPoint(event.latlng)) })
  useEffect(() => {
    mapRef(map)
    map.getContainer().style.cursor = 'crosshair'
    // The window is still opening on the first paint; Leaflet only notices the browser resizing.
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => {
      observer.disconnect()
      mapRef(null)
    }
  }, [map, mapRef])
  return null
}

interface LocationPickerMapProps {
  value: GeoPoint | null
  onChange: (point: GeoPoint) => void
  /** Where to open. Nothing is placed there. */
  start?: { point: GeoPoint; zoom: number }
  /** Where the camera was: a guide to look around, never an answer. */
  reference?: { point: GeoPoint; label: string; accuracyM?: number | null }
  /** Where the person using the map is. Only shown, never the answer. */
  me?: DevicePosition | null
  /** For moving the map from outside, e.g. to a search result. Must keep its identity. */
  mapRef: (map: L.Map | null) => void
}

/** The Damage Map's basemap, for choosing one point: click to place the pin, drag it to adjust. */
export function LocationPickerMap({ value, onChange, start, reference, me, mapRef }: LocationPickerMapProps) {
  const handlers = useMemo(() => {
    const move = (event: L.LeafletEvent) => onChange(toPoint((event.target as L.Marker).getLatLng()))
    return { drag: move, dragend: move }
  }, [onChange])

  return (
    // isolate keeps Leaflet's high z-indexes in here.
    <div className="isolate h-full w-full overflow-hidden rounded-md border border-border-strong">
      <MapContainer
        {...(start ? { center: [start.point.lat, start.point.lng], zoom: start.zoom } : { bounds: FALLBACK_AOI })}
        minZoom={5}
        maxZoom={19}
        scrollWheelZoom
        className="h-full w-full"
        style={{ background: 'var(--color-surface-inverse)' }}
      >
        <BaseTileLayer />
        <Behaviour onPick={onChange} mapRef={mapRef} />
        {reference ? (
          <Circle
            center={[reference.point.lat, reference.point.lng]}
            radius={Math.max(reference.accuracyM ?? 0, 10)}
            bubblingMouseEvents
            pathOptions={{ color: MARKER_COLOR.DRONE, weight: 2, dashArray: '6 6', fillOpacity: 0.1 }}
          >
            <Tooltip direction="top">{reference.label}</Tooltip>
          </Circle>
        ) : null}
        {me ? (
          <>
            <Circle
              center={[me.point.lat, me.point.lng]}
              radius={me.accuracyM}
              interactive={false}
              pathOptions={{ color: ME_COLOR, weight: 1, fillOpacity: 0.08 }}
            />
            <CircleMarker
              center={[me.point.lat, me.point.lng]}
              radius={8}
              bubblingMouseEvents
              pathOptions={{ color: '#ffffff', weight: 3, fillColor: ME_COLOR, fillOpacity: 1 }}
            >
              <Tooltip direction="top">You are here</Tooltip>
            </CircleMarker>
          </>
        ) : null}
        {value ? (
          <Marker position={[value.lat, value.lng]} icon={PIN} draggable autoPan eventHandlers={handlers} />
        ) : null}
      </MapContainer>
    </div>
  )
}
