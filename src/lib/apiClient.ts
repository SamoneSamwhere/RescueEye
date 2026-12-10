/**
 * Thin client for the RescueEye detection API (FastAPI, separate origin).
 *
 * This is the app's first real network dependency — every other data source is
 * still a mock store under src/data. Keep it small and unopinionated: callers
 * own their own types, this only handles the base URL, JSON decoding and
 * turning a non-2xx into a useful Error.
 */

import { getApiToken, notifySessionExpired } from './sessionToken'

const API_BASE_URL_KEY = 'rescueeye.apiBaseUrl'

/** The address this build was made with (VITE_API_BASE_URL in .env / .env.mobile). */
export const BUILT_IN_API_BASE_URL: string =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? 'http://127.0.0.1:8000'

function storedApiBaseUrl(): string | null {
  try {
    return localStorage.getItem(API_BASE_URL_KEY)
  } catch {
    return null
  }
}

/**
 * Base URL of the Python API. An address saved on this device (the server
 * setting on the sign-in screen) wins over the built-in one, so the installed
 * APK follows a new tunnel or laptop IP without being rebuilt.
 */
export const API_BASE_URL: string = storedApiBaseUrl() ?? BUILT_IN_API_BASE_URL

/** Saves (or with null, clears) this device's API address. Takes effect on reload. */
export function saveApiBaseUrl(url: string | null): void {
  try {
    if (url) localStorage.setItem(API_BASE_URL_KEY, url.replace(/\/+$/, ''))
    else localStorage.removeItem(API_BASE_URL_KEY)
  } catch {
    // Storage blocked: the built-in address stays in use.
  }
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Pulls FastAPI's `detail` out of an error body, falling back to the status text. */
async function toApiError(response: Response): Promise<ApiError> {
  let detail = response.statusText || `Request failed (${response.status})`
  try {
    const body = await response.json()
    if (typeof body?.detail === 'string') detail = body.detail
    else if (Array.isArray(body?.detail) && body.detail[0]?.msg) detail = body.detail[0].msg
  } catch {
    // Body wasn't JSON — the status text is the best we have.
  }
  return new ApiError(detail, response.status)
}

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

/** The signed-in user's token on a request (see lib/sessionToken.ts). */
function authHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers)
  const token = getApiToken()
  if (token && !result.has('Authorization')) result.set('Authorization', `Bearer ${token}`)
  return result
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl(path), { ...init, headers: authHeaders(init?.headers) })
  } catch {
    // fetch only rejects on network-level failure, which for this app almost
    // always means the Python service isn't running.
    throw new ApiError(`Cannot reach the detection API at ${API_BASE_URL}. Check that it is running, and that this page’s origin (${window.location.origin}) is in the API’s ALLOWED_ORIGINS.`, 0)
  }
  if (!response.ok) {
    const error = await toApiError(response)
    // A rejected token on anything but sign-in itself means the session is over.
    if (response.status === 401 && !path.startsWith('/auth/')) notifySessionExpired(error.message)
    throw error
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}

/**
 * Multipart upload with progress. Uses XMLHttpRequest rather than fetch because
 * fetch still has no upload-progress event, and a drone clip is large enough
 * that a progress bar is the difference between "working" and "frozen".
 */
export function uploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
  /** Another address of the same API (see lib/directUpload.ts). */
  baseUrl: string = API_BASE_URL,
  /** Fail after this long, so a connection that hangs without an error can be retried. 0: wait forever. */
  timeoutMs = 0,
): { promise: Promise<T>; abort: () => void } {
  const xhr = new XMLHttpRequest()
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open('POST', `${baseUrl}${path}`)
    const token = getApiToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    })
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T)
        } catch {
          reject(new ApiError('API returned a malformed response.', xhr.status))
        }
        return
      }
      let detail = `Upload failed (${xhr.status})`
      try {
        const parsed = JSON.parse(xhr.responseText)
        if (typeof parsed?.detail === 'string') detail = parsed.detail
      } catch {
        // keep the status-based message
      }
      reject(new ApiError(detail, xhr.status))
    })
    xhr.addEventListener('error', () =>
      reject(new ApiError(`Cannot reach the detection API at ${baseUrl}. Check that it is running, and that this page’s origin (${window.location.origin}) is in the API’s ALLOWED_ORIGINS.`, 0)),
    )
    xhr.timeout = timeoutMs
    xhr.addEventListener('timeout', () => reject(new ApiError('The upload stopped getting through.', 0)))
    xhr.addEventListener('abort', () => reject(new ApiError('Upload cancelled.', 0)))
    xhr.send(formData)
  })
  return { promise, abort: () => xhr.abort() }
}

/** An API failure as a sentence a user can act on. */
export function apiErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return "Can't reach the RescueEye server. Check your internet connection and try again."
    if (err.status >= 500) return 'The server could not complete this request. Please try again.'
    return err.message
  }
  return 'Something went wrong. Please try again.'
}
