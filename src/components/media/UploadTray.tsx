import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, Loader2, X } from 'lucide-react'
import { Button } from '../ui'
import { isUnfinished, useMediaUploads } from '../../features/media/MediaUploadsProvider'
import type { UploadJob } from '../../features/media/MediaUploadsProvider'
import { ROUTES } from '../../routes/paths'
import { cn } from '../../lib/cn'

const ICON_BUTTON =
  'shrink-0 rounded-sm p-1 text-foreground-muted transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

/**
 * Background uploads, on every Command Staff page. Bottom left, beside the
 * sidebar: the bottom right belongs to the casualty pop-up, which an upload
 * must never cover (and which sits above this where a small screen has no room
 * for both).
 */
export function UploadTray() {
  const { jobs, clearFinished } = useMediaUploads()
  const [collapsed, setCollapsed] = useState(false)
  if (jobs.length === 0) return null

  const unfinished = jobs.filter(isUnfinished)
  const failed = jobs.filter((job) => job.status === 'failed').length
  const current = jobs.find((job) => job.status === 'uploading')
  const title =
    unfinished.length > 0
      ? `Uploading ${unfinished.length} video${unfinished.length === 1 ? '' : 's'}`
      : failed > 0
        ? `${failed} upload${failed === 1 ? '' : 's'} failed`
        : `${jobs.length} upload${jobs.length === 1 ? '' : 's'} complete`

  return (
    <section
      aria-label="Video uploads"
      className="fixed inset-x-4 bottom-4 z-40 overflow-hidden rounded-lg border border-border bg-surface shadow-modal motion-safe:animate-pop-in sm:right-auto sm:w-80 md:left-[17rem]"
    >
      <div className="flex items-center gap-1 px-3 py-2">
        <p role="status" className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          {title}
          {unfinished.length > 0 && failed > 0 ? <span className="text-danger-fg"> · {failed} failed</span> : null}
        </p>
        {collapsed && current ? (
          <span className="text-xs tabular-nums text-foreground-secondary">{current.progress}%</span>
        ) : null}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Show uploads' : 'Minimise uploads'}
          className={ICON_BUTTON}
        >
          {collapsed ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
        {unfinished.length === 0 ? (
          <button type="button" onClick={clearFinished} aria-label="Close uploads" className={ICON_BUTTON}>
            <X className="size-4" />
          </button>
        ) : null}
      </div>

      {collapsed ? (
        current ? <ProgressBar percent={current.progress} /> : null
      ) : (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto border-t border-border">
          {jobs.map((job) => (
            <UploadRow key={job.id} job={job} />
          ))}
        </ul>
      )}
    </section>
  )
}

function UploadRow({ job }: { job: UploadJob }) {
  const { retry, remove, edit } = useMediaUploads()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { name, size } = job.request.file
  const saving = job.status === 'uploading' && job.progress >= 100

  function openLibrary() {
    if (pathname !== ROUTES.commandStaffMediaLibrary) navigate(ROUTES.commandStaffMediaLibrary)
  }

  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5">
      <StatusIcon status={job.status} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm text-foreground" title={name}>
          {name}
        </p>
        {job.status === 'uploading' && !saving ? <ProgressBar percent={job.progress} rounded /> : null}
        <p
          className={cn(
            'break-words text-xs',
            job.status === 'failed' ? 'text-danger-fg' : 'text-foreground-secondary',
          )}
        >
          {job.status === 'queued'
            ? 'Waiting for the upload before it'
            : saving
              ? 'Saving and reading its location…'
              : job.status === 'uploading'
                ? `${job.progress}% of ${Math.max(1, Math.round(size / 1_000_000))} MB`
                : (job.message ?? 'Uploaded. The AI is analysing it.')}
        </p>
        {job.status === 'failed' ? (
          <div className="flex gap-2 pt-0.5">
            {job.refused ? null : (
              <Button size="sm" variant="outline" onClick={() => retry(job.id)}>
                Try again
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                edit(job.id)
                openLibrary()
              }}
            >
              Change details
            </Button>
          </div>
        ) : job.status === 'done' && pathname !== ROUTES.commandStaffMediaLibrary ? (
          <button
            type="button"
            onClick={openLibrary}
            className="self-start text-xs font-medium text-accent hover:underline"
          >
            Open Media Library
          </button>
        ) : null}
      </div>
      {/* Once every byte is sent the server is already filing it, so there is nothing left to cancel. */}
      {saving ? null : (
        <button
          type="button"
          onClick={() => remove(job.id)}
          aria-label={isUnfinished(job) ? `Cancel uploading ${name}` : `Dismiss ${name}`}
          title={isUnfinished(job) ? 'Cancel upload' : 'Dismiss'}
          className={ICON_BUTTON}
        >
          <X className="size-3.5" />
        </button>
      )}
    </li>
  )
}

function StatusIcon({ status }: { status: UploadJob['status'] }) {
  const size = 'mt-0.5 size-4 shrink-0'
  if (status === 'done') return <CheckCircle2 className={cn(size, 'text-success')} aria-hidden />
  if (status === 'failed') return <AlertTriangle className={cn(size, 'text-danger')} aria-hidden />
  if (status === 'queued') return <Clock className={cn(size, 'text-foreground-muted')} aria-hidden />
  return <Loader2 className={cn(size, 'text-accent motion-safe:animate-spin')} aria-hidden />
}

function ProgressBar({ percent, rounded }: { percent: number; rounded?: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label="Upload progress"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1 overflow-hidden bg-surface-secondary', rounded && 'rounded-full')}
    >
      <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  )
}
