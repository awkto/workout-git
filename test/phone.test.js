/* The phone app's side: gym days, diary, readable files and the live session, against the fake GitHub */
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path'), crypto = require('crypto'), fake = require('./fake-github.js');
const docs = f => path.join(__dirname, '..', 'docs', f);
function phone() {
  const mem = new Map(), ls = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  for (const f of ['store.js', 'phone-store.js']) delete require.cache[docs(f)];
  globalThis.localStorage = ls; globalThis.Engine = require(docs('engine.js')); globalThis.Feed = require(docs('feed.js')); globalThis.Readable = require(docs('readable.js'));
  const store = require(docs('store.js')); globalThis.Store = store;
  const src = require('fs').readFileSync(docs('phone-store.js'), 'utf8'), Backend = new Function('Store', src + ';return Backend')(store);
  const on = f => (...a) => { globalThis.localStorage = ls; return f(...a); };
  return { store, http: on(Backend.http), sync: on(store.sync), connect: on(store.connect), get: on(() => Backend.http('GET', '/api/app')) };
}
const net = gh => { globalThis.fetch = (u, o) => String(u).startsWith('http') ? gh.fetch(u, o) : Promise.resolve(new Response(JSON.stringify(require(docs('starter-plan.json'))))); };
const conn = { repo: 'sam/data', token: 't' }, json = (gh, f) => JSON.parse(gh.read(`data/${f}.json`) || '[]');
const day = (reps = [12, 10]) => ({ day: '2026-01-05', payload: { x: 1 }, sessions: [{ name: 'Full Body A', minutes: 50, times: { Weights: 40, break: 5 } }],
  entries: [{ exercise: 'Leg Press', session: 'Full Body A', reps, weights: [40, 40], rest: [120, null] }, { exercise: 'Dumbbell Curl', session: 'Full Body A', reps: [10], weights: [8], note: 'kg per hand' }] });

