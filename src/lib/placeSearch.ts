import { isValidPoint } from './detectionLocation'
import type { GeoPoint } from '../types/geo'

export interface PlaceResult {
  id: string
  name: string
  location: GeoPoint
}

/** Coordinates typed or pasted as "10.3157, 123.8854". Null when the text is not two numbers. */
export function parseCoordinates(text: string): GeoPoint | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text)
  return match ? { lat: Number(match[1]), lng: Number(match[2]) } : null
}

/**
 * Places in the Philippines by name, nearest the area in view first. Uses
 * OpenStreetMap's Nominatim, like the address forms (lib/psgc.ts). Its usage
 * policy forbids searching on every keystroke: call this when a search is submitted.
 */
export async function searchPlaces(
  query: string,
  view: { west: number; north: number; east: number; south: number },
  signal?: AbortSignal,
): Promise<PlaceResult[]> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    countrycodes: 'ph',
    limit: '5',
    viewbox: [view.west, view.north, view.east, view.south].join(','),
    q: query,
  })
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`Place search failed (HTTP ${response.status}).`)
  const rows = (await response.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>
  return rows.map((row) => ({
    id: String(row.place_id),
    name: row.display_name,
    location: { lat: Number(row.lat), lng: Number(row.lon) },
  })).filter((place) => isValidPoint(place.location))
}
