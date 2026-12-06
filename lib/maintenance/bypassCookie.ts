/**
 * The maintenance-mode admin bypass cookie (maintenance mode MM-1; SA R-2, D-4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT IS
 *
 * `ap_maintenance_bypass=v1.<expiresAtEpochSeconds>.<HMAC-SHA256, base64url>`,
 * issued by `GET /api/admin/maintenance/bypass` (behind `requireAdmin`) and
 * checked by the maintenance gate in middleware. It lifts ONLY the maintenance
 * gate: every page and route behind it still runs its own auth and admin
 * checks, so a leaked cookie grants reach during a window, never data.
 * Rotating `MAINTENANCE_BYPASS_SECRET` revokes every cookie.
 *
 * WHY WEB CRYPTO ONLY
 *
 * Shared by the Node route and the Edge middleware. `crypto.subtle` and
 * `btoa`/`atob` exist in both (and in Jest's Node environment); `Buffer` and
 * `node:crypto` do not exist at the Edge. Kept apart from the gate module so
 * the Node route never bundles `@vercel/global-config`.
 *
 * FAIL CLOSED
 *
 * Anything unexpected (no secret, a short secret, a malformed value, a bad
 * signature, an expiry in the past or too far ahead) means "no bypass".
 * `verifyBypassCookie` never throws.
 *
 * Nothing runs at import; the secret is read on each call.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const BYPASS_COOKIE_NAME = 'ap_maintenance_bypass'

/** 12 hours: long enough for a window, short enough that a lost cookie ages out. */
export const BYPASS_TTL_SECONDS = 43200

/** Clock skew tolerated between the issuing instance and the checking one. */
const FUTURE_SKEW_SECONDS = 60

/**
 * D-4: a secret under 32 characters is treated as missing. An HMAC keyed by a
 * short secret can be brute-forced offline from a single issued cookie.
 */
const MIN_SECRET_LENGTH = 32

const VERSION = 'v1'

/** HMAC-SHA256 is 32 bytes, which is 43 base64url characters without padding. */
const SIGNATURE_RE = /^[A-Za-z0-9_-]{43}$/
const EXPIRY_RE = /^[0-9]{1,12}$/

const encoder = new TextEncoder()

let cachedKey: { secret: string; key: Promise<CryptoKey> } | null = null

function usableSecret(): string | null {
  const secret = process.env.MAINTENANCE_BYPASS_SECRET
  if (!secret || secret.length < MIN_SECRET_LENGTH) return null
  return secret
}

/** Memoised per isolate, keyed by the secret, so a rotation needs no cold start. */
function keyFor(secret: string): Promise<CryptoKey> {
  if (cachedKey && cachedKey.secret === secret) return cachedKey.key
  const key = crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
  cachedKey = { secret, key }
  return key
}

/** The cookie name is folded in as a domain separator, so no other use of this secret can be replayed here. */
function signedMessage(expiresAt: number): BufferSource {
  return encoder.encode(`${BYPASS_COOKIE_NAME}.${VERSION}.${expiresAt}`)
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): BufferSource {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** A fresh cookie value, or null when the secret is missing or too short. */
export async function signBypassCookie(
  nowSeconds: number
): Promise<{ value: string; expiresAt: number } | null> {
  const secret = usableSecret()
  if (!secret) return null

  const expiresAt = Math.floor(nowSeconds) + BYPASS_TTL_SECONDS
  const signature = await crypto.subtle.sign('HMAC', await keyFor(secret), signedMessage(expiresAt))
  return { value: `${VERSION}.${expiresAt}.${toBase64Url(new Uint8Array(signature))}`, expiresAt }
}

/** True only for an unexpired cookie signed with the current secret. Never throws. */
export async function verifyBypassCookie(value: string | undefined, nowSeconds: number): Promise<boolean> {
  try {
    if (!value) return false
    const secret = usableSecret()
    if (!secret) return false

    const parts = value.split('.')
    if (parts.length !== 3) return false
    const [version, expiryText, signatureText] = parts
    if (version !== VERSION) return false
    if (!EXPIRY_RE.test(expiryText) || !SIGNATURE_RE.test(signatureText)) return false

    const expiresAt = Number(expiryText)
    if (expiresAt <= nowSeconds) return false
    if (expiresAt > nowSeconds + BYPASS_TTL_SECONDS + FUTURE_SKEW_SECONDS) return false

    // Constant-time comparison inside Web Crypto; never a string compare.
    return await crypto.subtle.verify(
      'HMAC',
      await keyFor(secret),
      fromBase64Url(signatureText),
      signedMessage(expiresAt)
    )
  } catch {
    // Fail closed: a cookie we cannot check is not a bypass.
    return false
  }
}
