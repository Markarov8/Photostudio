// Entry point reserved for the self-contained Windows installer and launcher.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { checkDatabase, dbFile } from './storage.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const data = path => join(root, path, 'live')

function configure() {
  process.chdir(root)
  const settings = parseEnv(readFileSync(join(root, '.env'), 'utf8'))
  for (const key of ['PORT','OLLAMA_PORT']) {
    if (!/^\d+$/.test(settings[key]) || +settings[key] < 1024 || +settings[key] > 65535) throw Error('Invalid port')
  }
  // Constrain the desktop instance to the selected folder and loopback. A
  // separate server installation may have its own environment on this PC.
  Object.assign(process.env, {
    NODE_ENV: 'production', DEMO: '0', HOST: '127.0.0.1', PORT: settings.PORT,
    APP_ORIGIN: '', TRUST_PROXY: '0', STUDIO_DESKTOP: '1',
    DATA_DIR: resolve(root, 'data'), BACKUP_DIR: resolve(root, 'backups'),
    VAPID_SUBJECT: settings.VAPID_SUBJECT || 'mailto:admin@example.org',
    OLLAMA_MODEL: settings.OLLAMA_MODEL || '', OLLAMA_PORT: settings.OLLAMA_PORT
  })
}

async function provision() {
  // The new director's credentials never appear on a command line or in a
  // log. An anonymous pipe delivers them only to the setup completion page.
  const credentials = execFileSync(process.execPath, ['server/cli.js', 'init', '--private'], {
    cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  })
  const password = credentials.match(/Password: (\S+)/)?.[1]
  const admin = credentials.match(/Admin key: (\S+)/)?.[1]
  if (!password || !admin) throw Error('Credentials missing')
  const { createApp } = await import('./app.js')
  const { app, close } = await createApp()
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    let cookie
    async function call(path, body, extra = {}) {
      const result = await fetch(base + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(6000),
        headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra },
        body: body && JSON.stringify(body)
      })
      if (!result.ok) throw Error('Startup check failed')
      cookie = result.headers.get('set-cookie')?.split(';')[0] || cookie
      return path.startsWith('/api/') ? result.json() : result.text()
    }
    assert.ok((await call('/')).includes('id="root"'))
    assert.ok((await call('/sw.js')).includes('__KADR_STATIC'))
    assert.equal((await call('/api/intake')).allowRequests, false)
    await call('/api/login', { login: 'director', password })
    const state = await call('/api/state')
    assert.ok(state.me?.director && !state.demo && state.tasks.length === 0)
    const info = await call('/api/system', undefined, { 'x-admin-key': admin })
    assert.equal(info.backups.length, 1)
    checkDatabase(join(data('backups'), info.backups[0]))
    await call('/api/logout', {})
    assert.equal((await call('/api/state')).me, null)
  } finally {
    await new Promise(resolve => server.close(resolve))
    await close()
  }
  checkDatabase(dbFile(data('data')))
  process.stdout.write(credentials)
}

async function launch() {
  configure()
  if (process.argv[2] === '--install') return provision()
  const { server, shutdown } = await import('./index.js')
  if (!server.listening) await once(server, 'listening')
  function stop() {
    process.stdin.destroy()
    shutdown()
  }
  process.stdin.once('data', stop)
  process.stdin.once('end', stop)
  process.stdin.once('error', stop)
  process.stdin.resume()
}
launch().catch(error => {
  // Never log a thrown child-process error containing captured output.
  console.error(error.code === 'EADDRINUSE' ? 'Port in use' : 'Desktop startup failed', error.code || error.name)
  process.exitCode = 1
})
