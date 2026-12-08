import type { Feed, FeedSession } from './useFeeds'
import type { Drone } from '../../types/drone'

type DroneRef = Pick<Drone, 'id' | 'name'>

/**
 * The drone's open live feed, if it has one. A drone streaming to its own
 * address is known by the id that ends it ("live/alpha-7" is drone 7); a feed
 * opened from a stream URL carries only the drone's name.
 */
export function liveFeedOf(drone: DroneRef, feeds: Feed[]): Feed | undefined {
  return feeds.find(
    (feed) =>
      feed.kind === 'live' &&
      (feed.ingestPath ? feed.ingestPath.endsWith(`-${drone.id}`) : feed.label === drone.name),
  )
}

/** When the drone's latest live feed started, from the feed history (newest first). */
export function lastStreamedAt(drone: DroneRef, sessions: FeedSession[]): string | undefined {
  return sessions.find(
    (s) => s.kind === 'live' && (s.droneId ? s.droneId === drone.id : s.label === drone.name),
  )?.startedAt
}
