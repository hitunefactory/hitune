export interface WebPushSubscription {
  endpoint: string
  expirationTime?: number | null
  keys: {
    p256dh: string
    auth: string
  }
}

export interface VapidConfig {
  publicKey: string
  privateKeyJwk: string
  subject: string
}

export interface WebPushResult {
  ok: boolean
  status: number
  gone: boolean
  error?: string
}

const textEncoder = new TextEncoder()

export function base64UrlEncode(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  const padded = normalized + '='.repeat(padLen)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0
  for (const c of chunks) total += c.length
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes as Uint8Array<ArrayBuffer>
  }
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

async function hmacSha256(keyBytes: Uint8Array, dataBytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBufferView(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBufferView(dataBytes))
  return new Uint8Array(sig)
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 (aes128gcm content encoding).
 */
export async function encryptWebPushPayload(
  subscription: WebPushSubscription,
  plaintextJson: string
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = base64UrlDecode(subscription.keys.p256dh)
  const authSecretBytes = base64UrlDecode(subscription.keys.auth)

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid client p256dh public key format')
  }
  if (authSecretBytes.length !== 16) {
    throw new Error('Invalid client auth secret length')
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )

  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey))
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  )

  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)))

  // RFC 8291 Section 3.3 / 3.4 key derivation
  const prkKey = await hmacSha256(authSecretBytes, ecdhSecret)
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes
  )
  const ikm = await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([0x01])))

  const prk = await hmacSha256(salt, ikm)
  const cek = (
    await hmacSha256(prk, concatBytes(textEncoder.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])))
  ).slice(0, 16)
  const nonce = (
    await hmacSha256(prk, concatBytes(textEncoder.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])))
  ).slice(0, 12)

  // RFC 8188 final record delimiter 0x02
  const plaintextBytes = textEncoder.encode(plaintextJson)
  const paddedPlaintext = concatBytes(plaintextBytes, new Uint8Array([0x02]))

  const aesKey = await crypto.subtle.importKey('raw', toArrayBufferView(cek), { name: 'AES-GCM' }, false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBufferView(nonce), tagLength: 128 },
      aesKey,
      paddedPlaintext
    )
  )

  // RFC 8188 header: salt(16) || rs(4) || idlen(1) || keyid(65)
  const header = new Uint8Array(new ArrayBuffer(16 + 4 + 1 + asPublicBytes.length))
  header.set(salt, 0)
  const view = new DataView(header.buffer)
  view.setUint32(16, 4096, false)
  header[20] = asPublicBytes.length
  header.set(asPublicBytes, 21)

  return concatBytes(header, ciphertext)
}

let cachedVapidPrivateKey: CryptoKey | null = null
let cachedVapidPrivateKeySource = ''

async function importVapidPrivateKey(jwkStr: string): Promise<CryptoKey> {
  if (cachedVapidPrivateKey && cachedVapidPrivateKeySource === jwkStr) {
    return cachedVapidPrivateKey
  }
  const jwk = JSON.parse(jwkStr) as JsonWebKey
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )
  cachedVapidPrivateKey = key
  cachedVapidPrivateKeySource = jwkStr
  return key
}

/**
 * Generates an RFC 8292 VAPID Authorization header (`vapid t=..., k=...`) for the endpoint origin.
 */
export async function createVapidAuthHeader(
  endpoint: string,
  vapid: VapidConfig
): Promise<string> {
  const audience = new URL(endpoint).origin
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600

  const headerSegment = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const payloadSegment = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud: audience,
        exp,
        sub: vapid.subject,
      })
    )
  )

  const unsignedToken = `${headerSegment}.${payloadSegment}`
  const signingKey = await importVapidPrivateKey(vapid.privateKeyJwk)
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      textEncoder.encode(unsignedToken)
    )
  )

  const jwt = `${unsignedToken}.${base64UrlEncode(sigBytes)}`
  return `vapid t=${jwt}, k=${vapid.publicKey}`
}

/**
 * Encrypts and delivers a single Web Push message to a push service endpoint.
 */
export async function sendWebPushMessage(
  subscription: WebPushSubscription,
  payload: Record<string, unknown>,
  vapid: VapidConfig,
  options?: { urgency?: 'very-low' | 'low' | 'normal' | 'high'; ttlSeconds?: number }
): Promise<WebPushResult> {
  try {
    const encryptedBody = await encryptWebPushPayload(subscription, JSON.stringify(payload))
    const authorization = await createVapidAuthHeader(subscription.endpoint, vapid)

    const response = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        TTL: String(options?.ttlSeconds ?? 86400),
        Urgency: options?.urgency ?? 'high',
      },
      body: encryptedBody,
    })

    if (response.ok) {
      return { ok: true, status: response.status, gone: false }
    }

    const errText = await response.text().catch(() => '')
    const isGone = response.status === 404 || response.status === 410
    return {
      ok: false,
      status: response.status,
      gone: isGone,
      error: errText.slice(0, 200) || `HTTP ${response.status}`,
    }
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      gone: false,
      error: err?.message || 'Push network failure',
    }
  }
}
