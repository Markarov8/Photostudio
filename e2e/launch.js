import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.js'
export default async function launch(config) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-e2e-'))
  const { app, close, disconnect } = await createApp({ demo: true, dir, backupDir: join(dir, 'backups') })
  const server = app.listen(Number(new URL(config.projects[0].use.baseURL).port), '127.0.0.1')
  await once(server, 'listening')
  return async () => {
    disconnect()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await close()
    rmSync(dir, { recursive:true, force:true, maxRetries:5 })
  }
}
