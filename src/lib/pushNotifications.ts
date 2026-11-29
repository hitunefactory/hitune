const FALLBACK_VAPID_PUBLIC_KEY =
  'BFdmif_eAoSzkZScYypeqI5apvjd4NNMojteXDkc-iP0nE-4sEghK-ZGxdHksdEc7_Kmm6lJQaOx8Umtf3H0sdg'

const PUSH_OPT_IN_KEY = 'hitune_push_opt_in_v1'
const PUSH_PROMPT_DISMISSED_KEY = 'hitune_push_prompt_dismissed_v1'

export interface PushRecipientPayload {
  userId: string
  notificationId?: string
  title: string
  message: string
  link?: string
  type?: string
}

export interface PushStatusInfo {
  supported: boolean
  iosNeedsInstall: boolean
  permission: NotificationPermission | 'unsupported'
  subscribed: boolean
  deviceCount: number
  optInDisabled: boolean
}

function getConfiguredVapidPublicKey(): string {
  return import.meta.env.VITE_VAPID_PUBLIC_KEY || FALLBACK_VAPID_PUBLIC_KEY
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const normalized = base64String.replace(/-/g, '+').replace(/_/g, '/')
  const pad = '='.repeat((4 - (normalized.length % 4)) % 4)
  const raw = atob(normalized + pad)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return ''
  const bytes = new Uint8Array(buf)
  let str = ''
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i])
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function isIosNeedsInstallForPush(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!isIos) return false
  const isStandalone =
    (window.navigator as any).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  return !isStandalone
}

export function isWebPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  )
}

export function isPushPromptDismissed(): boolean {
  try {
    const val = sessionStorage.getItem(PUSH_PROMPT_DISMISSED_KEY)
    return val === '1'
  } catch {
    return false
  }
}

export function dismissPushPromptForSession(): void {
  try {
    sessionStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1')
  } catch {}
}

export function isPushOptedOut(): boolean {
  try {
    return localStorage.getItem(PUSH_OPT_IN_KEY) === '0'
  } catch {
    return false
  }
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Device'
  const ua = navigator.userAgent || ''
  const isStandalone =
    typeof window !== 'undefined' &&
    ((window.navigator as any).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches)
  const suffix = isStandalone ? ' (অ্যাপ)' : ''

  if (/Android/i.test(ua)) return `Android মোবাইল${suffix}`
  if (/iPhone|iPad|iPod/i.test(ua)) return `iPhone/iPad${suffix}`
  if (/Windows/i.test(ua)) return `Windows পিসি${suffix}`
  if (/Mac OS X|Macintosh/i.test(ua)) return `Mac পিসি${suffix}`
  if (/Linux/i.test(ua)) return `Linux পিসি${suffix}`
  return `ডিভাইস${suffix}`
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  try {
    let reg = await navigator.serviceWorker.getRegistration()
    if (!reg) {
      reg = await navigator.serviceWorker.register('/sw.js')
    }
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ])
    return ready || reg
  } catch (err) {
    console.warn('Service worker unavailable for push:', err)
    return null
  }
}

async function fetchLiveVapidPublicKey(): Promise<string> {
  try {
    const res = await fetch('/api/push/public-key')
    if (res.ok) {
      const data = await res.json()
      if (data?.publicKey) return String(data.publicKey)
    }
  } catch {}
  return getConfiguredVapidPublicKey()
}

async function obtainPushSubscription(
  reg: ServiceWorkerRegistration,
  publicKey: string
): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription()
  if (existing) {
    const existingServerKey = arrayBufferToBase64Url(existing.options?.applicationServerKey || null)
    if (!existingServerKey || existingServerKey === publicKey) {
      return existing
    }
    await existing.unsubscribe().catch(() => {})
  }

  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  })
}

async function saveSubscriptionToServer(
  userId: string,
  sub: PushSubscriptionJSON
): Promise<{ ok: boolean; deviceCount: number; error?: string }> {
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId,
      subscription: sub,
      deviceLabel: detectDeviceLabel(),
    }),
  })

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}))
    return {
      ok: false,
      deviceCount: 0,
      error: errData?.error || `HTTP ${res.status}`,
    }
  }

  const data = await res.json().catch(() => ({}))
  return { ok: true, deviceCount: Number(data?.deviceCount || 1) }
}

/**
 * Prompts the user for notification permission (must be called from a click handler),
 * subscribes this device via Web Push API, and registers the endpoint on Cloudflare Worker KV.
 */
