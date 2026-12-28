import { createApp } from './app.js'

process.umask(0o077)

const demo = process.env.DEMO === '1'
if (demo && process.env.NODE_ENV === 'production') throw new Error('Demo is disabled in production')
const origin = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : ''
if (origin && !origin.startsWith('https://')) throw new Error('APP_ORIGIN requires HTTPS')
const host = process.env.HOST || (demo ? '0.0.0.0' : '127.0.0.1')
const port = Number(process.env.PORT || 3000)
if (!demo && !origin && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  throw new Error('Configure APP_ORIGIN for non-loopback access')
}

const { app, close, disconnect } = await createApp({ demo, origin })
const server = app.listen(port, host, () => {
  if (demo) console.warn('Demo only. Automatic access enabled. Never use real data.')
  console.log(`Kadr listening on ${host}:${server.address().port}`)
})

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  server.close(async () => { await close() })
  disconnect()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
