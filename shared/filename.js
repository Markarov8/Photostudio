// Suggested archive name. Keep the event title and notes untouched. A custom
// short title is the middle part only, so rescheduling never leaves a stale date.
const clean = value => String(value || '').normalize('NFC')
  .replace(/[“”«»"]/g, '').replace(/[\\/:*?<>|\p{Cc}]/gu,' ').replace(/\s+/g,' ').trim().replace(/[. ,;–—-]+$/,'')
const tag = /(?:^|\s)(фото(?:[ +]+видео)?|видео(?:[ +]+фото)?)$/iu
const pad = n => String(n).padStart(2,'0')
function prefix(date, endDate) {
  if (!date) return ''
  const [year, month, day] = date.split('-')
  if (!endDate || endDate <= date) return [day,month,year].join(' ')
  const [y,m,d] = endDate.split('-')
  if (y === year && month === m) return Number(day) + '-' + Number(d) + ' ' + month + ' ' + year
  return (year === y ? day + ' ' + month : day + ' ' + month + ' ' + year) + '-' + pad(d) + ' ' + m + ' ' + y
}
export function simplifiedTitle(task) {
  const full = clean(task.title)
  let name = full
    .replace(/^(?:(?:заявка на |требуется |нужна )?(?:фото[ -]?и[ -]?)?(?:фото|видео)?съ[её]мк[ауи]|мероприятие|фотоотч[её]т)(?: +мероприятия)?\s+[-–— ]*/iu, '')
    .replace(/^(?:проведение|организация) (?:мероприятия )?/iu, '')
    .replace(/ +на ([А-ЯЁа-яё-]+)ом кладбище/iu, ' $1ое кладбище')
    .replace(/ +на ([А-ЯЁа-яё-]+)ем кладбище/iu, ' $1ее кладбище')
  if (/^возложение цветов$/iu.test(name)) {
    const place = clean(task.location).match(/([\p{L}-]+(?:ое|ее)) кладбище/iu)
    if (place) name += ' ' + place[0]
  }
  if (name.length > 78) {
    name = name.replace(/(?<!\p{L})всероссийск\p{L}*(?!\p{L})/giu, 'Всеросси')
      .replace(/(?<!\p{L})инженерн\p{L}*(?!\p{L})/giu, 'инж')
      .replace(/(?<!\p{L})цифров\p{L}*(?!\p{L})/giu, 'цифр')
      .replace(/(?<!\p{L})международн\p{L}*(?!\p{L})/giu, 'междунар')
  }
  const short = clean(name || full)
  if (short.length <= 145) return short
  const keep = short.slice(0,145)
  return keep.lastIndexOf(' ') > 85 ? keep.slice(0, keep.lastIndexOf(' ')) : Array.from(short).slice(0,135).join('')
}
export function archiveName(task, role = '') {
  let name = clean(task.shortTitle) || simplifiedTitle(task)
  const suffix = role === 'photo' ? 'фото' : role === 'video' ? 'видео'
    : [task.photo && 'фото',task.video && 'видео'].filter(Boolean).join(' ')
  const existing = name.match(tag)?.[1]
  if (existing && suffix && existing.toLowerCase() !== suffix) name = name.replace(tag,'').trim()
  const label = existing && (existing.toLowerCase() === suffix || !suffix) ? '' : suffix
  const fallback = task.id > 0 ? 'Съёмка ' + task.id : 'Съёмка'
  return [prefix(task.date,task.endDate),name || fallback,label].filter(Boolean).join(' ')
}
