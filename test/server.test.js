/* The app with its own server: the real server on a temporary folder, and phones talking to it */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), fake = require('./fake-github.js'), { serve, open } = require('../server/server.js');
const docs = f => path.join(__dirname, '..', 'docs', f), realFetch = globalThis.fetch;
function phone() {
  const mem = new Map(), ls = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  for (const f of ['store.js']) delete require.cache[docs(f)];
  globalThis.localStorage = ls; globalThis.Engine = require(docs('engine.js')); globalThis.Readable = require(docs('readable.js'));
  const store = require(docs('store.js')), Backend = new Function('Store', fs.readFileSync(docs('phone-store.js'), 'utf8') + ';return Backend')(store), on = f => (...a) => { globalThis.localStorage = ls; return f(...a); };
  const s = Object.fromEntries(Object.entries(store).map(([k, v]) => [k, typeof v === 'function' ? on(v) : v]));
  return { ...s, http: on(Backend.http), pull: on(() => Backend.http('GET', '/api/app')) };
}
async function start(t, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workout-'))) {
  const { server, key } = serve({ dir }); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port, x = { dir, url, key, conn: { server: url, token: key }, fail: null, gh: null, stop: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
  t.after(() => { x.stop(); globalThis.fetch = realFetch; });
  globalThis.fetch = async (u, o) => {
    if (String(u).startsWith('https://api.github.com')) return x.gh.fetch(u, o);
    if (!String(u).startsWith('http')) return new Response(fs.readFileSync(docs('starter-plan.json')));
    const f = x.fail?.(o?.method || 'GET', String(u)); if (f === 'offline') throw new TypeError('Failed to fetch');
    const r = await realFetch(u, o); if (f === 'lost') { await r.text(); throw new TypeError('answer lost'); } return r;
  };
  x.json = f => JSON.parse(fs.readFileSync(path.join(x.dir, f + '.json'), 'utf8')); x.text = f => fs.readFileSync(path.join(x.dir, f), 'utf8'); return x;
}
const day = (reps = [12, 10]) => ({ day: '2026-01-05', sessions: [{ name: 'Full Body A', minutes: 50 }], entries: [{ exercise: 'Leg Press', session: 'Full Body A', reps, weights: [40, 40] }] });
const entry = exercise => ({ day: '2026-01-05', exercise, reps: '3x10', weights: '20' }), names = p => p.db().entries.map(e => e.exercise).sort();

test('a new server gets the starter plan; a gym day arrives and a second phone sees it', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); assert.equal(s.json('plans').length, 1); assert.equal(a.info().state, 'ok');
  await a.http('PUT', '/api/app/days/day-1', day()); let r = await a.pull(); assert.equal(r.error, null); assert.deepEqual(r.gone, []); assert.equal(s.json('entries').length, 1); assert.match(s.text('log/2026/2026-01.md'), /Leg Press/);
  const b = phone(); await b.connect(s.conn); assert.equal((await b.pull()).entries.length, 1);
  await b.http('PUT', '/api/app/diary/note-1', { day: '2026-01-05', text: 'Fine' }); await b.pull(); assert.equal((await a.pull()).diary.length, 1);
});
test('a lost answer is not saved twice; offline changes wait', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn);
  s.fail = m => m === 'POST' ? 'lost' : null; a.request('POST', '/api/entries', entry('Row')); await a.sync(); assert.equal(a.info().state, 'offline'); assert.equal(a.info().pending, 1); assert.equal(s.json('entries').length, 1);
  s.fail = () => 'offline'; a.request('POST', '/api/entries', entry('Squat')); await a.sync(); assert.equal(a.info().pending, 2);
  s.fail = null; await a.sync(); assert.deepEqual(s.json('entries').map(e => e.exercise).sort(), ['Row', 'Squat']); assert.equal(a.info().pending, 0);
});
test('needs the key, and serves only the app', async t => {
  const s = await start(t), a = phone(); await assert.rejects(a.connect({ ...s.conn, token: 'no' }), /key/); assert.equal(a.info().mode, null);
  for (const p of ['/api/store', '/api/ops', '/api/live']) assert.equal((await realFetch(s.url + p)).status, 401);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fserver%2fserver.js', '/nope', '/fonts', '/%']) assert.ok((await realFetch(s.url + p)).status >= 400, p);
  assert.equal((await realFetch(s.url + '/phone.html')).status, 200); assert.match(await (await realFetch(s.url + '/config.js')).text(), /server = location.origin/);
  assert.equal(fs.statSync(path.join(s.dir, '.server/key')).mode & 0o77, 0);
});
test('files edited by hand reach the phones; a broken file changes nothing', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); await a.http('PUT', '/api/app/days/day-1', day()); await a.pull();
  const f = path.join(s.dir, 'entries.json'), l = s.json('entries'); l[0].reps = [12, 11]; fs.writeFileSync(f, JSON.stringify(l));
  const r = await a.pull(); assert.deepEqual(r.gone, []); assert.deepEqual(s.json('entries')[0].reps, [12, 11]); assert.match(s.text('log/2026/2026-01.md'), /40 × 11/);
  fs.writeFileSync(f, '[{'); a.request('POST', '/api/entries', entry('Row')); await a.sync(); assert.match(a.info().message, /not valid JSON/); assert.equal(a.info().pending, 1); assert.equal(fs.readFileSync(f, 'utf8'), '[{'); assert.deepEqual(names(a), ['Leg Press', 'Row']);
  fs.writeFileSync(f, JSON.stringify(l)); await a.sync(); assert.equal(s.json('entries').length, 2);
});
test('a server that lost its data does not empty the phone, and gets it back on reconnecting', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); await a.http('PUT', '/api/app/days/day-1', day()); await a.http('PUT', '/api/app/diary/note-1', { day: '2026-01-05', text: 'Fine' }); await a.pull(); await s.stop();
  const s2 = await start(t), other = { server: s.url, token: s2.key }, real = globalThis.fetch; globalThis.fetch = (u, o) => real(String(u).replace(s.url, s2.url), o); a.set('conn', other);
  const r = await a.pull(); assert.match(r.error, /different data folder/); assert.deepEqual(r.gone, []); assert.deepEqual(names(a), ['Leg Press']); assert.equal(fs.existsSync(path.join(s2.dir, 'entries.json')), false);
  await a.connect(other); assert.equal(s2.json('entries').length, 1); assert.equal(s2.json('diary').length, 1); assert.equal(s2.json('plans').length, 1); assert.deepEqual((await a.pull()).gone, []);
});
test('a crash in the middle of saving is finished at the next start; the day before is kept', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); a.request('POST', '/api/entries', entry('Row')); await a.sync(); await s.stop();
  const state = JSON.parse(s.text('.server/state.json')), files = { 'entries.json': JSON.stringify([...s.json('entries'), { id: 5, day: '2026-01-06', exercise: 'Squat', reps: [5], weights: [50] }]) };
  fs.writeFileSync(path.join(s.dir, '.server/journal.json'), JSON.stringify({ files, state: { ...state, n: state.n + 1, hash: undefined } }));
  const d = open(s.dir); assert.equal(d.get().db.entries.length, 2); assert.equal(fs.existsSync(path.join(s.dir, '.server/journal.json')), false); assert.equal(fs.readdirSync(path.join(s.dir, '.server/backups')).length, 1);
});
test('a change the server does not know yet waits instead of being dropped', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); a.set('queue', [{ method: 'PUT', path: 'sauna/1', body: {}, id: 1, at: '' }]); await a.sync(); assert.match(a.info().message, /newer than the server/); assert.equal(a.info().pending, 1);
});
test('editing one workout keeps what someone else changed in the plan meanwhile', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); const p = (await a.pull()).plan, l = s.json('plans');
  l[0].days[1].items[0].sets = 9; fs.writeFileSync(path.join(s.dir, 'plans.json'), JSON.stringify(l));
  await a.http('PUT', '/api/app/plan', { plan_id: p.id, name: p.days[0].name, items: [{ ...p.days[0].items[0], sets: 5 }] }); await a.pull();
  const n = s.json('plans')[0]; assert.equal(n.days[1].items[0].sets, 9); assert.equal(n.days[0].items[0].sets, 5); assert.equal(n.days[0].items.length, 1);
});
test('the running session is kept as live.md', async t => {
  const s = await start(t), a = phone(); await a.connect(s.conn); const R = [{ id: 'x', status: 'open' }]; await a.http('PUT', '/api/app/state/live', { rows: R, seen: '' }); assert.match(s.text('live.md'), /no session running/); assert.deepEqual(s.json('live'), R);
  let v = await a.http('GET', '/api/app/live-in'); assert.equal(v.sha, v.wrote); fs.writeFileSync(path.join(s.dir, 'live.json'), '[{"id":"x","status":"done"}]'); await assert.rejects(a.http('PUT', '/api/app/state/live', { rows: [], seen: v.sha }), e => e.code === 409);
  v = await a.http('GET', '/api/app/live-in'); assert.equal(v.rows[0].status, 'done'); assert.deepEqual(v.mine, R); await a.http('PUT', '/api/app/state/live', { rows: [], seen: v.sha }); assert.deepEqual(s.json('live'), []);
});
test('moving from GitHub to a server and back: an empty place gets everything, a used one is never mixed', async t => {
  const s = await start(t), a = phone(); s.gh = fake(); await a.connect({ repo: 'sam/data', token: 't' }); await a.http('PUT', '/api/app/days/day-1', day()); await a.pull();
  await a.connect(s.conn); assert.equal(s.json('entries').length, 1); assert.deepEqual((await a.pull()).gone, []); assert.equal(JSON.parse(s.gh.read('data/entries.json')).length, 1);
  a.request('POST', '/api/entries', entry('Row')); await assert.rejects(a.connect({ repo: 'sam/data', token: 't' }), /not sent yet|unsaved/); await a.sync();
  await a.connect({ repo: 'sam/data', token: 't' }); assert.deepEqual(names(a), ['Leg Press']); assert.equal(s.json('entries').length, 2);
});
test('GitHub: a data folder that disappeared does not empty the phone', async t => {
  const s = await start(t), a = phone(), gh = s.gh = fake(); await a.connect({ repo: 'sam/data', token: 't' }); await a.http('PUT', '/api/app/days/day-1', day()); await a.pull();
  const tree = gh.commits[gh.head].tree; gh.edit('x', 'y'); for (const f of Object.keys(gh.commits[gh.head].tree)) if (f.startsWith('data/')) delete gh.commits[gh.head].tree[f]; assert.ok(tree);
  const r = await a.pull(); assert.match(r.error, /is gone from/); assert.deepEqual(names(a), ['Leg Press']); assert.deepEqual(r.gone, []);
});
