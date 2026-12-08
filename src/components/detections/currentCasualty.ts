import { CASUALTY_REVIEW_CONFIDENCE } from '../../features/media/useLiveDetections'
import { now } from '../../lib/now'
import type { Detection } from '../../types/detection'

/** Detector confidence at which a pending casualty interrupts the operator: the same bar as entering review. */
export const CASUALTY_POPUP_CONFIDENCE = CASUALTY_REVIEW_CONFIDENCE

/**
 * Only a casualty seen this recently pops up; an older one waits in Detection
 * Review. The server's queue uses the same 10 minutes (RECENT_S in
 * api/services/detection/detection_persist.py).
 */
export const CASUALTY_POPUP_RECENT_MS = 10 * 60_000

function isRecent(detection: Detection): boolean {
  const seen = Date.parse(detection.detectedAt)
  // Demo records are stamped with the demo clock (lib/now.ts), real ones with the real one.
  return [Date.now(), now().getTime()].some((clock) => Math.abs(clock - seen) <= CASUALTY_POPUP_RECENT_MS)
}

/**
 * The casualty the pop-up should show: the one found last. Ordered by when each
 * was first found, not last seen, or two casualties in view at once would keep
 * swapping places as their records refresh.
 */
export function currentCasualty(detections: Detection[], dismissed: ReadonlySet<string>): Detection | null {
  const found = (d: Detection) => Date.parse(d.firstDetectedAt ?? d.detectedAt)
  return (
    detections
      .filter(
        (d) =>
          d.category === 'CASUALTY' &&
          d.validationStatus === 'PENDING' &&
          d.confidence >= CASUALTY_POPUP_CONFIDENCE &&
          !dismissed.has(d.id) &&
          isRecent(d),
      )
      .sort((a, b) => found(b) - found(a))[0] ?? null
  )
}
