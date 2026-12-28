import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const cost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummyHash = 'scrypt-v1:' + '0'.repeat(32) + ':' + '0'.repeat(64)

export function fail(status, code) {
  throw Object.assign(new Error(code), { status, code })
}

export const randomToken = () => randomBytes(32).toString('base64url')
export const digest = token => createHash('sha256').update(token).digest('hex')

let active = 0

async function deriveKey(password, salt) {
  // Bound memory use even if requesters come from many different addresses.
  if (active >= 4) fail(429, 'rate_limit')
  active++
  try {
    return await derive(password, Buffer.from(salt, 'hex'), 32, cost)
  } finally {
    active--
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  return 'scrypt-v1:' + salt + ':' + (await deriveKey(password, salt)).toString('hex')
}

export async function verifyPassword(password, hash) {
  // Spend the same cost for an unknown account.
  const [scheme, salt, key] = (hash || dummyHash).split(':')
  if (scheme !== 'scrypt-v1') return false
  return timingSafeEqual(await deriveKey(password, salt), Buffer.from(key, 'hex')) && !!hash
}

export function rateLimiter() {
  const windows = new Map()
  return (key, max, durationMs) => {
    const now = Date.now()
    const old = windows.get(key)
    if (!old || old.expires <= now) {
      if (windows.size > 2000) {
        for (const [k, counter] of windows) if (counter.expires <= now) windows.delete(k)
        if (windows.size > 2000) fail(429, 'rate_limit')
      }
      windows.set(key, { count: 1, expires: now + durationMs })
    } else if (++old.count > max) fail(429, 'rate_limit')
  }
}
