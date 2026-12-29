import { venueName } from './venue.js'
import { readCalendar } from './parse-calendar.js'
import { readContacts } from './parse-contacts.js'
import { announcement, eventStart, eventTitle, isEventType, labelledTitle, protectNames } from './event-title.js'

const contactMark = '\uE000'
const fields = {
  eventType: '(?:тип|вид|формат) мероприятия',
  title: 'мероприятие|событие|(?:название|наименование)(?: мероприятия)?|event(?: name)?|title',
  subject: 'тема|subject',
  location: 'где|место(?: проведения)?|локация|адрес|площадка|location|venue|address|where',
  customer: 'заказчик|организатор|ответственн(?:ый|ая)|контактное лицо|client|customer|requester|organizer|organiser|contact person|имя|name',
  contact: 'связь|контакт(?:ы)?|тел(?:ефон)?\\.?|почта|e-?mail|contacts?|phone',
  date: 'когда|дата(?: и время)?|начало|date|when|starts?',
  time: 'время(?: начала)?|time',
  format: 'тип(?: съ[её]мки)?|формат|требуется|нужно|type|format|media'
}
const labels = new RegExp('(?<!\\p{L})(' + Object.values(fields).join('|') + ') *(?::|=|—|–| - ) *', 'giu')
const fieldTypes = Object.entries(fields).map(([field, names]) => [field, new RegExp('^(' + names + ')$', 'iu')])
const unknown = /^(?:не(?:т|известн[оа]?| указан[оа]?| определен[оа]?)|уточн(?:ить|яется|им)|позже|пока нет|пока ничего не знаю|tba|tbd|unknown|n\/a|none|pending)$/iu

function tidy(text, limit = 300) {
  const clean = text?.replace(/\s+/gu, ' ').replace(/^[\s,.:;!?—–-]+|[\s,.:;!?—–-]+$/gu, '') || ''
  return clean.length <= limit && !unknown.test(clean) ? clean : ''
}

function readLabels(text) {
  const matches = [...text.matchAll(labels)]
  const hasName = matches.some(([, label]) => /^(?:название|наименование)/iu.test(label))
  const named = {}
  let rest = text.slice(0, matches[0]?.index)
  for (const [i, match] of matches.entries()) {
    let field = fieldTypes.find(([, re]) => re.test(match[1]))[0]
    const section = text.slice(match.index + match[0].length, matches[i + 1]?.index)
    const value = section.split(/[\n;!?\uE000]/u)[0]
    const typeLabel = /^(?:тип|формат)$/iu.test(match[1]) || (hasName && /^(?:мероприятие|событие)$/iu.test(match[1]))
    if (typeLabel && isEventType(tidy(value))) field = 'eventType'
    if (['date', 'time', 'format'].includes(field)) {
      rest += '\n' + section
      continue
    }
    const part = field === 'customer' ? value.split(',')[0] : value
    const candidate = tidy(part, {title: 200, customer: 150}[field])
    if (field === 'contact' && candidate && /^(?:контакт(?:ы)?|contacts?)$/iu.test(match[1])) {
      const client = candidate.match(namePattern)?.[0]
      if (client && !candidate.includes('@')) named.customer ||= client
    } else if (candidate) named[field] ||= candidate
    rest += '\n' + section.slice(part.length)
  }
  return { named, rest }
}

const namePattern = /(?:\p{Lu}[\p{Ll}-]{1,39})(?: \p{Lu}[\p{Ll}-]{1,39}){0,2}/u
function readPerson(text) {
  const intro = text.match(/(?<!\p{L})(?:меня зовут|заказчик|организатор|контакт(?:ное лицо)?|ответственн(?:ый|ая)|client|my name is|contact|organizer) +([^\n,;.!?\uE000]{1,150})/iu)
  const name = intro?.[1].match(namePattern)?.[0]
  if (name) return { customer: name, rest: text.replace(intro[0], intro[1].replace(name, ' ')) }
  const near = text.match(/(?:^|[\n,;.!?]) *(\p{Lu}[\p{Ll}-]{1,39}(?: \p{Lu}[\p{Ll}-]{1,39}){0,2})[, :—–-]*\uE000/u)
  if (!near) return { rest: text }
  const channel = /^(?:телефон|телеграм|почта|telegram|signal|whatsapp|email|phone|max|макс)$/iu.test(near[1])
  return { customer: channel ? '' : near[1], rest: text.replace(near[0], '\n') }
}

