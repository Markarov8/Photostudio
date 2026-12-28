import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { createApp } from '../server/app.js'

export const studioTask = {
  title: 'Вручение дипломов', date: '2034-05-01', time: '10:00', customer: 'Иванова',
  contact: 'a@example.org', location: 'Зал', photo: true, video: false, kind: 'report', notes: ''
}
export const staffPassword = 'Very long password for test 1'

// Node runs t.after hooks FIFO. Close database handles before removing the
// test directory, including on Windows where open files cannot be removed.
const stacks = new WeakMap()
function dispose(t, fn) {
  if (!stacks.has(t)) {
    const stack = []
    stacks.set(t, stack)
    t.after(async () => {
      for (const cleanup of stack.reverse()) await cleanup()
    })
  }
  stacks.get(t).push(fn)
}

export function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'kadr-'))
  dispose(t, () => rmSync(root, { force: true, recursive: true }))
  return root
}

export function cli(root, ...args) {
  const stdout = execFileSync(process.execPath, ['server/cli.js', ...args], {
    encoding: 'utf8', env: { ...process.env, DATA_DIR: root }, stdio: 'pipe'
  })
  return {
    password: stdout.match(/[Pp]assword: (.+)/)?.[1],
    key: stdout.match(/[Aa]dmin key: (.+)/)?.[1]
  }
}

export async function server(t, options = {}) {
  const { app, close, disconnect, db, notifications } = await createApp({ background: false, ...options })
  const listener = app.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const base = 'http://127.0.0.1:' + listener.address().port
  async function stop() {
    if (!listener.listening) return
    disconnect()
    await new Promise(resolve => listener.close(resolve))
    await close()
  }
  dispose(t, stop)
  function client() {
    let cookie
    const call = async (path, body, expected = 200, headers = {}) => {
      const result = await fetch(base + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }
      })
      const json = await result.json()
      if (expected !== null) assert.equal(result.status, expected, path + ' ' + (json.error || ''))
      const set = result.headers.get('set-cookie')
      if (set) {
        assert.match(set, /HttpOnly/)
        assert.match(set, /SameSite=Lax/)
        cookie = set.split(';')[0]
      }
      return json
    }
    call.cookie = () => cookie
    return call
  }
  return { client, db, base, notifications, disconnect, stop }
}

export async function install(t, background = false) {
  const root = temporary(t)
  const { key, password } = cli(root, 'init')
  const dir = join(root, 'live')
  const instance = await server(t, { dir, background, backupDir: join(dir, 'backups') })
  const director = instance.client()
  await director('login', { login: 'director', password })
  return { ...instance, director, password, key, root, dir }
}

export async function employee(studio, login, photo, video) {
  const profile = { name: login, login, photo, video, director: false }
  const created = await studio.director('users', { ...profile, password: staffPassword })
  const call = studio.client()
  await call('login', { login, password: staffPassword })
  return { profile: { ...profile, active: true }, id: created.id, call }
}
