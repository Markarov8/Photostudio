import { z } from 'zod'

// An endpoint comes from a browser, but the client can also call this API by
// hand. Never turn a subscription into an arbitrary server-side HTTP request.
function knownPushService(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password ||
        url.port || url.hash || url.href !== value || url.pathname === '/') return false
    const host = url.hostname
    if (host === 'fcm.googleapis.com') return /^\/(fcm\/send|wp)\/.+/.test(url.pathname)
    if (host === 'updates.push.services.mozilla.com') return url.pathname.startsWith('/wpush/')
    if (host === 'web.push.apple.com') return true
    return host.endsWith('.notify.windows.com') && url.pathname === '/w/'
  } catch {
    return false
  }
}

function key(size) {
  return z.string().max(100).regex(/^[A-Za-z0-9_-]+={0,2}$/)
    .refine(value => Buffer.from(value, 'base64url').length === size)
}

export const pushSubscription = z.object({
  endpoint: z.string().max(4096).refine(knownPushService),
  keys: z.object({ p256dh: key(65), auth: key(16) }),
})
