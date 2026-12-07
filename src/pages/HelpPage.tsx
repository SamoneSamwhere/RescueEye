import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, ChevronRight, Lightbulb } from 'lucide-react'
import { Card } from '../components/ui'
import { AccordionItem } from '../components/help/Accordion'
import { useAuth } from '../features/auth'
import { HELP_BY_ROLE } from '../features/help/guides'
import type { Guide, HelpEntry, RoleHelp } from '../features/help/guides'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { settingsRouteFor } from '../routes/paths'
import { cn } from '../lib/cn'

type Tab = 'guides' | 'problems' | 'words'

const TABS: { id: Tab; label: string }[] = [
  { id: 'guides', label: 'How to' },
  { id: 'problems', label: 'Fix a problem' },
  { id: 'words', label: 'Words' },
]

/**
 * Help for the signed-in role, one answer at a time so there is never a page
 * of text to read through. On a wide screen the topics sit beside the open
 * guide; on a phone each topic opens in place.
 * A guide opens from a link like #detection-review.
 */
export function HelpPage() {
  const { session } = useAuth()
  const { hash } = useLocation()
  const [tab, setTab] = useState<Tab>('guides')
  const [openId, setOpenId] = useState<string | null>(hash.slice(1) || null)
  const isLargeScreen = useMediaQuery('(min-width: 1024px)')

  useEffect(() => {
    if (hash) document.getElementById(`guide-${hash.slice(1)}`)?.scrollIntoView({ block: 'start' })
  }, [hash])

  if (!session) return null
  const help = HELP_BY_ROLE[session.role]
  const tabs = TABS.filter(({ id }) => help[id].length > 0)
  const toggle = (id: string) => setOpenId((current) => (current === id ? null : id))
  // The Field Responder app is a phone-width column on any screen.
  const isWide = isLargeScreen && session.role !== 'FIELD_RESPONDER'

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-8 pt-4">
      <div className="flex items-center gap-1">
        <Link
          to={settingsRouteFor(session.role) ?? '/'}
          aria-label="Back to settings"
          className="-ml-3 flex size-11 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Help</h1>
      </div>

      <Card className="px-2 py-5">
        <Flow steps={help.flow} />
      </Card>

      <div role="group" aria-label="Help topics" className="flex gap-1 self-start rounded-lg border border-border bg-surface p-1">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id)
              setOpenId(null)
            }}
            className={cn(
              'min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              tab === id
                ? 'bg-accent text-foreground-inverse'
                : 'text-foreground-secondary hover:bg-surface-secondary hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'guides' ? (
        isWide ? (
          <GuideBrowser guides={help.guides} selectedId={openId} onSelect={setOpenId} />
        ) : (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-border">
              {help.guides.map((guide) => (
                <AccordionItem
                  key={guide.id}
                  id={`guide-${guide.id}`}
                  title={guide.title}
                  icon={guide.icon}
                  open={openId === guide.id}
                  onToggle={() => toggle(guide.id)}
                >
                  <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-sm text-foreground-secondary marker:text-foreground-muted">
                    {guide.steps.map((step) => (
                      <li key={step} className="pl-1">
                        {step}
                      </li>
                    ))}
                  </ol>
                  {guide.tip ? <Tip className="mt-3">{guide.tip}</Tip> : null}
                </AccordionItem>
              ))}
            </ul>
          </Card>
        )
      ) : isWide || tab === 'words' ? (
        <EntryCards entries={help[tab]} />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {help.problems.map((entry) => (
              <AccordionItem key={entry.term} title={entry.term} open={openId === entry.term} onToggle={() => toggle(entry.term)}>
                <p className="text-sm text-foreground-secondary">{entry.meaning}</p>
              </AccordionItem>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

/** The whole job at a glance: an icon and a couple of words per step, joined by a line. */
function Flow({ steps }: { steps: RoleHelp['flow'] }) {
  return (
    <ol aria-label="How it works" className="flex">
      {steps.map(({ label, icon: Icon }, i) => (
        <li key={label} className="relative flex min-w-0 flex-1 flex-col items-center gap-2 px-1 text-center">
          {i > 0 ? (
            <span aria-hidden="true" className="absolute right-[calc(50%+1.75rem)] top-5 h-px w-[calc(100%-3.5rem)] bg-border-strong" />
          ) : null}
          <span className="flex size-10 items-center justify-center rounded-full border border-accent-border bg-accent-subtle text-blue-400">
            <Icon className="size-4" />
          </span>
          <span className="text-xs font-medium text-foreground">{label}</span>
        </li>
      ))}
    </ol>
  )
}

interface GuideBrowserProps {
  guides: Guide[]
  selectedId: string | null
  onSelect: (id: string) => void
}

/** Topics on the left, the chosen one on the right. The first is open to begin with, so the page is never blank. */
function GuideBrowser({ guides, selectedId, onSelect }: GuideBrowserProps) {
  const selected = guides.find((guide) => guide.id === selectedId) ?? guides[0]
  return (
    <div className="grid grid-cols-[18rem_minmax(0,1fr)] gap-5">
      <Card className="self-start p-2">
        <ul className="flex flex-col gap-1">
          {guides.map(({ id, title, icon: Icon }) => {
            const isSelected = id === selected.id
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelect(id)}
                  className={cn(
                    'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                    isSelected
                      ? 'bg-accent-subtle text-foreground'
                      : 'text-foreground-secondary hover:bg-surface-secondary hover:text-foreground',
                  )}
                >
                  <Icon className={cn('size-4 shrink-0', isSelected && 'text-blue-400')} />
                  <span className="flex-1">{title}</span>
                  {isSelected ? <ChevronRight className="size-4 text-foreground-muted" /> : null}
                </button>
              </li>
            )
          })}
        </ul>
      </Card>

      <Card className="min-h-80 p-6" aria-live="polite">
        <div key={selected.id} className="flex flex-col gap-6 motion-safe:animate-fade-in">
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground-inverse">
              <selected.icon className="size-5" />
            </span>
            <h2 className="text-xl font-semibold text-foreground">{selected.title}</h2>
          </div>
          <ol className="flex flex-col gap-4">
            {selected.steps.map((step, i) => (
              <li key={step} className="flex items-center gap-3 text-base text-foreground">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border-strong text-xs font-semibold text-foreground-secondary">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          {selected.tip ? (
            <Tip className="rounded-md border border-border bg-surface-secondary px-4 py-3">{selected.tip}</Tip>
          ) : null}
        </div>
      </Card>
    </div>
  )
}

function Tip({ children, className }: { children: string; className?: string }) {
  return (
    <p className={cn('flex items-start gap-2 text-sm text-foreground', className)}>
      <Lightbulb className="mt-px size-4 shrink-0 text-warning" />
      {children}
    </p>
  )
}

/** Short answers that fit on a card each, filling the row however many there are. */
function EntryCards({ entries }: { entries: HelpEntry[] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
      {entries.map((entry) => (
        <Card key={entry.term} className="p-5">
          <dt className="text-base font-semibold text-foreground">{entry.term}</dt>
          <dd className="mt-1 text-sm text-foreground-secondary">{entry.meaning}</dd>
        </Card>
      ))}
    </dl>
  )
}
