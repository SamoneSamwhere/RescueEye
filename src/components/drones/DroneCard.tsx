import { MonitorPlay, Pencil, Trash2, Wifi } from 'lucide-react'
import { Card, Button, StatusIndicator } from '../ui'
import { DroneIllustration } from './DroneIllustration'
import { formatDateTime } from '../../lib/formatDateTime'
import { cn } from '../../lib/cn'
import type { Drone } from '../../types/drone'

/** 'waiting': its feed is open but no video has arrived. 'unknown': the API could not be reached. */
export type DroneStreamStatus = 'live' | 'waiting' | 'offline' | 'checking' | 'unknown'

interface DroneCardProps {
  drone: Drone
  status: DroneStreamStatus
  lastConnectedAt?: string
  onConnect: (drone: Drone) => void
  onViewLive: () => void
  onEdit: (drone: Drone) => void
  onRemove: (drone: Drone) => void
}

const STATUS = {
  live: { tone: 'success', label: 'Live' },
  waiting: { tone: 'warning', label: 'No video yet' },
  offline: { tone: 'neutral', label: 'Offline' },
  checking: { tone: 'neutral', label: 'Checking…' },
  unknown: { tone: 'neutral', label: 'Status unavailable' },
} as const

const ICON_BUTTON_CLASS =
  'rounded-md p-1.5 text-foreground-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

export function DroneCard({ drone, status, lastConnectedAt, onConnect, onViewLive, onEdit, onRemove }: DroneCardProps) {
  const hasFeed = status === 'live' || status === 'waiting'

  return (
    <Card
      className={cn(
        'relative flex flex-col items-center gap-3 p-4 text-center transition-all duration-300',
        'hover:-translate-y-1 hover:border-accent-border hover:shadow-modal',
      )}
    >
      <div className="absolute right-2 top-2 flex gap-0.5">
        <button
          type="button"
          onClick={() => onEdit(drone)}
          aria-label={`Edit ${drone.name}`}
          title="Edit"
          className={cn(ICON_BUTTON_CLASS, 'hover:bg-surface-secondary hover:text-foreground')}
        >
          <Pencil className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onRemove(drone)}
          aria-label={`Remove ${drone.name}`}
          title="Remove"
          className={cn(ICON_BUTTON_CLASS, 'hover:bg-danger-subtle hover:text-danger-fg')}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <DroneIllustration active={status === 'live'} className="h-20 w-full" />

      <div className="flex flex-col items-center gap-1">
        <span className="text-sm font-semibold text-foreground">{drone.name}</span>
        <span className="font-mono text-xs text-foreground-muted">{drone.serialNumber}</span>
      </div>

      <StatusIndicator tone={STATUS[status].tone} label={STATUS[status].label} />

      <span className="text-xs text-foreground-muted">
        Last connected: {lastConnectedAt ? formatDateTime(lastConnectedAt) : '—'}
      </span>

      {/* mt-auto keeps the buttons of a row level when a name wraps. */}
      <div className="mt-auto w-full pt-1">
        {hasFeed ? (
          <Button size="sm" variant="secondary" className="w-full" onClick={onViewLive}>
            <MonitorPlay className="size-3.5" />
            View Live
          </Button>
        ) : (
          <Button
            size="sm"
            className="w-full whitespace-nowrap px-2"
            aria-label={`Connect Drone: ${drone.name}`}
            onClick={() => onConnect(drone)}
          >
            <Wifi className="size-3.5" />
            Connect Drone
          </Button>
        )}
      </div>
    </Card>
  )
}
