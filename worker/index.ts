import {
  sendWebPushMessage,
  type VapidConfig,
  type WebPushSubscription,
} from './webpush'

interface KVNamespaceLike {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  PUSH_SUBSCRIPTIONS: KVNamespaceLike
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY_JWK: string
  VAPID_SUBJECT?: string
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void
}

interface StoredSubscription extends WebPushSubscription {
  deviceLabel?: string
  updatedAt: string
}

interface PushRecipient {
  userId: string
  notificationId?: string
  title: string
  message: string
  link?: string
  type?: string
  forceBanner?: boolean
}

const MAX_SUBS_PER_USER = 12
const SUB_KEY_PREFIX = 'sub:user:'

function isAllowedCorsOrigin(origin: string | null, requestUrl: URL): string | null {
  if (!origin) return null
  if (origin === requestUrl.origin) return origin
  try {
    const parsed = new URL(origin)
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.hitunefactory.workers.dev')
    ) {
      return origin
    }
  } catch {}
  return null
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const url = new URL(request.url)
  const allowedOrigin = isAllowedCorsOrigin(request.headers.get('Origin'), url)
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  }
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin
    headers['Vary'] = 'Origin'
  }
  return headers
}

function jsonResponse(
  request: Request,
  body: Record<string, unknown>,
  status = 200
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
    },
  })
}

function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
      return false
    }
    if (host.endsWith('.workers.dev') || host.endsWith('.supabase.co')) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function isValidSubscription(sub: any): sub is WebPushSubscription {
  return (
    Boolean(sub) &&
    typeof sub.endpoint === 'string' &&
    sub.endpoint.length > 16 &&
    sub.endpoint.length < 2048 &&
    isAllowedPushEndpoint(sub.endpoint) &&
    Boolean(sub.keys) &&
    typeof sub.keys.p256dh === 'string' &&
    sub.keys.p256dh.length > 20 &&
    typeof sub.keys.auth === 'string' &&
    sub.keys.auth.length > 10
  )
}

async function getUserSubscriptions(
  kv: KVNamespaceLike,
  userId: string
): Promise<StoredSubscription[]> {
  const raw = await kv.get(`${SUB_KEY_PREFIX}${userId}`)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((s): s is StoredSubscription => isValidSubscription(s))
  } catch {
    return []
  }
}

async function saveUserSubscriptions(
  kv: KVNamespaceLike,
  userId: string,
  subs: StoredSubscription[]
): Promise<void> {
  const key = `${SUB_KEY_PREFIX}${userId}`
  if (subs.length === 0) {
    await kv.delete(key)
    return
  }
  await kv.put(key, JSON.stringify(subs.slice(0, MAX_SUBS_PER_USER)))
}

function getVapidConfig(env: Env): VapidConfig | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY_JWK) {
    return null
  }
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKeyJwk: env.VAPID_PRIVATE_KEY_JWK,
    subject: env.VAPID_SUBJECT || 'mailto:hitunefactory@gmail.com',
  }
}

async function sendToSubscriptions(
  subs: StoredSubscription[],
  payload: Record<string, unknown>,
  vapid: VapidConfig
): Promise<{
  sent: number
  failed: number
  goneEndpoints: string[]
  statusCodes: number[]
  errors: string[]
}> {
  const results = await Promise.all(
    subs.map(async (sub) => {
      const res = await sendWebPushMessage(sub, payload, vapid, {
        urgency: 'high',
        ttlSeconds: 86400,
      })
      return { endpoint: sub.endpoint, res }
    })
  )

  let sent = 0
  let failed = 0
  const goneEndpoints: string[] = []
  const statusCodes: number[] = []
  const errors: string[] = []

  for (const item of results) {
    statusCodes.push(item.res.status)
    if (item.res.ok) {
      sent += 1
    } else {
      failed += 1
      if (item.res.gone) goneEndpoints.push(item.endpoint)
      if (item.res.error) errors.push(item.res.error)
    }
  }

  return { sent, failed, goneEndpoints, statusCodes, errors }
}

