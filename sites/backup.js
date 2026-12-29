import { z } from 'zod'
import { fail } from '../shared/errors.js'
import { archiveTables, format, migration, pageRows, signatureInput } from '../shared/cloud-schema.js'

const request = z.strictObject({
  at:z.int().positive(), nonce:z.uuid(), table:z.enum(['all', ...Object.keys(archiveTables)]),
  offset:z.int().min(0).max(100000000), proof:z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
})
const orders = { team_state:'id', team_accounts:'userId', team_activity:'id',
  workspaces:'owner', shoots:'owner,id', receipts:'owner,key' }
const binary = v => Uint8Array.from(atob(v), c => c.charCodeAt(0))

// This route is separate from application sessions, even the director's.
// Proof covers the destination, exact page, time and a single-use nonce.
export async function exportPage(env, origin, input) {
  const parsed = request.safeParse(input)
  if (!env.STUDIO_BACKUP_PUBLIC || !parsed.success) fail(401,'unauthorized')
  const args = parsed.data
  const { table, offset, proof, at, nonce } = args
  const now = Date.now()
  if (Math.abs(now-at) > 120000) fail(401,'unauthorized')
  const key = await crypto.subtle.importKey('spki', binary(env.STUDIO_BACKUP_PUBLIC),
    { name:'ECDSA', namedCurve:'P-256' }, false, ['verify'])
  const bytes = new TextEncoder().encode(signatureInput(origin, args))
  if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,binary(proof),bytes)) fail(401,'unauthorized')
  if (offset % pageRows || (table === 'all' && offset !== 0)) fail(400,'invalid')
  const db = env.DB
  const [, used] = await db.batch([
    db.prepare('DELETE FROM team_limits WHERE expires <= ?').bind(now),
    db.prepare('INSERT OR IGNORE INTO team_limits(bucket,hits,expires) VALUES(?,1,?)').bind('archive:'+nonce,now+250000),
  ])
  if (used.meta.changes !== 1) fail(401,'unauthorized')
  // User input is never interpolated into SQL. One D1 transaction per page.
  const tables = Object.keys(archiveTables).filter(name => table === 'all' || table === name)
  const totals = table === 'all' ? tables.map(name => ', (SELECT count(*) FROM '+name+') AS '+name).join('') : ''
  const [stamp, ...results] = await db.batch([
    db.prepare('SELECT revision,studioId,(SELECT coalesce(max(id),0) FROM team_activity) AS lastEvent' +
      totals + ' FROM team_state WHERE id=?').bind(1),
    ...tables.map(name => db.prepare('SELECT ' + archiveTables[name].join(',') + ' FROM ' + name +
      ' ORDER BY ' + orders[name] + ' LIMIT ? OFFSET ?').bind(pageRows,offset)),
  ])
  if (!stamp.results.length) fail(409,'conflict')
  const { revision, studioId, lastEvent, ...counts } = stamp.results[0]
  return { format, migration, revision, studioId, lastEvent, counts, offset,
    rows:Object.fromEntries(tables.map((name,i) => [name,results[i].results])) }
}
