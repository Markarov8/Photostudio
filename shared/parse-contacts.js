// Extract before dates and times. A short number needs a contact label when
// its shape could also be a room, day or year (e.g. 310, 29-02-28, 2028).
const address = /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+|(?<![\p{L}\d_])@[a-z\d_]{3,32}\b/u
const channel = /(?:раб(?:оч(?:ий|его)?)?|моб(?:ильный)?|сот(?:овый)?|гор(?:одской)?|офис(?:ный)?|служ(?:ебный)?|внутренний|work|mobile|cell|office)\.?/
const phone = /(?:тел(?:ефон)?\.?|т\.|телефон для связи|phone|tel\.?|контакт(?:ы)?|contact|связь)/
const extension = /(?:доб(?:авочный)?|доп(?:олнительный)?|вн(?:утр(?:енний)?)?|ext(?:ension)?|x|#)\.? *[:№#-]? *\d(?:[ -]?\d){0,6}(?!\d)/
const prefix = '(?:' + channel.source + '(?: *' + phone.source + ')?|' +
  phone.source + '(?: *' + channel.source + ')?) *[:=–—-]? *'
const domestic = [3, 4, 5].map(size => {
  const code = '\\d{' + size + '}'
  return '(?:\\(' + code + '\\)|' + code + ')(?:[ -]?\\d){' + (10 - size) + '}'
})
const full = '(?!\\d{4}-\\d{1,2}-\\d{1,2})(?:(?:\\+?7|8)[ -]?)?(?:' + domestic.join('|') + ')|\\+\\d{1,3}(?:[ -]?\\(?\\d\\)?){7,12}'
const local = /\d{3}[ -]\d{2}[ -]\d{2}|\d{3}-\d{4}/
const short = /\d(?:[ -]?\d){1,6}/
const suffix = '(?: *,? *\\(? *' + extension.source + ' *\\)?)?'
const tokens = new RegExp(
  address.source + '|(?<![\\p{L}\\d./:+-])(?:' +
  prefix + '(?<labeled>' + full + '|' + short.source + ')(?!\\d)' + suffix +
  '|(?:' + full + '|' + local.source + ')(?!\\d)' + suffix +
  '|' + extension.source + ')', 'giu'
)

// University extensions have five digits. An explicit extension label can
// also introduce shorter numbers. Do not treat years or room numbers as phones.
export function expandExtension(raw) {
  const match = raw.trim().match(/^(?:доб(?:авочный)?|вн(?:утр(?:енний)?)?|доп|ext(?:ension)?|x)\.? *[:№#-]? *(\d{1,6})$|^(\d{5})$/iu)
  return match ? '8 (499) 600-80-80 доб. ' + (match[1] || match[2]) : raw.trim()
}

export function readContacts(text, marker) {
  const contacts = new Set()
  const masked = text.replace(tokens, (match, labeled) => {
    const value = labeled ? match.slice(match.indexOf(labeled)) : match
    contacts.add(expandExtension(value))
    return marker
  })
  const cleaned = masked.replace(/(?<![\p{L}\d./:+-])\d{5}(?![\p{L}\d/-])/gu, (value, offset) => {
    const before = masked.slice(Math.max(0, offset - 30), offset)
    if (/(?:ауд(?:итория)?|каб(?:инет)?|индекс|корпус|приказ|заявк[аи]|догово[р]|дом|д|стр|№|#)\.?\s*$/iu.test(before)) return value
    if (!/^(?:\s*[,.;\n!?]|\s*$)/u.test(masked.slice(offset + value.length)) && !/(?:^|[,;\n]|\uE000)\s*$/u.test(before)) return value
    contacts.add(expandExtension(value))
    return marker
  })
  return { masked: cleaned, contact: [...contacts].join(', ') }
}
