import { useCallback, useMemo, useRef, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { PageHeader } from '../../components/layout'
import { Reveal } from '../../components/landing/Reveal'
import { Button, Modal } from '../../components/ui'
import {
  StoredMediaTable,
  AddVideoModal,
  MediaFilterBar,
  EMPTY_MEDIA_FILTERS,
  hasActiveFilters,
} from '../../components/media'
import { UploadedFeedsSection } from '../../components/media/UploadedFeedsSection'
import { FeedHistoryPanel } from '../../components/media/FeedHistoryPanel'
import type { AddVideoUpload, MediaFilters } from '../../components/media'
import { useAuth } from '../../features/auth'
import { useCommandStaffData } from '../../features/command-staff'
import { useToast } from '../../features/toast'
import { useDeleteMedia, isUnfinished, useMediaLibrary, useMediaUploads } from '../../features/media'
import { useMonitorMedia } from '../../features/media/useFeeds'
import type { StoredMedia } from '../../types/media'

/**
 * Media Library — recorded footage: upload it, play it, or monitor it with AI
 * detection. Live drone feeds are started from Drones
 * and watched in Live Monitoring.
 */
export function CommandStaffMediaLibraryPage() {
  const { session } = useAuth()
  const { drones } = useCommandStaffData()

  const agencyId = session?.agencyId

  const toast = useToast()
  const [addVideoOpen, setAddVideoOpen] = useState(false)
  const [filters, setFilters] = useState<MediaFilters>(EMPTY_MEDIA_FILTERS)

  const library = useMediaLibrary(agencyId)
  const uploads = useMediaUploads()
  const monitorMedia = useMonitorMedia()
  const deleteMedia = useDeleteMedia()
  const [removingClip, setRemovingClip] = useState<StoredMedia | null>(null)
  // Recorded clips play here, in their own section — Live Monitoring is live feeds only.
  const uploadedFeedsRef = useRef<HTMLDivElement>(null)
  const showUploadedFeeds = () => uploadedFeedsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  // Memoised: a bare `?? []` would allocate a new array on every render.
  const storedMedia = useMemo(() => library.data?.items ?? [], [library.data])

  /** Name and size of every clip stored or on its way, so the upload dialog can flag a likely duplicate. */
  const existingClips = useMemo(
    () => [
      ...storedMedia.map((m) => ({ name: m.original_name, sizeBytes: m.size_bytes })),
      ...uploads.jobs.filter(isUnfinished).map(({ request: { file } }) => ({ name: file.name, sizeBytes: file.size })),
    ],
    [storedMedia, uploads.jobs],
  )

  const droneOptions = useMemo(() => drones.map((d) => ({ value: d.id, label: d.name })), [drones])

  const filteredMedia = useMemo(() => {
    // Date bounds are inclusive whole days in the viewer's local time, which is
    // how someone reading "From 6 Sep To 6 Sep" expects a single day to behave.
    const fromMs = filters.from ? new Date(`${filters.from}T00:00:00`).getTime() : null
    const toMs = filters.to ? new Date(`${filters.to}T23:59:59.999`).getTime() : null

    return storedMedia.filter((item) => {
      if (filters.droneId && item.drone_id !== filters.droneId) return false
      if (fromMs !== null || toMs !== null) {
        const at = new Date(item.uploaded_at).getTime()
        if (Number.isNaN(at)) return false
        if (fromMs !== null && at < fromMs) return false
        if (toMs !== null && at > toMs) return false
      }
      return true
    })
  }, [storedMedia, filters])

  const droneNameById = useCallback(
    (droneId: string | null) => (droneId ? drones.find((d) => d.id === droneId)?.name : undefined),
    [drones],
  )

  function closeAddVideo() {
    setAddVideoOpen(false)
    uploads.edit(null)
  }

  /**
   * Hands the clip to the background uploads, which store it and start the AI
   * on it, so what it finds shows up in Detection Review placed where the
   * video was filmed.
   *
   * Deliberately does NOT call captureMedia: that fabricates a PENDING
   * detection per upload. Detections come from the AI actually watching it.
   */
  function handleAddVideo(request: AddVideoUpload) {
    if (uploads.editing) uploads.remove(uploads.editing.id)
    uploads.add(request)
    closeAddVideo()
  }

  function handleMonitor(media: StoredMedia) {
    monitorMedia.mutate(media.id, { onSuccess: showUploadedFeeds })
  }

  function openRemove(media: StoredMedia) {
    deleteMedia.reset()
    setRemovingClip(media)
  }

  function closeRemove() {
    if (!deleteMedia.isPending) setRemovingClip(null)
  }

  function confirmRemove() {
    if (!removingClip) return
    deleteMedia.mutate(removingClip.id, {
      onSuccess: () => {
        toast.success(`${removingClip.original_name} was removed from the library.`, 'Clip removed')
        setRemovingClip(null)
      },
    })
  }

  if (!session) return null

  const libraryError = library.error instanceof Error ? library.error.message : null

  return (
    <>
      <PageHeader
        title="Media Library"
        description="Upload recorded footage, play it with AI detection, and review what has been stored."
      />

      <div className="flex flex-col gap-4 px-4 py-4">
        {monitorMedia.error instanceof Error ? (
          <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg">
            {monitorMedia.error.message}
          </p>
        ) : null}

        <Reveal>
          <UploadedFeedsSection ref={uploadedFeedsRef} />
        </Reveal>

        <Reveal delayMs={100}>
          <StoredMediaTable
            items={filteredMedia}
            loading={library.isLoading}
            error={libraryError}
            droneNameById={droneNameById}
            onMonitor={handleMonitor}
            monitoringId={monitorMedia.isPending ? (monitorMedia.variables ?? null) : null}
            onRemove={openRemove}
            onRetry={() => void library.refetch()}
            filteredToNothing={storedMedia.length > 0 && filteredMedia.length === 0 && hasActiveFilters(filters)}
            onClearFilters={() => setFilters(EMPTY_MEDIA_FILTERS)}
            filterBar={
              <MediaFilterBar
                filters={filters}
                onChange={setFilters}
                droneOptions={droneOptions}
                shown={filteredMedia.length}
                total={storedMedia.length}
              />
            }
            actions={
              <Button
                size="sm"
                onClick={() => setAddVideoOpen(true)}
              >
                <Upload className="size-3.5" />
                Upload Video
              </Button>
            }
          />
        </Reveal>

        <Reveal delayMs={150}>
          <FeedHistoryPanel />
        </Reveal>
      </div>

      {/* Mounted only while open, so each opening starts from a fresh form. */}
      {addVideoOpen || uploads.editing ? (
        <AddVideoModal
          key={uploads.editing?.id ?? 'new'}
          onClose={closeAddVideo}
          initial={uploads.editing?.request}
          error={uploads.editing?.message}
          drones={drones}
          existingClips={existingClips}
          onUpload={handleAddVideo}
        />
      ) : null}

      <Modal
        open={!!removingClip}
        onClose={closeRemove}
        title="Remove Clip"
        footer={
          <>
            <Button variant="outline" onClick={closeRemove} disabled={deleteMedia.isPending}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmRemove} disabled={deleteMedia.isPending}>
              {deleteMedia.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Removing…
                </>
              ) : (
                'Remove Clip'
              )}
            </Button>
          </>
        }
      >
        {removingClip ? (
          <div className="flex flex-col gap-3">
            <p>
              Remove <strong className="break-all">{removingClip.original_name}</strong> from the library? The video
              and any frames captured from it are deleted, and it stops playing if it is being monitored. Detections
              the AI already recorded are kept. This can't be undone.
            </p>
            {deleteMedia.error instanceof Error ? (
              <div className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger-fg" role="alert">
                {deleteMedia.error.message}
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  )
}
