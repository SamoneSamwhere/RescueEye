import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Button } from '../../components/ui'
import {
  EMPTY_MARKER_FILTERS,
  GeoMapCanvas,
  IncidentListPanel,
  MapFilters,
  MarkerDetailPanel,
  applyMarkerFilters,
  hasActiveMarkerFilters,
} from '../../components/map'
import type { IncidentMapMarker, MapMarker, MarkerFilters } from '../../components/map'
import { PinpointLocationModal } from '../../components/detections'
import { useCommandStaffData, useDamageMapMarkers } from '../../features/command-staff'
import { useToast } from '../../features/toast'
import { cn } from '../../lib/cn'
import { INCIDENT_PRIORITY_LABEL } from '../../lib/labels'
import type { IncidentPriority } from '../../types/incident'
import { AgencyLayer } from '../../components/map/AgencyLayer'
import { AgencyLegendPanel } from '../../components/map/AgencyLegendPanel'
import { useNearbyAgencies } from '../../features/operations/useOperations'

function countByKind(markers: MapMarker[]): Record<MapMarker['kind'], number> {
  const counts = { INCIDENT: 0, DETECTION: 0, RESPONDER: 0, DRONE: 0 }
  for (const marker of markers) counts[marker.kind] += 1
  return counts
}

type Tab = 'incidents' | 'nearby' | 'filters'