// Alternatives are fixed vocabulary, never supplied by a request.
const alternatives = (...terms) => '(?:' + terms.map(term => term.source).join('|') + ')'
const venue = new RegExp('(?<!\\p{L})(?:(?:в|на|in|at) +)?' + alternatives(
  /ауд(?:итор[ия]\p{L}*)?\.?|каб(?:инет\p{L}*)?\.?/u,
  /(?:главн\p{L}* |учебн\p{L}* |\d{1,2}(?:-м|-й)? )?корпус\p{L}*/u,
  /(?:актов\p{L}* |концертн\p{L}* |конференц[- ]|спортивн\p{L}* )?зал[еа]?/u,
  /(?:полигон|кампус|стадион)[еа]?|(?:большом|малом) зале|спортзал[еа]?|холл[еа]?|(?:фото)?студи[яию]|библиотек[аеу]|площад[иь]|ул(?:иц[аеу])?\.?|проспект[еа]?/u,
  /галере[яеию]|спортивн\p{L}* комплекс[еа]?|двор(?:ец|це) культуры/u,
  /(?:main |conference |lecture |concert )?(?:hall|room|auditorium|building|library|studio|campus)/
) + '(?!\\p{L})', 'iu')

const venueBoundary = new RegExp(alternatives(
  /[\n;!?\uE000]/u,
  announcement, eventStart,
  /,(?! *(?:ул(?:ица)?\.?|д(?:ом)?\.?|стр(?:оение)?\.?|пр-т|проспект|пр-д|пер\.|ш\.|наб\.|пл\.|г\.|каб|ауд|корп|room|зал|этаж|\d))/,
  / +(?:заняти[ея]|лекци[ия]|интервью|состоится|пройд[её]т|будет|начн[её]тся|нуж|требу|заказчик|контакт|фото|видео|please|need|we |contact|will |photo|video)/
), 'iu')

function readVenue(text) {
  const match = venue.exec(text)
  if (!match) return { rest: text }
  const after = text.slice(match.index + match[0].length)
  const boundary = after.search(venueBoundary)
  const tail = boundary < 0 ? after : after.slice(0, boundary)
  const part = match[0] + tail
  const location = tidy(part.replace(/^(?:в|на|in|at) /iu, ''))
  return location ? { location, rest: text.replace(part, '\n') } : { rest: text }
}

const eventName = new RegExp('(?<!\\p{L})' + alternatives(
  /заняти[ея]|день открытых дверей|интервью|портреты|фотосесси\p{L}*/u,
  /(?:конференци|форум|собрани|совещани|встреч|выставк|концерт|праздник|турнир|соревновани)\p{L}*/u,
  /(?:открыти|награждени|вручени|лекци|выпуск|спектакл|церемони|семинар|мастер-класс|фестивал|заседани)\p{L}*/u,
  /(?:футбольн\p{L}* )?матч\p{L}*/u,
  /(?:graduation |awards? )?ceremony|open day|graduation|conference|meeting|festival|concert|interview/,
  /tournament|lecture|seminar|presentation|exhibition|workshop|reception/
) + '[^,.;!?\\n\\uE000]*', 'iu')

const boilerplate = new RegExp(alternatives(
  /^(?:здравств|добры|привет|доброго|спасибо|hi\b|hello|thanks|good |тел|номер|(?:моя )?почт|phone|e-?mail|время|дата|место|когда|заказчик|контакт|съ[её]мк|прошу|просим)/,
  /нуж|требу|фото|видео|photo|video|need|\brequest\b|[<>{}]/u
), 'iu')

function readTitle(text) {
  const event = text.match(eventName)
  if (event) return tidy(event[0].split(/ +(?:нуж|требу|прошу|фото|видео|начало|состоится|пройд[её]т|phot|video|will be|need)/iu)[0], 200)

  // A standalone subject line is common when a director forwards an order.
  for (const line of text.split(/[\n,;.!?\uE000]/u)) {
    const candidate = tidy(line.replace(/^(?:в|на|on|at|please|состоится|пройд[её]т) +/iu, ''), 200)
    if (!/\p{L}{3}/u.test(candidate)) continue
    if (boilerplate.test(candidate)) continue
    return candidate
  }
  return ''
}

function wanted(text, pattern) {
  for (const hit of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0, hit.index - 40), hit.index)
    const after = text.slice(hit.index + hit[0].length)
    if (/(?:^|[^\p{L}])(?:без|не|не нуж\p{L}*|не требу\p{L}*|не над[оа]|no|without|don't need|do not need) *$/iu.test(before)) continue
    if (/^ +(?:не +(?:нуж|требу|над)|(?:is )?not (?:needed|required))/iu.test(after)) continue
    if (/^ *[:—-] *(?:нет|no)(?!\p{L})/iu.test(after)) continue
    return true
  }
  return false
}

