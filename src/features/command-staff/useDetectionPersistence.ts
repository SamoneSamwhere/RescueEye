import { useCallback, useEffect, useRef } from 'react'
import { api } from '../../lib/apiClient'
import type { Detection } from '../../types/detection'
import type { GeoPoint } from '../../types/geo'
import type { MediaAsset } from '../../types/media'

interface SavedDetection {
  detection: Detection
  mediaAsset: MediaAsset | null
}

/** A live detection is refreshed on every repeat sighting; one save per quiet spell is enough. */
const SAVE_DELAY_MS = 1500

/**
 * Saves a real agency's detections through the API (PUT /review/detections),
 * so the review queue survives a refresh and is shared by every Command Staff
 * screen in the agency. Off for demo accounts, whose detections stay in memory.
 *
 * Saves are debounced per detection and keep only the latest state; a failed
 * save is logged and retried with the next change rather than interrupting
 * the reviewer.
 */
export function useDetectionPersistence(enabled: boolean) {
  const pending = useRef(new Map<string, { detection: Detection; mediaAsset: MediaAsset | null }>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const flush = useCallback(async (id: string) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    const entry = pending.current.get(id)
    if (!entry) return
    pending.current.delete(id)
    // Never the picture's URL: it carries this user's session token. It is rebuilt from apiDetectionId on load.
    const detection = { ...entry.detection, snapshotUrl: undefined }
    try {
      await api.put(`/review/detections/${encodeURIComponent(id)}`, { ...entry, detection })
    } catch (err) {
      console.warn(`Could not save detection ${id}`, err)
    }
  }, [])

  const save = useCallback(
    (detection: Detection, mediaAsset: MediaAsset | null, immediately = false) => {
      if (!enabled) return
      pending.current.set(detection.id, { detection, mediaAsset })
      clearTimeout(timers.current.get(detection.id))
      if (immediately) void flush(detection.id)
      else timers.current.set(detection.id, setTimeout(() => void flush(detection.id), SAVE_DELAY_MS))
    },
    [enabled, flush],
  )

  // Leaving the screen: send whatever is still waiting instead of dropping it.
  useEffect(() => {
    const waiting = timers.current
    return () => {
      for (const id of [...waiting.keys()]) void flush(id)
    }
  }, [flush])

  return { save, flush }
}

/** Saves where Command Staff say a detection is, and returns the location as saved. */
export async function saveDetectionLocation(id: string, { lat, lng }: GeoPoint): Promise<Partial<Detection>> {
  const path = `/review/detections/${encodeURIComponent(id)}/location`
  const result = await api.put<{ saved: boolean; position?: Partial<Detection> }>(path, { lat, lng })
  if (!result.position) throw new Error('The location was not saved.')
  return result.position
}

/** The agency's saved detections, with the media asset each was seen in. */
export function fetchSavedDetections(): Promise<SavedDetection[]> {
  return api.get<{ detections: SavedDetection[] }>('/review/detections').then((res) => res.detections)
}
