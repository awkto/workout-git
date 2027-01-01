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

/* coming sessions: cycle 5 closed on Sat 26 Dec, today is Sun 27 Dec */
const PLAN = (rest, goal = '', weekdays) => ({ id: 1, name: 'P', start: '2026-12-17', first_week: 5, schedule: 'rotation', weeks: 'cycles', active: true, goal, fixed_days: !!weekdays,
  days: [...['Push A', 'Pull A', 'Push B', 'Pull B'].map((name, i) => ({ name, rest_after: rest[i], weekday: weekdays ? weekdays[i] : null, optional: false, items: [] })), { name: 'Extra', rest_after: 0, weekday: null, optional: true, items: [] }] });
const LAST = [['2026-12-20', 'Push A'], ['2026-12-21', 'Pull A'], ['2026-12-24', 'Push B'], ['2026-12-26', 'Pull B']], T = '2026-12-27';
const soon = (plan, done, marks = [], trained = false, k = 5) => E.coming(plan, done, marks, T, '2027-02-07', trained).slice(0, k).map(x => `${x.cycle} ${x.workout} ${x.date.slice(5)}${x.set ? '*' : ''}`).join(', ');
test('coming sessions: spread over the goal, else the rest days', () => {
  assert.equal(soon(PLAN([0, 1, 0, 2], '1/week'), LAST), '6 Push A 12-28, 6 Pull A 12-30, 6 Push B 01-01, 6 Pull B 01-02, 7 Push A 01-04');
  assert.equal(soon(PLAN([0, 1, 0, 2]), LAST, [], false, 2), '6 Push A 12-29, 6 Pull A 12-30');
  assert.equal(soon(PLAN([0, 1, 0, 2], '1/week', [0, 1, 3, 4]), LAST), '6 Push A 12-28, 6 Pull A 12-29, 6 Push B 12-31, 6 Pull B 01-01, 7 Push A 01-04');
});
test('coming sessions: a set date, a skip, and what was jumped over', () => {
  const p = PLAN([0, 1, 0, 2], '1/week'), m = (cycle, workout, date) => ({ cycle, workout, date, skip: !date });
  assert.equal(soon(p, LAST, [m(6, 'Pull A', '2026-12-31')], false, 3), '6 Push A 12-28, 6 Pull A 12-31*, 6 Push B 01-02');
  assert.match(soon(p, LAST, [m(6, 'Push A')]), /^6 Pull A/);
  assert.equal(soon(p, [...LAST, [T, 'Push B']], [], true, 4), '6 Push A 12-29, 6 Pull A 12-31, 6 Pull B 01-02, 7 Push A 01-04');
  assert.deepEqual(E.cycles(p, LAST.slice(0, 3), [m(5, 'Pull B')]).map(c => [c.n, c.last]), [[5, '2026-12-24'], [6, null]]);   // skipping the last one ends the cycle
});
test('goal and dates are saved, checked, and go with their plan', () => {
  const db = { ...E.emptyDb(), plans: [PLAN([0, 1, 0, 2])] }, put = (path, body) => E.apply(db, { method: 'PUT', path, body, id: ++id, at: '2026-12-27T10:00:00+00:00' }), st = () => E.state(db, T);
  put('plan_goal/1', { goal: '1/week', fixed_days: true, weekdays: { 'Push A': 2 } }); let p = st().plans[0]; assert.deepEqual([p.goal, p.fixed_days, p.days[0].weekday, p.days[1].rest_after], ['1/week', true, 2, 1]);
  assert.throws(() => put('plan_goal/1', { goal: '2/week' }), /goal/);   // 8 sessions don't fit in a week
  put('plan_items/1', { name: 'Push A', items: [] }); const { goal, fixed_days, ...older } = p; put('plans/1', older); assert.equal(st().plans[0].goal, '1/week');   // a page that doesn't know goals keeps it
  put('schedule', { cycle: 5, workout: 'push a', date: '2026-12-30' }); assert.deepEqual(st().schedule, [{ cycle: 5, workout: 'Push A', date: '2026-12-30', skip: false }]); assert.equal(st().summary.coming[0].set, true);
  for (const w of ['Push A', 'Pull A', 'Push B']) put('schedule', { cycle: 5, workout: w, skip: true });
  assert.throws(() => put('schedule', { cycle: 5, workout: 'Pull B', skip: true }), /at least one/); assert.throws(() => put('schedule', { cycle: 5, workout: 'Extra', skip: true }), /non-optional/);
  put('schedule', { cycle: 5, workout: 'Push A' }); assert.equal(db.schedule.length, 2);
  db.schedule.push({ cycle: 5, workout: 'Gone', skip: 1 }, { cycle: 'x' }, { cycle: 6, workout: 'Push A', date: 'soon' }, { cycle: 6, workout: 'Pull A', date: '2027-01-06' }); assert.deepEqual(st().schedule.map(m => m.workout), ['Pull A', 'Push B', 'Pull A']);   // odd lines written by hand
  E.apply(db, { method: 'DELETE', path: 'plans/1', id: ++id }); assert.ok(!db.schedule.some(m => m.plan_id));
});

test('uneven run marks preserve timed splits and point HR samples', () => {
  const run = { day: '2026-01-05', exercise: 'Treadmill Run', reps: [770], dist: [2.030451] };
  const sp = { ends: [1.012345, 2.030451], spd: [9, 10], elapsed: [405, 365], hr_end: [null, 150] };
  const put = splits => post(E.emptyDb(), 'entries', { ...run, splits: [splits] });
  assert.deepEqual(put(sp).splits, [sp]);
  assert.throws(() => put({ ...sp, ends: [1, 1] }), /split marks/);
});
