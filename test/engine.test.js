const test = require('node:test'), assert = require('node:assert/strict'), E = require('../docs/engine.js'), Feed = require('../docs/feed.js');
let id = 0;
const post = (db, path, body) => E.apply(db, { method: 'POST', path, body, id: ++id, at: '2026-01-01T10:00:00+00:00' });
const starter = () => ({ ...E.emptyDb(), plans: structuredClone(require('../docs/starter-plan.json')) });

test('reads what people type for sets', () => {
  const db = E.emptyDb(), e = post(db, 'entries', { day: '2026-01-05', exercise: 'Row', reps: '3x12', weights: '40,42.5', rir: '3,2,1' });
  assert.deepEqual([e.reps, e.weights, e.volume, e.top], [[12, 12, 12], [40, 42.5, 42.5], 1500, 42.5]);
  assert.deepEqual(post(db, 'entries', { day: '2026-01-05', exercise: 'row', reps: '10' }).exercise, 'Row');
  assert.throws(() => post(db, 'entries', { day: '2026-02-30', exercise: 'Row', reps: '10' }), /bad date/);
  assert.throws(() => post(db, 'entries', { day: '2026-01-05', exercise: 'Row', reps: 'lots' }), /reps/);
});
test('run splits set the speed range and must fit the distance', () => {
  const db = E.emptyDb(), run = { day: '2026-01-05', exercise: 'Run', reps: '12:00', dist: [2] };
  const e = post(db, 'entries', { ...run, splits: [{ step: 1, spd: [9, 11] }] });
  assert.deepEqual([e.spd_lo, e.spd_hi, e.km], [[9], [11], 2]);
  assert.throws(() => post(db, 'entries', { ...run, splits: [{ step: 1, spd: [9, 10, 11] }] }), /don't fit/);
});
test('a cycle ends when every required workout is done once', () => {
  const db = starter(), log = (day, session) => post(db, 'entries', { day, session, exercise: 'Plank', reps: '30' });
  log('2026-01-05', 'Full Body A'); log('2026-01-08', 'Full Body B'); log('2026-01-12', 'Full Body A');
  const s = E.state(db, '2026-01-12').summary;
  assert.deepEqual(s.cycles.map(c => [c.cycle, c.start, c.end, c.closed]), [[1, '2026-01-05', '2026-01-08', true], [2, '2026-01-09', '2026-01-12', false]]);
  assert.match(Feed.markdown(E.state(db, '2026-01-12')), /This is \*\*cycle 2\*\*/);
});
test('body composition follows weight and fat %', () => {
  const db = E.emptyDb();
  assert.deepEqual((({ fat_mass, lean_mass }) => [fat_mass, lean_mass])(post(db, 'body', { day: '2026-01-05', weight: 60, body_fat: 25 })), [15, 45]);
});
test('only one plan is active', () => {
  const db = starter(); post(db, 'plans', { ...db.plans[0], name: 'New' });
  assert.deepEqual(E.state(db, '2026-01-05').plans.map(p => [p.name, p.active]), [['New', true], ['Starter: full body, twice a week', false]]);
});
test('missing and repeated ids are repaired', () => {
  const db = E.normalise({ entries: [{ id: 5, day: '2026-01-01' }, { id: 5 }, {}] });
  assert.deepEqual(db.entries.map(e => e.id), [5, 6, 7]);
});
