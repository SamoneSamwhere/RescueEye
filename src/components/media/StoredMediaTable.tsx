import { Fragment, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Archive, MonitorPlay, Play, RefreshCw, ServerCrash, SearchX, Trash2, X } from 'lucide-react'
import {
  Panel,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Button,
  EmptyState,
  LoadingState,
  Pagination,
} from '../ui'
import { usePagination } from '../../hooks/usePagination'
import { formatDateTime } from '../../lib/formatDateTime'
import { mediaThumbnailUrl, mediaFileUrl } from '../../features/media'
import { VIDEO_GEO_METHOD_LABEL } from '../../types/media'
import type { StoredMedia } from '../../types/media'

export interface StoredMediaTableProps {
  items: StoredMedia[]
  loading: boolean
  error: string | null
  droneNameById: (droneId: string | null) => string | undefined
  onMonitor: (media: StoredMedia) => void
  monitoringId: string | null
  /** Asks to remove a clip; the page confirms before anything is deleted. */
  onRemove: (media: StoredMedia) => void
  onRetry: () => void
  /** Rendered in the panel header — the page supplies its own Upload Video action. */
  actions?: ReactNode
  /** Filter controls rendered above the table. Hidden when nothing is stored. */
  filterBar?: ReactNode
  /** True when filters are hiding everything — a different empty state to "nothing stored". */
  filteredToNothing?: boolean
  onClearFilters?: () => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatDuration(seconds: number): string {
  const s = Math.floor(seconds)
  const pad = (n: number) => String(n).padStart(2, '0')
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)]
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

/**
 * Stored footage held by the API, as opposed to MediaHistoryTable which lists
 * the mock in-app media assets. Every row here is a real file on disk that can
 * be played back and captured from.
 */