const idPhoto = new RegExp('(?<!\\p{L})' + alternatives(
  /(?:фото\p{L}{0,20}|съ[её]мк\p{L}{0,3}) (?:на|для) (?:документ\p{L}{0,4}|паспорт\p{L}{0,4}|пропуск\p{L}{0,4}|студенческ\p{L}{0,4})/u,
  /(?:document|passport|id) photos?|photos? for (?:an? )?(?:passport|id|documents?)/
) + '(?!\\p{L})', 'iu')
const photoWords = /(?<!\p{L})(?:фото(?:граф\p{L}*|корреспондент\p{L}*|съ[её]м\p{L}*|репортаж\p{L}*|сесси\p{L}*)?|фотк\p{L}*|photo\p{L}*|pictures?|stills?)(?!\p{L})/giu
const videoWords = /(?<!\p{L})(?:видео\p{L}*|оператор[аы]?|video\p{L}*|filming|footage)(?!\p{L})/giu

// Shared by the server and the offline editor. There is no I/O here.
// Only the server can optionally supply validated model hints to finish().
export function readRequest(text, now, timeZone) {
  if (typeof text !== 'string' || !text.trim() || text.length > 5000) throw new RangeError('invalid')

  // Treat all text as data. Skipping obvious instruction-like lines is a
  // quality filter only; the fixed output fields and server ACLs enforce safety.
  const source = text.replace(/[\u0000-\u0009\u000b-\u001f\uE000\uE001]/gu, ' ')
    .replace(/[^\S\n]+/gu, ' ').split(/\n|(?<=[!?;]) +|(?<=[.])(?<!(?<!\p{L})(?:ауд|ул|д|г|пр|каб|корп|тел|раб|моб|сот|гор|доб|вн|внутр|доп|служ|т|стр|ст|пер|наб|пл|ш|room|bldg|mr|mrs|ms|ext|tel)\.) +/iu)
    .filter(part => !/ignore (?:all |any )?(?:previous|prior)|игнорир\p{L}* .*инструкц|system prompt|системн\p{L}* промпт|[{}]|<script\b|\b(?:drop table|delete from)\b/iu.test(part))
    .join('\n').trim()

  const { masked, contact } = readContacts(source, contactMark)

  // The title of a concert like «9 мая» is not its scheduled date.
  // «Выставка фотографов» may only need a videographer.
  const { masked: details, restore } = protectNames(masked)
  const documents = details.match(idPhoto)
  const photo = !!documents || wanted(details, photoWords)
  const video = wanted(details, videoWords)

  const calendar = readCalendar(details, now, timeZone)
  const { named, rest } = readLabels(calendar.rest)
  const person = readPerson(rest)
  const venue = readVenue(person.rest)
  const department = venue.rest.match(/(?<!\p{L})((?:институт|кафедра|факультет|управление|департамент) [\p{L}.-]+(?: +[\p{L}-]+){0,4}?)(?= +(?:так |для |фото|видео|нуж|треб)| *[,\n;(.\uE000]|$)/iu)?.[1]
  const capitalize = value => value[0].toUpperCase() + value.slice(1)
  const lesson = venue.rest.match(/(?<!\p{L})заняти[ея](?!\p{L})/iu)
  const inferred = restore(named.title) || documents?.[0] || eventTitle(venue.rest, restore) ||
    (named.subject && (eventTitle(named.subject, restore) || restore(named.subject)))
  const title = labelledTitle(restore(named.eventType), inferred) ||
    (lesson && capitalize(readTitle(venue.rest) || lesson[0]))
  const location = restore(named.location || venue.location)
  const customer = restore(named.customer || person.customer || (department && capitalize(department)))
  const suggestionText = title && location && customer ? '' : masked.replaceAll(contactMark, ' ')

  function finish(hints = {}) {
    return {
      title: tidy(title || hints.title || readTitle(restore(venue.rest)), 200),
      date: calendar.date,
      time: calendar.time,
      endDate: calendar.endDate || '',
      location: venueName(tidy(location || hints.location)),
      customer: tidy(customer || hints.customer, 150),
      contact: tidy(contact) || tidy(restore(named.contact)),
      photo, video,
      notes: text
    }
  }
  return { suggestionText, finish }
}
