import type { Detection } from '../../types/detection'

/** Detection enriched with a display-ready media source label. */
export interface EnrichedDetection extends Detection {
  sourceLabel: string
  /** Verified, but no responder has accepted yet, so it is still in the queue. */
  awaitingResponder?: boolean
}
