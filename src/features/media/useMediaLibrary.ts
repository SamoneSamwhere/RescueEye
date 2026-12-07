/**
 * React Query hooks over the API's /media library.
 *
 * These are the only place in the app that talks to real stored media; every
 * other Command Staff data source is still a mock store. Queries stay scoped
 * to the signed-in agency so one agency never sees another's footage.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, apiUrl } from '../../lib/apiClient'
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
