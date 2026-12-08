/** Browser push (WP72) for this device. Whether it is on is remembered per person (`cortex.push.<side>` = who), so that someone else signing
 *  in on the same computer is never subscribed without asking. */
export type Side = 'staff' | 'student'
export type Subscribe = (v: { endpoint: string; p256dh: string; auth: string }) => Promise<unknown>

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const slot = (side: Side) => `cortex.push.${side}`
export const pushOn = (side: Side, person: string) => {
  try { return pushSupported() && Notification.permission === 'granted' && localStorage.getItem(slot(side)) === person } catch { return false }
}

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i])

async function subscription(key: string) {
  await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' })
  const registration = await navigator.serviceWorker.ready
  const wanted = bytes(key)
  const had = await registration.pushManager.getSubscription()
  if (had && same(had.options.applicationServerKey, wanted)) return had
  await had?.unsubscribe()  // made with a key the server no longer has
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted })
}

/** Asks the browser (from a click) and tells the server. False: the person said no. */
export async function pushEnable(side: Side, person: string, key: string, save: Subscribe): Promise<boolean> {
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return false
  const sub = await subscription(key)
  await save({ endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')!), auth: b64(sub.getKey('auth')!) })
  localStorage.setItem(slot(side), person)
  return true
}

/** The server forgets this browser for this person. The browser's own subscription stays: the other side may be using it. */
export async function pushDisable(side: Side, remove: (endpoint: string) => Promise<unknown>) {
  localStorage.removeItem(slot(side))
  const registration = await navigator.serviceWorker.getRegistration('/app/')
  const sub = await registration?.pushManager.getSubscription()
  if (sub) await remove(sub.endpoint)
}
