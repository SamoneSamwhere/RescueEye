import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Download, ScrollText, Sparkles } from 'lucide-react'
import { Button, EmptyState } from '../ui'
import { LogDays, LogIcon, LogToolbar } from '../log'
import type { LogTone } from '../log'
import { cn } from '../../lib/cn'
import { daysAgo, formatTime, localDay } from '../../lib/days'
import { ACTIVITY_KIND_LABEL } from '../../lib/incidentEvents'
import type { ActivityEvent, ActivityKind } from '../../lib/incidentEvents'

type Tab = 'all' | 'detections' | 'classifications' | 'decisions' | 'responders'

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'detections', label: 'Detections' },
  { key: 'classifications', label: 'Classifications' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'responders', label: 'Responders' },
]

const TAB_OF: Record<ActivityKind, Tab> = {
  DETECTED: 'detections',
  CONFIRMED: 'decisions',
  REJECTED: 'decisions',
  CLOSED: 'decisions',
  NOTIFIED: 'responders',
  RESPONDER_UPDATE: 'responders',
}

const TONE: Record<ActivityKind, LogTone> = {
  DETECTED: 'accent',
  CONFIRMED: 'success',
  REJECTED: 'danger',
  NOTIFIED: 'neutral',
  RESPONDER_UPDATE: 'neutral',
  CLOSED: 'neutral',
}

/** Classifications is not a kind of its own: it is the AI's damage detections. */
function inTab(event: ActivityEvent, tab: Tab): boolean {
  if (tab === 'all') return true
  if (tab === 'classifications') return event.kind === 'DETECTED' && event.category === 'DAMAGE'
  return TAB_OF[event.kind] === tab
}

type Period = 'any' | '0' | '6' | '29' | 'custom'

const fieldClass =
  'h-9 rounded-md border border-border-strong bg-surface-secondary px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

/** One line of the log: an event, or a run of AI detections folded into one. Newest first. */
type Entry = { id: string; events: ActivityEvent[] }

/** A flight makes many detections in a row; this many or more become one line. */
const FOLD_FROM = 3

function foldDetections(events: ActivityEvent[]): Entry[] {
  const runs: ActivityEvent[][] = []
  for (const event of events) {
    const last = runs.at(-1)
    if (
      last &&
      event.kind === 'DETECTED' &&
      last[0].kind === 'DETECTED' &&
      localDay(last[0].timestamp) === localDay(event.timestamp)
    ) {
      last.push(event)
    } else runs.push([event])
  }
  return runs.flatMap((run) =>
    run.length >= FOLD_FROM
      ? // Named after its oldest, so a new detection joining it does not close it.
        [{ id: `run-${run[run.length - 1].id}`, events: run }]
      : run.map((event) => ({ id: event.id, events: [event] })),
  )
}

function toCsv(events: ActivityEvent[]): string {
  const cell = (value: string | undefined) => `"${(value ?? '').replace(/"/g, '""')}"`
  const rows = events.map((e) =>
    [e.timestamp, ACTIVITY_KIND_LABEL[e.kind], e.actor, e.incidentId, e.label, e.detail].map(cell).join(','),
  )
  return ['Timestamp,Event,Actor,Incident,Description,Details', ...rows].join('\n')
}

interface ActivityLogFeedProps {
  /** Newest first. */
  events: ActivityEvent[]
  /** Called when an entry is clicked — the page shows the detection behind it. */
  onSelect: (event: ActivityEvent) => void
}

/**
 * Everything that happened across incidents, as a short readable list: one
 * plain sentence per line under day headings. Runs of AI detections fold into
 * one line so people's decisions are not lost among them.
 */
