import { api } from '../sites/api.js'
import { generateKeyPairSync, sign } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

// In-memory D1 test double. Run the exact migration and SQL, not a stub of
// the application routes. Each batch executes as an indivisible transaction.
export function database() {
  const sqlite = new DatabaseSync(':memory:')
  const folder = new URL('../drizzle/', import.meta.url)
  for (const { tag } of JSON.parse(readFileSync(new URL('meta/_journal.json', folder))).entries) {
    sqlite.exec(readFileSync(new URL(tag + '.sql', folder),'utf8'))
  }
  return adapter(sqlite)
}

export function adapter(sqlite) {
  const counts = { shootRows: 0, shootQueries: 0, statements: 0 }
  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      counts.statements++
      return { bind(...args) {
        return {
          first: async () => stmt.get(...args),
          run: async () => stmt.run(...args),
          exec: () => {
            if (!stmt.columns().length) return { meta: stmt.run(...args) }
            const results = stmt.all(...args)
            if (sql.includes('FROM shoots')) {
              counts.shootQueries++
              counts.shootRows += results.length
            }
            return { results }
          },
        }
      } }
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const rows = statements.map(s => s.exec())
        sqlite.exec('COMMIT')
        return rows
      } catch (e) { sqlite.exec('ROLLBACK'); throw e }
    },
  }
  return { DB, counts, close: () => sqlite.close() }
}

export async function provision(db = database(), initialize = true) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' })
  const env = { ...db, STUDIO_PROVISION_KEY:publicKey.export({ type:'spki', format:'der' }).toString('base64') }
  const admin = { login:'director', password:crypto.randomUUID() }
  const origin = 'https://studio.example'
  const proof = sign('sha256',Buffer.from(JSON.stringify(['studio-provision-v1',origin,admin.login,admin.password])),
    { key:privateKey, dsaEncoding:'ieee-p1363' }).toString('base64')
  if (initialize) {
    const headers = { origin, 'content-type':'application/json', 'x-studio-provision':proof }
    const result = await api(new Request(origin+'/api/login',{ method:'POST', headers, body:JSON.stringify(admin) }),env)
    if (!result.ok) throw Error('Test initialization failed')
    const cookie = result.headers.get('set-cookie').split(';')[0]
    await api(new Request(origin+'/api/logout',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:'{}'}),env)
    delete env.STUDIO_PROVISION_KEY
  }
  return { env, admin, proof }
}