export function StoredMediaTable({
  items,
  loading,
  error,
  droneNameById,
  onMonitor,
  monitoringId,
  onRemove,
  onRetry,
  actions,
  filterBar,
  filteredToNothing,
  onClearFilters,
}: StoredMediaTableProps) {
  // Which row is expanded for inline playback. One at a time: two videos
  // decoding at once on a laptop already running detection is a real cost,
  // and nobody watches two clips simultaneously.
  const [playingId, setPlayingId] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const { pageItems, pagination } = usePagination(items)

  function play(id: string | null) {
    // A detached <video> can keep its download open, and on Windows the server
    // cannot delete a file it is still sending. Dropping the source ends it.
    const video = videoRef.current
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    setPlayingId(id)
  }

  return (
    <Panel title="Media Storage" actions={actions}>
      {loading ? (
        <LoadingState label="Loading stored media…" />
      ) : error ? (
        <EmptyState
          icon={ServerCrash}
          title="Could not load stored media"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw className="size-3.5" />
              Retry
            </Button>
          }
        />
      ) : filteredToNothing ? (
        <>
          {filterBar}
          <EmptyState
            icon={SearchX}
            title="No clips match these filters"
            description="Widen the date range, or clear the filters to see everything stored."
            action={
              onClearFilters ? (
                <Button variant="outline" size="sm" onClick={onClearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Archive}
          title="No media stored yet"
          description="Upload recorded drone footage to keep it here for later review."
        />
      ) : (
        <>
        {filterBar}
        <Table footer={<Pagination {...pagination} />}>
          <TableHeader>
            <TableRow>
              <TableHead className="px-4">Clip</TableHead>
              <TableHead className="hidden px-4 md:table-cell">Location</TableHead>
              <TableHead className="hidden px-4 md:table-cell">Added</TableHead>
              <TableHead className="px-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.map((item) => {
              const isPlaying = playingId === item.id
              const droneName = droneNameById(item.drone_id)
              return (
              <Fragment key={item.id}>
              <TableRow>
                {/* max-w-0 with w-full: this column takes what the others leave, and a long name is cut, not wrapped. */}
                <TableCell className="w-full max-w-0 py-3 pl-3 pr-0 sm:px-4">
                  <div className="flex items-center gap-3 sm:gap-4">
                    <button
                      type="button"
                      onClick={() => play(isPlaying ? null : item.id)}
                      aria-expanded={isPlaying}
                      aria-label={isPlaying ? `Close ${item.original_name}` : `Play ${item.original_name}`}
                      title={isPlaying ? 'Close player' : 'Play'}
                      className="group relative aspect-video w-20 shrink-0 cursor-pointer overflow-hidden rounded-md bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:w-28"
                    >
                      <img
                        src={mediaThumbnailUrl(item.id)}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                        // A clip whose poster frame can't be generated still has
                        // a usable row; drop the broken-image icon instead.
                        onError={(e) => {
                          e.currentTarget.style.visibility = 'hidden'
                        }}
                      />
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="flex size-7 items-center justify-center rounded-full bg-black/60 text-white transition-colors group-hover:bg-black/85">
                          {isPlaying ? <X className="size-3.5" /> : <Play className="size-3.5 fill-current" />}
                        </span>
                      </span>
                      {item.duration_sec ? (
                        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[11px] leading-4 tabular-nums text-white">
                          {formatDuration(item.duration_sec)}
                        </span>
                      ) : null}
                    </button>
                    <div className="min-w-0">
                      <p className="line-clamp-2 break-all text-sm font-medium text-foreground md:line-clamp-1" title={item.original_name}>
                        {item.original_name}
                      </p>
                      <p className="mt-1 truncate text-xs text-foreground-secondary">
                        {droneName ? `${droneName} · ` : ''}
                        {formatBytes(item.size_bytes)}
                      </p>
                      <p className="mt-1 text-xs text-foreground-secondary md:hidden">
                        {formatDateTime(item.uploaded_at)}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                  <FilmedAt media={item} />
                </TableCell>
                <TableCell className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                  {formatDateTime(item.uploaded_at)}
                  {item.uploaded_by_name ? (
                    <span className="mt-1 block max-w-40 truncate text-xs text-foreground-secondary" title={item.uploaded_by_name}>
                      {item.uploaded_by_name}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="px-2 py-3 sm:px-4">
                  <div className="flex items-center justify-end gap-1 sm:gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={monitoringId === item.id}
                      onClick={() => onMonitor(item)}
                      aria-label={monitoringId === item.id ? 'Opening monitor' : `Monitor ${item.original_name}`}
                      title="Play it with AI detection"
                    >
                      <MonitorPlay className="size-3.5" />
                      <span className="hidden sm:inline">{monitoringId === item.id ? 'Opening…' : 'Monitor'}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${item.original_name}`}
                      title="Remove"
                      className="hover:!bg-danger-subtle hover:!text-danger-fg"
                      onClick={() => {
                        if (isPlaying) play(null)
                        onRemove(item)
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>

              {isPlaying ? (
                <TableRow>
                  {/* Spans the whole row so the player gets the table's full width
                      rather than being squeezed into the thumbnail column. */}
                  <TableCell colSpan={4} className="bg-surface-secondary p-4">
                    <video
                      ref={videoRef}
                      src={mediaFileUrl(item.id)}
                      controls
                      autoPlay
                      preload="metadata"
                      className="mx-auto max-h-[24rem] w-full max-w-3xl rounded-md border border-border bg-black"
                    />
                  </TableCell>
                </TableRow>
              ) : null}
              </Fragment>
              )
            })}
          </TableBody>
        </Table>
        </>
      )}
    </Panel>
  )
}

/** Where the clip was filmed, and how that is known. Links to the spot on a map. */
function FilmedAt({ media }: { media: StoredMedia }) {
  const geo = media.geo
  if (!geo) return <span className="text-foreground-muted">Unknown</span>
  return (
    <>
      <a
        href={`https://www.openstreetmap.org/?mlat=${geo.lat}&mlon=${geo.lng}#map=18/${geo.lat}/${geo.lng}`}
        target="_blank"
        rel="noreferrer"
        className="tabular-nums text-accent hover:underline"
      >
        {geo.lat.toFixed(5)}, {geo.lng.toFixed(5)}
      </a>
      <span className="mt-1 block text-xs text-foreground-secondary" title={VIDEO_GEO_METHOD_LABEL[geo.method]}>
        {geo.source === 'simulated' ? 'Simulated' : geo.method === 'iso6709' ? 'Camera GPS' : 'Drone GPS'}
      </span>
    </>
  )
}