export async function subscribeUserToPush(userId: string): Promise<{
  ok: boolean
  permission: NotificationPermission | 'unsupported'
  deviceCount?: number
  error?: string
}> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      error: isIosNeedsInstallForPush()
        ? 'আইফোনে পুশ চালু করতে আগে Safari-র Share > Add to Home Screen দিয়ে অ্যাপটি ইন্সটল করুন।'
        : 'এই ব্রাউজারে ব্যাকগ্রাউন্ড পুশ নোটিফিকেশন সমর্থিত নয়।',
    }
  }

  try {
    let permission = Notification.permission
    if (permission === 'default') {
      permission = await Notification.requestPermission()
    }

    if (permission !== 'granted') {
      return {
        ok: false,
        permission,
        error:
          permission === 'denied'
            ? 'ব্রাউজার সেটিংস থেকে নোটিফিকেশন অনুমতি ব্লক করা আছে। সাইট সেটিংস থেকে Allow করে দিন।'
            : 'নোটিফিকেশন অনুমতি দেওয়া হয়নি।',
      }
    }

    const reg = await ensureServiceWorkerReady()
    if (!reg) {
      return {
        ok: false,
        permission,
        error: 'সার্ভিস ওয়ার্কার চালু করা যায়নি। পেজটি একবার রিলোড দিয়ে চেষ্টা করুন।',
      }
    }

    const publicKey = await fetchLiveVapidPublicKey()
    const sub = await obtainPushSubscription(reg, publicKey)
    const saveRes = await saveSubscriptionToServer(userId, sub.toJSON())

    if (!saveRes.ok) {
      return {
        ok: false,
        permission,
        error: saveRes.error || 'সার্ভারে পুশ রেজিস্ট্রেশন সেভ করা যায়নি।',
      }
    }

    try {
      localStorage.setItem(PUSH_OPT_IN_KEY, '1')
    } catch {}

    window.dispatchEvent(new CustomEvent('hitune:push-status-changed'))
    return { ok: true, permission: 'granted', deviceCount: saveRes.deviceCount }
  } catch (err: any) {
    console.warn('subscribeUserToPush error:', err)
    return {
      ok: false,
      permission: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
      error: err?.message || 'পুশ সাবস্ক্রিপশন চালু করতে সমস্যা হয়েছে।',
    }
  }
}

/**
 * Silently syncs this browser/PWA push endpoint to the given userId when OS permission is already granted.
 */
export async function syncExistingPushSubscription(userId: string): Promise<void> {
  if (!userId || !isWebPushSupported() || isPushOptedOut()) return
  if (Notification.permission !== 'granted') return

  try {
    const reg = await ensureServiceWorkerReady()
    if (!reg) return
    const publicKey = await fetchLiveVapidPublicKey()
    const sub = await obtainPushSubscription(reg, publicKey)
    await saveSubscriptionToServer(userId, sub.toJSON())
  } catch (err) {
    console.warn('Silent push sync skipped:', err)
  }
}

/**
 * Unlinks the current browser/PWA endpoint on explicit account logout (preserves browser ability for next user).
 */
export async function unlinkPushEndpointOnLogout(userId: string): Promise<void> {
  if (!userId || !isWebPushSupported()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    if (!sub?.endpoint) return
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, endpoint: sub.endpoint }),
    })
  } catch {}
}

/**
 * User-initiated toggle OFF for background push notifications on this device.
 */
export async function unsubscribeDeviceFromPush(userId: string): Promise<boolean> {
  if (!isWebPushSupported()) return false
  try {
    localStorage.setItem(PUSH_OPT_IN_KEY, '0')
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    const endpoint = sub?.endpoint || ''
    if (sub) {
      await sub.unsubscribe().catch(() => {})
    }
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, endpoint }),
    })
    window.dispatchEvent(new CustomEvent('hitune:push-status-changed'))
    return true
  } catch (err) {
    console.warn('unsubscribeDeviceFromPush failed:', err)
    return false
  }
}

