import { useState } from 'react'
import { ArrowLeft, DatabaseBackup, LockKeyhole } from 'lucide-react'
import { useStudio, api } from './model'
import { Save } from './ui'

type Settings = {
  intervalDays: number
  timeZone: string
  lastBackup: string | null
  backups: string[]
  allowRequests: boolean
  useModel: boolean
  modelAvailable: boolean
  audit: { actor: number | null; at: string; action: string; detail: string }[]
}

export function System() {
  const { t, l, run, data, busy } = useStudio()
  const [key, setKey] = useState(''),
    [config, set] = useState<Settings>()
  const load = async () => set(await api<Settings>('system', undefined, key))
  const actions: Record<string, string> = {
    create_class: t('Новый класс', 'Created class'),
    edit_class: t('Изменение класса', 'Edited class'),
    role_names: t('Названия ролей', 'Role names'),
    comment: t('Комментарий', 'Comment'),
    init: t('Инициализация', 'Setup'),
    create: t('Создание съёмки', 'Created shoot'),
    update: t('Изменение съёмки', 'Edited shoot'),
    request: t('Заявка', 'Request'),
    claim: t('Взял съёмку', 'Claimed shoot'),
    release: t('Освобождение роли', 'Released role'),
    add_user: t('Новый сотрудник', 'New user'),
    edit_user: t('Изменение профиля', 'Edited user'),
    login: t('Вход', 'Login'),
    logout: t('Выход', 'Logout'),
    login_failed: t('Ошибка входа', 'Login failed'),
    password: t('Пароль изменён', 'Password changed'),
    system: t('Настройки', 'Settings'),
    admin_failed: t('Неверный ключ', 'Invalid key'),
    backup: t('Резервная копия', 'Backup'),
    backup_failed: t('Ошибка копирования', 'Backup failed'),
    restore: t('Восстановление', 'Restored'),
    reset: t('Сброс доступа', 'Reset access'),
  }
  return (
    <main className="standalone">
      <div className="stack panel system">
        <a href="/">
          <ArrowLeft />
          {t('Вернуться к съёмкам', 'Back to shoots')}
        </a>
        <h2>{t('Управление сервером', 'Server administration')}</h2>
        {!data.me.director ? (
          <p>{t('Нет доступа', 'Access denied')}</p>
        ) : !config ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              run(load)
            }}
          >
            <label>
              {t('Ключ администратора', 'Administrator key')}
              <input
                type="password"
                autoComplete="off"
                value={key}
                required
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <Save>
              <LockKeyhole />
              {t('Войти', 'Sign in')}
            </Save>
          </form>
        ) : (
          <>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                const { intervalDays, timeZone, allowRequests, useModel } = config
                run(
                  async () => {
                    await api('system', { intervalDays, timeZone, allowRequests, useModel }, key)
                    await load()
                  },
                  t('Сохранено', 'Saved'),
                )
              }}
            >
              <div className="formGrid">
                <label>
                  {t('Интервал копирования в днях', 'Backup interval, days')}
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={config.intervalDays || ''}
                    required
                    onChange={(e) => set({ ...config, intervalDays: +e.target.value })}
                  />
                </label>
                <label>
                  {t('Часовой пояс', 'Time zone')}
                  <input
                    value={config.timeZone}
                    required
                    onChange={(e) => set({ ...config, timeZone: e.target.value })}
                  />
                </label>
              </div>
              <label className="check switchLine">
                <input role="switch" className="switchControl"
                  type="checkbox"
                  checked={config.allowRequests}
                  onChange={(e) => set({ ...config, allowRequests: e.target.checked })}
                />
                {t('Принимать заявки по ссылке', 'Allow requests by link')}
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={!config.modelAvailable}
                  checked={config.useModel}
                  onChange={(e) => set({ ...config, useModel: e.target.checked })}
                />
                {t('Использовать локальную модель Ollama', 'Use local Ollama model')}
              </label>
              {!config.modelAvailable && (
                <small>
                  {t(
                    'Для подключения задайте OLLAMA_MODEL на сервере.',
                    'Set OLLAMA_MODEL on the server to enable this option.',
                  )}
                </small>
              )}
              <Save />
            </form>
            <div className="row wrap">
              <h3 className="grow">
                {t('Резервные копии', 'Backups')} · {config.backups.length}
              </h3>
              <button
                disabled={busy}
                className="outline"
                onClick={() =>
                  run(
                    async () => {
                      await api('system/backup', {}, key)
                      await load()
                    },
                    t('Копия создана', 'Backup created'),
                  )
                }
              >
                <DatabaseBackup />
                {t('Создать копию', 'Back up now')}
              </button>
            </div>
            <p>
              {t('Последняя копия', 'Last backup')} ·{' '}
              {config.lastBackup ? new Date(config.lastBackup).toLocaleString(l === 'ru' ? 'ru-RU' : 'en-GB', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '—'}
            </p>
            <details>
              <summary>{t('Файлы на сервере', 'Files on server')}</summary>
              {config.backups.map((b) => (
                <p key={b}>{b}</p>
              ))}
            </details>
            <h3>{t('Журнал действий', 'Activity log')}</h3>
            {config.audit.map((a, i) => (
              <div className="log" key={i}>
                <small>
                  {new Date(a.at).toLocaleString(l === 'ru' ? 'ru-RU' : 'en-GB', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })} · {data.users.find((u) => u.id === a.actor)?.name || '—'}
                </small>
                <p>
                  {actions[a.action] || a.action} {a.detail}
                </p>
              </div>
            ))}
          </>
        )}
      </div>
    </main>
  )
}
