import test from 'node:test'
import assert from 'node:assert/strict'
import { activeStage, studioMinute, collisions } from '../shared/schedule.js'
const event = { id: 1, date: '2026-12-29', time: '10:00', endTime: '11:00', status: 'open', photo: true, photoIds: [2], videoIds: [] }
test('scheduled only with all requested roles, automatic start in studio time', () => {
  const t = studioMinute('Europe/Moscow', Date.parse('2026-12-29T06:59:59Z'))
  assert.equal(activeStage({ ...event, video: true }, t), 'free')
  assert.equal(activeStage(event, t), 'busy')
  assert.equal(activeStage(event, studioMinute('Europe/Moscow', Date.parse('2026-12-29T07:00Z'))), 'shooting')
})
test('overlap, same start, midnight, 29 vs 30 min, deduplicated people, archived and empty times', () => {
  const gap = (other, base = event) => collisions([base, { ...event, id: 2, endTime: '', ...other }]).get(1)
  assert.equal(gap({ time: '11:30' }), undefined)
  assert.equal(gap({ time: '11:29' })[0].gap, 29)
  assert.equal(gap({ time: '10:20' })[0].gap, -40)
  assert.equal(gap({ videoIds: [2] }).length, 1)
  assert.equal(gap({ date: '2026-12-30', time: '00:28' }, { ...event, endTime: '23:59' })[0].gap, 29)
  assert.equal(gap({ date: '2026-12-31', time: '04:00' }, { ...event, endDate:'2027-01-01' })[0].gap < 0, true)
  for (const other of [{ status: 'done' }, { status: 'cancelled' }, { time: '' }, { deleted: true }, { photoIds: [3] }]) assert.equal(gap(other), undefined)
})
