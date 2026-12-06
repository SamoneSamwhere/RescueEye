/**
 * Notification banners on the responder's phone, without a push service.
 *
 * The Android app keeps a live connection to the API while it is open or in
 * the background; when a mission arrives over it, this shows a system
 * notification (heads-up banner, sound, vibration, lock screen) through the
 * Capacitor Local Notifications plugin. It does not reach a phone whose app was
 * swiped away or killed by the system: that needs cloud push (Firebase), and
 * SMS covers it meanwhile.
 *
 * In a browser this does nothing.
 */
import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'

export const MISSION_CHANNEL = 'missions'

export function canNotify(): boolean {
  return Capacitor.isNativePlatform()
}

let ready: Promise<boolean> | null = null

/** Asks for permission once (Android 13+ shows a prompt) and sets up the high-priority channel. */
export function preparePhoneNotifications(): Promise<boolean> {
  if (!canNotify()) return Promise.resolve(false)
  ready ??= (async () => {
    try {
      let perm = await LocalNotifications.checkPermissions()
      if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions()
      if (perm.display !== 'granted') return false
      // Importance 5 = heads-up banner with sound, shown on the lock screen.
      await LocalNotifications.createChannel({
        id: MISSION_CHANNEL,
        name: 'Mission alerts',
        description: 'New missions dispatched to you',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
      })
      return true
    } catch (err) {
      console.warn('Phone notifications unavailable', err)
      return false
    }
  })()
  return ready
}

/** A stable 31-bit id per mission, so the same mission never shows two banners. */
export function notificationIdFor(key: string): number {
  let h = 0
  for (let i = 0; i < key.length; i += 1) h = (Math.imul(31, h) + key.charCodeAt(i)) | 0
  return Math.abs(h) % 2_000_000_000
}

export async function showPhoneNotification(input: {
  key: string
  title: string
  body: string
  /** Where tapping it should take the responder. */
  route: string
}): Promise<boolean> {
  if (!(await preparePhoneNotifications())) return false
  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationIdFor(input.key),
          title: input.title,
          body: input.body,
          largeBody: input.body,
          channelId: MISSION_CHANNEL,
          // android/app/src/main/res/drawable/ic_stat_rescueeye.xml
          smallIcon: 'ic_stat_rescueeye',
          iconColor: '#1E3A8A',
          extra: { route: input.route },
        },
      ],
    })
    return true
  } catch (err) {
    console.warn('Could not show the notification', err)
    return false
  }
}

/** Calls `open(route)` when the responder taps a notification. Returns the unsubscribe. */
export function onPhoneNotificationTap(open: (route: string) => void): () => void {
  if (!canNotify()) return () => {}
  const handle = LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const route = (action.notification.extra as { route?: string } | undefined)?.route
    if (route) open(route)
  })
  return () => {
    void handle.then((h) => h.remove())
  }
}
