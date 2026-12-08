import L from 'leaflet'
import { MARKER_COLOR } from './markerStyle'
import type { DetectionCategory, GeolocationStatus } from '../../types/detection'
import type { DetectionMapMarker, IncidentMapMarker } from './types'

// Lucide's "user" and "triangle-alert", as markup: Leaflet icons are HTML, not React.
const GLYPH: Record<DetectionCategory, string> = {
  CASUALTY: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  DAMAGE:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
}

interface MarkerLook {
  kind: 'INCIDENT' | 'DETECTION'
  category: DetectionCategory
  status?: GeolocationStatus
  size: number
  selected?: boolean
  /** Read out by screen readers. Leaflet's own alt only works on image icons. */
  label?: string
}

/**
 * A casualty is a circle with a person, damage a square with a warning sign;
 * the colour still says incident or detection. A dark dashed edge means the
 * position was worked out automatically, not pinpointed by Command Staff.
 */
export function markerHtml({ kind, category, status, size, selected, label }: MarkerLook): string {
  const style = [
    'box-sizing:border-box;display:flex;align-items:center;justify-content:center',
    `width:${size}px;height:${size}px`,
    `border-radius:${category === 'CASUALTY' ? '9999px' : '5px'}`,
    `background:${MARKER_COLOR[kind]}`,
    `border:2px ${status === 'AUTO_LOCATED' ? 'dashed #111827' : 'solid #ffffff'}`,
    `box-shadow:0 0 0 ${selected ? 4 : 1}px ${selected ? '#2563eb' : 'rgba(0,0,0,.55)'}`,
  ].join(';')
  const glyph = Math.round(size * 0.58)
  const name = label ? ` role="img" aria-label="${label}"` : ''
  return `<span${name} style="${style}"><svg width="${glyph}" height="${glyph}" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPH[category]}</svg></span>`
}

export function markerIcon(
  marker: IncidentMapMarker | DetectionMapMarker,
  selected: boolean,
  /** Put in the markup as it is: only ever our own labels, never text someone typed. */
  label: string,
): L.DivIcon {
  const size = (marker.kind === 'INCIDENT' ? 26 : 24) + (selected ? 6 : 0)
  return L.divIcon({
    className: '',
    html: markerHtml({
      kind: marker.kind,
      category: marker.kind === 'INCIDENT' ? marker.detectionCategory : marker.category,
      status: marker.detection?.geolocationStatus,
      size,
      selected,
      label,
    }),
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}
