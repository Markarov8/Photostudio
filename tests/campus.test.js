import test from 'node:test'
import assert from 'node:assert/strict'
import { readRequest } from '../shared/parse-request.js'

const parse = text => readRequest(text, new Date('2026-12-01T10:00Z'), 'Europe/Moscow').finish()

test('campus venue keeps the full address, person and extension alongside email', () => {
  const task = parse('28 декабря 2026 года в период с 08:00 до 21:00 мероприятие «Итоги года 2026» (далее – Мероприятие) в холле перед Конференц-залом и в Конференц-зале РТУ МИРЭА по адресу: г. Москва, пр-т Вернадского, д. 78, стр. 14. Иванова Анна Петровна, user@example.org, 20521')
  assert.equal(task.title, 'Итоги года 2026')
  assert.equal(task.location, 'холл перед Конференц-залом и Конференц-зал РТУ МИРЭА по адресу: г. Москва, пр-т Вернадского, д. 78, стр. 14')
  assert.equal(task.customer, 'Иванова Анна Петровна')
  assert.equal(task.contact, 'user@example.org, 8 (499) 600-80-80 доб. 20521')
  assert.deepEqual([task.date, task.endDate, task.time, task.endTime], ['2026-12-28', '', '08:00', undefined])
  assert.match(task.notes, /до 21:00/)
})
test('unlabeled venue, lesson and organization, without an invented phone number', () => {
  const task = parse('На полигоне занятия 17.12 с 09:17 фото институт прокуратуры так мед ( ППС и аспиранты)')
  assert.deepEqual([task.title, task.date, task.time, task.photo, task.video], ['Занятия','2026-12-17','09:17', true,false])
  assert.deepEqual([task.location, task.customer, task.contact], ['полигон', 'Институт прокуратуры', ''])
})
test('standalone extension versus a room and a labelled phone', () => {
  for (const text of ['20521', 'доб. 20521', 'телефон: 20521']) assert.equal(parse(text).contact,'8 (499) 600-80-80 доб. 20521')
  assert.equal(parse('Ауд. 20521').contact, '')
  assert.equal(parse('8 (495) 000-00-00 доб. 12345').contact, '8 (495) 000-00-00 доб. 12345')
})
