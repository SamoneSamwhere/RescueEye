import { ChevronDown, FlaskConical } from 'lucide-react'
import { Badge, Button, Panel } from '../ui'
import { formatDateTime } from '../../lib/formatDateTime'
import { agencyColor, useDemoAgency } from '../../features/operations/useOperations'
import type { NearbyAgencies } from '../../features/operations/useOperations'
import type { GeoPoint } from '../../types/geo'

interface AgencyLegendPanelProps {
  data: NearbyAgencies | undefined
  /** This agency's first open incident: where the demo organization is placed. */
  demoCentre: GeoPoint | null
}

/**
 * Who else is working this area, and who leads. The lead is the organization
 * whose incident here has been open longest; when it closes them, the next one
 * takes over and the colours switch by themselves.
 */
export function AgencyLegendPanel({ data, demoCentre }: AgencyLegendPanelProps) {
  const { place, end } = useDemoAgency()
  const agencies = data?.agencies ?? []
  const others = agencies.filter((a) => !a.isSelf)
  const self = agencies.find((a) => a.isSelf)
  const demoPlaced = others.some((a) => a.demo)
  const radiusKm = (data?.radiusM ?? 5000) / 1000

  return (
    <Panel title="Organizations nearby">
      <div className="flex flex-col gap-3 py-1 text-sm">
        {!self || self.incidents.length === 0 ? (
          <p className="text-foreground-secondary">Shown once your agency has an open incident.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {agencies.map((agency) => (
                <li
                  key={agency.agencyId}
                  className="flex items-center gap-3"
                  title={agency.leadingSince ? `Working here since ${formatDateTime(agency.leadingSince)}` : undefined}
                >
                  {/* The colour of its rings on the map. */}
                  <span className="size-3 shrink-0 rounded-full" style={{ background: agencyColor(agency) }} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground">
                      {agency.name}
                      {agency.isSelf ? <span className="font-normal text-foreground-secondary"> (you)</span> : null}
                    </p>
                    <p className="text-xs text-foreground-secondary">
                      {agency.incidents.length} incident{agency.incidents.length === 1 ? '' : 's'}
                      {agency.isSelf
                        ? ''
                        : ` · ${agency.responders.length} responder${agency.responders.length === 1 ? '' : 's'}`}
                    </p>
                  </div>
                  <Badge tone={agency.isLead ? 'success' : 'info'}>{agency.isLead ? 'Lead' : 'Supporting'}</Badge>
                </li>
              ))}
            </ul>
            {others.length === 0 ? (
              <p className="text-xs text-foreground-secondary">No one else is working within {radiusKm} km.</p>
            ) : null}
          </>
        )}

        {demoCentre ? (
          <details className="group border-t border-border pt-3" open={demoPlaced || undefined}>
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-foreground-secondary hover:text-foreground [&::-webkit-details-marker]:hidden">
              <FlaskConical className="size-3.5" />
              Practice with a sample organization
              <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="flex flex-wrap gap-2 pt-3">
              {demoPlaced ? (
                <Button size="sm" variant="outline" disabled={end.isPending} onClick={() => end.mutate()}>
                  Remove sample
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={place.isPending}
                    onClick={() => place.mutate({ ...demoCentre, lead: true })}
                  >
                    Add as lead
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={place.isPending}
                    onClick={() => place.mutate({ ...demoCentre, lead: false })}
                  >
                    Add as supporting
                  </Button>
                </>
              )}
            </div>
          </details>
        ) : null}
      </div>
    </Panel>
  )
}
