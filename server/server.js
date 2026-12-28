#!/usr/bin/env node
'use strict';
/* A small server for the workout app, for people who would rather not use GitHub. No packages needed, only Node 18 or newer:
     node server/server.js
   It serves the app (docs/) and keeps the data in a folder of JSON files, the same files in the same format as the GitHub
   version. The rules are the app's own (docs/engine.js). See server/README.md.
     GET  /api/store?rev=R   {rev, db}, without db when R is the newest
     POST /api/ops           {ops} -> {prev, rev, db, dropped}: changes from a phone's queue; one that is sent twice counts once
     GET  /api/live          {sha, text} of live.json, the running session with one row per set
     PUT  /api/live          {json, md, seen}: 409 when live.json is no longer the version "seen"; md is kept as live.md, for reading
   Every call needs the key: "Authorization: Bearer <key>". */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib'), os = require('os');
const DOCS = path.join(__dirname, '..', 'docs'), Engine = require(path.join(DOCS, 'engine.js')), Readable = require(path.join(DOCS, 'readable.js'));
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json', webp: 'image/webp', svg: 'image/svg+xml', png: 'image/png', ttf: 'font/ttf', txt: 'text/plain' };
const ROUTES = ['entries', 'plans', 'plan_items', 'sessions', 'body', 'scans', 'foods', 'food_log', 'app_days', 'diary', 'app', 'settings', 'schedule', 'plan_goal', 'skips', 'alternates'];
const fail = (status, msg) => Object.assign(new Error(msg), { status });

