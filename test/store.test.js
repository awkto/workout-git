const test = require('node:test'), assert = require('node:assert/strict'), path = require('path'), fake = require('./fake-github.js');
const docs = f => path.join(__dirname, '..', 'docs', f);
function device() {   // a phone: its own storage and its own copy of the store
  const mem = new Map(), ls = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  const use = () => { globalThis.localStorage = ls; };
  use(); globalThis.Engine = require(docs('engine.js'));
  delete require.cache[docs('store.js')];
  const s = require(docs('store.js'));
  return new Proxy(s, { get: (t, k) => typeof t[k] === 'function' ? (...a) => { use(); return t[k](...a); } : t[k] });
}
const net = gh => { globalThis.fetch = (u, o) => String(u).startsWith('http') ? gh.fetch(u, o) : Promise.resolve(new Response(JSON.stringify(require(docs('starter-plan.json'))))); };
const conn = { repo: 'sam/data', token: 't' };
const entry = (exercise, day = '2026-01-05') => ({ day, exercise, reps: '3x10', weights: '20' });
const names = s => s.request('GET', '/api/state?today=2026-01-10').entries.map(e => e.exercise).sort();
const stored = gh => JSON.parse(gh.read('data/entries.json') || '[]').map(e => e.exercise).sort();
test.afterEach(() => setImmediate(() => {}));

test('a brand new empty repo gets the starter plan', async () => {
  const gh = fake({ empty: true }), a = device(); net(gh);
  await a.connect(conn);
  assert.equal(JSON.parse(gh.read('data/plans.json'))[0].active, true); assert.equal(a.info().pending, 0);
});
test('refuses a public repo', async () => {
  const gh = fake({ isPrivate: false }), a = device(); net(gh);
  await assert.rejects(a.connect(conn), /is public/); assert.equal(a.info().mode, null);
});
test('a read-only token is caught during setup', async () => {
  const gh = fake(), a = device(); net(gh); gh.fail((m, u) => m === 'POST' && u.endsWith('/git/blobs') ? 403 : null);
  await assert.rejects(a.connect(conn), /Read and write/);
});
test('works offline and sends everything later, in one commit', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  const before = gh.messages().length;
  gh.fail(() => 'offline');
  a.request('POST', '/api/entries', entry('Row')); a.request('POST', '/api/entries', entry('Squat')); await a.sync();
  assert.equal(a.info().state, 'offline'); assert.deepEqual(names(a), ['Row', 'Squat']); assert.deepEqual(stored(gh), []);
  gh.fail(null); await a.sync();
  assert.deepEqual(stored(gh), ['Row', 'Squat']); assert.equal(gh.messages().length, before + 1); assert.equal(a.info().pending, 0);
});
test('two phones and an assistant do not overwrite each other', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  const b = device(); await b.connect(conn);
  a.request('POST', '/api/entries', entry('From A')); b.request('POST', '/api/entries', entry('From B'));
  await a.sync(); await b.sync();
  gh.edit('data/entries.json', JSON.stringify([...JSON.parse(gh.read('data/entries.json')), { id: 1, day: '2026-01-06', exercise: 'From AI', reps: [5] }]));
  a.request('POST', '/api/entries', entry('More A')); await a.sync(); await b.sync();
  const all = ['From A', 'From AI', 'From B', 'More A'];
  assert.deepEqual(stored(gh), all); assert.deepEqual(names(a), all); assert.deepEqual(names(b), all);
});
test('someone saving in the same second: retries on top of it', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  let once = true;
  gh.fail((m, u, api) => { if (m === 'PATCH' && once) { once = false; api.edit('data/entries.json', JSON.stringify([{ id: 1, day: '2026-01-06', exercise: 'Other', reps: [5] }])); } return null; });
  a.request('POST', '/api/entries', entry('Mine')); await a.sync();
  assert.deepEqual(stored(gh), ['Mine', 'Other']);
});
test('a save whose answer got lost is not applied twice', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  const add = () => a.request('POST', '/api/food_log', { day: '2026-01-05', name: 'Egg', servings: 2 });
  add(); await a.sync(); add();
  gh.fail(m => m === 'PATCH' ? 'lost' : null); await a.sync(); assert.equal(a.info().pending, 1);
  gh.fail(null); gh.edit('README.md', 'someone else'); await a.sync();
  assert.equal(JSON.parse(gh.read('data/food_log.json'))[0].servings, 4); assert.equal(a.info().pending, 0);
});
test('broken JSON in the repo changes nothing and says so', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  a.request('POST', '/api/entries', entry('Row')); await a.sync(); gh.edit('data/entries.json', '[oops');
  a.request('POST', '/api/entries', entry('Squat')); await a.sync();
  assert.match(a.info().message, /not valid JSON/); assert.equal(a.info().pending, 1); assert.deepEqual(names(a), ['Row', 'Squat']); assert.equal(gh.read('data/entries.json'), '[oops');
});
test('what was logged while trying it out moves to GitHub', async () => {
  const gh = fake(), a = device(); net(gh);
  await a.tryLocally(); a.request('POST', '/api/entries', entry('Row')); a.request('POST', '/api/body', { day: '2026-01-05', weight: 60 });
  await a.connect(conn);
  assert.deepEqual(stored(gh), ['Row']); assert.equal(JSON.parse(gh.read('data/body.json'))[0].weight, 60);
});
test('an expired token keeps changes on the phone until a new one is given', async () => {
  const gh = fake(), a = device(); net(gh); await a.connect(conn);
  gh.fail(() => 401); a.request('POST', '/api/entries', entry('Row')); await a.sync();
  assert.match(a.info().message, /expired/); assert.equal(a.info().pending, 1);
  gh.fail(null); await a.connect({ ...conn, token: 'new' }); assert.deepEqual(stored(gh), ['Row']);
});
