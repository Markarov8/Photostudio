import { useState } from 'react'
import { Bell, BookOpen, Check, ChevronRight, Eye, EyeOff, Inbox, Layers, Lightbulb, Monitor, Moon, Palette, PanelLeft, Sun, X } from 'lucide-react'
import { names, api, pages, useStudio, type Page, type Preferences } from './model'
import { sideNames, useWorkspace } from './Workspace'
import { NotificationSettings } from './ReminderSettings'

const colors = [
  ['studio','Студия','Studio','#f55f36','#ffb184'], ['sky','Небо','Sky','#476cef','#92b4ff'],
  ['lagoon','Бирюза','Lagoon','#078978','#74e2c6'], ['teal','Теал','Teal','#167a96','#98d5d9'],
  ['sage','Шалфей','Sage','#53813d','#d5edb5'], ['apricot','Абрикос','Apricot','#c66813','#ffd787'],
  ['peach','Персик','Peach','#bc4163','#ffaeb1'], ['lilac','Сирень','Lilac','#7850cc','#d8caff'],
  ['umber','Кофе','Coffee','#885943','#e3bda1'], ['night','Индиго','Indigo','#344594','#6e82dc'],
  ['slate','Графит','Graphite','#475369','#94a1b5'], ['dark','Ночь','Night','#192325','#405254'],
]
function Controls() {
  const { t, theme, setTheme } = useStudio()
  const { settings: s, update } = useWorkspace()
  return <>
    <h3>{t('Внешний вид','Appearance')}</h3>
    <div className="toggle">
      {(['light','dark','auto'] as const).map((value,i) => {
        const Icon = [Sun,Moon,Monitor][i]
        return <button key={value} className={theme === value ? 'on' : ''} aria-pressed={theme === value} onClick={() => setTheme(value)}>
          <Icon/>{[t('Светлая','Light'),t('Тёмная','Dark'),t('Авто','Auto')][i]}</button>
      })}
    </div>
    <h4>{t('Цветовая серия','Colour series')}</h4>
    <div className="palettes">
      {colors.map(([key, ru, en, base, top]) =>
        <button key={key} aria-pressed={s.color === key} onClick={() => {
          update({ color: key })
          if (key === 'dark') setTheme('dark')
        }}>
          <span style={{ background: 'linear-gradient(160deg,'+top+','+base+')' }}>{s.color === key && <Check/>}</span>
          {t(ru,en)}
        </button>)}
    </div>
    <label className="switchLine">{t('Компактные карточки','Compact cards')}
      <input type="checkbox" className="switchControl" role="switch" checked={s.compact} onChange={e => update({compact:e.target.checked})}/>
    </label>
    <h4>{t('Полоса прокрутки','Scrollbar')}</h4>
    <div className="rails">{[['ribbon','Лента','Ribbon'],['prism','Спектр','Spectrum'],['line','Нить','Thread']].map(([key,ru,en]) =>
      <button key={key} aria-pressed={s.scroll === key} onClick={() => update({ scroll:key })}>
        <i className={key}/>{t(ru,en)}</button>)}</div>
  </>
}

export function HelpStrip({ page }: { page: Page }) {
  const { t } = useStudio()
  const { settings, update } = useWorkspace()
  if (!settings.tips) return null
  return <div className="learn row"><Lightbulb/><span className="grow">
    {page === 'calendar' ? t('Дважды нажмите на день для новой съёмки. Нажмите на месяц, чтобы выбрать другой год.','Double-click a day to schedule a shoot. Click the month to switch years.') :
    page === 'team' ? t('Специальность подсказывает, кто нужен. Если она отличается, вы увидите предупреждение.','Specialties are a guide. You’ll be warned when they differ.') :
    t('Нажмите на карточку для правки. Правый клик или меню «…» откроет быстрые действия. Клавиша N создаёт съёмку.', 'Click a card to edit. Right-click or use … for quick actions. N creates a shoot.')}
    </span><button className="icon" aria-label={t('Скрыть подсказки','Hide tips')} onClick={() => update({ tips:false })}><X/></button>
  </div>
}

