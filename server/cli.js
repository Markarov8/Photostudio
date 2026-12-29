import { randomBytes } from 'node:crypto'
import { resolve, join } from 'node:path'
import { atomic, dataPath, initializeDatabase, makeAudit, openDatabase, restoreDatabase } from './storage.js'
import { digest, hashPassword, randomToken } from './security.js'

process.umask(0o077)

async function run([command, ...args]) {
  const adminKey = randomToken()
  const adminDigest = digest(adminKey)
  if (command === 'init' && (!args.length || (args.length === 1 && args[0] === '--private'))) {
    const password = randomBytes(18).toString('base64url')
    const hash = await hashPassword(password)
    const dir = dataPath(false)
    initializeDatabase(dir, { adminDigest })
    const db = openDatabase(dir)
    try {
      atomic(db, () => {
        db.prepare(`INSERT INTO users(name,login,hash,director,photo,video,active)
                     VALUES('Директор','director',?,1,0,0,1)`).run(hash)
        if (args[0] === '--private') db.exec('UPDATE settings SET allowRequests=0 WHERE id=1')
        makeAudit(db)(null, 'init')
      })
    } finally {
      db.close()
    }
    console.log(`Login: director\nPassword: ${password}\nAdmin key: ${adminKey}`)
  } else if (command === 'backup' && !args.length) {
    const { verifiedBackup } = await import('./check-backup.js')
    console.log(JSON.stringify(await verifiedBackup(dataPath(false))))
  } else if (command === 'restore' && args.length === 2) {
    // Restore into a new DATA_DIR, never into a running instance.
    await restoreDatabase(resolve(args[0]), join(resolve(args[1]), 'live'), adminDigest)
    console.log(`DATA_DIR: ${resolve(args[1])}\nNew admin key: ${adminKey}`)
  } else if (command === 'reset' && args.length === 1) {
    const password = randomBytes(18).toString('base64url')
    const hash = await hashPassword(password)
    const db = openDatabase(dataPath(false))
    try {
      atomic(db, () => {
        const user = db.prepare('SELECT id FROM users WHERE login=? AND director=1 AND active=1').get(args[0].toLowerCase())
        if (!user) throw new Error('Active director not found')
        db.prepare('UPDATE users SET hash=? WHERE id=?').run(hash, user.id)
        db.exec('DELETE FROM sessions')
        db.prepare('UPDATE settings SET adminDigest=?').run(adminDigest)
        makeAudit(db)(null, 'password', user.id)
      })
    } finally {
      db.close()
    }
    console.log(`New password: ${password}\nNew admin key: ${adminKey}`)
  } else {
    throw new Error('Usage: node server/cli.js init [--private] | backup | restore <snapshot> <new-data-dir> | reset <director-login>')
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.code === 'EEXIST' ? 'Existing database protected. Choose a new DATA_DIR.' : error.message)
  process.exitCode = 1
})
