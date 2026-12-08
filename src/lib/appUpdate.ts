/**
 * Keeps the Android app up to date without reinstalling it.
 *
 * The app is the website's Field Responder side inside an Android shell. Each
 * release (`npm run android:update`) puts that web part on the website as a
 * zip, described by app-update.json. The installed app reads that file when it
 * opens and whenever it comes back to the front, downloads a newer zip in the
 * background (the plugin checks its SHA-256), and switches to it the next time
 * the app is opened, or when the responder presses Update now. It never
 * reloads by itself while someone is using it.
 *
 * A version that fails to start is rolled back by the plugin: it must call
 * notifyAppReady within appReadyTimeout (capacitor.config.ts).
 *
 * Changes to the Android shell itself (a new plugin, permission or icon) can't
 * travel this way. They raise "native" in mobile-version.json, and older
 * installs are offered the new APK instead.
 *
 * In a browser this does nothing.
 */
import { useSyncExternalStore } from 'react'
import { Capacitor } from '@capacitor/core'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { IS_RESPONDER_APP } from './appTarget'

const UPDATE_URL = import.meta.env.VITE_APP_UPDATE_URL || 'https://app.rescueeye.org/downloads/app-update.json'
const CHECK_EVERY_MS = 15 * 60 * 1000
/** The downloaded bundle to switch to at the next start. */
const READY_KEY = 'rescueeye.updateReady'
/** The build last switched to. Still set once another build is running: that one failed to start. */
const TRIED_KEY = 'rescueeye.updateTried'

/** When this build was made, in seconds: what makes one release newer than another. 0 in development. */
export const APP_BUILD = Number(import.meta.env.VITE_APP_BUILD) || 0

interface UpdateManifest {
  build: number
  /** The Android shell this web part needs. */
  native: number
  /** File names beside the manifest. */
  bundle: string
  sha256: string
  apk: string
}

export type AppUpdateState =
  | { status: 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'failed' }
  /** Only a new APK brings this update. */
  | { status: 'reinstall'; apkUrl: string }

let state: AppUpdateState = { status: 'idle' }
const listeners = new Set<() => void>()

function setState(next: AppUpdateState) {
  state = next
  listeners.forEach((notify) => notify())
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

export function useAppUpdate(): AppUpdateState {
  return useSyncExternalStore(subscribe, () => state)
}

export function canSelfUpdate(): boolean {
  return IS_RESPONDER_APP && APP_BUILD > 0 && Capacitor.isNativePlatform()
}

function readReady(): { id: string; build: number } | null {
  try {
    return JSON.parse(window.localStorage.getItem(READY_KEY) ?? 'null') as { id: string; build: number } | null
  } catch {
    return null
  }
}

function isManifest(value: unknown): value is UpdateManifest {
  const m = value as UpdateManifest | null
  return (
    !!m &&
    Number.isInteger(m.build) &&
    Number.isInteger(m.native) &&
    typeof m.bundle === 'string' &&
    /^[0-9a-f]{64}$/.test(m.sha256) &&
    typeof m.apk === 'string'
  )
}

/** Switches to the downloaded version. Reloads the app when it works. */
export async function applyUpdate(): Promise<void> {
  const ready = readReady()
  if (!ready) return
  // Noted first: a version that fails to start must not be tried on every start.
  window.localStorage.removeItem(READY_KEY)
  window.localStorage.setItem(TRIED_KEY, String(ready.build))
  try {
    await CapacitorUpdater.set({ id: ready.id })
  } catch (err) {
    // It never ran, so it may be downloaded again.
    window.localStorage.removeItem(TRIED_KEY)
    console.warn('Could not switch to the downloaded update', err)
    setState({ status: 'failed' })
  }
}

let checking = false
let lastCheck = 0

export async function checkForUpdate(): Promise<void> {
  if (!canSelfUpdate() || checking || state.status === 'ready') return
  checking = true
  lastCheck = Date.now()
  setState({ status: 'checking' })
  try {
    const res = await fetch(UPDATE_URL, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const manifest: unknown = await res.json()
    if (!isManifest(manifest)) throw new Error('Unreadable update file')

    // Nothing newer, or the newer one was rolled back on this phone: wait for the next release.
    if (manifest.build <= APP_BUILD || String(manifest.build) === window.localStorage.getItem(TRIED_KEY)) {
      setState({ status: 'current' })
      return
    }
    const { native } = await CapacitorUpdater.current()
    if (manifest.native > (Number.parseInt(native, 10) || 0)) {
      setState({ status: 'reinstall', apkUrl: new URL(manifest.apk, UPDATE_URL).href })
      return
    }

    const version = `${manifest.native}.0.${manifest.build}`
    const { bundles } = await CapacitorUpdater.list()
    const known = bundles.find((b) => b.version === version)
    setState({ status: 'downloading' })
    const bundle =
      known && (known.status === 'pending' || known.status === 'success')
        ? known
        : await CapacitorUpdater.download({
            url: new URL(manifest.bundle, UPDATE_URL).href,
            version,
            checksum: manifest.sha256,
          })
    window.localStorage.setItem(READY_KEY, JSON.stringify({ id: bundle.id, build: manifest.build }))
    setState({ status: 'ready' })
  } catch (err) {
    // Offline or the website is down: the installed version keeps working.
    console.warn('Update check failed', err)
    setState({ status: 'failed' })
  } finally {
    checking = false
  }
}

/** Whether the app drew something on screen; stops looking before the plugin's appReadyTimeout. */
async function appRendered(): Promise<boolean> {
  for (let i = 0; i < 90; i += 1) {
    if (document.getElementById('root')?.childElementCount) return true
    await new Promise((resolve) => window.setTimeout(resolve, 100))
  }
  return false
}

/** Called at every start, right after the first render is asked for. */
export async function startAppUpdates(): Promise<void> {
  if (!canSelfUpdate()) return
  // A version that shows nothing never reports ready, so the plugin rolls it back.
  if (!(await appRendered())) return
  try {
    await CapacitorUpdater.notifyAppReady()
  } catch (err) {
    console.warn('Updater unavailable', err)
    return
  }
  if (window.localStorage.getItem(TRIED_KEY) === String(APP_BUILD)) window.localStorage.removeItem(TRIED_KEY)
  const ready = readReady()
  if (ready && ready.build > APP_BUILD) {
    await applyUpdate()
    return
  }
  window.localStorage.removeItem(READY_KEY)
  void checkForUpdate()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > CHECK_EVERY_MS) void checkForUpdate()
  })
}
