// Application credentials are independent of visits to the public Site.
// The only initial account is provisioned out of band by the operator.
import { compareSync, hashSync } from 'bcryptjs'
import { z } from 'zod'
import { fail } from '../shared/errors.js'
import { initial } from './studio.js'

const encoder = new TextEncoder()
const cookie = '__Host-studio-session'
const lifetime = 7 * 86400
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const digest = async text => base64(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
const loginName = z.string().trim().toLowerCase().regex(/^[a-z0-9._@-]{3,80}$/)
// Reject overlong UTF-8 before hashing or comparison. Never silently truncate.
const current = z.string().min(1).max(72).refine(p => encoder.encode(p).length <= 72 && !p.includes('\0'))
const password = current.refine(p => p.trim().length >= 12)
const credentials = z.strictObject({ login: loginName, password: current })
const replacement = z.strictObject({ password: current, newPassword: password })
const member = z.strictObject({
  name: z.string().trim().min(1).max(80), login: loginName, director: z.boolean(),
  photo: z.boolean(), video: z.boolean(), active: z.boolean(), password: password.optional(),
})

const passwordHash = value => hashSync(password.parse(value), 10)

function sessionCookie(value = '') {
  return cookie + '=' + value + '; Path=/; Max-Age=' + (value ? lifetime : 0) + '; HttpOnly; Secure; SameSite=Lax'
}
export async function tokenOf(req) {
  const item = (req.headers.get('cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith(cookie + '='))
  const value = item?.slice(cookie.length + 1)
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : ''
}

export const live = ' FROM team_sessions ss JOIN team_accounts acct ON acct.userId=ss.userId' +
  ' AND acct.version=ss.version AND acct.active=1 WHERE ss.digest=? AND ss.expires>?'
export const guard = ' WHERE EXISTS (SELECT 1 FROM team_state WHERE id=1 AND revision=?)'
const recorded = ' WHERE EXISTS (SELECT 1 FROM team_sessions WHERE digest=?)'
export function activity(db, actor, action, target = null, clause = '', ...params) {
  return [
    db.prepare('INSERT INTO team_activity(at,actor,action,target) SELECT ?,?,?,?' + clause)
      .bind(Date.now(), actor, action, target, ...params),
    db.prepare('DELETE FROM team_activity WHERE id <= (SELECT max(id) - 500 FROM team_activity)').bind(),
  ]
}
export async function history(db, token) {
  const rows = await db.batch([
    db.prepare('SELECT ss.userId' + live).bind(token, Date.now()),
    db.prepare('SELECT id,at,actor,action,target FROM team_activity WHERE EXISTS (SELECT 1' +
      live + ' AND ss.userId=1) ORDER BY id DESC LIMIT 100').bind(token, Date.now()),
  ])
  if (!rows[0].results[0]) fail(401, 'unauthorized')
  if (rows[0].results[0].userId !== 1) fail(403, 'forbidden')
  return { entries:rows[1].results }
}

// Atomic, expiring counters are effective across Worker instances. Only the
// platform address is used. Do not trust a browser-supplied forwarding chain.
export async function limit(db, req, kind, login) {
  const now = Date.now()
  const address = req.headers.get('cf-connecting-ip')
  const buckets = [[kind + ':network:' + (address || 'shared'), kind === 'request' ? 12 : 40, 60000]]
  if (login) buckets.push([kind + ':account:' + login, 10, 300000])
  const keys = await Promise.all(buckets.map(([label]) => digest(label)))
  const counters = await db.batch([
    db.prepare('DELETE FROM team_limits WHERE expires <= ?').bind(now),
    ...buckets.map(([, , window], i) => db.prepare(
      'INSERT INTO team_limits(bucket,hits,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits'
    ).bind(keys[i], now + window)),
  ])
  if (buckets.some(([, max], i) => counters[i+1].results[0].hits > max)) fail(429,'rate_limit')
  return keys[1]
}

// Public-key provisioning is possible only before the very first login.
// The Site receives a public verification key through operator settings.
// Its private counterpart stays on the operator's machine. No signup route.
async function bootstrap(env, req, account) {
  const db = env.DB
  const proof = req.headers.get('x-studio-provision')
  if (!env.STUDIO_PROVISION_KEY || account.login !== 'director' || !proof || proof.length !== 88)
    fail(401, 'login')
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('spki', decode(env.STUDIO_PROVISION_KEY),
    { name:'ECDSA', namedCurve:'P-256' }, false, ['verify'])
  const payload = JSON.stringify(['studio-provision-v1', new URL(req.url).origin, account.login, account.password])
  let valid = false
  try {
    valid = await crypto.subtle.verify({ name:'ECDSA', hash:'SHA-256' }, key, decode(proof), encoder.encode(payload))
  } catch { /* malformed signature */ }
  if (!valid) fail(401, 'login')
  const hash = passwordHash(account.password)
  const state = initial()
  // The random studioId also guards the account insert during concurrent
  // first logins. A later deploy can never reset or re-create the director.
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO team_state(id,studioId,allowRequests,revision,data,nextCheck) VALUES(1,?,0,?,?,0)')
      .bind(state.studioId, crypto.randomUUID(), JSON.stringify(state)),
    db.prepare('INSERT INTO team_accounts(userId,login,hash,active,version) SELECT 1,?,?,1,? FROM team_state WHERE id=1 AND studioId=?')
      .bind(state.users[0].login, hash, crypto.randomUUID(), state.studioId),
  ])
}

async function issue(db, userId, version, previous, counter, update) {
  const value = base64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
  const token = await digest(value)
  const now = Date.now()
  const writes = []
  if (update) writes.push(
    db.prepare('UPDATE team_accounts SET hash=?,version=? WHERE userId=? AND version=? AND EXISTS (SELECT 1' + live + ')')
      .bind(update.hash, version, userId, update.version, previous, now),
  )
  writes.push(
    db.prepare('INSERT INTO team_sessions(digest,userId,version,client,expires) SELECT ?,userId,version,?,? FROM team_accounts WHERE userId=? AND version=? AND active=1')
      .bind(token, crypto.randomUUID(), now + lifetime * 1000, userId, version),
    ...activity(db, userId, update ? 'password' : 'login', null, recorded, token),
    db.prepare('DELETE FROM team_sessions WHERE expires <= ?').bind(now),
    db.prepare('DELETE FROM team_sessions WHERE (digest=? OR (userId=? AND version<>?)) AND EXISTS (SELECT 1 FROM team_sessions WHERE digest=?)')
      .bind(previous, userId, version, token),
    db.prepare('DELETE FROM team_limits WHERE bucket=? AND EXISTS (SELECT 1 FROM team_sessions WHERE digest=?)').bind(counter, token),
  )
  const result = await db.batch(writes)
  if (result[0].meta.changes !== 1) fail(401, 'login')
  return sessionCookie(value)
}

export async function signIn(env, req, body, previous) {
  const db = env.DB
  const { login, password } = credentials.parse(body)
  const key = await limit(db, req, 'login', login)
  // Always verify a full hash, including for unknown names and inactive users.
  const read = db.prepare('SELECT userId,login,hash,version,active FROM team_accounts WHERE userId=1 OR login=? ORDER BY userId DESC LIMIT 1').bind(login)
  let account = await read.first()
  if (!account) {
    await bootstrap(env, req, { login, password })
    account = await read.first()
  }
  if (!account || !compareSync(password, account.hash) || account.login !== login || !account.active)
    fail(401, 'login')
  return issue(db, account.userId, account.version, previous, key)
}

export async function signOut(db, token) {
  if (token) await db.batch([
    db.prepare('INSERT INTO team_activity(at,actor,action) SELECT ?,ss.userId,?' + live).bind(Date.now(), 'logout', token, Date.now()),
    db.prepare('DELETE FROM team_sessions WHERE digest=?').bind(token),
  ])
  return sessionCookie()
}

export async function changePassword(env, req, body, token) {
  const db = env.DB
  const found = await db.prepare('SELECT acct.userId,acct.hash,acct.version' + live).bind(token, Date.now()).first()
  if (!found) fail(401, 'unauthorized')
  const { password, newPassword } = replacement.parse(body)
  const key = await limit(db, req, 'password', String(found.userId))
  if (!compareSync(password, found.hash)) fail(401, 'login')
  if (password === newPassword) fail(400, 'invalid')
  const hash = passwordHash(newPassword)
  return issue(db, found.userId, crypto.randomUUID(), token, key, { hash, version:found.version })
}

export function prepareMember(path, body, actor) {
  if (actor.id !== 1 || !actor.director) fail(403, 'forbidden')
  const editing = path !== 'users'
  const { password, ...fields } = member.parse(editing ? body : { active:true, ...body })
  const self = path === 'users/1'
  if (fields.director !== self || (self && (!fields.active || password))) fail(403, 'forbidden')
  if ((!editing && (!password || !fields.active)) || (!fields.photo && !fields.video && !self)) fail(400, 'invalid')
  return { fields, hash:password ? passwordHash(password) : '' }
}

export function accountWrites(db, user, prior, hash, token) {
  const { id, login, active } = user
  if (!prior) return [
    db.prepare('INSERT INTO team_accounts(userId,login,hash,active,version) SELECT ?,?,?,?,?' + guard)
      .bind(id, login, hash, +active, crypto.randomUUID(), token),
  ]
  const invalidate = !!hash || prior.active !== active || (id !== 1 && prior.login !== login)
  return [
    db.prepare('UPDATE team_accounts SET login=?,active=?,hash=coalesce(?,hash),version=coalesce(?,version) WHERE userId=? AND EXISTS (SELECT 1 FROM team_state WHERE id=1 AND revision=?)')
      .bind(login, +active, hash || null, invalidate ? crypto.randomUUID() : null, id, token),
    ...(invalidate ? [db.prepare('DELETE FROM team_sessions WHERE userId=? AND EXISTS (SELECT 1 FROM team_state WHERE id=1 AND revision=?)')
      .bind(id, token)] : []),
  ]
}
