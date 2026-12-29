import { z } from 'zod'
import { atomic, DAY } from './storage.js'
import { digest, fail, hashPassword, randomToken, verifyPassword } from './security.js'

const login = z.string().trim().toLowerCase().regex(/^[a-z0-9._@-]{3,80}$/)
const password = z.string().min(12).max(128).refine(p => p.trim().length >= 12)
const credentials = z.strictObject({ login, password: z.string().max(128) })
const profile = z.strictObject({
  name: z.string().trim().min(1).max(80), login,
  director: z.boolean(), photo: z.boolean(), video: z.boolean()
})
const create = profile.extend({ password })
const update = profile.extend({ active: z.boolean(), password: password.optional() })
const lifetime = 30 * DAY

function publicUser({ id, name, login, director, photo, video, active }) {
  return { id, name, login, director: !!director, photo: !!photo, video: !!video, active: !!active }
}

export function asDirector(req, _res, next) {
  if (!req.user.director) fail(403, 'forbidden')
  next()
}

export const positiveId = value => z.coerce.number().int().positive().parse(value)

export function createAccounts({ db, audit, demo, rate, secure }) {
  const name = secure ? '__Host-kadr' : demo ? 'kadr_demo' : process.env.STUDIO_DESKTOP === '1' ? 'kadr_desktop_' + Number(process.env.PORT) : 'kadr'
  const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: lifetime }
  const lookup = db.prepare('SELECT * FROM users WHERE id=?')
  const byLogin = db.prepare('SELECT * FROM users WHERE login=?')
  const allUsers = () => db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser)
  const sessionUser = db.prepare(`
    SELECT users.*, sessions.expires FROM users JOIN sessions ON sessions.userId = users.id
    WHERE sessions.id=? AND expires>? AND active=1
  `)

  function createUser(value, hash, fixture = false) {
    const { name, login, director, photo, video } = profile.parse(value)
    if (!director && !photo && !video) fail(400, 'invalid')
    if (byLogin.get(login)) fail(409, 'duplicate')
    return db.prepare(`INSERT INTO users(name,login,hash,director,photo,video,active,fixture)
                       VALUES(?,?,?,?,?,?,1,?)`)
      .run(name, login, hash, +director, +photo, +video, +fixture).lastInsertRowid
  }

  function identify(req, res, next) {
    const value = req.get('cookie')?.split(/;\s*/).find(pair => pair.startsWith(name + '='))?.slice(name.length + 1)
    if (demo && !value && req.method === 'GET' && req.path === '/api/state') {
      startSession(req, res, lookup.get(1))
    } else if (value) {
      req.sessionId = digest(value)
      const user = sessionUser.get(req.sessionId, Date.now())
      if (user) {
        req.user = publicUser(user)
        req.sessionExpiresAt = user.expires
      }
    }
    next()
  }

  function startSession(req, res, user) {
    const token = randomToken()
    if (req.sessionId) db.prepare('DELETE FROM sessions WHERE id=?').run(req.sessionId)
    req.sessionId = digest(token)
    req.user = publicUser(user)
    req.sessionExpiresAt = Date.now() + lifetime
    db.prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)').run(req.sessionId, user.id, req.sessionExpiresAt)
    res.cookie(name, token, cookie)
    audit(user.id, 'login')
  }

  function requireAuth(req, _res, next) {
    if (!req.user) fail(401, 'unauthorized')
    next()
  }

  // Check again after awaiting a slow hash or parser. A director could revoke
  // this account, change its role, or reset the password in the meantime.
  function recheck(req) {
    const user = sessionUser.get(req.sessionId, Date.now())
    if (!user || user.id !== req.user?.id) fail(401, 'unauthorized')
    return publicUser(user)
  }

  function mountPublic(app) {
    app.post('/api/login', async (req, res) => {
      rate('login:' + req.ip, 40, 60000)
      const { login, password } = credentials.parse(req.body)
      rate('account:' + login, 10, 300000)
      const user = byLogin.get(login)
      const verified = await verifyPassword(password, user?.hash)
      const current = byLogin.get(login)
      if (!verified || !current?.active || current.hash !== user.hash || current.id !== user.id) {
        audit(null, 'login_failed')
        fail(401, 'login')
      }
      atomic(db, () => startSession(req, res, current))
      res.json(req.user)
    })
    if (demo) {
      app.post('/api/demo', (req, res) => {
        const { id } = z.strictObject({ id: z.int().positive() }).parse(req.body)
        const user = lookup.get(id)
        if (!user?.active) fail(404, 'not_found')
        atomic(db, () => startSession(req, res, user))
        res.json(req.user)
      })
    }
  }

  function mountPrivate(app, releaseIneligible) {
    app.post('/api/logout', (req, res) => {
      db.prepare('DELETE FROM sessions WHERE id=?').run(req.sessionId)
      audit(req.user.id, 'logout')
      if (demo) res.cookie(name, 'out', cookie)
      else res.clearCookie(name, { path: '/', secure, httpOnly: true, sameSite: cookie.sameSite })
      res.json({ ok: true })
    })

    app.post('/api/password', async (req, res) => {
      rate('password:' + req.user.id, 10, 300000)
      const body = z.strictObject({ password: z.string().max(128), newPassword: password }).parse(req.body)
      const account = lookup.get(req.user.id)
      if (!await verifyPassword(body.password, account.hash)) fail(401, 'login')
      const hash = await hashPassword(body.newPassword)
      recheck(req)
      atomic(db, () => {
        db.prepare('UPDATE users SET hash=? WHERE id=?').run(hash, account.id)
        db.prepare('DELETE FROM sessions WHERE userId=?').run(account.id)
        audit(account.id, 'password')
        startSession(req, res, lookup.get(account.id))
      })
      res.json({ ok: true })
    })

    app.post('/api/users', asDirector, async (req, res) => {
      const { password, ...user } = create.parse(req.body)
      const hash = await hashPassword(password)
      if (!recheck(req).director) fail(403, 'forbidden')
      const id = atomic(db, () => {
        const id = createUser(user, hash)
        audit(req.user.id, 'add_user', id)
        return id
      })
      res.json(publicUser(lookup.get(id)))
    })

    app.post('/api/users/:id', asDirector, async (req, res) => {
      const id = positiveId(req.params.id)
      const { name, login, director, photo, video, active, password } = update.parse(req.body)
      if (!director && !photo && !video) fail(400, 'invalid')
      const replacement = password ? await hashPassword(password) : null
      if (!recheck(req).director) fail(403, 'forbidden')
      const current = lookup.get(id)
      if (!current) fail(404, 'not_found')
      // Keep at least this director able to sign in and protect sample profiles.
      if ((req.user.id === id && (!active || !director || replacement)) ||
          (current.fixture && (!active || +director !== current.director || +photo !== current.photo ||
            +video !== current.video || replacement || login !== current.login))) fail(403, 'forbidden')
      const existing = byLogin.get(login)
      if (existing && existing.id !== id) fail(409, 'duplicate')
      atomic(db, () => {
        db.prepare('UPDATE users SET name=?,login=?,director=?,photo=?,video=?,active=?,hash=? WHERE id=?')
          .run(name, login, +director, +photo, +video, +active, replacement ?? current.hash, id)
        if (!active || replacement || +director !== current.director) {
          db.prepare('DELETE FROM sessions WHERE userId=?').run(id)
        }
        releaseIneligible(publicUser(lookup.get(id)), req.user.id)
        audit(req.user.id, 'edit_user', id)
      })
      res.json(publicUser(lookup.get(id)))
    })
  }
  return { identify, requireAuth, recheck, mountPublic, mountPrivate, allUsers, createUser }
}
