/**
 * Uploading straight to the API when it runs on this same computer.
 *
 * The online site reaches the API through a Cloudflare tunnel. On the laptop
 * that runs the API, a clip would travel out over the internet and back (about
 * 0.5 MB/s measured, against 46 MB/s direct). Browsers allow an https page to call http://127.0.0.1; Chrome
 * asks the user's permission first, which is why this is a choice in the Add
 * Video dialog and never tried on its own.
 */
import { API_BASE_URL, ApiError, api } from './apiClient'

const LOCAL_API_URL = 'http://127.0.0.1:8000'
const PREFERENCE_KEY = 'rescueeye.directUpload'
/** Long enough to read and answer Chrome's permission prompt. */
const LOCAL_TIMEOUT_MS = 30_000

/**
 * Largest video sent through the tunnel as one request; anything larger goes in
 * parts (lib/partedUpload.ts). Cloudflare's 100 MB limit is not what matters
 * here: it also gives up on a request after about two minutes (error 524), which
 * at a measured 0.65 MB/s ended an 84 MB upload just before it finished.
 */
export const TUNNEL_MAX_BYTES = 8_000_000

/** True when the API is reached over the internet, so a direct upload could help. */
export const API_IS_REMOTE = (() => {
  try {
    const { protocol, hostname } = new URL(API_BASE_URL)
    return protocol === 'https:' && hostname !== 'localhost' && hostname !== '127.0.0.1'
  } catch {
    return false
  }
})()

export function readDirectUpload(): boolean {
  try {
    return localStorage.getItem(PREFERENCE_KEY) === 'true'
  } catch {
    return false
  }
}

export function saveDirectUpload(on: boolean): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, String(on))
  } catch {
    // Not remembered: the box starts unticked next time.
  }
}

interface Health {
  instance?: string
}

/**
 * The address of the API on this computer, once it is confirmed to be the very
 * server this page is signed in to. Another RescueEye API here (a teammate's
 * own copy) must not be handed the session token or the footage.
 */
export async function findServerOnThisComputer(): Promise<string> {
  const online = await api.get<Health>('/health')
  let local: Health
  try {
    const response = await fetch(`${LOCAL_API_URL}/health`, { signal: AbortSignal.timeout(LOCAL_TIMEOUT_MS) })
    local = (await response.json()) as Health
  } catch {
    throw new ApiError('Faster upload is unavailable from this device. Try uploading again.', 0)
  }
  if (!online.instance || online.instance !== local.instance) {
    throw new ApiError('Faster upload could not be verified for this session. Try uploading again.', 0)
  }
  return LOCAL_API_URL
}
