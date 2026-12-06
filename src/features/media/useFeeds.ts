/**
 * React Query hooks over the API's /stream feed registry, plus the browser-side
 * detection loop that drives Live Monitoring.
 *
 * Detection runs in the browser by design (see the module docstring in
 * api/routers/stream.py): each panel pulls the feed's current frame and posts
 * it to /detect, so adding a panel costs nothing extra server-side.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, apiUrl, ApiError } from '../../lib/apiClient'
import { withToken } from '../../lib/sessionToken'
import type { StoredMedia } from '../../types/media'
import type { SceneDamage } from '../../types/detection'

const FEEDS_KEY = 'feeds'

export interface Feed {
  id: string
  label: string
  kind: 'upload' | 'live' | 'synthetic'
  source: string
  active: boolean
  producer: string
  hasFrame: boolean
  /** Set when an ingested drone opened this feed, e.g. "live/alpha" (api/services/drone_ingest.py). */
  ingestPath?: string | null
  /** Which drone this feed shows, for looking up its position; null for recordings. */
  droneId?: string | null
  /**
   * Which way the camera points. The casualty gate judges posture differently
   * for each, and DJI Fly does not send the gimbal angle, so the operator says.
   */
  cameraView?: CameraView
  /** Who chose cameraView: by hand, by default, or automatically from the horizon in view. */
  cameraViewSource?: 'default' | 'operator' | 'auto'
  /** 'angled' when the picture shows the horizon but the feed was set to straight down by hand. */
  cameraViewHint?: CameraView | null
}

export type CameraView = 'down' | 'angled'

interface FeedListResponse {
  feeds: Feed[]
  max: number
  count: number
  suggestedDetectIntervalMs: number
}

export interface DetectionBox {
  /**
   * Pixel box in the coordinate space of the frame that was posted — the
   * snapshot, not the displayed panel, so it must be scaled before drawing.
   */
  bbox: { x: number; y: number; w: number; h: number }
  /** 'casualty' (matches DetectionClass.CASUALTY) or a damage class. */
  class: string
  confidence: number
  /** Present once the SORT tracker has a stable id for this subject. */
  track_id?: number
}

/** Whole-frame damage label from the classifier (api/routers/classify.py). */
export interface SceneLabel extends SceneDamage {
  suggested_action: string
}

interface DetectResponse {
  detections: DetectionBox[]
  /** People judged not casualties (walking, standing): drawn green, never stored. */
  people?: DetectionBox[]
  /** Fire/smoke boxes, same pixel space as `detections`. Never tracked. */
  hazards?: DetectionBox[]
  scene?: SceneLabel | null
  inference_time_ms: number
  model_version: string
  brightness: number
  mode: string
  frame_id: string
  /** Size of the frame the API analysed — boxes are in this space. */
  frameWidth?: number
  frameHeight?: number
}

export function useFeeds(pollMs = 4000) {
  return useQuery({
    queryKey: [FEEDS_KEY],
    queryFn: () => api.get<FeedListResponse>('/stream/feeds'),
    refetchInterval: pollMs,
  })
}

/** Opens a stored clip as a feed so it plays on Live Monitoring. */
export function useMonitorMedia() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (mediaId: string) =>
      api.post<{ feed: Feed; mediaId: string; reused: boolean }>(`/media/${mediaId}/monitor`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [FEEDS_KEY] })
    },
  })
}

export interface PublishTarget {
  /**
   * "server": the always-on ingest (api/services/drone_ingest.py) is running —
   * each drone has its own address and its feed opens by itself when it goes
   * live. "listener": the fallback, one FFmpeg listener armed per connection.
   */
  mode: 'server' | 'listener'
  /** Listener mode only: the wildcard bind to register as the feed source. */
  listenSource: string | null
  /** Routable addresses the pilot puts into the drone app. */
  publishUrls: string[]
  addresses: string[]
  port: number
  streamKey: string
  /** Server mode: whether this drone is streaming right now. */
  live?: boolean
}

/**
 * Where a drone app should push its stream. In server mode `droneId` (a
 * registered drone) picks the drone's own address, and the query polls so the screen can say the
 * moment that drone goes live.
 */
export function usePublishTarget(enabled = true, droneId = '') {
  return useQuery({
    queryKey: ['publish-target', droneId],
    queryFn: () =>
      api.get<PublishTarget>(`/stream/publish-target${droneId ? `?drone_id=${encodeURIComponent(droneId)}` : ''}`),
    // Server mode hands out an address only for a registered drone, so wait until one is chosen.
    enabled: enabled && droneId !== '',
    staleTime: 60_000,
    refetchInterval: (query) => (query.state.data?.mode === 'server' ? 1500 : false),
  })
}

