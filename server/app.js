import express from 'express'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ZodError } from 'zod'
import { makeAudit, atomic, createBackupManager, dataPath, dbFile, initializeDatabase, openDatabase } from './storage.js'
import { digest, fail, hashPassword, rateLimiter } from './security.js'
import { createAccounts } from './users.js'
import { createTasks } from './tasks.js'
import { taskSnapshots } from './state-tasks.js'
import { createCatalog } from './catalog.js'
import { createNotifications } from './notifications.js'
import { createEvents } from './events.js'
import { createSync } from './sync.js'
import { mountSystem } from './system.js'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

function webApp(origin, demo) {
  const app = express()
  app.disable('x-powered-by')
  // Only enable this with a single trusted reverse proxy and no direct access.
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1)
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': [
        "default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
        "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"
      ].join('; ')
    })
    const host = req.get('host')
    if (!origin && !demo && !/^(?:localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host)) fail(403, 'forbidden')
    if (origin && new URL(origin).host !== host) fail(403, 'forbidden')
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // No cross-origin CORS opt-in. Accept only same-origin JSON mutations,
      // never legacy form posts or requests from sibling sites.
      const sender = req.get('origin')
      const expected = origin || req.protocol + '://' + host
      const site = req.get('sec-fetch-site')
      // A preview proxy may rewrite the demo host. The browser's fetch
      // metadata still distinguishes same-origin requests there.
      const proxiedDemo = demo && !origin && site === 'same-origin'
      if ((sender && sender !== expected && !proxiedDemo) || ['cross-site', 'same-site'].includes(site)) {
        fail(403, 'forbidden')
      }
      if (!req.is('application/json')) fail(415, 'invalid')
    }
    next()
  })
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  }, express.json({ limit: '48kb', inflate: false }))
  return app
}

function serveAssets(app) {
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }))
  app.use(express.static(dist, { index: false, redirect: false }))
  app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: dist }))
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof ZodError) return res.status(400).json({ error: 'invalid' })
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ error: error.type ? 'invalid' : error.code || 'invalid' })
    }
    console.error('Request failed:', error.name, error.code || 'internal')
    res.status(500).json({ error: 'internal' })
  })
}

export async function createApp({
  demo = false,
  dir = dataPath(demo),
  backupDir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR, demo ? 'demo' : 'live') : join(dir, 'backups'),
  origin = '',
  send,
  background = true
} = {}) {
  const app = webApp(origin, demo)
  if (demo && !existsSync(dbFile(dir))) {
    initializeDatabase(dir, { demo: true, adminDigest: digest('demo-admin') })
  }
  const db = openDatabase(dir, demo)
  const audit = makeAudit(db)
  const rate = rateLimiter()
  const configRow = db.prepare('SELECT * FROM settings WHERE id=1')
  function config() {
    const row = configRow.get()
    const modelAvailable = !!process.env.OLLAMA_MODEL?.trim()
    return { ...row, modelAvailable, allowRequests: !!row.allowRequests, useModel: modelAvailable && !!row.useModel }
  }
  const timeZone = () => config().timeZone
  const backup = createBackupManager({ db, dir: backupDir, audit, interval: () => config().intervalDays })
  const sync = createSync(db)
  const events = createEvents(db)
  const accounts = createAccounts({ db, audit, demo, rate, secure: origin.startsWith('https://') })
  const catalog = createCatalog({ db, audit, mutation: sync.mutation })
  const tasks = createTasks({
    db, audit, rate, config, accounts, catalog, mutation: sync.mutation,
    changed: (...args) => notifications.changed(...args)
  })
  const notifications = createNotifications({
    db, mutation: sync.mutation, allUsers: accounts.allUsers, allTasks: tasks.allTasks, timeZone, demo, send, onReminder: events.notify
  })

  if (demo && !accounts.allUsers().length) {
    const { seed } = await import('./seed.js')
    const hash = await hashPassword('demo-password')
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timeZone() }).format(new Date())
    atomic(db, () => seed({
      createUser: values => accounts.createUser({ director: false, video: false, photo: false, ...values }, hash, true),
      createTask: values => tasks.createTask(values, { fixture: true }),
      createClass: catalog.createClass, today
    }))
  }

  app.use('/api', sync.requireStudio)
  // The client-facing form never needs the studio's private state or a session.
  app.get('/api/intake', (_req, res) => {
    res.json({ me: null, studioId: sync.studioId, timeZone: timeZone(), allowRequests: config().allowRequests })
  })
  const currentTasks = taskSnapshots(db, tasks.allTasks, events.revision)
  app.use(accounts.identify)
  app.get('/api/state', (req, res) => {
    const base = { me: req.user || null, studioId: sync.studioId, timeZone: timeZone(), demo, allowRequests: config().allowRequests }
    if (!req.user) return res.json(base)
    // Authenticate before checking freshness. Never accept another session's
    // cache validator, even for the same staff member.
    const snapshot = currentTasks(req)
    if (!snapshot) return res.status(204).end()
    res.json({
      ...base, ...snapshot, sessionExpiresAt: req.sessionExpiresAt, users: accounts.allUsers(),
      ...catalog.state(), ...notifications.state(req.user, req.sessionId)
    })
  })
  app.use('/api', events.onWrite)
  accounts.mountPublic(app)
  tasks.mountPublic(app)
  app.use('/api', accounts.requireAuth, sync.requireActor)
  app.get('/api/events', events.subscribe)
  accounts.mountPrivate(app, tasks.releaseIneligible)
  tasks.mountPrivate(app)
  catalog.mount(app)
  app.use('/api', notifications.routes)
  mountSystem(app, { db, backup, audit, rate, config })
  serveAssets(app)

  async function maintain() {
    try {
      db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
      await backup.tick()
    } catch (error) {
      console.error('Database maintenance failed:', error.code || error.name)
    }
  }

  let timer
  if (background) {
    await maintain()
    notifications.start()
    timer = setInterval(maintain, 60 * 60 * 1000)
    timer.unref()
  }
  async function close() {
    events.disconnect()
    clearInterval(timer)
    await notifications.stop()
    try { await backup.pending() } finally { db.close() }
  }
  return { app, close, db, notifications, disconnect: events.disconnect }
}
