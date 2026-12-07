import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDown, X } from 'lucide-react'
import { Button } from '../components/ui'
import {
  EMPTY_MARKER_FILTERS,
  GeoMapCanvas,
  IncidentListPanel,
  MapToolbar,
  MarkerDetailPanel,
  applyMarkerFilters,
} from '../components/map'
import type { IncidentMapMarker, MapMarker, MarkerFilters } from '../components/map'
import { useCommandStaffData, useDamageMapMarkers } from '../features/command-staff'
import { useToast } from '../features/toast'
import { INCIDENT_PRIORITY_LABEL } from '../lib/labels'
import type { IncidentPriority } from '../types/incident'
import { AgencyLayer } from '../components/map/AgencyLayer'
import { AgencyLegendPanel } from '../components/map/AgencyLegendPanel'
import { useNearbyAgencies } from '../features/operations/useOperations'

function countByKind(markers: MapMarker[]): Record<MapMarker['kind'], number> {
  const counts = { INCIDENT: 0, DETECTION: 0, RESPONDER: 0, DRONE: 0 }
  for (const marker of markers) counts[marker.kind] += 1
  return counts
}

export function CommandStaffMapPage() {
  const markers = useDamageMapMarkers()
  const mapRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const { updateIncidentPriority } = useCommandStaffData()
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

  function showOnMap(marker: MapMarker) {
    setSelectedId(marker.id)
    mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">Damage Map</h1>

      {/* The map fills the screen but for the top bar (3.5rem), the title and the edge of what is
          below, so it is plain that the page scrolls. isolate keeps Leaflet's high z-indexes in here. */}
      <section
        ref={mapRef}
        aria-label="Map"
        className="isolate flex h-[calc(100vh-11rem)] min-h-[32rem] scroll-mt-4 flex-col overflow-hidden rounded-lg border border-border-strong bg-surface shadow-modal"
      >
        <MapToolbar
          kinds={kinds}
          onKindsChange={setKinds}
          counts={counts}
          filters={filters}
          onFiltersChange={setFilters}
          actions={
            // The wheel zooms the map, so a full-width map needs another way down the page.
            <Button
              variant="outline"
              onClick={() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              <ArrowDown className="size-4" />
              List
            </Button>
          }
        />
        <div className="relative min-h-0 flex-1">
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

          {selectedMarker ? (
            <div className="absolute inset-x-3 bottom-3 z-[1050] max-h-[60%] overflow-y-auto rounded-md shadow-modal motion-safe:animate-fade-in md:bottom-auto md:left-auto md:top-3 md:max-h-[calc(100%-1.5rem)] md:w-80">
              <MarkerDetailPanel marker={selectedMarker} onChangePriority={changePriority} />
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Clear selection"
                className="absolute right-1.5 top-1 cursor-pointer rounded-sm p-1.5 text-foreground-muted transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="size-4" />
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <div ref={listRef} className="grid scroll-mt-4 items-start gap-4 lg:grid-cols-2">
        <IncidentListPanel
          incidents={visibleIncidents}
          selectedId={selectedId}
          onSelect={showOnMap}
          totalIncidents={counts.INCIDENT}
        />
        <AgencyLegendPanel data={nearby.data} demoCentre={firstOpenIncident} />
      </div>
    </div>
  )
}