/** Connects a live source: an RTSP/RTMP/HTTP URL, or a wildcard bind to receive a push. */
export function useAddFeed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { source: string; label?: string; droneId: string }) =>
      api.post<Feed>('/stream/feeds', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [FEEDS_KEY] })
    },
  })
}

export function useCloseFeed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (feedId: string) => api.delete<{ ok: boolean }>(`/stream/feeds/${feedId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [FEEDS_KEY] })
    },
  })
}

/** Tells the casualty gate which way this feed's camera points. */
export function useSetCameraView() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { feedId: string; cameraView: CameraView }) =>
      api.patch<Feed>(`/stream/feeds/${input.feedId}`, { cameraView: input.cameraView }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [FEEDS_KEY] })
    },
  })
}

export const feedMjpegUrl = (feedId: string) => withToken(apiUrl(`/stream/feeds/${feedId}/mjpeg`))
/** The feed as H.264 over a WebSocket (see feedVideoPlayer.ts). */
export const feedVideoUrl = (feedId: string) =>
  withToken(apiUrl(`/stream/feeds/${feedId}/video`)).replace(/^http/, 'ws')
export const feedSnapshotUrl = (feedId: string) => withToken(apiUrl(`/stream/feeds/${feedId}/snapshot`))

/** Adds a stored clip to the library list without a refetch round-trip. */
export const mediaLabel = (media: StoredMedia) => media.original_name

export interface DetectionState {
  boxes: DetectionBox[]
  people: DetectionBox[]
  hazards: DetectionBox[]
  scene: SceneLabel | null
  /** Natural size of the frame the boxes were measured against. */
  frameWidth: number
  frameHeight: number
  inferenceMs: number | null
  modelVersion: string | null
  error: string | null
  running: boolean
}

const EMPTY: DetectionState = {
  boxes: [],
  people: [],
  hazards: [],
  scene: null,
  frameWidth: 0,
  frameHeight: 0,
  inferenceMs: null,
  modelVersion: null,
  error: null,
  running: false,
}

/**
 * Polls one feed's current frame and runs detection on it.
 *
 * Cycles are strictly sequential — the next frame is only fetched once the
 * previous /detect has returned. Inference on a 1280px frame takes longer than
 * any sensible interval, so a fixed timer would queue requests faster than the
 * model clears them and the overlay would drift further behind the video.
 */
export function useFeedDetection(feedId: string | null, enabled: boolean, intervalMs = 1500) {
  const [state, setState] = useState<DetectionState>(EMPTY)
  const cancelled = useRef(false)

  useEffect(() => {
    if (!feedId || !enabled) return
    cancelled.current = false

    let timer: number | undefined
    // The server-side pass already shown; the next request waits for a newer one.
    let lastPass: number | null = null

    async function cycle() {
      if (cancelled.current || !feedId) return
      let failed = false
      try {
        // Detection runs server-side against the feed's own frame: no image
        // crosses the wire in either direction, and the model sees the feed's
        // native frame rather than the downscaled browser preview.
        const result = await api.post<DetectResponse & { passSeq?: number }>(
          `/stream/feeds/${feedId}/detect${lastPass !== null ? `?after=${lastPass}` : ''}`,
        )
        if (typeof result.passSeq === 'number') lastPass = result.passSeq

        if (cancelled.current) return
        setState({
          boxes: result.detections ?? [],
          people: result.people ?? [],
          hazards: result.hazards ?? [],
          scene: result.scene ?? null,
          frameWidth: result.frameWidth ?? 0,
          frameHeight: result.frameHeight ?? 0,
          inferenceMs: result.inference_time_ms ?? null,
          modelVersion: result.model_version ?? null,
          error: null,
          running: true,
        })
      } catch (err) {
        failed = true
        if (cancelled.current) return
        // 503 just means the producer has not emitted a frame yet — that is a
        // normal startup state, not something to surface as an error.
        const starting = err instanceof ApiError && err.status === 503
        if (!starting) {
          setState((s) => ({
            ...s,
            error: err instanceof Error ? err.message : 'Detection failed.',
            running: true,
          }))
        }
      }
      // With server-side detection the server answers when the next pass lands,
      // so ask again straight away: a timer here only added delay to every box.
      if (!cancelled.current) timer = window.setTimeout(cycle, lastPass !== null && !failed ? 0 : intervalMs)
    }

    void cycle()
    return () => {
      cancelled.current = true
      if (timer) window.clearTimeout(timer)
    }
  }, [feedId, enabled, intervalMs])

  const reset = useCallback(() => setState(EMPTY), [])
  // Derived rather than cleared in the effect: while the loop is off there is
  // nothing to report, and resetting via setState inside the effect would cost
  // an extra render every time detection is toggled.
  return { ...(enabled && feedId ? state : EMPTY), reset }
}
