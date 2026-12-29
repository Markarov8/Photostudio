import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setup } from './windows-setup.js'

async function launch() {
  if (process.platform !== 'win32') throw Error('Этот способ запуска предназначен для Windows.')
  if (!existsSync('dist/sw.js') || !existsSync('dist/index.html')) {
    throw Error('Распакуйте готовый архив целиком, включая папку dist.')
  }
  if (existsSync('.env') || existsSync('data/live/studio.sqlite')) {
    throw Error('В папке программы есть другая установка. См. раздел об обновлении в docs/install.md.')
  }
  const { env, config, url } = setup(process.env.LOCALAPPDATA)
  Object.assign(process.env, env)
  const { server } = await import('./index.js')
  if (!server.listening) await once(server, 'listening')
  console.log('\nФотостудия запущена. Открыть в браузере — ' + url)
  console.log('Настройки — ' + config)
  console.log('Данные — ' + env.DATA_DIR)
  console.log('Копии — ' + env.BACKUP_DIR)
  console.log('Оставьте окно открытым. Чтобы остановить сервер, нажмите Ctrl+C.')
  execFile(join(process.env.SystemRoot, 'System32', 'rundll32.exe'),
    ['url.dll,FileProtocolHandler', url], error => {
      if (error) console.log('Откройте адрес в браузере вручную — ' + url)
    })
}

launch().catch(error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Порт занят. Проверьте, запущена ли Фотостудия в другом окне.'
    : error.message)
  process.exitCode = 1
})
