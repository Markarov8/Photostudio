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

// Only a range separator ties two dates together. Two unrelated dates in an
// order (e.g. publication date and ceremony date) must not imply a long event.
const separator = ' *(?:[-–—]|до|по|to|until|through) *'
const monthName = '(?:' + months.join('|') + ')(?!\\p{L})'
const fromDay = '(?<![\\p{L}\\d:./-])(?:с |from )?'
const compact = new RegExp(fromDay + '(\\d{1,2})' + separator + '(\\d{1,2})' +
  '( +' + monthName + '(?:,? +\\d{4})?|[./]\\d{1,2}(?:[./](?:\\d{4}|\\d{2}))?)(?!\\d)', 'iu')
const compactEnglish = new RegExp(fromDay + '(' + monthName + ') +(\\d{1,2})' + separator +
  '(\\d{1,2})(?!\\d)(,? +\\d{4})?', 'iu')
const datePart = '(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}-\\d{1,2}-(?:\\d{4}|\\d{2})|\\d{1,2}[./]\\d{1,2}(?:[./](?:\\d{4}|\\d{2}))?|' +
  dayMonth.source + '|' + monthDay.source + ')'
const clockPart = '(?:в |с |at |from )?\\d{1,2}(?:[:.]\\d{2}(?: ?[ap]m)?| ?[ap]m)'
const datePair = new RegExp(fromDay + '(?<start>' + datePart + ')(?:,? +(?<clock>' + clockPart + '))?' +
  separator + '(?<end>' + datePart + ')(?!\\d)', 'iu')
const clockFirst = new RegExp(fromDay + '(?<t1>' + clockPart + ') +(?<d1>' + datePart + ')' +
  separator + '(?<t2>' + clockPart + ') +(?<d2>' + datePart + ')(?!\\d)', 'iu')
const timePair = new RegExp('(?<![\\p{L}\\d./:])(?<start>' + clockPart + ')' +
  separator + '(?<end>' + clockPart + ')(?![\\d\\p{L}])', 'iu')
const hourPair = /(?<!\p{L})(?:с|from) +(?<start>\d{1,2}) *(?:по|до|to|until|[-–—]) *(?<end>\d{1,2})(?![\d\p{L}]|[./:-]\d)/iu

function readDates(text, today) {
  // Expand shared month and year only within a matched range.
  const expanded = text.replace(compact, '$1$3 – $2$3')
    .replace(compactEnglish, '$1 $2$4 – $1 $3$4')
    .replace(clockFirst, '$<d1> $<t1> – $<d2> $<t2>')
  const pair = expanded.match(datePair)
  if (!pair) return null
  const { start, end, clock } = pair.groups
  const [, first] = findDate(start, today)
  const [, last] = findDate(end, first ? new Date(first) : today)
  if (!first && !last && timePair.test(pair[0])) return null
  let date = first
  // 28 Dec – 2 Jan 2030 starts in 2029 even when submitted years ahead.
  if (first && last && !/\d{4}/u.test(start) && /\d{4}/u.test(end)) {
    const year = Number(last.slice(0, 4)) - Number(first.slice(5) > last.slice(5))
    date = calendarDate(+first.slice(8), +first.slice(5, 7), String(year), today)
  }
  return {
    date, endDate: date && last >= date ? last : '',
    time: clock ? readClock(clock) : '',
    rest: expanded.replace(pair[0], '\n')
  }
}

function readClock(part) {
  return findTime('at ' + part.replace(/^(?:в|с|at|from) /iu, ''))[1]
}

export function readCalendar(text, now, timeZone) {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now)
  const today = new Date(local + 'T00:00:00Z')
  const days = readDates(text, today)
  let rest = days?.rest ?? text
  const endDate = days?.endDate || ''
  let time = days?.time || ''
  const hours = !time && (rest.match(timePair) || rest.match(hourPair))
  if (hours) {
    time = readClock(hours.groups.start)
    rest = rest.replace(hours[0], '\n')
  }
  // Only an explicit time label or preposition distinguishes "в 10.05"
  // from a date. A dotted date with a year is never read as a time.
  const [stamp, date] = days ? ['', days.date] : findDate(rest.replace(dottedTime, ' '), today)
  if (stamp) rest = rest.replace(stamp, '\n').replace(/\n *(?:года|г\.)(?!\p{L})/iu, '\n')
  if (!hours) {
    const [clock, value] = findTime(rest)
    if (clock) rest = rest.replace(clock, '\n')
    if (!time) time = value
  }
  return { date, time, endDate: endDate === date ? '' : endDate, rest }
}

// Used only in memory to warn about overlaps. Never a required task field.
// Ignore a quoted old interval after a user has changed the scheduled start.
export function finishInNotes(text = '', start) {
  const match = text.match(timePair) || text.match(hourPair)
  if (match) return readClock(match.groups.start) === start ? readClock(match.groups.end) : ''
  const explicit = text.match(/(?<!\p{L})(?:окончание|завершение|до|ends?|until) *(?:в |at |: *)?(\d{1,2}:\d{2})(?!\d)/iu)
  return explicit ? readClock(explicit[1]) : ''
}