/* ---------- the data folder ---------- */
function open(dir) {
  const own = path.join(dir, '.server'), at = f => path.join(dir, f), table = t => at(t + '.json');
  const read = (f, or) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return or; throw e; } };
  // written next to it first, so a power cut never leaves half a file
  const write = (f, text, mode = 0o600) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const h = fs.openSync(f + '.new', 'w', mode); try { fs.writeFileSync(h, text); fs.fsyncSync(h); } finally { fs.closeSync(h); } fs.renameSync(f + '.new', f); };
  fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  const journal = path.join(own, 'journal.json'), stateFile = path.join(own, 'state.json');
  // several files change together: the journal has all of them, and is finished after a crash
  const finish = j => { for (const [f, text] of Object.entries(j.files)) write(at(f), text); write(stateFile, JSON.stringify(j.state)); fs.rmSync(journal, { force: true }); };
  const left = read(journal); if (left) finish(JSON.parse(left));
  let state = JSON.parse(read(stateFile, 'null')), db, seen;
  // the id tells phones when this folder was swapped for another one, for example a disk that isn't mounted
  if (!state) write(stateFile, JSON.stringify(state = { id: crypto.randomBytes(6).toString('hex'), n: 1, done: [] }));
  const rev = () => `${state.id}:${state.n}`;
  const stamp = () => Engine.TABLES.map(t => { try { const s = fs.statSync(table(t)); return s.mtimeMs + ':' + s.size; } catch { return ''; } }).join();
  const hash = d => crypto.createHash('sha1').update(Engine.TABLES.map(t => Engine.serialise(t, d[t])).join('\0')).digest('hex');
  function load() {   // also after somebody edited the files by hand
    const now = stamp(); if (now === seen) return;
    const raw = Engine.emptyDb();
    for (const t of Engine.TABLES) { const s = read(table(t)); if (s) try { raw[t] = JSON.parse(s); } catch (e) { throw fail(500, `${t}.json in the data folder is not valid JSON, so nothing was changed. (${e.message})`); } }
    let next; try { next = Engine.normalise(raw); Engine.state(next, '2000-01-01'); } catch (e) { throw fail(500, `The data files have a record the app can't read, so nothing was changed: ${e.message}`); }
    const h = hash(next);
    if (state.hash && state.hash !== h) { state.n++; readable(next); }
    db = next; seen = now;
    if (state.hash !== h) { state.hash = h; write(stateFile, JSON.stringify(state)); }
  }
  let day;
  function readable(d) {   // a copy for people and AI assistants: a problem here never stops a save
    try {
      const n = new Date(), p = x => String(x).padStart(2, '0'); day = `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
      const want = Readable.build(Engine.state(d, day));
      for (const [f, text] of Object.entries(want)) if (read(at(f)) !== text) write(at(f), text);
      for (const top of ['log', 'progress']) for (const y of fs.existsSync(at(top)) ? fs.readdirSync(at(top)) : []) if (/^\d{4}$/.test(y)) for (const f of fs.readdirSync(at(`${top}/${y}`))) if (f.endsWith('.md') && !(`${top}/${y}/${f}` in want)) fs.rmSync(at(`${top}/${y}/${f}`));
    } catch (e) { console.warn('readable files:', e.message); }
  }
  function backup() {   // the first change of a day keeps how everything was; 30 days are kept
    const b = path.join(own, 'backups'), f = path.join(b, new Date().toISOString().slice(0, 10) + '.json');
    if (fs.existsSync(f)) return;
    write(f, JSON.stringify(db));
    for (const old of fs.readdirSync(b).filter(x => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(b, old));
  }
  function apply(ops) {
    load();
    if (!Array.isArray(ops) || ops.some(o => !o || !Number.isSafeInteger(o.id) || typeof o.path !== 'string' || !['POST', 'PUT', 'DELETE'].includes(o.method))) throw fail(400, 'bad request');
    if (ops.some(o => !ROUTES.includes(o.path.split('/')[0]))) throw fail(409, 'The app on this phone is newer than the server. Update the server; your changes wait on the phone.');
    const prev = rev(), done = new Set(state.done), dropped = []; let next = Engine.clone(db);
    for (const op of ops) {
      if (done.has(op.id)) continue;
      const before = Engine.clone(next);
      try { Engine.apply(next, op); } catch (e) { if (!e.status) throw e; next = before; dropped.push({ id: op.id, why: e.message }); }
      done.add(op.id);
    }
    const files = {}; for (const t of Engine.TABLES) { const s = Engine.serialise(t, next[t]); if (s !== Engine.serialise(t, db[t])) files[t + '.json'] = s; }
    if (done.size > state.done.length) {
      backup();
      const s = { ...state, n: state.n + (Object.keys(files).length ? 1 : 0), hash: hash(next), done: [...done].slice(-20000) };
      write(journal, JSON.stringify({ files, state: s })); finish({ files, state: s });
      state = s; db = next; seen = stamp();
      if (Object.keys(files).length) readable(db);
    }
    return { prev, rev: rev(), db, dropped };
  }
  load(); readable(db);
  return {
    get: r => { load(); return r === rev() ? { rev: r } : { rev: rev(), db }; }, apply, 
    live() { const text = read(at('live.json'), ''); return { text, sha: text && crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex') }; },
    putLive({ json, md, seen }) {
      if (json != null) { const now = this.live(); if (now.sha !== (seen || '') && now.text !== json) throw fail(409, 'The live file changed meanwhile.'); write(at('live.json'), json); }
      write(at('live.md'), md);
    },
    newDay: () => { load(); if (day !== new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10)) readable(db); },
    key() { const f = path.join(own, 'key'); let k = read(f)?.trim(); if (!k) write(f, (k = crypto.randomBytes(24).toString('base64url')) + '\n'); return k; },
  };
}

/* ---------- the web side ---------- */
function serve({ dir, key }) {
  const data = open(dir), want = crypto.createHash('sha256').update(key ||= data.key()).digest();
  const allowed = req => crypto.timingSafeEqual(want, crypto.createHash('sha256').update((req.headers.authorization || '').replace(/^Bearer /, '')).digest());
  const server = http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      let b = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      // any page may ask, for example the app on your own github.io: without the key it gets nothing
      const h = { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-private-network': 'true', 'access-control-max-age': '86400' };
      if (b.length > 2000 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/image|font/.test(type)) { b = zlib.gzipSync(b); h['content-encoding'] = 'gzip'; }
      res.writeHead(status, { ...h, 'content-length': b.length }); res.end(req.method === 'HEAD' ? undefined : b);
    };
    try {
      const u = new URL(req.url, 'http://x'), route = `${req.method} ${u.pathname}`;
      if (req.method === 'OPTIONS') return send(204, '');
      if (u.pathname.startsWith('/api/')) {
        if (!allowed(req)) throw fail(401, 'wrong key');
        if (route === 'GET /api/store') return send(200, data.get(u.searchParams.get('rev')));
        if (route === 'GET /api/live') return send(200, data.live());
        if (!['POST /api/ops', 'PUT /api/live'].includes(route)) throw fail(404, 'not found');
        const parts = []; let n = 0; for await (const c of req) { if ((n += c.length) > 2e7) throw fail(413, 'too much at once'); parts.push(c); }
        let body; try { body = JSON.parse(Buffer.concat(parts).toString()); } catch { throw fail(400, 'bad request'); }
        if (route === 'POST /api/ops') return send(200, data.apply(body?.ops));
        if (String(body?.json || '').length > 1e6) throw fail(413, 'too much at once');
        data.putLive({ json: body?.json == null ? null : String(body.json), md: String(body?.md ?? body?.text ?? '').slice(0, 1e5), seen: body?.seen }); return send(200, { ok: true });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(404, 'not found');
      const f = path.join(DOCS, path.normalize(decodeURIComponent(u.pathname)), u.pathname.endsWith('/') ? 'index.html' : '');
      if (!f.startsWith(DOCS + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw fail(404, 'not found');
      // pages from this server offer it in their setup screen
      const extra = u.pathname === '/config.js' ? '\nwindow.APP_CONFIG.server = location.origin;\n' : '';
      return send(200, extra ? fs.readFileSync(f, 'utf8') + extra : fs.readFileSync(f), TYPES[f.split('.').pop()] || 'application/octet-stream');
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(e.status || (e instanceof URIError ? 400 : 500), { error: e.status ? e.message : 'The server had a problem; see its log.' });
    }
  });
  const daily = setInterval(() => { try { data.newDay(); } catch (e) { console.warn(e.message); } }, 10 * 6e4); daily.unref();
  server.on('close', () => clearInterval(daily));
  return { server, key };
}
module.exports = { serve, open };

if (require.main === module) {
  const env = process.env, port = +env.PORT || 8080, host = env.HOST || '127.0.0.1', dir = path.resolve(env.WORKOUT_DATA || path.join(os.homedir(), 'workout-data'));
  const { server, key } = serve({ dir, key: env.WORKOUT_KEY }), url = (env.WORKOUT_URL || `http://${host}:${port}`).replace(/\/+$/, '');
  server.listen(port, host, () => {
    console.log(`Workout server: ${url}\nData: ${dir}`);
    if (process.stdout.isTTY || process.argv.includes('--link')) console.log(`Set up a phone or browser with this link (it contains the key):\n${url}/phone.html#setup=${encodeURIComponent(Buffer.from(JSON.stringify({ server: url, token: key })).toString('base64'))}`);
    if (env.GITHUB_TOKEN) console.log('GITHUB_TOKEN is set, but syncing the server with GitHub is not built yet: see server/README.md.');
  });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
}
