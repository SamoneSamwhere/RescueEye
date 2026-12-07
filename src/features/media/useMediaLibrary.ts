/**
 * React Query hooks over the API's /media library.
 *
 * These are the only place in the app that talks to real stored media; every
 * other Command Staff data source is still a mock store. Queries stay scoped
 * to the signed-in agency so one agency never sees another's footage.
 */
import { useCallback, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, apiUrl, uploadWithProgress } from '../../lib/apiClient'
import { API_IS_REMOTE, TUNNEL_MAX_BYTES, findServerOnThisComputer } from '../../lib/directUpload'
import { sendInParts } from '../../lib/partedUpload'
import { withToken } from '../../lib/sessionToken'
import type { MediaLibraryStats, StoredFrame, StoredMedia } from '../../types/media'

const MEDIA_KEY = 'media'

interface MediaListResponse {
  items: StoredMedia[]
  count: number
}

/** Stored clips for one agency, newest first. */
export function useMediaLibrary(agencyId: string | undefined) {
  return useQuery({
    queryKey: [MEDIA_KEY, agencyId ?? 'all'],
    queryFn: () =>
      api.get<MediaListResponse>(agencyId ? `/media?agencyId=${encodeURIComponent(agencyId)}` : '/media'),
    // Uploads and frame captures invalidate explicitly, so background refetch
    // would only add noise while a clip is open for review.
    refetchOnWindowFocus: false,
  })
}

export function useMediaStats() {
  return useQuery({
    queryKey: [MEDIA_KEY, 'stats'],
    queryFn: () => api.get<MediaLibraryStats>('/media/stats'),
    refetchOnWindowFocus: false,
  })
}

export interface UploadMediaInput {
  file: File
  /**
   * The incident the footage was filmed at; the API refuses footage from elsewhere.
   * Left out, it is survey footage (no incident yet) and keeps whatever location the video has.
   */
  incidentId?: string
  incidentLat?: number
  incidentLng?: number
  droneId: string
  /** DJI's .SRT flight captions, for a video with no GPS of its own. */
  captions?: File
  /** No GPS anywhere: place the clip at the incident, marked simulated (demos). */
  simulateLocation?: boolean
  /** Send it straight to the API on this computer instead of over the internet. */
  direct?: boolean
  agencyId?: string
  uploadedBy?: string
  uploadedByName?: string
  note?: string
}

/**
 * Uploads a clip with progress. Progress lives in local state rather than in
 * the mutation, because React Query has nowhere to put a value that changes
 * many times during a single mutation.
 */
export function useUploadMedia() {
  const queryClient = useQueryClient()
  const [progress, setProgress] = useState(0)
  const [abort, setAbort] = useState<(() => void) | null>(null)

  const mutation = useMutation({
    mutationFn: async (input: UploadMediaInput) => {
      const form = new FormData()
      if (input.agencyId) form.append('agencyId', input.agencyId)
      form.append('droneId', input.droneId)
      if (input.incidentId && input.incidentLat !== undefined && input.incidentLng !== undefined) {
        form.append('incidentId', input.incidentId)
        form.append('incidentLat', String(input.incidentLat))
        form.append('incidentLng', String(input.incidentLng))
      }
      if (input.captions) form.append('captions', input.captions)
      if (input.simulateLocation) form.append('simulateLocation', 'true')
      if (input.uploadedBy) form.append('uploadedBy', input.uploadedBy)
      if (input.uploadedByName) form.append('uploadedByName', input.uploadedByName)
      if (input.note) form.append('note', input.note)

      setProgress(0)
      const baseUrl = input.direct ? await findServerOnThisComputer() : undefined
      if (API_IS_REMOTE && !input.direct && input.file.size > TUNNEL_MAX_BYTES) {
        const controller = new AbortController()
        setAbort(() => () => controller.abort())
        try {
          form.append('uploadId', await sendInParts(input.file, setProgress, controller.signal))
        } finally {
          setAbort(null)
        }
        // Everything has arrived; this only files it, so there is no progress to show.
        return uploadWithProgress<StoredMedia>('/media/upload', form).promise
      }
      form.append('file', input.file)
      const { promise, abort: cancel } = uploadWithProgress<StoredMedia>('/media/upload', form, setProgress, baseUrl)
      setAbort(() => cancel)
      return promise.finally(() => setAbort(null))
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [MEDIA_KEY] })
    },
  })

  const reset = useCallback(() => {
    setProgress(0)
    mutation.reset()
  }, [mutation])

  return { ...mutation, progress, abort, reset }
}

export function useCaptureFrame() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ mediaId, tSec, note }: { mediaId: string; tSec: number; note?: string }) =>
      api.post<StoredFrame>(`/media/${mediaId}/frames`, { tSec, note: note ?? '' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [MEDIA_KEY] })
    },
  })
}

/** Files survey footage under the incident it turned out to show (PATCH /media/{id}/incident). */
export function useFileUnderIncident() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { mediaId: string; incidentId: string; lat: number; lng: number }) =>
      api.patch<StoredMedia>(`/media/${input.mediaId}/incident`, {
        incidentId: input.incidentId,
        incidentLat: input.lat,
        incidentLng: input.lng,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [MEDIA_KEY] })
    },
  })
}

export function useDeleteMedia() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (mediaId: string) => api.delete<{ ok: boolean }>(`/media/${mediaId}`),
    // Settled, not success: the API closes the clip's feed even if the delete then fails.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: [MEDIA_KEY] })
      void queryClient.invalidateQueries({ queryKey: ['feeds'] })
      void queryClient.invalidateQueries({ queryKey: ['feed-history'] })
    },
  })
}

/* ── URL helpers ──────────────────────────────────────────────────────────────
 * These are plain <video>/<img> src values, so they must be absolute URLs on
 * the API origin rather than fetched through the client.
 */

export const mediaFileUrl = (mediaId: string) => withToken(apiUrl(`/media/${mediaId}/file`))
export const mediaThumbnailUrl = (mediaId: string) => withToken(apiUrl(`/media/${mediaId}/thumbnail`))
export const mediaFrameUrl = (mediaId: string, frameId: string) =>
  withToken(apiUrl(`/media/${mediaId}/frames/${frameId}`))
