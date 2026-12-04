import { useEffect, useRef, useState } from 'react'
import { Building2, Camera, Film, Flame, RefreshCw, Scan, ShieldCheck, Waves, X, Zap } from 'lucide-react'
import { Panel, Button, Badge } from '../ui'
import { cn } from '../../lib/cn'
import { SCENE_DAMAGE_LABEL } from '../../lib/labels'
import { feedMjpegUrl, feedVideoUrl, useFeedDetection, useSetCameraView } from '../../features/media/useFeeds'
import { canPlayFeedVideo, playFeedVideo } from '../../features/media/feedVideoPlayer'
import { useDronePositions } from '../../features/media/useDronePositions'
import type { CameraView, DetectionBox, Feed, SceneLabel } from '../../features/media/useFeeds'

export interface LiveFeedPanelProps {
  feed: Feed
  detectEnabled: boolean
  onClose: (feedId: string) => void
  onSaveToHistory?: (feed: Feed) => void
  intervalMs?: number
}

/** A looping feed drops its connection between passes; don't give up on the first blip. */
const MAX_STREAM_RETRIES = 5
const STREAM_RETRY_MS = 1200

const BOX_COLORS: Record<string, string> = {
  casualty: '#ff3b3b',
  // A person the casualty gate did not promote: walking, standing, moving.
  // Green, so the operator sees the system noticed them and judged them fine.
  person: '#22c55e',
  fire_damage: '#ff7700',
  flood_damage: '#00d4ff',
  structural_damage: '#f97316',
  fire: '#ff7700',
  smoke: '#cbd5e1',
}

const SCENE_ICON: Record<SceneLabel['label'], typeof Flame> = {
  fire_damage: Flame,
  flood_damage: Waves,
  structural_damage: Building2,
  no_damage: ShieldCheck,
}

const SCENE_TONE: Record<SceneLabel['severity'], string> = {
  CRITICAL: 'bg-danger text-foreground-inverse',
  MODERATE: 'bg-warning text-black',
  MINOR: 'bg-black/65 text-white',
  CLEAR: 'bg-black/65 text-white',
}

/**
 * One monitoring panel: the feed's MJPEG stream with AI detections drawn over it.
 *
 * Boxes are absolutely-positioned in percentages rather than pixels, so they
 * stay aligned when the panel is resized. The API reports boxes against the
 * snapshot it analysed, which is a different size from the rendered <img>, so
 * every coordinate is normalised by the frame dimensions first.
 */
