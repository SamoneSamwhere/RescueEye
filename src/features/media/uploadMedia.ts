import { ApiError, uploadWithProgress } from '../../lib/apiClient'
import { API_IS_REMOTE, TUNNEL_MAX_BYTES, findServerOnThisComputer } from '../../lib/directUpload'
import { sendInParts } from '../../lib/partedUpload'
import type { StoredMedia } from '../../types/media'

export interface UploadMediaInput {
  file: File
  droneId: string
  /** DJI's .SRT flight captions, for a video with no GPS of its own. */
  captions?: File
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
  if (input.captions) form.append('captions', input.captions)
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