async function handleDeliverRecipient(
  env: Env,
  recipient: PushRecipient,
  vapid: VapidConfig
) {
  const userId = String(recipient.userId || '').trim()
  if (!userId) return { sent: 0, failed: 0, pruned: 0, statusCodes: [], errors: [] }

  const subs = await getUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId)
  if (subs.length === 0) {
    return { sent: 0, failed: 0, pruned: 0, statusCodes: [], errors: [] }
  }

  const pushPayload = {
    notificationId: recipient.notificationId || '',
    userId,
    title: String(recipient.title || 'HI Tune Factory').slice(0, 140),
    message: String(recipient.message || 'নতুন আপডেট রয়েছে').slice(0, 320),
    link: String(recipient.link || '/').slice(0, 300),
    type: recipient.type || 'INFO',
    forceBanner: Boolean(recipient.forceBanner),
    timestamp: Date.now(),
  }

  const outcome = await sendToSubscriptions(subs, pushPayload, vapid)
  if (outcome.goneEndpoints.length > 0) {
    const goneSet = new Set(outcome.goneEndpoints)
    const remaining = subs.filter((s) => !goneSet.has(s.endpoint))
    await saveUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId, remaining)
  }

  return {
    sent: outcome.sent,
    failed: outcome.failed,
    pruned: outcome.goneEndpoints.length,
    statusCodes: outcome.statusCodes,
    errors: outcome.errors,
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url)

    if (!url.pathname.startsWith('/api/push/')) {
      return env.ASSETS.fetch(request)
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request) })
    }

    // GET /api/push/public-key
    if (url.pathname === '/api/push/public-key' && request.method === 'GET') {
      if (!env.VAPID_PUBLIC_KEY) {
        return jsonResponse(request, { error: 'VAPID public key not configured' }, 500)
      }
      return jsonResponse(request, { publicKey: env.VAPID_PUBLIC_KEY })
    }

    // GET /api/push/status?userId=...&endpoint=...
    if (url.pathname === '/api/push/status' && request.method === 'GET') {
      const userId = (url.searchParams.get('userId') || '').trim()
      const endpoint = (url.searchParams.get('endpoint') || '').trim()
      if (!userId) {
        return jsonResponse(request, { subscribed: false, deviceCount: 0 })
      }
      const subs = await getUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId)
      const matched = endpoint ? subs.some((s) => s.endpoint === endpoint) : subs.length > 0
      return jsonResponse(request, {
        subscribed: matched,
        deviceCount: subs.length,
      })
    }

    if (request.method !== 'POST') {
      return jsonResponse(request, { error: 'Method not allowed' }, 405)
    }

    let body: any = null
    try {
      body = await request.json()
    } catch {
      return jsonResponse(request, { error: 'Invalid JSON body' }, 400)
    }

    // POST /api/push/subscribe
    if (url.pathname === '/api/push/subscribe') {
      const userId = String(body?.userId || '').trim()
      const sub = body?.subscription
      if (!userId || userId.length > 128) {
        return jsonResponse(request, { error: 'Missing userId' }, 400)
      }
      if (!isValidSubscription(sub)) {
        return jsonResponse(request, { error: 'Invalid push subscription' }, 400)
      }

      const existing = await getUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId)
      const nowIso = new Date().toISOString()
      const nextSub: StoredSubscription = {
        endpoint: sub.endpoint,
        expirationTime: sub.expirationTime ?? null,
        keys: {
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
        },
        deviceLabel: typeof body?.deviceLabel === 'string' ? body.deviceLabel.slice(0, 80) : undefined,
        updatedAt: nowIso,
      }

      const filtered = existing.filter((s) => s.endpoint !== sub.endpoint)
      const updated = [nextSub, ...filtered].slice(0, MAX_SUBS_PER_USER)
      await saveUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId, updated)
      return jsonResponse(request, { ok: true, deviceCount: updated.length })
    }

    // POST /api/push/unsubscribe
    if (url.pathname === '/api/push/unsubscribe') {
      const userId = String(body?.userId || '').trim()
      const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : ''
      if (!userId) {
        return jsonResponse(request, { error: 'Missing userId' }, 400)
      }

      if (!endpoint) {
        await env.PUSH_SUBSCRIPTIONS.delete(`${SUB_KEY_PREFIX}${userId}`)
        return jsonResponse(request, { ok: true, deviceCount: 0 })
      }

      const existing = await getUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId)
      const remaining = existing.filter((s) => s.endpoint !== endpoint)
      await saveUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId, remaining)
      return jsonResponse(request, { ok: true, deviceCount: remaining.length })
    }

    const vapid = getVapidConfig(env)
    if (!vapid) {
      return jsonResponse(request, { error: 'Push VAPID keys not configured on server' }, 500)
    }

    // POST /api/push/send
    if (url.pathname === '/api/push/send') {
      const list: PushRecipient[] = Array.isArray(body?.recipients)
        ? body.recipients
        : body?.userId
        ? [body as PushRecipient]
        : []

      if (list.length === 0) {
        return jsonResponse(request, { ok: true, sent: 0, failed: 0 })
      }

      // Limit fan-out per call
      const bounded = list.slice(0, 30)
      const outcomes = await Promise.all(
        bounded.map((r) => handleDeliverRecipient(env, r, vapid))
      )

      const summary = outcomes.reduce(
        (acc, cur) => ({
          sent: acc.sent + cur.sent,
          failed: acc.failed + cur.failed,
          pruned: acc.pruned + cur.pruned,
        }),
        { sent: 0, failed: 0, pruned: 0 }
      )

      return jsonResponse(request, { ok: true, ...summary })
    }

    // POST /api/push/test
    if (url.pathname === '/api/push/test') {
      const userId = String(body?.userId || '').trim()
      const delaySec = Math.max(0, Math.min(15, Number(body?.delaySeconds || 0)))
      const directSub = isValidSubscription(body?.subscription) ? body.subscription : null

      if (!userId && !directSub) {
        return jsonResponse(request, { error: 'Missing userId or subscription' }, 400)
      }

      const recipient: PushRecipient = {
        userId: userId || 'test',
        notificationId: `test-${Date.now()}`,
        title: String(body?.title || 'HI Tune Factory — টেস্ট নোটিফিকেশন'),
        message: String(
          body?.message ||
            'দারুণ! অ্যাপ বন্ধ থাকলেও সাউন্ড ও ব্যানারসহ পুশ নোটিফিকেশন ঠিকভাবে কাজ করছে।'
        ),
        link: String(body?.link || '/orders'),
        type: 'INFO',
        forceBanner: true,
      }

      const executeTest = async () => {
        if (directSub) {
          const subs = await getUserSubscriptions(env.PUSH_SUBSCRIPTIONS, userId || 'test')
          const mergedSubs: StoredSubscription[] = subs.some((s) => s.endpoint === directSub.endpoint)
            ? subs
            : [{ ...directSub, updatedAt: new Date().toISOString() }, ...subs]
          const res = await sendToSubscriptions(
            mergedSubs,
            {
              notificationId: recipient.notificationId,
              userId: recipient.userId,
              title: recipient.title,
              message: recipient.message,
              link: recipient.link,
              type: recipient.type,
              forceBanner: true,
              timestamp: Date.now(),
            },
            vapid
          )
          if (res.goneEndpoints.length > 0 && userId) {
            const goneSet = new Set(res.goneEndpoints)
            await saveUserSubscriptions(
              env.PUSH_SUBSCRIPTIONS,
              userId,
              subs.filter((s) => !goneSet.has(s.endpoint))
            )
          }
          return res
        }
        return handleDeliverRecipient(env, recipient, vapid)
      }

      if (delaySec > 0) {
        ctx.waitUntil(
          (async () => {
            await new Promise((resolve) => setTimeout(resolve, delaySec * 1000))
            await executeTest()
          })()
        )
        return jsonResponse(request, { ok: true, scheduled: true, delaySeconds: delaySec })
      }

      const result = await executeTest()
      return jsonResponse(request, {
        ok: result.sent > 0,
        sent: result.sent,
        failed: result.failed,
        statusCodes: result.statusCodes,
        errors: result.errors,
      })
    }

    return jsonResponse(request, { error: 'Not found' }, 404)
  },
}
