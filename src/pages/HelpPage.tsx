import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Lightbulb } from 'lucide-react'
import { Card } from '../components/ui'
import { AccordionItem } from '../components/help/Accordion'
import { useAuth } from '../features/auth'
import { HELP_BY_ROLE } from '../features/help/guides'
import type { RoleHelp } from '../features/help/guides'
import { settingsRouteFor } from '../routes/paths'
import { cn } from '../lib/cn'

type Tab = 'guides' | 'problems' | 'words'

const TABS: { id: Tab; label: string }[] = [
  { id: 'guides', label: 'How to' },
  { id: 'problems', label: 'Fix a problem' },
  { id: 'words', label: 'Words' },
]

/**
 * Help for the signed-in role. Shows titles first and one answer at a time,
 * so there is never a page of text to read through.
 * A guide opens from a link like #detection-review.
 */
export function HelpPage() {
  const { session } = useAuth()
  const { hash } = useLocation()
  const [tab, setTab] = useState<Tab>('guides')
  const [openId, setOpenId] = useState<string | null>(hash.slice(1) || null)

  useEffect(() => {
    if (hash) document.getElementById(`guide-${hash.slice(1)}`)?.scrollIntoView({ block: 'start' })
  }, [hash])

  if (!session) return null
  const help = HELP_BY_ROLE[session.role]
  const tabs = TABS.filter(({ id }) => help[id].length > 0)
  const toggle = (id: string) => setOpenId((current) => (current === id ? null : id))

  return (
    <>
      <div className="flex items-center gap-1 border-b border-border px-4 py-2">
        <Link
          to={settingsRouteFor(session.role) ?? '/'}
          aria-label="Back to settings"
          className="-ml-3 flex size-11 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Help</h1>
      </div>

      <div className="flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
        <Flow steps={help.flow} />

        <div className="flex flex-col gap-3">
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

          <Card className="overflow-hidden">
            {tab === 'guides' ? (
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
                    {guide.tip ? (
                      <p className="mt-3 flex items-start gap-2 text-sm text-foreground">
                        <Lightbulb className="mt-px size-4 shrink-0 text-warning" />
                        {guide.tip}
                      </p>
                    ) : null}
                  </AccordionItem>
                ))}
              </ul>
            ) : tab === 'problems' ? (
              <ul className="divide-y divide-border">
                {help.problems.map((entry) => (
                  <AccordionItem
                    key={entry.term}
                    title={entry.term}
                    open={openId === entry.term}
                    onToggle={() => toggle(entry.term)}
                  >
                    <p className="text-sm text-foreground-secondary">{entry.meaning}</p>
                  </AccordionItem>
                ))}
              </ul>
            ) : (
              <dl className="divide-y divide-border text-sm">
                {help.words.map((entry) => (
                  <div key={entry.term} className="grid gap-x-4 gap-y-0.5 px-4 py-3 sm:grid-cols-[11rem_1fr]">
                    <dt className="font-medium text-foreground">{entry.term}</dt>
                    <dd className="text-foreground-secondary">{entry.meaning}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
        </div>
      </div>
    </>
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