export function SettingsContent() {
  const { t, data, busy, run, open } = useStudio()
  const p = data.preferences
  const { settings: s, update } = useWorkspace()
  const [tab, set] = useState('appearance')
  const [accepting, setAccepting] = useState<boolean>()
  const labels = sideNames(t)
  const save = (part: Partial<Preferences>) => run(() => api('preferences', part))
  const tabs = [
    { key:'appearance', title:t('Внешний вид','Appearance'), icon:Palette },
    { key:'main', title:t('Основные','General'), icon:Layers },
    { key:'menu', title:t('Меню','Menu'), icon:PanelLeft },
    { key:'intake', title:t('Заявки','Requests'), icon:Inbox },
    { key:'alerts', title:names(t).notifications, icon:Bell },
    { key:'learn', title:t('Обучение','Guide'), icon:BookOpen },
  ]
  return <div className="settingLayout settings">
    <div className="settingNav">
      {tabs.map(({key, title, icon: Icon}) => <button key={key} aria-pressed={key === tab} onClick={() => set(key)}><Icon/>{title}</button>)}
    </div>
    <section className="settingContent stack">
      {tab === 'appearance' && <Controls/>}
      {tab === 'main' && <>
        <h3>{t('Основные','General')}</h3>
        <label>{t('Язык','Language')}
          <select value={p.language} disabled={busy} onChange={e => save({ language:e.target.value as Preferences['language'] })}>
            <option value="ru">Русский</option><option value="en">English</option>
          </select>
        </label>
        <label>{t('Главная вкладка','Home tab')}
          <select value={p.home} disabled={busy} onChange={e => save({ home:e.target.value as Page })}>
            {(p.order || pages).map(page => <option key={page} value={page}>{labels[page]}</option>)}
          </select>
        </label>
        <small>{t('Часовой пояс студии','Studio time zone')} · {data.timeZone}</small>
        <button className="outline" onClick={() => open('profile')}>{labels.profile}<ChevronRight/></button>
        {!data.hosted && data.me.director && <a className="textBtn" href="/system">{t('Системные настройки','System settings')}</a>}
      </>}
      {tab === 'menu' && <>
        <h3>{t('Боковое меню','Sidebar')}</h3>
        <p>{t('Порядок меняется правой кнопкой мыши на пункте меню. Скрытые разделы можно вернуть здесь.','Right-click on a sidebar item to move it. Restore hidden items here.')}</p>
        <div className="menuLayout">{[...(p.order || pages), ...s.links].map(k => {
          const hidden = s.hidden.includes(k)
          return <button key={k} aria-pressed={!hidden} onClick={() => update({hidden: hidden ? s.hidden.filter(x => x !== k) : [...s.hidden,k]})}>
            {hidden ? <EyeOff/> : <Eye/>}{labels[k]}</button>
        })}</div>
        <button className="outline" onClick={() => {update({hidden:[],links:['mail','cloud','settings']}); save({ order:pages })}}>
          {t('Вернуть исходное меню','Restore default menu')}</button>
      </>}
      {tab === 'intake' && <>
        <h3>{t('Заявки на съёмку','Shoot requests')}</h3>
        {data.me.director && <label className="switchLine">{t('Принимать заявки по ссылке','Accept requests by link')}
          <input role="switch" type="checkbox" className="switchControl" checked={accepting ?? data.allowRequests} disabled={busy || data.sync?.offline}
            onChange={e => {
              const allowRequests = e.target.checked
              setAccepting(allowRequests)
              void run(() => api('intake/settings', {allowRequests}), allowRequests ? t('Приём открыт','Intake opened') : t('Приём закрыт','Intake closed')).finally(() => setAccepting(undefined))
            }}/>
        </label>}
        <p>{data.allowRequests ? t('Форма открыта для заявок.', 'The form accepts requests.') :
          t('Приём закрыт. Уже созданные съёмки сохраняются.', 'Intake is closed. Existing shoots are retained.')}</p>
        {data.hosted && <small>{t('Когда приём открыт, заказчик может отправить заявку без входа. Расписание и контакты команды ему недоступны.','When enabled, guests may submit requests without signing in. The schedule and team contacts stay private.')}</small>}
        <button className="outline" onClick={() => open('requestLink')}>{labels.requestLink}<ChevronRight/></button>
      </>}
      {tab === 'alerts' && <>
        {data.hosted && <small>{t('В Sites напоминания проверяются при открытом приложении.','On Sites, reminders are checked while the app is open.')}</small>}
        <NotificationSettings/>
      </>}
      {tab === 'learn' && <>
        <h3>{t('Как работать со съёмками','Working with shoots')}</h3>
        <label className="switchLine">{t('Подсказки в приложении','Show in-app tips')}
          <input type="checkbox" className="switchControl" role="switch" checked={s.tips} onChange={e => update({ tips:e.target.checked })}/>
        </label>
        <div className="howTo">{[
          [t('Создайте съёмку','Create a shoot'), t('Нажмите N или дважды нажмите на день в календаре. Вставьте письмо во вкладке «Из текста». Жёлтым выделены пустые поля.', 'Press N or double-click a day. Paste a message under From text. Empty fields appear in yellow.')],
          [t('Задайте время','Set the time'), t('Нажмите «Когда» и выберите начало. Если известно время окончания, оставьте его в описании. Для многодневной съёмки включите «Несколько дней».', 'Click When to set the start. Leave any finish time in the description. Choose Several days for multi-day shoots.')],
          [t('Скопируйте название','Copy a shoot name'), t('Значок копирования у заголовка добавит дату и формат съёмки. Нажмите на заголовок, чтобы настроить краткое название. Очистите его для автоматического сокращения.', 'Copy by the title to include the date and media. Click the title to customize the short name. Clear it to use automatic shortening.')],
          [t('Соберите команду','Assign crew'), t('Назначайте сразу нескольких сотрудников. Система предупредит о разных специальностях и перерывах короче получаса.', 'Assign multiple people. The studio warns about different specialties and gaps under 30 minutes.')],
          [t('Управляйте карточками','Manage cards'), t('Меню «…» и правый клик позволяют менять роли, закреплять и удалять. На отмену удаления есть пять секунд.', 'Right-click or use … for roles, pins and deletion. Undo within five seconds.')],
        ].map(([title, body]) => <details key={title}><summary>{title}</summary><p>{body}</p></details>)}</div>
      </>}
    </section>
  </div>
}
