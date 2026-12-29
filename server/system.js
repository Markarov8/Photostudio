import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { asDirector } from './users.js'
import { atomic } from './storage.js'
import { digest, fail } from './security.js'

const settings = z.strictObject({
  allowRequests: z.boolean().optional(),
  useModel: z.boolean().optional(),
  intervalDays: z.int().min(1).max(365),
  timeZone: z.string().max(80).refine(zone => {
    try {
      return !!new Intl.DateTimeFormat('en', { timeZone: zone })
    } catch {
      return false
    }
  })
})

export function mountSystem(app, { db, backup, audit, rate, config }) {
  // Separate, narrow permission. No backup keys or model settings are exposed.
  app.post('/api/intake/settings', asDirector, (req, res) => {
    const { allowRequests } = z.strictObject({ allowRequests: z.boolean() }).parse(req.body)
    atomic(db, () => {
      db.prepare('UPDATE settings SET allowRequests=? WHERE id=1').run(+allowRequests)
      audit(req.user.id, 'intake', +allowRequests)
    })
    res.json({ allowRequests })
  })
  app.use('/api/system', asDirector, (req, _res, next) => {
    const key = req.get('x-admin-key') || ''
    if (!timingSafeEqual(Buffer.from(digest(key)), Buffer.from(config().adminDigest))) {
      rate('admin:' + req.user.id, 8, 300000)
      audit(req.user.id, 'admin_failed')
      fail(403, 'forbidden')
    }
    next()
  })
  app.get('/api/system', (_req, res) => {
    const { intervalDays, timeZone, allowRequests, useModel, modelAvailable } = config()
    const files = backup.list()
    res.json({
      intervalDays, timeZone, allowRequests, useModel, modelAvailable,
      lastBackup: files.length ? new Date(files[0].at).toISOString() : null,
      backups: files.map(snapshot => snapshot.name),
      audit: db.prepare('SELECT at, actor, action, detail FROM audit ORDER BY id DESC LIMIT 200').all()
    })
  })

  app.post('/api/system', (req, res) => {
    const { intervalDays, timeZone, allowRequests, useModel } = settings.parse(req.body)
    if (useModel && !config().modelAvailable) fail(400, 'invalid')
    atomic(db, () => {
      db.prepare(`UPDATE settings SET intervalDays=?,timeZone=?,
        allowRequests=COALESCE(?,allowRequests),useModel=COALESCE(?,useModel)`)
        .run(intervalDays, timeZone, allowRequests === undefined ? null : +allowRequests, useModel === undefined ? null : +useModel)
      const current = config()
      audit(req.user.id, 'system', [intervalDays, timeZone, +current.allowRequests, +current.useModel].join(' / '))
    })
    res.json({ ok: true })
  })

  app.post('/api/system/backup', async (req, res) => {
    rate('backup:' + req.user.id, 3, 60000)
    const name = await backup.run(req.user.id)
    res.json({ name })
  })
}
