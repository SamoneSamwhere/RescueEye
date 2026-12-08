import { History, PlayCircle } from 'lucide-react'
import { Badge, EmptyState, Panel, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui'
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
  saving: 'Saving to library…',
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

  return (
    <Panel title={`Feed History (${sessions.length})`}>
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
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Feed</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Recording</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sessions.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="font-medium text-foreground">{s.label}</TableCell>
                <TableCell>{s.source}</TableCell>
                <TableCell>{formatDateTime(s.startedAt)}</TableCell>
                <TableCell className="tabular-nums">{duration(s.durationS)}</TableCell>
                <TableCell>
                  {s.live ? <Badge tone="success">Live now</Badge> : <Badge tone="neutral">Ended</Badge>}
                </TableCell>
                <TableCell>
                  {s.recording === 'saved' && s.mediaId ? (
                    <a
                      href={mediaFileUrl(s.mediaId)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                    >
                      <PlayCircle className="size-3.5" />
                      Play recording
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