export function CommandStaffMapPage() {
  const markers = useDamageMapMarkers()
  const [listOpen, setListOpen] = useState(true)
  const [tab, setTab] = useState<Tab>('incidents')
  const { detections, updateIncidentPriority } = useCommandStaffData()
  const [editingId, setEditingId] = useState<string | null>(null)
  const editing = detections.find((d) => d.id === editingId)
  const toast = useToast()
  async function changePriority(incidentId: string, priority: IncidentPriority) {
    try {
      await updateIncidentPriority(incidentId, priority)
      toast.success(`Incident ${incidentId} is now ${INCIDENT_PRIORITY_LABEL[priority]} priority.`, 'Priority updated')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The priority could not be saved.', 'Priority not changed')
    }
  }
  const nearby = useNearbyAgencies()
  const agencies = useMemo(() => nearby.data?.agencies ?? [], [nearby.data])
  const agencyPoints = useMemo(() => agencies.flatMap((a) => [...a.incidents, ...a.responders]), [agencies])
  const firstOpenIncident = useMemo(() => {
    const open = markers.find((m): m is IncidentMapMarker => m.kind === 'INCIDENT' && m.status !== 'CLOSED')
    return open ? open.location : null
  }, [markers])
  // The dashboard preview links here as ?marker=<id>, so a marker clicked
  // there opens already selected, detail panel and all.
  const [searchParams] = useSearchParams()
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('marker'))
  const [filters, setFilters] = useState<MarkerFilters>(EMPTY_MARKER_FILTERS)
  // Empty = everything shown. Picking a kind narrows the map to it (or to the few picked).
  const [kinds, setKinds] = useState<MapMarker['kind'][]>([])

  const counts = useMemo(() => countByKind(markers), [markers])
  const visibleMarkers = useMemo(
    () => applyMarkerFilters(markers, filters).filter((marker) => kinds.length === 0 || kinds.includes(marker.kind)),
    [markers, filters, kinds],
  )
  const visibleIncidents = useMemo(
    () => visibleMarkers.filter((m): m is IncidentMapMarker => m.kind === 'INCIDENT'),
    [visibleMarkers],
  )

  // Looked up in the *visible* set, so hiding a marker (by filter or kind) also
  // clears its detail panel rather than leaving a card for a dot that is gone.
  const selectedMarker = visibleMarkers.find((m) => m.id === selectedId) ?? null

  // A marker picked on the map brings the panel in even when the list is hidden.
  const panelOpen = listOpen || selectedMarker !== null
  // The last marker stays in the details while they slide away.
  const [lastId, setLastId] = useState<string | null>(null)
  if (selectedMarker && selectedMarker.id !== lastId) setLastId(selectedMarker.id)
  const detailMarker = selectedMarker ?? markers.find((m) => m.id === lastId) ?? null
  // With the list hidden, the details ride in and out with the whole panel instead of over the list.
  const detailsShown = selectedMarker !== null || (!listOpen && detailMarker !== null)

  const filterCount = kinds.length + filters.categories.length + filters.priorities.length + filters.statuses.length
  const filtering = kinds.length > 0 || hasActiveMarkerFilters(filters)
  const tabs: { key: Tab; label: string; badge?: number }[] = [
    { key: 'incidents', label: 'Incidents' },
    { key: 'nearby', label: 'Organizations' },
    { key: 'filters', label: 'Filters', badge: filterCount || undefined },
  ]

  function togglePanel() {
    setListOpen(!panelOpen)
    setSelectedId(null)
    // Nothing selected: the list itself slides, not the details looked at before.
    if (!selectedMarker) setLastId(null)
  }

  function clearFilters() {
    setFilters(EMPTY_MARKER_FILTERS)
    setKinds([])
  }

  return (
    // Fills the screen under the top bar, so nothing is below the fold.
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-[40rem] flex-col gap-4 p-4 lg:min-h-[30rem]">
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Damage Map</h1>
        <Button variant="outline" aria-expanded={panelOpen} onClick={togglePanel}>
          {panelOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
          {panelOpen ? 'Hide list' : 'Show list'}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col-reverse lg:flex-row">
        {/* Beside the map, never over it. This box grows to make room while the card inside, held to
            its inner edge, slides in from outside: from the left, or from below on a small screen. */}
        <div
          inert={!panelOpen}
          className={cn(
            'relative w-full shrink-0 overflow-clip motion-safe:transition-[width,height] motion-safe:duration-300 motion-safe:ease-out lg:h-full',
            panelOpen ? 'h-80 lg:w-[21rem]' : 'h-0 lg:w-0',
          )}
        >
          <aside
            aria-label="Map panel"
            className="absolute inset-x-0 top-4 flex h-[19rem] flex-col overflow-clip rounded-lg border border-border-strong bg-surface lg:inset-y-0 lg:left-auto lg:right-4 lg:h-auto lg:w-80"
          >
            <div inert={selectedMarker !== null} className="flex min-h-0 flex-1 flex-col">
              <div role="tablist" aria-label="Map panel" className="flex shrink-0 border-b border-border px-1">
                {tabs.map(({ key, label, badge }) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    className={cn(
                      '-mb-px flex flex-1 cursor-pointer items-center justify-center gap-1.5 border-b-2 px-2 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
                      tab === key
                        ? 'border-accent text-foreground'
                        : 'border-transparent text-foreground-secondary hover:text-foreground',
                    )}
                  >
                    {label}
                    {badge ? (
                      <span className="flex size-5 items-center justify-center rounded-full bg-accent text-xs text-foreground-inverse">
                        {badge}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>

              {filtering && tab !== 'nearby' ? (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs text-foreground-secondary">
                  Showing {visibleIncidents.length} of {counts.INCIDENT} incidents
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="cursor-pointer rounded-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    Clear filters
                  </button>
                </div>
              ) : null}

              <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {tab === 'incidents' ? (
                  <IncidentListPanel
                    incidents={visibleIncidents}
                    selectedId={selectedId}
                    onSelect={(marker) => setSelectedId(marker.id)}
                    totalIncidents={counts.INCIDENT}
                  />
                ) : tab === 'nearby' ? (
                  <AgencyLegendPanel data={nearby.data} demoCentre={firstOpenIncident} />
                ) : (
                  <MapFilters
                    kinds={kinds}
                    onKindsChange={setKinds}
                    counts={counts}
                    filters={filters}
                    onFiltersChange={setFilters}
                  />
                )}
              </div>
            </div>

            {/* Details take the list's place, sliding in from the same outer edge. */}
            <div
              inert={selectedMarker === null}
              className={cn(
                'absolute inset-0 overflow-y-auto bg-surface',
                listOpen &&
                  detailMarker &&
                  'motion-safe:transition-[translate,visibility] motion-safe:duration-300 motion-safe:ease-out',
                detailsShown ? 'visible translate-x-0' : 'invisible -translate-x-full',
              )}
            >
              {detailMarker ? (
                <MarkerDetailPanel
                  marker={detailMarker}
                  onChangePriority={changePriority}
                  onEditLocation={setEditingId}
                  onBack={() => setSelectedId(null)}
                />
              ) : null}
            </div>
          </aside>
        </div>

        {/* isolate keeps Leaflet's high z-indexes in here. */}
        <section
          aria-label="Map"
          className="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border border-border-strong"
        >
          <GeoMapCanvas
            // Clustered here as on the phone: a whole survey area on screen
            // stacks the markers of one site into a pile nobody can click.
            cluster
            focusSelected
            markers={visibleMarkers}
            selectedId={selectedId}
            onSelect={(marker) => setSelectedId(marker.id)}
            className="absolute inset-0 !rounded-none !border-0"
            extraPoints={agencyPoints}
          >
            <AgencyLayer agencies={agencies} />
          </GeoMapCanvas>
        </section>
      </div>
      {editing ? <PinpointLocationModal detection={editing} onClose={() => setEditingId(null)} /> : null}
    </div>
  )
}
