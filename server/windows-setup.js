import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'

const appDir = fileURLToPath(new URL('../', import.meta.url))
const template = readFileSync(join(appDir, '.env.example'), 'utf8')

// The portable app can be moved or replaced. Its data belongs to the Windows
// user, not the unpacked program or the shared directory containing it.
export function setup(local, initialize = initializeDatabase) {
  if (!local || !isAbsolute(local)) throw Error('Не найдена папка LOCALAPPDATA.')
  const home = join(local, 'Photostudio')
  const config = join(home, '.env')
  const first = !existsSync(home)
  if (!first && !existsSync(config)) {
    throw Error('Отсутствует файл настроек ' + config + '. Проверьте прежнюю установку.')
  }
  const defaults = parseEnv(template)
  const settings = { ...defaults, ...(first ? {} : parseEnv(readFileSync(config, 'utf8'))) }
  // Ignore unrelated environment variables and never allow demo mode.
  const env = Object.fromEntries(Object.keys(defaults).map(key => [key, settings[key]]))
  if (!env.DATA_DIR || !env.BACKUP_DIR) throw Error('Проверьте пути к данным и копиям в ' + config)
  env.NODE_ENV = 'production'
  env.HOST = '127.0.0.1'
  env.DEMO = '0'
  env.DATA_DIR = resolve(home, env.DATA_DIR)
  env.BACKUP_DIR = resolve(home, env.BACKUP_DIR)
  if (!/^\d+$/.test(env.PORT) || Number(env.PORT) < 1 || Number(env.PORT) > 65535) {
    throw Error('Проверьте PORT в ' + config)
  }
  if (env.APP_ORIGIN) {
    const url = new URL(env.APP_ORIGIN)
    if (url.protocol !== 'https:' || url.origin !== env.APP_ORIGIN) {
      throw Error('Укажите HTTPS-адрес без пути в ' + config)
    }
  }
  const db = join(env.DATA_DIR, 'live', 'studio.sqlite')
  if (first) {
    // Atomic directory creation prevents two first launches from both running init.
    mkdirSync(home, { mode: 0o700 })
    writeFileSync(config, template, { flag: 'wx', mode: 0o600 })
    initialize(env)
  }
  if (!existsSync(db)) throw Error('База не найдена. Проверьте ' + db + ' и копии в ' + env.BACKUP_DIR)
  return { env, first, config, url: env.APP_ORIGIN || 'http://127.0.0.1:' + env.PORT }
}

function initializeDatabase(env) {
  console.log('Первый запуск. Сохраните пароль директора и отдельный ключ Admin key в менеджере паролей.')
  console.log('При повторном запуске эти данные не показываются. Не отправляйте их в чат.\n')
  // Only print the CLI output to this console. Never write plaintext secrets to disk.
  execFileSync(process.execPath, [join(appDir, 'server', 'cli.js'), 'init'], {
    env: { ...process.env, ...env }, stdio: 'inherit',
  })
}
