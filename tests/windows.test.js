import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setup } from '../server/windows-setup.js'
import { openDatabase } from '../server/storage.js'
import { verifyPassword, digest } from '../server/security.js'

function profile(t) {
  const local = mkdtempSync(join(tmpdir(), 'Фотостудия на Legion ! '))
  t.after(() => rmSync(local, { recursive: true, force: true }))
  return local
}

test('Windows first run creates private production data once, keeps credentials off disk and preserves accounts', async t => {
  const local = profile(t)
  let output
  const started = setup(local, env => {
    const cli = fileURLToPath(new URL('../server/cli.js', import.meta.url))
    output = execFileSync(process.execPath, [cli,'init'], {env: {...process.env,...env}, encoding:'utf8'})
  })
  assert.equal(started.first,true)
  assert.equal(started.url,'http://127.0.0.1:3000')
  const password = output.match(/Password: (\S+)/)[1]
  const admin = output.match(/Admin key: (\S+)/)[1]
  const config = readFileSync(started.config,'utf8')
  assert.ok(!config.includes(password) && !config.includes(admin))
  assert.deepEqual(readdirSync(join(local,'Photostudio')).sort(),['.env','data'])
  writeFileSync(started.config, config + '\nDEMO=1\nHOST=0.0.0.0\nAPP_ORIGIN=https://photos.example.org\n')
  const next = setup(local, () => assert.fail('Reinitialization'))
  assert.equal(next.first,false)
  assert.equal(next.env.HOST,'127.0.0.1')
  assert.equal(next.env.DEMO,'0')
  assert.equal(next.env.NODE_ENV,'production')
  assert.equal(next.url,'https://photos.example.org')
  assert.equal(next.env.DATA_DIR,started.env.DATA_DIR)
  const db = openDatabase(join(next.env.DATA_DIR,'live'))
  try {
    const director = db.prepare('SELECT * FROM users WHERE director=1').get()
    assert.equal(director.login,'director')
    assert.ok(await verifyPassword(password,director.hash))
    const row = db.prepare('SELECT * FROM settings').get()
    assert.equal(row.adminDigest,digest(admin))
    assert.equal(row.intervalDays,14)
    assert.equal(row.demo,0)
  } finally { db.close() }
})

test('Windows launcher refuses to start over a lost database, missing configuration or unsafe URL', t => {
  const local = profile(t)
  const stop = () => assert.fail('Unexpected init')
  assert.throws(() => setup('',stop),/LOCALAPPDATA/)
  assert.throws(() => setup(local,()=>{}),/База не найдена/)
  assert.throws(() => setup(local,stop),/База не найдена/)
  const config = join(local,'Photostudio','.env')
  writeFileSync(config,'APP_ORIGIN=http://insecure.example\n')
  assert.throws(() => setup(local,stop),/HTTPS/)
  writeFileSync(config,'PORT=65536\n')
  assert.throws(() => setup(local,stop),/PORT/)
  rmSync(config)
  assert.throws(() => setup(local,stop),/файл настроек/)
})
