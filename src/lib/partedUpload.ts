/**
 * Sends a large video to the API in parts.
 *
 * The online site reaches the API through a Cloudflare tunnel, which refuses a
 * request over 100 MB or longer than about two minutes. Each part is a small request of its own, sent again if
 * the connection drops, and the API puts them together
 * (api/services/video/upload_parts.py).
 */
import { ApiError, api, uploadWithProgress } from './apiClient'

/** Waits before each retry of a part: about half a minute in all. */
const RETRY_DELAYS_MS = [1_000, 3_000, 8_000, 20_000]

/** Cloudflare has given up on a request by now, so one still open is never going to finish. */
const PART_TIMEOUT_MS = 130_000

const cancelled = () => new ApiError('Upload cancelled.', 0)

/** A dropped connection or a passing server/tunnel error, as opposed to a refusal. */
const isTemporary = (err: unknown) => err instanceof ApiError && (err.status === 0 || err.status >= 500)

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(cancelled())
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function sendPart(
  path: string,
  part: Blob,
  offset: number,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw cancelled()
    const form = new FormData()
    form.append('offset', String(offset))
    form.append('part', part, 'part')
    const { promise, abort } = uploadWithProgress<{ received: number }>(path, form, onProgress, undefined, PART_TIMEOUT_MS)
    signal.addEventListener('abort', abort, { once: true })
    try {
      await promise
      return
    } catch (err) {
      if (signal.aborted || !isTemporary(err) || attempt >= RETRY_DELAYS_MS.length) throw err
    } finally {
      signal.removeEventListener('abort', abort)
    }
    await wait(RETRY_DELAYS_MS[attempt], signal)
  }
}

/** Sends the whole file and returns the id to give POST /media/upload as `uploadId`. */
export async function sendInParts(
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<string> {
  let started: { uploadId: string; partBytes: number }
  try {
    started = await api.post('/media/uploads', { name: file.name, size: file.size, contentType: file.type })
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      throw new ApiError('The RescueEye server needs to be updated before it can take large videos.', err.status)
    }
    throw err
  }

  const path = `/media/uploads/${started.uploadId}`
  try {
    for (let offset = 0; offset < file.size; offset += started.partBytes) {
      const part = file.slice(offset, offset + started.partBytes)
      await sendPart(
        path,
        part,
        offset,
        (percent) => onProgress(Math.floor(((offset + (part.size * percent) / 100) / file.size) * 100)),
        signal,
      )
    }
  } catch (err) {
    // Frees the server's copy now; if this fails too, the server drops it later.
    void api.delete(path).catch(() => {})
    throw err
  }
  return started.uploadId
}
