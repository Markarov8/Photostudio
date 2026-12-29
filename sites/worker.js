import { api } from './api.js'

// Replaced at build time with just the public web application. No source,
// credentials, local accounts, backups or environment files are packaged.
const assets = __STUDIO_ASSETS__
const security = {
  'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
}
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname
    if (path.startsWith('/api/')) return api(req, env)
    if (!['GET','HEAD'].includes(req.method)) return new Response(null, { status: 405 })
    const key = ['/', '/request', '/request/'].includes(path) ? '/index.html' : path
    if (!Object.hasOwn(assets, key)) return new Response(null, { status: 404 })
    const [type, bytes] = assets[key]
    return new Response(req.method === 'HEAD' ? null : Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), {
      headers: { ...security, 'content-type': type,
        'cache-control': key.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache' }
    })
  }
}
