import { ApiError, uploadWithProgress } from '../../lib/apiClient'
import { API_IS_REMOTE, TUNNEL_MAX_BYTES, findServerOnThisComputer } from '../../lib/directUpload'
import { sendInParts } from '../../lib/partedUpload'
import type { StoredMedia } from '../../types/media'

export interface UploadMediaInput {
  file: File
  /**
   * The incident the footage was filmed at; the API refuses footage from elsewhere.
   * Left out, it is survey footage (no incident yet) and keeps whatever location the video has.
   */
  incident?: { id: string; location: { lat: number; lng: number } }
  droneId: string
  /** DJI's .SRT flight captions, for a video with no GPS of its own. */
  captions?: File
  /** No GPS anywhere: place the clip at the incident, marked simulated (demos). */
  simulateLocation?: boolean
  /** Send it straight to the API on this computer instead of over the internet. */
  direct?: boolean
  uploadedByName?: string
}

function throwIfCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new ApiError('Upload cancelled.', 0)
}

/** Sends one clip to the media library, in parts when the tunnel would refuse it whole. */
export async function uploadMedia(
  input: UploadMediaInput,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<StoredMedia> {
  const form = new FormData()
  form.append('droneId', input.droneId)
  if (input.incident) {
    form.append('incidentId', input.incident.id)
    form.append('incidentLat', String(input.incident.location.lat))
    form.append('incidentLng', String(input.incident.location.lng))
  }
  if (input.captions) form.append('captions', input.captions)
  if (input.simulateLocation) form.append('simulateLocation', 'true')
  if (input.uploadedByName) form.append('uploadedByName', input.uploadedByName)

  const baseUrl = input.direct ? await findServerOnThisComputer() : undefined
  throwIfCancelled(signal)

  if (API_IS_REMOTE && !input.direct && input.file.size > TUNNEL_MAX_BYTES) {
    form.append('uploadId', await sendInParts(input.file, onProgress, signal))
    throwIfCancelled(signal)
    // Everything has arrived; this only files it, so there is no progress to show.
    return uploadWithProgress<StoredMedia>('/media/upload', form).promise
  }

  form.append('file', input.file)
  const { promise, abort } = uploadWithProgress<StoredMedia>('/media/upload', form, onProgress, baseUrl)
  signal.addEventListener('abort', abort, { once: true })
  return promise
}
