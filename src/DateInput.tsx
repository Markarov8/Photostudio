import { useLayoutEffect, useRef, useState } from 'react'
import { dayFirst, useStudio } from './model'

// Platform date inputs can silently switch to MM/DD/YYYY with the browser
// locale. Keep a day-first editing buffer and only emit valid civil ISO days.
function mask(raw: string) {
  const pasted = raw.match(/^(\d{4})-(\d\d)-(\d\d)$/)
  if (pasted) return dayFirst(raw)
  const parts = raw.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{1,4})$/)
  if (parts) return [parts[1].padStart(2,'0'),parts[2].padStart(2,'0'),parts[3]].join('.')
  const digits = raw.replace(/\D/g,'').slice(0,8)
  return [digits.slice(0,2),digits.slice(2,4),digits.slice(4)].filter(Boolean).join('.')
}

function iso(value: string) {
  if (!/^\d\d\.\d\d\.\d{4}$/.test(value)) return ''
  const day = value.split('.').reverse().join('-')
  const date = new Date(day + 'T00:00:00Z')
  return day >= '1001-01-01' && day < '9999-01-01' && Number.isFinite(date.getTime()) &&
    date.toISOString().startsWith(day + 'T') ? day : ''
}

export function DateInput({ label, value, change }: {label:string; value:string; change:(s:string)=>void}) {
  const { t } = useStudio()
  const ref = useRef<HTMLInputElement>(null)
  const [text,set] = useState(dayFirst(value))
  const [touched,touch] = useState(false)
  const invalid = !!text && !iso(text)
  const error = t('Проверьте дату. Формат ДД.ММ.ГГГГ','Check the date. Use DD.MM.YYYY')
  useLayoutEffect(() => { set(dayFirst(value)) }, [value])
  useLayoutEffect(() => { ref.current?.setCustomValidity(invalid ? error : '') }, [invalid,error])
  return <>
    <input ref={ref} type="text" inputMode="numeric" autoComplete="off" maxLength={10} value={text}
      className={'dmyDate' + (!text ? ' blank' : '')} placeholder={t('ДД.ММ.ГГГГ','DD.MM.YYYY')}
      aria-label={label} aria-invalid={invalid && touched}
      onFocus={() => touch(false)} onBlur={() => touch(true)}
      onChange={e => {
        const input = e.target, raw = input.value
        const n = raw.slice(0,input.selectionStart ?? raw.length).replace(/\D/g,'').length
        const next = mask(raw)
        const valid = iso(next)
        set(next)
        if (!next || valid) change(valid)
        if (next !== raw && n > 0) {
          const pos = n + Number(n>2) + Number(n>4)
          requestAnimationFrame(() => { if (input.value === next) input.setSelectionRange(pos,pos) })
        }
      }}/>
    {invalid && touched && <small role="alert" className="dateIssue">{error}</small>}
  </>
}