test('own sha matches git', () => {
  const { store } = phone();
  for (const s of ['', 'a', 'é × 12\n', 'x'.repeat(55), 'x'.repeat(56), 'y'.repeat(100000)]) assert.equal(store.blobSha(s), crypto.createHash('sha1').update(`blob ${Buffer.byteLength(s)}\0${s}`).digest('hex'));
});
test('a gym day reaches GitHub; sending it again replaces it and keeps the ids', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn);
  await a.http('PUT', '/api/app/days/day-1', day()); let r = await a.get();
  assert.equal(r.error, null); assert.equal(r.entries.length, 0); assert.deepEqual(r.gone, []);   // its own day is not shown twice
  const ids = json(gh, 'entries').map(e => e.id); assert.equal(ids.length, 2); assert.equal(json(gh, 'entries')[0].payload, undefined); assert.deepEqual(json(gh, 'sessions')[0].times, { Weights: 40, break: 5 });
  await a.http('PUT', '/api/app/days/day-1', day([12, 12])); await a.get();
  assert.deepEqual(json(gh, 'entries').map(e => e.id), ids); assert.deepEqual(json(gh, 'entries')[0].reps, [12, 12]);
  await a.http('DELETE', '/api/app/days/day-1'); await a.get(); assert.equal(json(gh, 'entries').length, 0); assert.equal(json(gh, 'sessions').length, 0);
});
test('a refused day changes nothing and says why', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn);
  await assert.rejects(a.http('PUT', '/api/app/days/day-1', { ...day(), entries: [...day().entries, { exercise: 'X', reps: 'abc' }] }), e => e.code === 400);
  await a.get(); assert.equal(json(gh, 'entries').length, 0);
});
test('an assistant corrects a gym day: the phone gets the corrected version', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.http('PUT', '/api/app/days/day-1', day()); await a.get();
  gh.edit('data/entries.json', JSON.stringify(json(gh, 'entries').map(e => e.exercise === 'Leg Press' ? { ...e, reps: [12, 11] } : e)));
  const r = await a.get(); assert.deepEqual(r.gone, ['day-1']); assert.deepEqual(r.entries.find(e => e.exercise === 'Leg Press').reps, [12, 11]);
  assert.match(gh.read('data/log/2026/2026-01.md'), /40 × 12, 40 × 11/);   // the readable files follow
  const n = gh.messages().length; await a.get(); await a.get(); assert.equal(gh.messages().length, n);   // and settle
});
test('another phone sees the day as normal log entries, and the two do not take turns writing', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.http('PUT', '/api/app/days/day-1', day()); await a.get();
  const b = phone(); await b.connect(conn); const r = await b.get(); assert.equal(r.entries.length, 2); assert.deepEqual(r.gone, []);
  const n = gh.messages().length; await a.get(); await b.get(); await a.get(); assert.equal(gh.messages().length, n);
});
test('offline: everything waits on the phone and is reported', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); gh.fail(() => 'offline');
  await a.http('PUT', '/api/app/days/day-1', day()); const r = await a.get(); assert.match(r.error, /No connection/); assert.equal(a.store.info().pending, 1);
  gh.fail(null); await a.get(); assert.equal(json(gh, 'entries').length, 2);
});
test('diary: from the phone, from an assistant, edits and deletes', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn);
  await a.http('PUT', '/api/app/diary/note-1', { day: '2026-01-05', time: '08:30', author: 'me', text: 'Legs sore #soreness' }); await a.get();
  gh.edit('data/diary.json', JSON.stringify([...json(gh, 'diary'), { id: 7, day: '2026-01-06', author: 'ChatGPT', text: 'Slept badly' }]));
  let r = await a.get(); assert.deepEqual(r.diary.map(x => x.uid), ['g7', 'note-1']);
  await a.http('PUT', '/api/app/diary/g7', { ...r.diary[0], text: 'Slept well' }); await a.get(); assert.equal(json(gh, 'diary').find(x => x.id === 7).text, 'Slept well'); assert.equal(json(gh, 'diary').length, 2);
  assert.match(gh.read('data/log/2026/2026-01.md'), /Diary 08:30 \(me, #\d+\): Legs sore #soreness/);
  await a.http('DELETE', '/api/app/diary/g7'); r = await a.get(); assert.deepEqual(r.diary.map(x => x.uid), ['note-1']);
  await assert.rejects(a.http('PUT', '/api/app/diary/note-2', { day: '2026-01-05', text: ' ' }), e => e.code === 400);
});
test('readable files: nothing missing, months disappear, a problem there never stops a save', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.http('PUT', '/api/app/days/day-1', day()); await a.get();
  for (const e of json(gh, 'entries')) assert.ok(gh.read('data/log/2026/2026-01.md').includes(`(#${e.id}):`));
  assert.match(gh.read('data/log/2026/2026-01.md'), /8 × 10 per hand/); assert.match(gh.read('data/progress/2026/dumbbell-curl.md'), /\| 160 \|/); assert.match(gh.read('data/INDEX.md'), /\| Leg Press \| leg-press \|/); assert.match(gh.read('data/plan.md'), /Full Body B/);
  await a.http('DELETE', '/api/app/days/day-1'); await a.get(); assert.equal(gh.read('data/log/2026/2026-01.md'), null); assert.equal(gh.read('data/progress/2026/leg-press.md'), null);
  const real = Readable.build; Readable.build = () => { throw new Error('broken'); }; const w = console.warn; console.warn = () => {};
  try { await a.http('PUT', '/api/app/days/day-2', day()); assert.equal((await a.get()).error, null); assert.equal(json(gh, 'entries').length, 2); } finally { Readable.build = real; console.warn = w; }
});
test('plan changes and app settings', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); const p = (await a.get()).plan, d = p.days[0];
  await a.http('PUT', '/api/app/plan', { plan_id: p.id, name: d.name, items: [{ ...d.items[0], sets: 5 }, ...d.items.slice(1)] });
  await a.http('PUT', '/api/app/state/settings', { ex: { 'Leg Press': { name: 'Leg Press', base: 20 }, Curl: { hand: true } } });
  const r = await a.get(); assert.equal(r.plan.days[0].items[0].sets, 5); assert.deepEqual(r.plan.days[1], p.days[1]); assert.equal(r.state.settings.ex['Leg Press'].base, 20); assert.equal(json(gh, 'app').ex.Curl.hand, true);
  await assert.rejects(a.http('PUT', '/api/app/plan', { plan_id: p.id, name: 'nope', items: [] }), e => e.code === 404);
});
test('live session: one commit on its own branch, main is left alone', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.get(); const n = gh.messages().length, now = Date.now();
  const set = (done, v) => ({ done, v }), it = (ex, g, sets, o) => ({ ex, g, lo: 8, hi: 12, rest: 120, sets, ...o });
  const D = { day: { start: now - 36e5, br: 6e5 }, hist: [], active: { name: 'Full Body A', pos: [1, 1], gt: { Weights: { acc: 3e5 } }, items: [it('Run', 'Run', [set(true, { km: 5, time: 1800, hra: 140 })]), it('Leg Press', 'Weights', [set(true, { kg: 45, reps: 12, rir: 2 }), set(false, { kg: 45, reps: 12 })], { note: 'a | b' }), it('Plank', 'Core', [set(false, { time: 70 })], { skip: true })] } };
  await a.http('PUT', '/api/app/state/live', { D }); await new Promise(r => setTimeout(r, 60)); let l = gh.live();
  for (const x of ['**running**', 'gym time 50 min', 'Run 30 min', '## Now: Leg Press', 'Set 2 of 2, target 8-12 reps, rest 2:00', 'Set 1: 45 kg x 12, RIR 2', '5 km in 30:00', 'Plank: 1 x 8-12 s, rest 2:00, **skipped for now**']) assert.ok(l.text.includes(x), x + '\n' + l.text);
  await a.http('PUT', '/api/app/state/live', {}); await new Promise(r => setTimeout(r, 60)); l = gh.live(); assert.match(l.text, /no session running/); assert.deepEqual(l.files, ['live.md']); assert.equal(l.parent, null); assert.equal(gh.messages().length, n);
});
test('trying it without GitHub first: everything comes along when connecting', async () => {
  const gh = fake({ empty: true }), a = phone(); net(gh); await a.store.tryLocally();
  await a.http('PUT', '/api/app/days/day-1', day()); await a.http('PUT', '/api/app/diary/note-1', { day: '2026-01-05', text: 'hi' }); assert.equal((await a.get()).error, null);
  await a.connect(conn); const r = await a.get(); assert.equal(json(gh, 'entries').length, 2); assert.equal(json(gh, 'diary').length, 1); assert.deepEqual(r.gone, []); assert.equal(r.entries.length, 0); assert.equal(json(gh, 'sessions')[0].minutes, 50);
});
test('data saved by an older version of the app still opens', async () => {
  const a = phone(); a.store.set('mode', 'local'); a.store.set('base', { head: null, shas: {}, db: { entries: [], plans: [], sessions: [], body: [], scans: [], foods: [], food_log: [], settings: {} } });
  assert.equal((await a.get()).plan, null);
});
test('calendar: goal, dates and skips reach GitHub and other phones; an assistant can move a session', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); let r = await a.get(); const p = r.plan, [A, B] = p.days.map(d => d.name); assert.deepEqual([r.schedule, r.past_cycles], [[], []]);
  await a.http('PUT', '/api/app/goal', { plan_id: p.id, goal: '1/week', fixed_days: false, weekdays: {} }); await a.http('PUT', '/api/app/schedule', { plan_id: p.id, cycle: 1, workout: A, date: '2099-01-05', skip: false }); await a.http('PUT', '/api/app/schedule', { plan_id: p.id, cycle: 2, workout: B, date: null, skip: true });
  r = await a.get(); assert.equal(r.plan.goal, '1/week'); assert.equal(json(gh, 'plans')[0].goal, '1/week'); assert.deepEqual(json(gh, 'schedule').map(x => [x.cycle, x.workout, x.date, x.skip]), [[1, A, '2099-01-05', undefined], [2, B, undefined, true]]);
  assert.match(gh.read('data/plan.md'), /Goal: 1 cycle per week[^]*Mon 05 Jan \| Full Body A \| 1 \| date set by the owner/); assert.match(gh.read('data/feed.md'), /Next workout: \*\*Full Body A\*\* \(cycle 1\), date set/);
  const b = phone(); await b.connect(conn); assert.equal((await b.get()).schedule.length, 2);
  gh.edit('data/schedule.json', JSON.stringify([{ cycle: 1, workout: A, date: '2099-01-07' }])); r = await a.get(); assert.deepEqual(r.schedule, [{ cycle: 1, workout: A, date: '2099-01-07', skip: false }]);
  await a.http('PUT', '/api/app/schedule', { plan_id: p.id, cycle: 1, workout: A, date: null, skip: false }); assert.deepEqual((await a.get()).schedule, []); assert.deepEqual(json(gh, 'schedule'), []);
});
test('dates set while trying it out follow the plan to GitHub', async () => {
  const gh = fake({ empty: true }), a = phone(); net(gh); await a.store.tryLocally(); const p = (await a.get()).plan;
  await a.http('PUT', '/api/app/goal', { plan_id: p.id, goal: '1/week' }); await a.http('PUT', '/api/app/schedule', { plan_id: p.id, cycle: 1, workout: p.days[1].name, skip: true });
  await a.connect(conn); const r = await a.get(); assert.equal(r.plan.goal, '1/week'); assert.equal(r.schedule.length, 1); assert.equal(json(gh, 'schedule')[0].plan_id, r.plan.id);
});
