const CACHE_NAME = 'hitune-pwa-v5'
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/logo.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  // Never intercept cross-origin calls or live Worker /api/* calls
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  // Network-first strategy so newly deployed versions load immediately, with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy)).catch(() => {})
          }
          return response
        })
        .catch(() => caches.match('/index.html'))
    )
    return
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {})
        }
        return response
      })
      .catch(() => caches.match(request))
  )
})

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    const text = event.data ? event.data.text() : ''
    payload = {
      title: 'HI Tune Factory',
      message: text || 'নতুন নোটিফিকেশন এসেছে',
    }
  }

  const title = payload.title || 'HI Tune Factory'
  const body = payload.message || payload.body || 'বিস্তারিত দেখতে ক্লিক করুন।'
  const link = payload.link || '/'
  const notificationId = payload.notificationId || payload.id || ''
  const targetUserId = payload.userId || ''
  const tag = notificationId
    ? `hitune-notif-${notificationId}`
    : payload.tag || `hitune-push-${Date.now()}`

  const options = {
    body,
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-192x192.png',
    tag,
    renotify: true,
    silent: false,
    requireInteraction: payload.type === 'ALERT' || payload.type === 'WARNING',
    vibrate: [200, 80, 200, 80, 250],
    timestamp: payload.timestamp || Date.now(),
    data: {
      url: link,
      notificationId,
      targetUserId,
    },
  }

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })

      let hasFocusedClient = false
      for (const client of clientList) {
        if (client.focused) {
          hasFocusedClient = true
        }
        client.postMessage({
          type: 'HITUNE_PUSH_RECEIVED',
          notificationId,
          url: link,
          title,
          message: body,
        })
      }

      if (!hasFocusedClient || payload.forceBanner === true) {
        await self.registration.showNotification(title, options)
      }
    })()
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const rawUrl = data.url || '/'
  const notificationId = data.notificationId || ''
  const targetUserId = data.targetUserId || ''
  const openUrl = new URL(rawUrl, self.location.origin)
  if (notificationId && !String(notificationId).startsWith('test-')) {
    openUrl.searchParams.set('notifId', notificationId)
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus()
          client.postMessage({
            type: 'HITUNE_NAVIGATE',
            url: rawUrl,
            notificationId,
            targetUserId,
          })
          return
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(openUrl.href)
      }
      return undefined
    })
  )
})

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch('/api/push/public-key')
        if (!res.ok) return
        const data = await res.json()
        const pubKey = data?.publicKey
        if (!pubKey) return

        const normalized = pubKey.replace(/-/g, '+').replace(/_/g, '/')
        const pad = (4 - (normalized.length % 4)) % 4
        const raw = atob(normalized + '='.repeat(pad))
        const applicationServerKey = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) applicationServerKey[i] = raw.charCodeAt(i)

        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        })

        const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of clientList) {
          client.postMessage({
            type: 'HITUNE_PUSH_RESUBSCRIBED',
            subscription: newSub.toJSON(),
          })
        }
      } catch {}
    })()
  )
})
