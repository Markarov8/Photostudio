import { useState } from 'react'
import { Pencil, Plus, Check, ArrowUpRight, Copy, Link2, Trash2, X, Send, MessageCircle } from 'lucide-react'
import { useStudio, api, archiveHref, archiveLinks, names, type Task } from './model'
import { Avatar, IconButton, Save } from './ui'

const palette = ['#3c82ed', '#8c63d4', '#da629d', '#dd583e', '#d28a16', '#1d9e78', '#1897af', '#72798b']
export function ClassPicker({ value, choose }: { value: string; choose: (v: string) => void }) {
  const { data, t, run, busy } = useStudio()
  const item = data.classes.find((c) => c.id === value)
  const [draft, setDraft] = useState<typeof item>()
  const save = () =>
    draft?.name.trim() &&
    run(
      async () => {
        const fields = { name: draft.name.trim(), color: draft.color }
        const id = draft.id || crypto.randomUUID()
        await api(draft.id ? 'classes/' + id : 'classes', draft.id ? fields : { ...fields, id })
        choose(id)
        setDraft(undefined)
      },
      t('Класс сохранён', 'Class saved'),
    )
  return (
    <div className="classPicker span2 stack tight">
      <div className="row">
        <select
          aria-label={names(t).classId}
          value={value}
          onChange={(e) => {
            choose(e.target.value)
            setDraft(undefined)
          }}
        >
          <option value="">{t('Без класса', 'No class')}</option>
          {data.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {item && (
          <IconButton title={t('Изменить класс', 'Edit class')} onClick={() => setDraft(item)}>
            <Pencil />
          </IconButton>
        )}
        <button type="button" className="outline" onClick={() => setDraft({ name: '', color: palette[0], id: '' })}>
          <Plus />
          {t('Новый класс', 'New class')}
        </button>
      </div>
      {draft && (
        <div className="classEditor stack">
          <label>
            {t('Название класса', 'Class name')}
            <input
              value={draft.name}
              maxLength={60}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  save()
                }
              }}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <div className="row wrap">
            {palette.map((color, i) => (
              <button
                key={color}
                type="button"
                className="swatch"
                aria-pressed={draft.color === color}
                aria-label={t('Цвет ', 'Color ') + (i + 1)}
                style={{ background: color }}
                onClick={() => setDraft({ ...draft, color })}
              >
                {draft.color === color && <Check />}
              </button>
            ))}
          </div>
          <small>{t('Название и цвет видны всей команде.', 'The name and color are shared with the team.')}</small>
          <div className="row end">
            <button type="button" onClick={() => setDraft(undefined)}>
              {t('Отмена', 'Cancel')}
            </button>
            <button type="button" className="primary" disabled={!draft.name.trim() || busy} onClick={save}>
              {t('Сохранить класс', 'Save class')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Materials({ task: a }: { task: Task }) {
  const { data, t, l, run, busy, notify } = useStudio()
  const links = archiveLinks(a)
  const [draft, set] = useState<{ index: number; url: string; revision: string }>()
  const [text, comment] = useState('')
  function update(archives: string[], updatedAt: string) {
    return run(
      async () => {
        await api('tasks/' + a.id, { updatedAt, archives })
        set(undefined)
      },
      t('Архивы обновлены', 'Archives updated'),
    )
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      notify(t('Скопировано', 'Copied'))
    } catch {
      notify(t('Выделите текст и скопируйте вручную', 'Select and copy the text manually'), true)
    }
  }
  return (
    <>
      <section className="materials stack">
        <h4>{t('Архивы', 'Archives')}</h4>
        {links.map((url, i) => {
          const href = archiveHref(url)
          return (
            <div key={i} className="archiveRow row">
              <div className="grow">
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('Открыть архив', 'Open archive') + (links.length > 1 ? ' ' + (i + 1) : '')}
                  >
                    {url}
                    <ArrowUpRight />
                  </a>
                ) : (
                  <span>{url}</span>
                )}
              </div>
              <IconButton title={t('Копировать', 'Copy')} onClick={() => copy(url)}>
                <Copy />
              </IconButton>
              <IconButton
                title={t('Изменить ссылку', 'Edit link')}
                onClick={() => set({ index: i, url, revision: a.updatedAt })}
              >
                <Pencil />
              </IconButton>
              <IconButton
                title={t('Убрать ссылку', 'Remove link')}
                onClick={() => {
                  if (confirm(t('Убрать ссылку из карточки?', 'Remove this link from the shoot?')))
                    update(
                      links.filter((_, k) => k !== i),
                      a.updatedAt,
                    )
                }}
              >
                <Trash2 />
              </IconButton>
            </div>
          )
        })}
        {!draft ? (
          <button className="textBtn" onClick={() => set({ url: '', index: links.length, revision: a.updatedAt })}>
            <Link2 />
            {t('Добавить ссылку на архив', 'Add archive link')}
          </button>
        ) : (
          <form
            className="stack tight"
            onSubmit={(e) => {
              e.preventDefault()
              const next = [...links]
              next[draft.index] = draft.url.trim()
              update(next, draft.revision)
            }}
          >
            <input
              required
              maxLength={2000}
              value={draft.url}
              aria-label={t('Ссылка на архив', 'Archive URL')}
              placeholder={t('Ссылка или путь к папке', 'Link or folder path')}
              onChange={(e) => set({ ...draft, url: e.target.value })}
            />
            <div className="row end">
              <IconButton title={t('Отмена', 'Cancel')} onClick={() => set(undefined)}>
                <X />
              </IconButton>
              <Save disabled={!draft.url.trim()} />
            </div>
          </form>
        )}
      </section>
      <section className="materials stack">
        <h4 className="row">
          <MessageCircle />
          {t('Комментарии', 'Comments')} ({a.comments.length})
        </h4>
        {a.comments.map((c, i) => {
          const author = data.users.find((u) => u.id === c.authorId)
          return (
            <div key={i} className="comment row">
              {author && <Avatar user={author} />}
              <div className="grow">
                <strong>{author?.name}</strong>{' '}
                <small>{new Date(c.at).toLocaleString(l === 'ru' ? 'ru-RU' : 'en-GB', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })}</small>
                <p className="pre">{c.text}</p>
              </div>
            </div>
          )
        })}
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await run(() => api('tasks/' + a.id, { comment: text.trim(), updatedAt: a.updatedAt }))) comment('')
          }}
        >
          <textarea
            rows={2}
            maxLength={5000}
            aria-label={t('Комментарий', 'Comment')}
            placeholder={t('Написать комментарий…', 'Write a comment…')}
            value={text}
            onChange={(e) => comment(e.target.value)}
          />
          <button
            type="submit"
            className="primary"
            disabled={!text.trim() || busy}
            aria-label={t('Отправить комментарий', 'Post comment')}
          >
            <Send />
          </button>
        </form>
      </section>
    </>
  )
}
