/* The phone app's side: gym days, diary, readable files and the live session, against the fake GitHub */
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path'), crypto = require('crypto'), fake = require('./fake-github.js');
const docs = f => path.join(__dirname, '..', 'docs', f);
function phone() {
  const mem = new Map(), ls = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  for (const f of ['store.js', 'phone-store.js']) delete require.cache[docs(f)];
  globalThis.localStorage = ls; globalThis.Engine = require(docs('engine.js')); globalThis.Feed = require(docs('feed.js')); globalThis.Readable = require(docs('readable.js')); globalThis.AppDays = require(docs('appdays.js'));
  const store = require(docs('store.js')); globalThis.Store = store;
  const src = require('fs').readFileSync(docs('phone-store.js'), 'utf8'), Backend = new Function('Store', src + ';return Backend')(store);
  const on = f => (...a) => { globalThis.localStorage = ls; return f(...a); };
  return { store, http: on(Backend.http), sync: on(store.sync), connect: on(store.connect), get: on(() => Backend.http('GET', '/api/app')), took: on(Backend.took), Backend };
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
/* a page with one gym day: its own copy, and the rows it saves for it (as wire() in phone.html) */
const unit = () => ({ day: { id: 'day-1', start: Date.parse('2026-01-05T18:00:00Z'), end: Date.parse('2026-01-05T19:00:00Z') }, hist: [{ id: 'h1', gid: 'day-1', day: '2026-01-05', name: 'Full Body A', gs: { Weights: 3000 }, sk: [{ id: 'k1', ex: 'Plank', n: 3, of: 3, why: 'sore' }], items: [
  { id: 'i1', ex: 'Leg Press', g: 'Weights', rest: 120, sets: [['a', 12], ['b', 10], ['c', 8]].map(([id, reps]) => ({ id, v: { kg: 40, reps }, done: true, at: 1 })) }, { id: 'i2', ex: 'Dumbbell Curl', g: 'Weights', note: 'slow', sets: [{ id: 'd', v: { kg: 8, reps: 10 }, done: true }] }] }] });
const wire = u => ({ day: '2026-01-05', payload: u, sessions: [{ name: 'Full Body A', ref: ['h1'], note: u.hist[0].note || u.day.note || '', minutes: Math.round((u.day.end - u.day.start - (u.day.br || 0) - (u.day.gap || 0)) / 6e4), started: new Date(u.day.start).toISOString(), finished: new Date(u.day.end).toISOString(), times: { Weights: u.hist[0].gs.Weights / 60, ...(u.day.br ? { break: u.day.br / 6e4 } : {}) } }],
  entries: u.hist[0].items.map(i => ({ ref: ['h1', i.id, i.sets.map(s => s.id)], exercise: i.ex, session: 'Full Body A', reps: i.sets.map(s => s.v.reps), weights: i.sets.map(s => s.v.kg ?? null), rir: i.sets.map(s => s.v.rir ?? null), ...(i.rs ? { rest: i.rs } : i.rest ? { rest: i.sets.map((_, k) => k < i.sets.length - 1 ? i.rest : null) } : {}), instead_of: i.io || '', note: i.note || '' })),
  skips: (u.hist[0].sk || []).map(k => ({ ref: ['h1', k.id], session: 'Full Body A', exercise: k.ex, skipped: k.n, planned: k.of, reason: k.why || '' })) });
async function withDay() {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn);
  const me = { u: unit(), gh, a, save: () => a.http('PUT', '/api/app/days/day-1', wire(me.u)), rows: t => json(gh, t || 'entries'), one: (n, t) => me.rows(t).find(r => (r.exercise || r.name) === n),
    edit: (t, f) => gh.edit(`data/${t}.json`, JSON.stringify(f(json(gh, t)))), set: (n, o, t = 'entries') => me.edit(t, l => l.map(r => (r.exercise || r.name) === n ? { ...r, ...o } : r)),
    async sync() { const r = await a.get(); for (const d of r.days) { me.u = d.payload; a.took('day-1', wire(me.u)); } return r; } };
  a.Backend.local = k => k === 'day-1' ? wire(me.u) : null; await me.save(); await me.sync(); return me;
}
const settled = async m => { await m.sync(); const n = m.gh.messages().length; const r = await m.sync(); await m.sync(); assert.equal(m.gh.messages().length, n, 'settles'); assert.deepEqual([r.days, r.gone], [[], []]); };
test('an assistant corrects a gym day: the phone takes it into its own copy and the day stays editable', async () => {
  const m = await withDay(), ids = m.rows().map(e => e.id);
  assert.equal(m.rows('skips')[0].reason, 'sore'); assert.match(m.gh.read('data/log/2026/2026-01.md'), /- Skipped: Plank, all 3 sets \(sore\)/);
  m.set('Leg Press', { reps: [12, 11, 8], rir: [null, 2, null], note: 'good' }); m.set('Full Body A', { note: 'fine', minutes: 55, times: { Weights: 45, break: 5 } }, 'sessions'); m.set('Plank', { reason: 'no time' }, 'skips');
  const r = await m.sync(), h = m.u.hist[0], lp = h.items[0]; assert.deepEqual(r.gone, []); assert.equal(r.entries.length, 0);
  assert.deepEqual(lp.sets.map(s => [s.id, s.v.reps, s.v.rir]), [['a', 12, undefined], ['b', 11, 2], ['c', 8, undefined]]); assert.equal(lp.note, 'good'); assert.equal(lp.sets[0].at, 1); assert.equal(h.sk[0].why, 'no time'); assert.equal(m.u.day.note || h.note, 'fine'); assert.equal(m.u.day.br, 3e5); assert.equal(h.gs.Weights, 2700);
  await settled(m); assert.deepEqual(m.rows().map(e => e.id), ids);
  m.u.hist[0].items[1].sets[0].v.reps = 9; await m.save(); await m.sync(); assert.deepEqual(m.one('Dumbbell Curl').reps, [9]); assert.deepEqual(m.one('Leg Press').reps, [12, 11, 8]);
});
test('changed in the app and on GitHub at the same time: both stay, the same value is won by the app and the commit says so', async () => {
  const m = await withDay(); m.set('Leg Press', { reps: [12, 11, 9], weights: [45, 40, 40] }); m.set('Plank', { reason: 'other' }, 'skips');
  m.u.hist[0].items[0].sets[1].v.reps = 7; m.u.hist[0].items[1].note = 'app'; await m.save(); await m.sync();
  assert.deepEqual(m.one('Leg Press').reps, [12, 7, 9]); assert.deepEqual(m.one('Leg Press').weights, [45, 40, 40]); assert.equal(m.one('Dumbbell Curl').note, 'app'); assert.equal(m.one('Plank', 'skips').reason, 'other');
  assert.deepEqual(m.u.hist[0].items[0].sets.map(s => [s.v.reps, s.v.kg]), [[12, 45], [7, 40], [9, 40]]); assert.match(m.gh.messages().join('\n'), /the app won:\n- 2026-01-05 Leg Press, set 2 reps: 11 was refused, the app has 7/); await settled(m);
});
test('a set added or removed in the app keeps corrections of the other sets', async () => {
  const m = await withDay(); m.set('Leg Press', { reps: [12, 10, 5] }); m.u.hist[0].items[0].sets.splice(0, 1); await m.save(); await m.sync(); assert.deepEqual(m.one('Leg Press').reps, [10, 5]); await settled(m);
});
test('sets, exercises and skips added or removed on GitHub', async () => {
  const m = await withDay(); m.set('Leg Press', { reps: [12, 10, 8, 6], weights: [40, 40, 40, 35], rest: null }); m.edit('entries', l => [...l.filter(r => r.exercise !== 'Dumbbell Curl'), { id: 77, day: '2026-01-05', session: 'full body a', exercise: 'Cable Curl', reps: [15], weights: [20] }]);
  m.edit('skips', () => [{ id: 5, day: '2026-01-05', session: 'Full Body A', exercise: 'Row', skipped: 1, planned: 3 }]);
  const r = await m.sync(), h = m.u.hist[0]; assert.equal(r.entries.length, 0); assert.deepEqual(h.items.map(i => [i.ex, i.sets.map(s => s.v.reps)]), [['Leg Press', [12, 10, 8, 6]], ['Cable Curl', [15]]]); assert.deepEqual(h.sk.map(k => k.ex), ['Row']);
  await settled(m); assert.equal(m.rows().length, 2); assert.equal(m.one('Cable Curl').id, 77); assert.equal(m.one('Cable Curl').app, 'day-1'); assert.equal(m.rows('skips').length, 1);
  h.items[1].sets[0].v.reps = 16; await m.save(); await m.sync(); assert.deepEqual(m.one('Cable Curl').reps, [16]); assert.equal(m.rows().length, 2);
});
test('offline for a while: edits on both sides survive, in any order', async () => {
  const m = await withDay(); m.gh.fail(() => 'offline'); m.u.hist[0].items[0].sets[0].v.reps = 13; await m.save(); await m.sync(); m.u.hist[0].items[0].sets[2].v.kg = 42; await m.save(); await m.sync();
  m.set('Leg Press', { reps: [12, 11, 8] }); m.set('Dumbbell Curl', { note: 'gpt' }); let n = 0; m.gh.fail((x, u) => x === 'PATCH' && !n++ ? 'lost' : null); await m.sync(); m.gh.fail(null); await m.sync();
  assert.deepEqual([m.one('Leg Press').reps, m.one('Leg Press').weights, m.one('Dumbbell Curl').note], [[13, 11, 8], [40, 40, 42], 'gpt']); assert.deepEqual(m.u.hist[0].items[0].sets.map(s => s.v.reps), [13, 11, 8]); await settled(m);
});
test('the same exercise written into the log by an assistant during the workout is one record', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); gh.edit('data/entries.json', JSON.stringify([{ id: 9, day: '2026-01-05', session: 'Full Body A', exercise: 'Leg Press', reps: [12, 10, 8], weights: [40, 40, 40] }]));
  await a.http('PUT', '/api/app/days/day-1', wire(unit())); await a.get(); assert.equal(json(gh, 'entries').length, 2); assert.equal(json(gh, 'entries').find(e => e.exercise === 'Leg Press').id, 9);
});
test('moved to another day on GitHub: the phone shows it read only, nothing is lost', async () => {
  const m = await withDay(); m.set('Leg Press', { day: '2026-01-04' }); const r = await m.sync(); assert.deepEqual(r.gone, ['day-1']); assert.equal(r.entries.length, 2); assert.equal(m.rows().length, 2);
});
test('a day saved by the app from before refs: it gets them, and a correction made meanwhile stays', async () => {
  const m = await withDay(); for (const t of ['entries', 'sessions']) m.edit(t, l => l.map(({ ref, ...r }) => r)); m.edit('skips', () => []); m.set('Leg Press', { reps: [12, 11, 8] }); m.a.store.set('phoneDays', { 'day-1': '[[["old"]]]' });
  await m.sync(); await m.sync(); assert.deepEqual(m.one('Leg Press').reps, [12, 11, 8]); assert.deepEqual(m.one('Leg Press').ref, ['h1', 'i1', ['a', 'b', 'c']]); assert.deepEqual(m.u.hist[0].items[0].sets.map(s => s.v.reps), [12, 11, 8]); assert.equal(m.rows().length, 2); await settled(m);
});
test('a set added on GitHub and another one corrected in the app: both; sets put in another order keep their own numbers', async () => {
  let m = await withDay(); m.set('Leg Press', { reps: [12, 10, 8, 6], weights: [40, 40, 40, 35] }); m.u.hist[0].items[0].sets[0].v.kg = 45; await m.save(); await m.sync();
  assert.deepEqual([m.one('Leg Press').reps, m.one('Leg Press').weights], [[12, 10, 8, 6], [45, 40, 40, 35]]); assert.deepEqual(m.u.hist[0].items[0].sets.map(x => x.v.kg), [45, 40, 40, 35]); await settled(m);
  m = await withDay(); m.set('Leg Press', { reps: [8, 12, 10], ref: ['h1', 'i1', ['c', 'a', 'b']] }); m.u.hist[0].items[0].sets[0].v.kg = 45; await m.save(); await m.sync();
  for (const [id, reps, kg] of [['a', 12, 45], ['b', 10, 40], ['c', 8, 40]]) { const v = m.u.hist[0].items[0].sets.find(x => x.id === id).v; assert.deepEqual([v.reps, v.kg], [reps, kg], id); } await settled(m);
});
test('rows an assistant adds with app and ref of its own, or with a broken ref, come in once', async () => {
  const m = await withDay(); m.edit('entries', l => [...l, { id: 70, day: '2026-01-05', session: 'Full Body A', exercise: 'Row', reps: [9], weights: [30], app: 'day-1', ref: ['h1', 'mine', ['z1']] }]); await m.sync(); await settled(m);
  assert.equal(m.rows().length, 3); assert.equal(m.one('Row').id, 70); m.set('Row', { ref: ['h1', 'x', 'y'], reps: [11] }); await m.sync(); await settled(m); assert.equal(m.rows().length, 3); assert.equal(m.u.hist[0].items.find(i => i.ex === 'Row').sets[0].v.reps, 11);
});
test('two runs in one record: the phone keeps one record per run, once', async () => {
  const m = await withDay(), w = u => { const x = wire(u); x.entries = x.entries.flatMap(e => e.exercise !== 'Treadmill Run' ? [e] : u.hist[0].items.find(i => i.id === e.ref[1]).sets.map(s => ({ ref: [e.ref[0], e.ref[1], [s.id]], exercise: e.exercise, session: e.session, reps: [s.v.time], dist: [s.v.km] }))); return x; };
  m.a.Backend.local = () => w(m.u); m.sync = async () => { const r = await m.a.get(); for (const d of r.days) { m.u = d.payload; m.a.took('day-1', w(m.u)); } return r; };
  m.edit('entries', l => [...l, { id: 71, day: '2026-01-05', session: 'Full Body A', exercise: 'Treadmill Run', reps: [600, 1200], dist: [2, 4] }]); await m.sync(); await settled(m); await settled(m);
  const runs = m.rows().filter(e => e.exercise === 'Treadmill Run'); assert.deepEqual(runs.map(e => [e.reps, e.dist]), [[[600], [2]], [[1200], [4]]]); assert.equal(runs[0].id, 71);
  m.edit('entries', l => l.map(e => e.id === 71 ? { ...e, reps: [600, 300], dist: [2, 1] } : e)); await m.sync(); await settled(m); await settled(m); assert.equal(m.rows().filter(e => e.exercise === 'Treadmill Run').length, 3); assert.equal(m.rows().length, 5);
});
test('two different runs are not taken for the same one; skips stay possible', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); const run = d => ({ day: '2026-01-05', session: 'S', exercise: 'Run', reps: [1200], dist: [d] }); gh.edit('data/entries.json', JSON.stringify([{ id: 9, ...run(3) }]));
  await a.http('PUT', '/api/app/days/day-1', { day: '2026-01-05', sessions: [{ name: 'S', ref: ['h'] }], entries: [{ ...run(4), ref: ['h', 'i', ['s']] }] }); await a.get(); assert.equal(json(gh, 'entries').length, 2);
  const m = await withDay(); m.set('Plank', { skipped: 1, planned: 3 }, 'skips'); await m.sync(); m.set('Plank', { skipped: 3 }, 'skips'); Object.assign(m.u.hist[0].sk[0], { n: 1, of: 2 }); await m.save(); await m.sync(); assert.deepEqual([m.one('Plank', 'skips').skipped, m.one('Plank', 'skips').planned], [1, 2]);
});
test('a day that is read only on this phone comes with its skips', async () => {
  const m = await withDay(), b = phone(); await b.connect(conn); const r = await b.get(); assert.deepEqual(r.skips.map(k => k.reason), ['sore']); assert.equal((await m.sync()).skips.length, 0);
});
test('an old answer from GitHub changes nothing', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); a.store.request('POST', '/api/entries', { day: '2026-01-05', exercise: 'Row', reps: [8] }); await a.sync(); const h0 = gh.head;
  gh.edit('data/entries.json', JSON.stringify(json(gh, 'entries').map(e => ({ ...e, reps: [10] })))); await a.sync(); const id = json(gh, 'entries')[0].id; a.store.request('PUT', '/api/entries/' + id, { day: '2026-01-05', exercise: 'Row', reps: [8] });
  const f = globalThis.fetch; let n = 0; globalThis.fetch = (u, o) => /ref\/heads\/main/.test(u) && n++ < 1 ? Promise.resolve(new Response(JSON.stringify({ object: { sha: h0 } }))) : f(u, o); await a.sync(); globalThis.fetch = f;
  assert.deepEqual(json(gh, 'entries')[0].reps, [8]); assert.equal(a.store.info().pending, 0);
  await a.http('PUT', '/api/app/state/live', { rows: [{ id: 'x' }], seen: '' }); const v = await a.http('GET', '/api/app/live-in'); gh.fail((x, u) => /ref\/heads\/live/.test(u) ? 404 : null); await assert.rejects(a.http('GET', '/api/app/live-in')); gh.fail(null);
  assert.equal((await a.http('GET', '/api/app/live-in')).sha, v.sha); await a.http('PUT', '/api/app/state/live', { rows: [{ id: 'y' }], seen: v.sha }); assert.deepEqual(JSON.parse(gh.liveText()), [{ id: 'y' }]);
});
test('a live write with a lost answer, and somebody writing on top of it', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); const R = n => Array.from({ length: n }, (_, i) => ({ id: 'x' + i })); await a.http('PUT', '/api/app/state/live', { rows: R(1), seen: '' }); const v = await a.http('GET', '/api/app/live-in');
  gh.fail(m => m === 'PATCH' ? 'lost' : null); await assert.rejects(a.http('PUT', '/api/app/state/live', { rows: R(2), seen: v.sha })); gh.fail(null); gh.editLive(JSON.stringify([...R(2), { id: 'gpt' }]));
  const z = await a.http('GET', '/api/app/live-in'); assert.deepEqual(z.mine, R(2)); assert.equal(z.rows.length, 3); assert.notEqual(z.wrote, v.wrote);
});
test('an outdoor run: climb, device and the time of each km, both ways', async () => {
  const m = await withDay(), full = w => { const x = wire(m.u), v = m.u.hist[0].items.find(i => i.ex === 'Outdoor Run')?.sets[0].v; if (!v) return x; Object.assign(x.entries.find(e => e.exercise === 'Outdoor Run'), { reps: [v.time], weights: [], dist: [v.km], climb: v.climb ? [v.climb] : [], device: v.dev || '', splits: v.ks ? [{ step: v.ks.st, sec: v.ks.s }] : [] }); return x; };
  m.a.Backend.local = () => full(); m.save = () => m.a.http('PUT', '/api/app/days/day-1', full()); m.sync = async () => { const r = await m.a.get(); for (const d of r.days) { m.u = d.payload; m.a.took('day-1', full()); } return r; };
  m.u.hist[0].items.push({ id: 'o', ex: 'Outdoor Run', io: 'Treadmill Run', sets: [{ id: 'os', done: true, v: { km: 3.2, time: 1160, climb: 30, dev: 'Garmin', ks: { st: 1, s: [360, 365, 355, 80] } } }] }); await m.save(); await m.sync();
  const r = m.one('Outdoor Run'); assert.deepEqual([r.climb, r.device, r.splits, r.instead_of, r.spd_lo], [[30], 'Garmin', [{ step: 1, sec: [360, 365, 355, 80] }], 'Treadmill Run', undefined]);
  const md = m.gh.read('data/log/2026/2026-01.md'); assert.match(md, /climb 30 m/); assert.match(md, /splits every 1 km: 6:00, 6:05, 5:55, 1:20/); assert.doesNotMatch(md, /Garmin/);
  m.set('Outdoor Run', { climb: [41], device: 'Fitbit', splits: [{ step: 1, sec: [361, 365, 354, 80] }] }); await m.sync(); assert.deepEqual(m.u.hist[0].items.at(-1).sets[0].v, { km: 3.2, time: 1160, climb: 41, dev: 'Fitbit', ks: { st: 1, s: [361, 365, 354, 80] } }); await settled(m);
  m.a.store.request('PUT', '/api/entries/' + r.id, { day: r.day, exercise: r.exercise, session: r.session, reps: '1161' }); await m.sync(); assert.equal(m.one('Outdoor Run').device, 'Fitbit'); assert.equal(m.u.hist[0].items.at(-1).sets[0].v.time, 1161);
});
test('machines that can stand in', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.http('PUT', '/api/app/alternates', { exercise: 'Leg Press', usual: 'Hack Squat', alternates: ['Leg Press', 'Belt Squat', 'hack squat'] });
  const r = await a.get(); assert.deepEqual(r.alternates, [{ exercise: 'Leg Press', usual: 'Hack Squat', alternates: ['Leg Press', 'Belt Squat'] }]); assert.match(gh.read('data/plan.md'), /\| Leg Press \| Hack Squat \| Leg Press, Belt Squat \|/);
});
test('the live file: both write it, never by force, and a lost answer is not taken for a change', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); const put = (rows, seen, log = []) => a.http('PUT', '/api/app/state/live', { rows, seen, log }), inn = () => a.http('GET', '/api/app/live-in'), R = s => [{ id: 'x', exercise: 'Leg Press', set: 1, status: s }];
  assert.deepEqual((await inn()).rows, []); await put(R('open'), ''); let v = await inn(); assert.deepEqual([v.rows, v.mine], [R('open'), R('open')]); assert.equal(v.sha, v.wrote); assert.equal(gh.liveText().split('\n').length, 4);
  const mark = gh.editLive(JSON.stringify(R('skipped'))); await assert.rejects(put(R('done'), v.sha), e => e.code === 409);
  v = await inn(); assert.deepEqual([v.rows, v.mine], [R('skipped'), R('open')]); assert.notEqual(v.sha, v.wrote); await put(R('done'), v.sha, [{ at: '10:00', t: 'Leg Press set 1: it is done in the app now', no: 1 }]);
  assert.ok(gh.liveHas(mark)); assert.match(gh.liveLog()[0], /Not taken over:\n- 10:00 Leg Press set 1/); assert.match(gh.live().text, /no session running/);
  v = await inn(); gh.fail(m => m === 'PATCH' ? 'lost' : null); await assert.rejects(put(R('open'), v.sha)); gh.fail(null); v = await inn(); assert.equal(v.sha, v.wrote); assert.deepEqual(v.mine, R('open'));
  gh.editLive('[{oops'); v = await inn(); assert.equal(v.rows, null); assert.match(v.error, /not valid JSON/); await put([], v.sha); assert.equal(gh.liveText(), '[]\n');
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
test('live session: on its own branch, main is left alone', async () => {
  const gh = fake(), a = phone(); net(gh); await a.connect(conn); await a.get(); const n = gh.messages().length, now = Date.now();
  const set = (done, v) => ({ done, v }), it = (ex, g, sets, o) => ({ ex, g, lo: 8, hi: 12, rest: 120, sets, ...o });
  const D = { day: { start: now - 36e5, br: 6e5 }, hist: [], active: { name: 'Full Body A', pos: [1, 1], gt: { Weights: { acc: 3e5 } }, items: [it('Run', 'Run', [set(true, { km: 5, time: 1800, hra: 140 })]), it('Leg Press', 'Weights', [set(true, { kg: 45, reps: 12, rir: 2 }), set(false, { kg: 45, reps: 12 })], { note: 'a | b' }), it('Plank', 'Core', [set(false, { time: 70 })], { skip: true })] } };
  await a.http('PUT', '/api/app/state/live', { D, rows: [{ id: 'x' }], seen: '' }); let l = gh.live(); const sha0 = (await a.http('GET', '/api/app/live-in')).sha;
  for (const x of ['**running**', 'gym time 50 min', 'Run 30 min', '## Now: Leg Press', 'Set 2 of 2, target 8-12 reps, rest 2:00', 'Set 1: 45 kg x 12, RIR 2', '5 km in 30:00', 'Plank: 1 x 8-12 s, rest 2:00, **skipped**']) assert.ok(l.text.includes(x), x + '\n' + l.text);
  await a.http('PUT', '/api/app/state/live', { rows: [], seen: sha0 }); l = gh.live(); assert.match(l.text, /no session running/); assert.deepEqual(l.files, ['live.json', 'live.md']); assert.equal(gh.liveLog().length, 2); assert.equal(gh.messages().length, n);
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