export function LiveFeedPanel({
  feed,
  detectEnabled,
  onClose,
  onSaveToHistory,
  intervalMs = 350,
}: LiveFeedPanelProps) {
  const detection = useFeedDetection(feed.id, detectEnabled, intervalMs)
  const [attempt, setAttempt] = useState(0)
  const [streamFailed, setStreamFailed] = useState(false)
  /**
   * How the picture arrives: H.264 video when the browser can decode it
   * (30 fps at a quarter of the bandwidth), otherwise the MJPEG stream.
   * 'checking' while the browser is asked.
   */
  const [transport, setTransport] = useState<'checking' | 'video' | 'mjpeg'>('checking')
  const imgRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tearingDown = useRef(false)
  const retryTimer = useRef<number | undefined>(undefined)

  // feedMjpegUrl may already carry ?token=, so the retry counter is appended, not started.
  const base = feedMjpegUrl(feed.id)
  const streamSrc = `${base}${base.includes('?') ? '&' : '?'}a=${attempt}`

  useEffect(() => {
    let cancelled = false
    canPlayFeedVideo().then((ok) => {
      if (!cancelled) setTransport(ok ? 'video' : 'mjpeg')
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (transport !== 'video' || !canvas) return
    return playFeedVideo(feedVideoUrl(feed.id), canvas, {
      onStop: (played) => {
        // Never showed a frame: this browser or network can't carry the video
        // (decoder refused it, a proxy blocked the socket). MJPEG still works.
        if (!played) setTransport('mjpeg')
        else handleStreamError()
      },
    })
    // handleStreamError reads the current attempt; re-running on it would
    // reconnect for every retry tick rather than once per attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport, feed.id, attempt])

  /**
   * `src` is driven here rather than through JSX on purpose.
   *
   * An MJPEG response never completes, so the browser holds the connection
   * open for as long as the element has that src — clearing it is what
   * actually closes the socket and releases the FFmpeg reader. But clearing a
   * JSX-managed src desyncs React: on StrictMode's dev remount the prop is
   * unchanged, so React never restores it and the panel stays blank. Owning
   * the attribute in the effect keeps mount/cleanup/remount symmetrical.
   */
  useEffect(() => {
    const node = imgRef.current
    if (transport !== 'mjpeg' || !node) return
    tearingDown.current = false
    node.src = streamSrc
    return () => {
      tearingDown.current = true
      node.src = ''
    }
  }, [streamSrc, transport])

  useEffect(() => () => window.clearTimeout(retryTimer.current), [])

  /**
   * A stream error is usually transient — the feed restarts when its source
   * loops, which drops the connection. Retry a few times before declaring the
   * panel dead, and ignore the error our own teardown provokes.
   */
  function handleStreamError() {
    if (tearingDown.current) return
    if (attempt < MAX_STREAM_RETRIES) {
      retryTimer.current = window.setTimeout(() => setAttempt((a) => a + 1), STREAM_RETRY_MS)
    } else {
      setStreamFailed(true)
    }
  }

  const { boxes, people, hazards, scene, frameWidth, frameHeight } = detection
  const casualtyCount = boxes.filter((b) => b.class === 'casualty').length
  const personCount = people.length + boxes.length - casualtyCount
  const canScale = frameWidth > 0 && frameHeight > 0
  const SceneIcon = (scene && SCENE_ICON[scene.label]) ?? Flame

  function renderBox(box: DetectionBox, key: string | number, dashed = false) {
    const color = BOX_COLORS[box.class] ?? '#ffffff'
    return (
      <div
        key={key}
        className="pointer-events-none absolute"
        style={{
          left: `${(box.bbox.x / frameWidth) * 100}%`,
          top: `${(box.bbox.y / frameHeight) * 100}%`,
          width: `${(box.bbox.w / frameWidth) * 100}%`,
          height: `${(box.bbox.h / frameHeight) * 100}%`,
          border: `2px ${dashed ? 'dashed' : 'solid'} ${color}`,
          boxShadow: `0 0 0 1px rgba(0,0,0,.45)`,
          // Detections arrive in discrete steps; easing between
          // them reads as tracking rather than teleporting. Keyed
          // on the SORT track id, so the same subject keeps the
          // same DOM node for the transition to animate.
          transition: 'left 200ms linear, top 200ms linear, width 200ms linear, height 200ms linear',
        }}
      >
        <span
          className="absolute -top-5 left-0 whitespace-nowrap px-1 text-[10px] font-semibold"
          style={{ background: color, color: '#0a0e1a' }}
        >
          {box.class.replace('_', ' ').toUpperCase()} {Math.round(box.confidence * 100)}%
          {box.track_id != null ? ` #${box.track_id}` : ''}
        </span>
      </div>
    )
  }

  return (
    <Panel title={feed.label}>
      <div className="flex flex-col gap-3">
        <div className="relative overflow-hidden rounded-md border border-border bg-surface-inverse">
          {streamFailed ? (
            <div className="flex h-56 flex-col items-center justify-center gap-3 text-center">
              <Scan className="size-8 text-foreground-muted" />
              <p className="text-sm text-foreground-inverse/80">Stream unavailable</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStreamFailed(false)
                  setAttempt((a) => a + 1)
                }}
              >
                <RefreshCw className="size-3.5" />
                Retry stream
              </Button>
            </div>
          ) : transport === 'video' ? (
            // 16x9 until the first frame sets the real size, so the panel
            // doesn't jump.
            <canvas
              ref={canvasRef}
              width={16}
              height={9}
              role="img"
              aria-label={`Live feed from ${feed.label}`}
              className="block w-full"
            />
          ) : transport === 'mjpeg' ? (
            <img
              ref={imgRef}
              alt={`Live feed from ${feed.label}`}
              onError={handleStreamError}
              className="block w-full"
            />
          ) : (
            <div className="aspect-video w-full" />
          )}

          {/* LIVE is a claim an operator acts on — "this is happening now" —
              so only a real live source makes it. A recording says so. */}
          {feed.kind === 'live' ? (
            <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-sm bg-danger px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-foreground-inverse">
              <span className="size-1.5 animate-pulse rounded-full bg-foreground-inverse" />
              Live
            </span>
          ) : (
            <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-sm bg-black/65 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">
              {feed.kind === 'upload' ? <Film className="size-3" /> : <Scan className="size-3" />}
              {feed.kind === 'upload' ? 'Recorded' : 'Simulated'}
            </span>
          )}

          {detectEnabled ? (
            <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-sm bg-black/65 px-2 py-0.5 text-xs font-medium text-white">
              <Zap className="size-3 text-accent" />
              {detection.error
                ? 'AI error'
                : detection.inferenceMs != null
                  ? `${casualtyCount} casualt${casualtyCount === 1 ? 'y' : 'ies'}${personCount ? ` · ${personCount} OK` : ''}${hazards.length ? ` · ${hazards.length} fire/smoke` : ''} · ${Math.round(detection.inferenceMs)}ms`
                  : 'Analysing…'}
            </span>
          ) : null}

          {/* Whole-frame damage label. "No damage" is left off the frame: a
              badge on every quiet frame is noise that trains people to stop
              reading it. */}
          {detectEnabled && scene && scene.label !== 'no_damage' ? (
            <span
              title={scene.suggested_action}
              className={cn(
                'absolute bottom-3 left-3 flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-semibold',
                SCENE_TONE[scene.severity],
              )}
            >
              <SceneIcon className="size-3" />
              {SCENE_DAMAGE_LABEL[scene.label]} · {scene.severity.toLowerCase()}
            </span>
          ) : null}

          {/* Detection overlay. Hazards first, then people who are fine, so a
              casualty box always sits on top. */}
          {canScale ? hazards.map((box, i) => renderBox(box, `hz-${i}`, box.class === 'smoke')) : null}
          {canScale
            ? people.map((box, i) => renderBox(box, box.track_id ?? `p-${box.bbox.x}-${box.bbox.y}-${i}`))
            : null}
          {canScale
            ? boxes.map((box, i) => renderBox(box, box.track_id ?? `${box.bbox.x}-${box.bbox.y}-${i}`))
            : null}
        </div>

        {detection.error ? <p className="text-xs text-danger">{detection.error}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="danger" size="md" onClick={() => onClose(feed.id)}>
            <X className="size-3.5" />
            Stop Feed
          </Button>
          {onSaveToHistory ? (
            <Button variant="outline" size="md" onClick={() => onSaveToHistory(feed)}>
              <Camera className="size-3.5" />
              Save to Media History
            </Button>
          ) : null}
          <Badge tone={feed.kind === 'upload' ? 'neutral' : 'info'}>
            {feed.kind === 'upload' ? 'Recorded' : feed.kind === 'live' ? 'Live source' : 'Synthetic'}
          </Badge>
          {feed.droneId ? <DroneLocationBadge droneId={feed.droneId} /> : null}
          <CameraViewToggle feed={feed} />
          {detection.modelVersion ? (
            <span className={cn('text-xs', detection.modelVersion === 'custom_v1' ? 'text-foreground-muted' : 'text-warning')}>
              model: {detection.modelVersion}
            </span>
          ) : null}
        </div>
      </div>
    </Panel>
  )
}


const CAMERA_VIEWS: { value: CameraView; label: string; hint: string }[] = [
  { value: 'down', label: 'Straight down', hint: 'Camera pointing at the ground below the drone' },
  { value: 'angled', label: 'Angled', hint: 'Camera tilted forward, looking across the scene' },
]

/**
 * Which way the camera points. The AI tells a body lying on the ground from a
 * person walking by the shape of the torso, and that shape means opposite
 * things looking straight down and looking across. DJI Fly does not send the
 * gimbal angle, so without this every feed is judged as straight down and
 * walkers in angled shots are flagged as casualties. Drone telemetry, when
 * present, overrides it server-side.
 */
function CameraViewToggle({ feed }: { feed: Feed }) {
  const setView = useSetCameraView()
  const current = setView.isPending ? setView.variables?.cameraView : (feed.cameraView ?? 'down')
  return (
    <div
      role="radiogroup"
      aria-label="Camera angle"
      title="Which way the drone camera points. The AI judges casualties differently for each."
      className="flex items-center gap-1 rounded-md border border-border p-0.5 text-xs"
    >
      <span className="px-1.5 text-foreground-muted">Camera</span>
      {CAMERA_VIEWS.map((v) => (
        <button
          key={v.value}
          type="button"
          role="radio"
          aria-checked={current === v.value}
          title={v.hint}
          disabled={setView.isPending}
          onClick={() => setView.mutate({ feedId: feed.id, cameraView: v.value })}
          className={cn(
            'rounded-sm px-2 py-1 font-medium transition-colors',
            current === v.value ? 'bg-accent text-foreground-inverse' : 'text-foreground hover:bg-surface-secondary',
          )}
        >
          {v.label}
        </button>
      ))}
      {setView.isError ? <span className="px-1 text-danger">Not saved</span> : null}
      {feed.cameraViewSource === 'auto' ? (
        <span className="px-1 text-foreground-muted" title="The horizon is in view, so the camera is tilted.">
          (set automatically)
        </span>
      ) : null}
      {feed.cameraViewHint === 'angled' && current === 'down' ? (
        <span className="px-1 font-medium text-warning-fg" role="status">
          The horizon is in view — this camera looks tilted. Switch to Angled?
        </span>
      ) : null}
    </div>
  )
}

/**
 * Where this feed's drone is believed to be, and how well. A casualty spotted
 * on a feed whose drone has no position cannot be placed on the map, so the
 * operator has to know that before relying on the review queue.
 */
function DroneLocationBadge({ droneId }: { droneId: string }) {
  const { data: drones } = useDronePositions()
  if (!drones) return null
  const location = drones.find((d) => d.droneId === droneId)?.location
  if (!location) {
    return (
      <Badge tone="warning" title="This drone reports no GPS. Connect a telemetry bridge, or have its pilot turn on 'I'm flying this drone' in the Field Responder app.">
        Drone location unknown
      </Badge>
    )
  }
  if (location.source === 'simulated') return <Badge tone="neutral">Simulated position</Badge>
  const metres = `±${Math.round(location.accuracyM)} m`
  return location.source === 'pilot' ? (
    <Badge tone="warning" title="Shown around the pilot's phone; the drone is somewhere inside that circle.">
      Near pilot {metres}
    </Badge>
  ) : (
    <Badge tone="success">Drone GPS {metres}</Badge>
  )
}
