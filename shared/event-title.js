// Leave quoted names intact while looking for dates, venues, field labels and
// requests for a particular crew. A place or a date can be part of the name.
const quote = /«[^»]{1,200}»|„[^“”]{1,200}[“”]|“[^”]{1,200}”|"[^"]{1,200}"/gu
const token = /\uE001(\d+)\uE001/u
export function protectNames(text) {
  const names = []
  const masked = text.replace(quote, value => {
    // The sentence splitter can have inserted a line break inside the name.
    names.push(value.replace(/[\n\uE000]/gu, ' '))
    return '\uE001' + (names.length - 1) + '\uE001'
  })
  const tokens = new RegExp(token, 'gu')
  const restore = value => value?.replaceAll(tokens, (_, index) => names[index])
  return { masked, restore }
}

// Only change the case of the leading noun and its own modifiers. In
// «концерта в честь открытия форума» both dependent nouns must stay as written.
const forms = [
  [/(конференци|лекци|презентаци|церемони|дискусси|экскурси|(?:фото)?сесси|акци)(?:я|и|ю|ей)/u, '$1я', 'ая'],
  [/(встреч|выставк|ярмарк|линейк|план[её]рк|олимпиад)(?:а|и|у|е|ой)/u, '$1а', 'ая'],
  [/(совещани|собрани|заседани|открыти|закрыти|вручени|награждени|выступлени|обсуждени)(?:е|и|я|ю|ем)/u, '$1е', 'ое'],
  [/(концерт|форум|праздник|семинар|турнир|мастер-класс|хакатон|марафон|конкурс|финал|бал|матч|интенсив|спринт|тренинг|брифинг|воркшоп|съезд)(?:[аеу]|ом)?/u, '$1', 'ый'],
  [/(день|дня|дню|дне|дн[её]м) открытых дверей/u, 'день открытых дверей', 'ый'],
  [/(заняти|соревновани|состязани|испытани)(?:я|й|ях|ям|ями)/u, '$1я', 'ые'],
  [/(кругл(?:ый|ого|ом|ому) стол(?:а|е|у)?)/u, 'круглый стол', 'ый'],
  [/(фестивал|спектакл)(?:ь|я|е|ю|ем)/u, '$1ь', 'ый']
]
const event = new RegExp('(?<![\\p{L}-])(?:\\p{L}+-)*(?:' + forms.map(([pattern]) => pattern.source).join('|') + ')(?![\\p{L}-])', 'iu')
const ordinal = /^(?:[IVXLCDM]+|\d+(?:-[яей])?)$/u
// Common request nouns end in -ие just like some plural adjectives.
const modifier = /(?!(?:проведение|освещение|обеспечение|сопровождение|мероприятие) )(?:\p{L}+-)*\p{L}{2,}(?:ой|ей|ую|юю|ом|ем|ого|его|ому|ему|ый|ий|ая|яя|ое|ее|ые|ие|ых|их|ыми|ими)/u
const adjective = new RegExp('^' + modifier.source + '$', 'iu')
export const eventStart = new RegExp(' +(?:[IVXLCDM]+ +)?(?:' + modifier.source + ' +){0,3}' + event.source, 'iu')
const capitalize = text => text.slice(0, 1).toUpperCase() + text.slice(1)

function modifiersOf(text, noun) {
  const words = text.slice(0, noun.index).trim().split(' ').filter(Boolean)
  return words.every(word => ordinal.test(word) || adjective.test(word)) ? words : null
}

function nominative(text, noun) {
  if (!noun) return text
  const words = modifiersOf(text, noun)
  if (!words) return text
  // Each family has one stem capture. The first matching family supplies
  // both the noun replacement and the gender for preceding adjectives.
  const [pattern, replacement, adj] = forms[noun.slice(1).findIndex(Boolean)]
  const head = noun[0].replace(new RegExp(pattern.source + '$', 'iu'), replacement)
  if (head.toLowerCase() === noun[0].toLowerCase()) return text
  const modifiers = words.map(word => word.replace(/(?:ой|ей|ую|юю|ом|ем|ого|его|ому|ему|ых|их|ыми|ими)$/iu, (suffix, offset) => {
    if (adj === 'ые' && /^и/iu.test(suffix)) return 'ие'
    if (/^е/iu.test(suffix) && adj === 'ое') return 'ее'
    if (/^(?:ей|юю)$/iu.test(suffix) && adj === 'ая' && /н/iu.test(word[offset - 1])) return 'яя'
    if (adj === 'ый' && /[гкхжчшщ]/iu.test(word[offset - 1])) return 'ий'
    return adj
  }))
  return [...modifiers, head].join(' ') + text.slice(noun.index + noun[0].length)
}