export async function getPushStatus(userId: string): Promise<PushStatusInfo> {
  const supported = isWebPushSupported()
  const iosNeedsInstall = isIosNeedsInstallForPush()
  const optInDisabled = isPushOptedOut()

  if (!supported) {
    return {
      supported: false,
      iosNeedsInstall,
      permission: 'unsupported',
      subscribed: false,
      deviceCount: 0,
      optInDisabled,
    }
  }

  const permission = Notification.permission
  let endpoint = ''
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    endpoint = sub?.endpoint || ''
  } catch {}

  let serverSubscribed = Boolean(endpoint) && permission === 'granted' && !optInDisabled
  let deviceCount = serverSubscribed ? 1 : 0

  if (userId) {
    try {
      const qs = new URLSearchParams({ userId })
      if (endpoint) qs.set('endpoint', endpoint)
      const res = await fetch(`/api/push/status?${qs.toString()}`)
      if (res.ok) {
        const data = await res.json()
        deviceCount = Number(data?.deviceCount || 0)
        serverSubscribed = permission === 'granted' && !optInDisabled && Boolean(data?.subscribed || endpoint)
      }
    } catch {}
  }

  return {
    supported,
    iosNeedsInstall,
    permission,
    subscribed: serverSubscribed,
    deviceCount,
    optInDisabled,
  }
}

/**
 * Dispatches real background Web Push alerts for created studio notifications.
 */
export async function dispatchPushNotifications(
  recipients: PushRecipientPayload[]
): Promise<void> {
  if (!recipients || recipients.length === 0) return
  try {
    await fetch('/api/push/send', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipients }),
    })
  } catch (err) {
    console.warn('dispatchPushNotifications notice:', err)
  }
}

/**
 * Closes any active OS/system notification banners whose notification ID or tag matches.
 * Keeps Windows Action Center and Android notification tray clean once tasks are claimed/read.
 */
export async function dismissOsNotificationsByIds(notificationIds: string[]): Promise<void> {
  if (!notificationIds || notificationIds.length === 0) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  try {
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg || typeof reg.getNotifications !== 'function') return

    const activeNotifs = await reg.getNotifications()
    if (!activeNotifs || activeNotifs.length === 0) return

    const idSet = new Set(notificationIds.filter(Boolean))
    const tagSet = new Set(Array.from(idSet).map((id) => `hitune-notif-${id}`))

    for (const osNotif of activeNotifs) {
      const dataId = (osNotif.data as any)?.notificationId
      if (tagSet.has(osNotif.tag) || idSet.has(osNotif.tag) || (dataId && idSet.has(String(dataId)))) {
        osNotif.close()
      }
    }
  } catch {}
}

/**
 * Sends a test push notification immediately or after a short delay (for testing while app is closed).
 */
export async function sendTestPushNotification(
  userId: string,
  delaySeconds = 0
): Promise<{ ok: boolean; scheduled?: boolean; message: string }> {
  const ensureRes = await subscribeUserToPush(userId)
  if (!ensureRes.ok) {
    return { ok: false, message: ensureRes.error || 'আগে পুশ নোটিফিকেশন চালু করুন।' }
  }

  try {
    const reg = await ensureServiceWorkerReady()
    const sub = await reg?.pushManager.getSubscription()

    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        subscription: sub?.toJSON(),
        delaySeconds,
        forceBanner: true,
        title: 'HI Tune Factory — টেস্ট নোটিফিকেশন',
        message:
          delaySeconds > 0
            ? 'সাউন্ড ও ব্যানারসহ ব্যাকগ্রাউন্ড পুশ সঠিকভাবে পৌঁছেছে! ক্লিক করলে অর্ডার তালিকায় নিয়ে যাবে।'
            : 'ব্যাকগ্রাউন্ড পুশ নোটিফিকেশন সচল রয়েছে! ক্লিক করলে সরাসরি অর্ডার তালিকায় নিয়ে যাবে।',
        link: '/orders',
      }),
    })

    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return { ok: false, message: data?.error || `টেস্ট পাঠানো যায়নি (HTTP ${res.status})` }
    }

    if (data?.scheduled) {
      return {
        ok: true,
        scheduled: true,
        message: `${delaySeconds} সেকেন্ডের মধ্যে পুশ আসবে — এখনই অ্যাপ থেকে বের হয়ে দেখুন!`,
      }
    }

    if (Number(data?.sent || 0) > 0) {
      return { ok: true, message: 'টেস্ট নোটিফিকেশন পাঠানো হয়েছে!' }
    }

    return {
      ok: false,
      message: data?.errors?.[0] || 'পুশ সার্ভিস থেকে কোনো ডিভাইসে পাঠানো যায়নি।',
    }
  } catch (err: any) {
    return { ok: false, message: err?.message || 'নেটওয়ার্ক ত্রুটি হয়েছে।' }
  }
}
