// Interpret relative days on the studio calendar even if the server runs in UTC.
const months = [
  'январь|января|янв|jan(?:uary)?', 'февраль|февраля|фев|feb(?:ruary)?',
  'март(?:а)?|мар|mar(?:ch)?', 'апрель|апреля|апр|apr(?:il)?',
  'май|мая|may', 'июнь|июня|июн|jun(?:e)?', 'июль|июля|июл|jul(?:y)?',
  'август(?:а)?|авг|aug(?:ust)?', 'сентябрь|сентября|сент?|sep(?:tember)?',
  'октябрь|октября|окт|oct(?:ober)?', 'ноябрь|ноября|ноя|nov(?:ember)?',
  'декабрь|декабря|дек|dec(?:ember)?'
]
const monthNumber = value => months.findIndex(m => new RegExp('^(' + m + ')$', 'iu').test(value)) + 1
const dayMonth = new RegExp('(?<![\\p{L}\\d])(\\d{1,2})(?:-го|st|nd|rd|th)?\\s+(' + months.join('|') +
  ')(?!\\p{L})\\.?(?:,?\\s+(\\d{4})(?!\\d))?', 'iu')
const monthDay = new RegExp('(?<![\\p{L}\\d])(' + months.join('|') + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(\\d{4})(?!\\d))?', 'iu')
const weekdays = ['воскресенье|sunday', 'понедельник|monday', 'вторник|tuesday',
  'сред[ау]|wednesday', 'четверг|thursday', 'пятниц[ау]|friday', 'суббот[ау]|saturday']
const weekday = new RegExp('(?<!\\p{L})(?:в |во |on )?(' + weekdays.join('|') + ')(?!\\p{L})', 'iu')

function calendarDate(day, month, year, today) {
  function validDate(y) {
    const d = new Date(Date.UTC(y, month - 1, day))
    if (y < 1000 || y > 9999 || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return ''
    return d.toISOString().slice(0, 10)
  }
  if (year) return validDate(year.length === 2 ? 2000 + Number(year) : Number(year))
  const y = today.getUTCFullYear()
  const date = validDate(y)
  return date && date >= today.toISOString().slice(0, 10) ? date : validDate(y + 1)
}

function findDate(text, today) {
  const relative = days => new Date(today.getTime() + days * 86400000).toISOString().slice(0, 10)
  let m = text.match(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/u)
  if (m) return [m[0], calendarDate(+m[3], +m[2], m[1], today)]
  m = text.match(/(?<![\d./])(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/u)
  if (m) return [m[0], calendarDate(+m[1], +m[3], m[4], today)]
  m = text.match(dayMonth)
  if (m) return [m[0], calendarDate(+m[1], monthNumber(m[2]), m[3], today)]
  m = text.match(monthDay)
  if (m) return [m[0], calendarDate(+m[2], monthNumber(m[1]), m[3], today)]
  m = text.match(/(?<![\d./])(\d{1,2})[./](\d{1,2})(?!\d|[./]\d)/u)
  if (m) return [m[0], calendarDate(+m[1], +m[2], null, today)]
  m = text.match(/(?<!\p{L})(послезавтра|завтра|сегодня|day after tomorrow|tomorrow|today)(?!\p{L})/iu)
  if (m) {
    const days = /^(после|day after)/iu.test(m[0]) ? 2 : /^(завтра|tomorrow)/iu.test(m[0]) ? 1 : 0
    return [m[0], relative(days)]
  }
  m = text.match(/(?<!\p{L})(?:через (\d{1,3}) (?:день|дня|дней)|in (\d{1,3}) days?)(?!\p{L})/iu)
  if (m) return [m[0], relative(Number(m[1] || m[2]))]
  m = text.match(weekday)
  if (m) {
    const index = weekdays.findIndex(day => new RegExp(day, 'iu').test(m[1]))
    return [m[0], relative((index - today.getUTCDay() + 7) % 7)]
  }
  return ['', '']
}

const dottedTime = /(?<!\p{L})(?:(?:в|к|с|at|from) |(?:время(?: начала)?|time) *[:–—-]? *)(\d{1,2})\.(?<minute>\d{2})(?!\d|\.\d)(?: ?(?<period>[ap]m)\b)?/iu

function findTime(text) {
  const match = text.match(/(?<![\d:.\p{L}])(?:(?:(?:в|к|с|at|from) |(?:время(?: начала)?|time) *[:–—-]? *))?(\d{1,2}):(?<minute>\d{2})(?!\d)(?: ?(?<period>[ap]m)\b)?/iu)
    || text.match(dottedTime)
    || text.match(/(?<![\d\p{L}])(?:at |from )?(\d{1,2}) ?(?<period>[ap]m)\b/iu)
    || text.match(/(?<![\d\p{L}])(?:(?:в|к|с|at|from) |(?:время(?: начала)?|time) *[:–—-]? *)(\d{1,2})(?: ?(?:час(?:а|ов)?|ч))?(?![\d\p{L}]|[./:-][\d\p{L}]| (?:корпус|ауд|каб|зал))/iu)
    || text.match(/(?<![\d\p{L}])(\d{1,2}) ?час(?:а|ов)?(?!\p{L})/iu)
  if (!match) return ['', '']
  let hour = Number(match[1])
  const minute = Number(match.groups?.minute || 0)
  const tail = text.slice(match.index + match[0].length)
  const suffix = tail.match(/^ *(?:час(?:а|ов)? )?(утра|вечера|дня|ночи)(?!\p{L})/iu)
  const period = match.groups?.period || (suffix && (/^(вечера|дня)$/iu.test(suffix[1]) ? 'pm' : 'am'))
  if (period) {
    if (hour < 1 || hour > 12) return [match[0], '']
    hour = hour % 12 + (period.toLowerCase() === 'pm' ? 12 : 0)
  }
  if (hour > 23 || minute > 59) return [match[0], '']
  return [match[0] + (suffix?.[0] || ''), String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0')]
}

export function readCalendar(text, now, timeZone) {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now)
  const today = new Date(local + 'T00:00:00Z')
  // Only an explicit time label or preposition distinguishes "в 10.05"
  // from a date. A dotted date with a year is never read as a time.
  const [stamp, date] = findDate(text.replace(dottedTime, ' '), today)
  let rest = text
  if (stamp) rest = rest.replace(stamp, '\n').replace(/\n *(?:года|г\.)(?!\p{L})/iu, '\n')
  const [clock, time] = findTime(rest)
  if (clock) rest = rest.replace(clock, '\n')
  return { date, time, rest }
}