export const announcement = /(?:^| +)(?:состоится|пройд[её]т|проводится|проводит|организует|планируется|запланирован[ао]?|будет (?:проходить|провед[её]н[ао]?)) +/iu
const intro = /(?:^| +)(?:заявка|снять|осветить|приглашае[мт](?: вас)?|(?:фото|видео)?съ[её]мк[аиуе]|фотографирование|фоторепортаж|(?:(?:фото|видео)граф|оператор)[ау]?(?: нужен)?|фото|видео) +/iu
const generic = /^(?:мероприяти[еяи]|событи[еяи]|event|под названием|на тему) *(?:[-—–:] *)?$/iu
const crew = / +(?:нуж|требу|прошу|просим|фото(?:граф(?!\p{L})|съ[её]м| |$)|видео|начало|заказчик|контакт|состоится|пройд[её]т|будет |по адресу|phot|video|will be|need)/iu

// A short "Тип" label can mean either the event type or the requested crew.
export function isEventType(value) {
  const noun = value.match(event)
  return !!noun && noun.index + noun[0].length === value.length && !!modifiersOf(value, noun)
}

function combine(type, name) {
  if (!type || generic.test(type)) return name
  const a = type.toLowerCase(), b = name.toLowerCase()
  const noun = name.match(event)
  if (b === a || b.startsWith(a + ' ') || (noun?.[0].toLowerCase() === a && modifiersOf(name, noun))) return capitalize(name)
  return capitalize(type) + ' «' + name + '»'
}

// A labelled title is authoritative. When a separate type is provided,
// include it once, even if the name already starts with the same type.
export function labelledTitle(type, title) {
  if (/^(?:фото|видео)(?:[ +,-]|$|съ[её]м)/iu.test(type)) return title
  if (!type || !title) return title || type
  return combine(type, title.replace(/^[«„“"](.+)[»“”"]$/u, '$1'))
}

// If an organisation is quoted before the actual request, prefer the event
// after the verb. A request for crew after the title must not hide that title.
function relevantClause(text, separator) {
  const clauses = text.split(separator).reverse()
  return clauses.find(line => token.test(line) || event.test(line)) ?? clauses[0]
}

export function eventTitle(text, restore) {
  let fallback = ''
  for (const part of text.split(/[\n.;!?\uE000]|,(?! *(?:посвящ|приуроч))/iu)) {
    // Keep the entire phrase after the request, including unfamiliar formats,
    // e.g. «арт-батл». A vocabulary alone cannot enumerate event types.
    const phrase = relevantClause(relevantClause(part.trim(), announcement), intro)
    const quoted = phrase.match(token)
    let before = phrase.slice(0, quoted?.index)
      .replace(/^[—–:-] +/u, '')
      .replace(/^(?:(?:на|во время|в рамках|для|с|в) +)?(?:проведени[еяи] +)?/iu, '')
      .replace(/^(?:мероприяти[еяи]|событи[еяи])(?!\p{L}) *(?:(?:[—–:-]|в формате) *)?/iu, '')
      .replace(/ *[—–:-] *$/u, '')
      .trim()
    if (/^(?:здравств|привет|добры|прошу|просим|просьба|нуж|требу)/iu.test(before)) {
      const start = before.search(eventStart)
      before = start < 0 ? '' : before.slice(start).trim()
    }
    if (quoted) {
      const after = phrase.slice(quoted.index + quoted[0].length)
      const suffix = /^,? +(?:в честь|к |по случаю|в рамках|по вопрос|посвящ|приуроч)/iu.test(after) ? after.split(crew)[0] : ''
      const name = restore(quoted[0]).slice(1, -1)
      if (!before || generic.test(before)) {
        const trailingType = after.match(/^ +[–—-] +(.+)$/u)?.[1]
        if (trailingType && event.test(trailingType)) return restore(combine(trailingType.split(crew)[0], name))
        fallback ||= restore(name + suffix)
        continue
      }
      const type = nominative(before, before.match(event))
      return restore(combine(type, name) + suffix)
    }
    const subject = before.split(crew)[0].trim()
    const noun = subject.match(event)
    if (!noun && !announcement.test(part)) continue
    const title = nominative(subject, noun)
    fallback ||= noun ? capitalize(title) : title
  }
  return fallback
}
