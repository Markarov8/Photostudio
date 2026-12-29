import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveName } from '../shared/filename.js'

const base = { date:'2026-12-03', photo:true, title:'Возложение цветов на Преображенском кладбище' }

test('copy names for a single shoot, a range, and a title already tagged with its format',()=>{
  assert.equal(archiveName(base), '03 12 2026 Возложение цветов Преображенское кладбище фото')
  assert.equal(archiveName({ ...base, date:'2026-12-01', endDate:'2026-12-04',
    title:'Всероссийский инженерный хакатон по цифровому проектированию и конструированию космической техники' }),
    '1-4 12 2026 Всеросси инж хакатон по цифр проектированию и конструированию космической техники фото')
  assert.equal(archiveName({ ...base, date:'2026-12-12', title:'Финал II Всероссийского IT-марафона с 1С Фото' }),
    '12 12 2026 Финал II Всероссийского IT-марафона с 1С Фото')
})

test('custom middle text survives rescheduling. Cross-year names, mixed formats, invalid path characters and undated records',()=>{
  const mixed = { ...base, video:true, shortTitle:'  «Выпуск» / ИТ: <Финал>? ', endDate:'2027-01-03' }
  assert.equal(archiveName(mixed),'03 12 2026-03 01 2027 Выпуск ИТ Финал фото видео')
  assert.equal(archiveName(mixed,'video'),'03 12 2026-03 01 2027 Выпуск ИТ Финал видео')
  assert.equal(archiveName({...mixed,date:'2027-01-03'},'photo'),'03 01 2027 Выпуск ИТ Финал фото')
  assert.equal(archiveName({ title:'Встреча' }),'Встреча')
  assert.equal(archiveName({ id:5, date:'2027-03-01' }),'01 03 2027 Съёмка 5')
})
