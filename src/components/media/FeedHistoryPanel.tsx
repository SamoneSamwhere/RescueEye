import { History, PlayCircle } from 'lucide-react'
import { Badge, EmptyState, Pagination, Panel, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui'
import { usePagination } from '../../hooks/usePagination'
import { formatDateTime } from '../../lib/formatDateTime'
import { useFeedHistory } from '../../features/media/useFeeds'
import type { FeedSession } from '../../features/media/useFeeds'
import { mediaFileUrl } from '../../features/media/useMediaLibrary'

function duration(seconds: number | null): string {
  if (seconds == null) return '—'
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = s % 60
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${rest}s` : `${rest}s`
}

const RECORDING_TEXT: Record<NonNullable<FeedSession['recording']>, string> = {
  recording: 'Recording…',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved',
  removed: 'Removed',
}

/**
 * Every feed the agency has opened — drone live streams, uploaded clips and
 * stream URLs — with when it ran and, for a drone's stream, its recording.
 */
export function FeedHistoryPanel() {
  const history = useFeedHistory()
  const sessions = history.data?.sessions ?? []
  const { pageItems, pagination } = usePagination(sessions)

  return (
    <Panel title="Feed History">
      {history.isLoading ? (
        <p className="text-sm text-foreground-secondary">Loading feed history…</p>
      ) : history.error instanceof Error ? (
        <p className="text-sm text-danger-fg">{history.error.message}</p>
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={History}
          title="No feeds yet"
          description="Each drone stream or video you open is listed here, with its recording once the stream ends."
        />
      ) : (
        <Table footer={<Pagination {...pagination} />}>
          <TableHeader>
            <TableRow>
              <TableHead className="px-4">Feed</TableHead>
              <TableHead className="hidden px-4 sm:table-cell">Started</TableHead>
              <TableHead className="hidden px-4 sm:table-cell">Duration</TableHead>
              <TableHead className="px-4">Recording</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="w-full max-w-0 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-foreground" title={s.label}>
                      {s.label}
                    </span>
                    {s.live ? <Badge tone="success">Live now</Badge> : null}
                  </div>
                  <p className="mt-1 truncate text-xs text-foreground-secondary">{s.source}</p>
                  <p className="mt-1 truncate text-xs text-foreground-secondary sm:hidden">
                    {formatDateTime(s.startedAt)} · {duration(s.durationS)}
                  </p>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap px-4 py-3 sm:table-cell">{formatDateTime(s.startedAt)}</TableCell>
                <TableCell className="hidden whitespace-nowrap px-4 py-3 tabular-nums sm:table-cell">
                  {duration(s.durationS)}
                </TableCell>
                <TableCell className="whitespace-nowrap px-4 py-3">
                  {s.recording === 'saved' && s.mediaId ? (
                    <a
                      href={mediaFileUrl(s.mediaId)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline"
                    >
                      <PlayCircle className="size-4" />
                      Play
                    </a>
                  ) : s.recording ? (
                    <span className="text-foreground-secondary">{RECORDING_TEXT[s.recording]}</span>
                  ) : (
                    <span className="text-foreground-muted">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  )
}