export function ActivityLogFeed({ events, onSelect }: ActivityLogFeedProps) {
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [period, setPeriod] = useState<Period>('any')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const first = period === 'custom' ? from : period === 'any' ? '' : daysAgo(Number(period))
    const last = period === 'custom' ? to : ''
    return events.filter((event) => {
      if (!inTab(event, tab)) return false
      const day = localDay(event.timestamp)
      if ((first && day < first) || (last && day > last)) return false
      return (
        !needle ||
        `${event.label} ${event.detail ?? ''} ${event.actor} ${event.incidentId ?? ''}`.toLowerCase().includes(needle)
      )
    })
  }, [events, tab, query, period, from, to])

  // Someone looking for particular detections wants to see each of them.
  const fold = tab === 'all' && query.trim() === ''
  const entries = useMemo(
    () => (fold ? foldDetections(filtered) : filtered.map((event) => ({ id: event.id, events: [event] }))),
    [filtered, fold],
  )

  function exportCsv() {
    const url = URL.createObjectURL(new Blob(['\uFEFF', toCsv(filtered)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `activity-log-${localDay(new Date())}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="rounded-lg border border-border bg-surface">
      <LogToolbar
        tabs={TABS}
        tab={tab}
        onTabChange={setTab}
        query={query}
        onQueryChange={setQuery}
        placeholder="Search the log"
      >
        <select
          aria-label="Dates"
          value={period}
          onChange={(event) => setPeriod(event.target.value as Period)}
          className={fieldClass}
        >
          <option value="any">Any date</option>
          <option value="0">Today</option>
          <option value="6">Last 7 days</option>
          <option value="29">Last 30 days</option>
          <option value="custom">Choose dates…</option>
        </select>
        <Button variant="outline" className="max-sm:w-full" onClick={exportCsv} disabled={filtered.length === 0} title="Download this list as a spreadsheet">
          <Download className="size-4" />
          Export
        </Button>
        {period === 'custom' ? (
          <div className="flex w-full flex-wrap items-center justify-end gap-3 text-sm text-foreground-secondary">
            <label className="flex items-center gap-2">
              From
              <input type="date" className={cn(fieldClass, '[color-scheme:dark]')} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="flex items-center gap-2">
              To
              <input type="date" className={cn(fieldClass, '[color-scheme:dark]')} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        ) : null}
      </LogToolbar>

      {entries.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title={events.length === 0 ? 'Nothing has happened yet' : 'Nothing found'}
          description={events.length === 0 ? undefined : 'Try another tab, search or date.'}
        />
      ) : (
        <LogDays
          key={`${tab}|${query}|${period}|${from}|${to}`}
          items={entries}
          timeOf={(entry) => entry.events[0].timestamp}
          keyOf={(entry) => entry.id}
        >
          {({ events: run }) =>
            run.length > 1 ? <DetectionRun events={run} onSelect={onSelect} /> : <EventRow event={run[0]} onSelect={onSelect} />
          }
        </LogDays>
      )}
    </div>
  )
}

const rowClass =
  'flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus'

function RowText({ label, detail, time }: { label: string; detail?: string; time: string }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-foreground">{label}</span>
        {detail ? <span className="block truncate text-xs text-foreground-secondary">{detail}</span> : null}
      </span>
      <time dateTime={time} className="shrink-0 text-xs tabular-nums text-foreground-secondary">
        {formatTime(time)}
      </time>
    </>
  )
}

function EventRow({ event, onSelect }: { event: ActivityEvent; onSelect: (event: ActivityEvent) => void }) {
  return (
    <button type="button" onClick={() => onSelect(event)} className={rowClass}>
      <LogIcon icon={event.icon} tone={TONE[event.kind]} />
      <RowText label={event.label} detail={event.detail} time={event.timestamp} />
      <ChevronRight className="size-4 shrink-0 text-foreground-muted" />
    </button>
  )
}

function DetectionRun({ events, onSelect }: { events: ActivityEvent[]; onSelect: (event: ActivityEvent) => void }) {
  const [open, setOpen] = useState(false)
  const casualties = events.filter((event) => event.category === 'CASUALTY').length
  const damage = events.length - casualties
  const summary = [
    casualties ? `${casualties} ${casualties === 1 ? 'casualty' : 'casualties'}` : null,
    damage ? `${damage} damage` : null,
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={rowClass}>
        <LogIcon icon={Sparkles} tone="accent" />
        <RowText label={`${events.length} AI detections`} detail={summary} time={events[0].timestamp} />
        <ChevronDown
          className={cn('size-4 shrink-0 text-foreground-muted motion-safe:transition-transform', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <ul className="mb-2 ml-8 max-h-80 overflow-y-auto border-l border-border motion-safe:animate-fade-in">
          {events.map((event) => (
            <li key={event.id}>
              <button type="button" onClick={() => onSelect(event)} className={rowClass}>
                <RowText label={event.label} detail={event.detail} time={event.timestamp} />
                <ChevronRight className="size-4 shrink-0 text-foreground-muted" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
