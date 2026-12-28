'use strict';
/* Saves the data as JSON files, in a GitHub repo or on your own server (server/server.js): one of the two.
   Every change is applied on this device at once and put in a queue; the queue is sent in the background. Offline, changes wait in the queue. If the data changed there meanwhile (another phone, an assistant),
   the newest files are fetched and the queued changes are applied on top of them. */
const Store = (() => {
  const API = 'https://api.github.com';
  // pages of the same github.io account share localStorage, so keys carry this app's path
  const PREFIX = 'workout:' + (typeof location === 'undefined' ? '' : location.pathname.replace(/[^/]*$/, '')) + ':';
  const get = k => { try { return JSON.parse(localStorage.getItem(PREFIX + k)); } catch { return null; } };
  const set = (k, v) => { if (v == null) localStorage.removeItem(PREFIX + k); else localStorage.setItem(PREFIX + k, JSON.stringify(v)); };
  const cfg = () => ({ branch: 'main', dir: 'data', ...(globalThis.APP_CONFIG || {}), ...(get('conn') || {}) });
  const listeners = new Set(), remote = () => ['github', 'server'].includes(get('mode'));
  let status = { state: 'idle', message: '' }, timer = null, running = null, delay = 0, view = null;

  function setStatus(state, message = '') { status = { state, message }; emit('status'); }
  function emit(kind) { for (const f of listeners) f(kind); }
  const info = () => ({ ...status, pending: (get('queue') || []).length, repo: cfg().repo, server: cfg().server, mode: get('mode'), remote: remote(), place: get('mode') === 'server' ? 'your server' : 'GitHub' });

  /* ---------- the data on this device ---------- */
  // base = the files as last seen on GitHub: {head, shas: {file: blob sha}, db}
  const base = () => { const b = get('base') || { head: null, shas: {}, db: {} }; return { ...b, db: { ...Engine.emptyDb(), ...b.db } }; };
  function replay(db, ops) {
    const dropped = [], clash = [];
    for (const op of ops) {
      const before = Engine.clone(db);
      try { clash.push(...Engine.apply(db, op)?.clash || []); } catch (e) { if (!e.status) throw e; db = before; dropped.push({ op, why: e.message }); }
    }
    return { db, dropped, clash };
  }
  const current = () => view ||= replay(base().db, get('queue') || []).db;
  // ids are the time in ms plus three random digits: two phones never pick the same one, and newer records sort later
  function nextId() { const id = Math.max(Date.now() * 1000 + Math.floor(Math.random() * 1000), (get('lastId') || 0) + 1); set('lastId', id); return id; }
  function localTime(d = new Date()) {
    const p = n => String(Math.abs(n)).padStart(2, '0'), z = -d.getTimezoneOffset();
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${z < 0 ? '-' : '+'}${p(Math.trunc(z / 60))}:${p(z % 60)}`;
  }

  function request(method, path, body) {
    const url = new URL(path, 'http://x/'), rel = url.pathname.replace(/^\/api\//, '');
    if (method === 'GET' && rel === 'state') return Engine.state(current(), url.searchParams.get('today') || localTime().slice(0, 10));
    const op = { method, path: rel, body: body ? Engine.clone(body) : {}, id: nextId(), at: localTime() };
    if (rel.startsWith('app_days/')) set('lastId', op.id + 200);   // its records take the ids after this one
    view = null;   // another tab may have saved since: start from what is stored
    const next = Engine.clone(current()), res = Engine.apply(next, op);
    if (get('mode') === 'local') { const b = base(); set('base', { ...b, db: next }); }
    else set('queue', [...(get('queue') || []), op]);
    view = next;
    emit('status');
    schedule(4000);
    return res;
  }

  /* ---------- your own server ---------- */
  async function srv(method, path, body, conn = cfg()) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
    try {
      const r = await fetch(conn.server + path, { method, cache: 'no-store', signal: ctl.signal, body: body ? JSON.stringify(body) : undefined, headers: { authorization: 'Bearer ' + conn.token, ...(body ? { 'content-type': 'application/json' } : {}) } });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) throw new GitHubError(r.status === 200 ? 404 : r.status, j?.error || `The server answered ${r.status}.`);
      return j;
    } finally { clearTimeout(t); }
  }
  async function syncServer() {
    for (let i = 0; i < 5; i++) {
      const b = base(), ops = (get('queue') || []).slice(0, 500), c = cfg();
      // look before sending: a server that lost its data folder must not empty this phone
      const now = await srv('GET', '/api/store?rev=' + encodeURIComponent(b.head || ''), null, c);
      if (b.head && now.rev.split(':')[0] !== b.head.split(':')[0]) throw new Error('This server has a different data folder than before. Nothing was changed on this phone. If that is intended, connect to it again.');
      const r = ops.length ? await srv('POST', '/api/ops', { ops }, c) : now, done = new Set(ops.map(o => o.id));
      if (r.db) set('base', { head: r.rev, shas: {}, db: Engine.normalise(r.db) });
      if (ops.length) set('queue', (get('queue') || []).filter(o => !done.has(o.id)));
      view = null;
      const dropped = (r.dropped || []).map(d => ({ op: ops.find(o => o.id === d.id), why: d.why }));
      if (now.db || dropped.length) emit('data');
      if (dropped.length) emit({ dropped });
      if (!(get('queue') || []).length) return;
    }
  }

  /* ---------- GitHub ---------- */
  class GitHubError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  async function gh(method, path, body, conn = cfg()) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
    try {
      const r = await fetch(API + path, {
        method, cache: 'no-store', signal: ctl.signal, body: body ? JSON.stringify(body) : undefined,
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(conn.token ? { authorization: 'Bearer ' + conn.token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new GitHubError(r.status, j.message || `GitHub error ${r.status}`);
      return j;
    } finally { clearTimeout(t); }
  }
  const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  const toB64 = s => { let b = ''; for (const c of new TextEncoder().encode(s)) b += String.fromCharCode(c); return btoa(b); };

  async function getHead(c) {
    try { return (await gh('GET', `/repos/${c.repo}/git/ref/heads/${c.branch}`, null, c)).object.sha; } catch (e) {
      if (e.status === 404 || e.status === 409) return null;   // no such branch yet, or an empty repo
      throw e;
    }
  }
  // files of the data folder at a commit; only those that differ from what we have are downloaded
  async function pull(c, head, old) {
    let list = [];
    try { list = await gh('GET', `/repos/${c.repo}/contents/${c.dir}?ref=${head}`, null, c); } catch (e) { if (e.status !== 404) throw e; }
    const db = Engine.clone(old.db), shas = {};
    await Promise.all(Engine.TABLES.map(async t => {
      const f = list.find(x => x.name === t + '.json');
      if (!f) { db[t] = Engine.emptyDb()[t]; return; }
      shas[t] = f.sha;
      if (old.shas[t] === f.sha) return;
      const raw = fromB64((await gh('GET', `/repos/${c.repo}/git/blobs/${f.sha}`, null, c)).content);
      try { db[t] = JSON.parse(raw); } catch (e) { throw new Error(`${c.dir}/${t}.json is not valid JSON, so nothing was changed. Fix that file on GitHub. (${e.message})`); }
    }));
    const next = { head, shas, db: Engine.normalise(db) };
    try { Engine.state(next.db, '2000-01-01'); } catch (e) { throw new Error(`The data files have a record the app can't read, so nothing was changed: ${e.message}`); }
    return { base: next, found: list.length > 0 };
  }
  function describe(ops) {
    const one = op => {
      const [t, k] = op.path.split('/'), b = op.body, del = op.method === 'DELETE';
      if (t === 'app_days') return del ? 'delete a gym day' : `${b.sessions?.[0]?.name || 'workout'} ${b.day}`;
      if (t === 'app') return 'app settings';
      if (t === 'alternates') return `machines for ${b.exercise}`;
      if (t === 'entries') return del ? 'delete entry' : `${b.exercise} ${b.day}`;
      if (t === 'plan_items') return `plan: ${b.name}`;
      if (t === 'plan_goal') return `goal: ${b.goal || 'none'}`;
      if (t === 'schedule') return `${b.skip ? 'skip' : b.date ? 'move' : 'no set date for'} ${b.workout}${b.date && !b.skip ? ' to ' + b.date : ''}`;
      if (t === 'plans') return del ? 'delete plan' : `plan: ${b.name}`;
      if (t === 'sessions') return del ? 'delete workout record' : `finish ${b.name} ${b.day}`;
      return `${del ? 'delete ' : ''}${t.replace('_', ' ')} ${b.name || b.day || k || ''}`.trim();
    };
    const all = [...new Set(ops.map(one))];
    return 'data: ' + all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : '');
  }

  // git's own id of a text file, to see which ones changed without downloading them (crypto.subtle needs https)
  function blobSha(text) {
    const body = new TextEncoder().encode(text), headr = new TextEncoder().encode(`blob ${body.length}\0`), len = headr.length + body.length, a = new Uint8Array((len + 9 + 63) >> 6 << 6), v = new DataView(a.buffer);
    a.set(headr); a.set(body, headr.length); a[len] = 128; v.setUint32(a.length - 4, len * 8); v.setUint32(a.length - 8, Math.floor(len / 0x20000000));
    let h = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0]; const w = new Uint32Array(80), rot = (x, n) => x << n | x >>> 32 - n;
    for (let o = 0; o < a.length; o += 64) {
      for (let i = 0; i < 80; i++) w[i] = i < 16 ? v.getUint32(o + i * 4) : rot(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
      let [p, q, r, s, t] = h;
      for (let i = 0; i < 80; i++) { const [f, k] = i < 20 ? [q & r | ~q & s, 0x5A827999] : i < 40 ? [q ^ r ^ s, 0x6ED9EBA1] : i < 60 ? [q & r | q & s | r & s, 0x8F1BBCDC] : [q ^ r ^ s, 0xCA62C1D6]; [p, q, r, s, t] = [rot(p, 5) + f + t + k + w[i] | 0, p, rot(q, 30), r, s]; }
      h = [h[0] + p | 0, h[1] + q | 0, h[2] + r | 0, h[3] + s | 0, h[4] + t | 0];
    }
    return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  const MARK = 'Saved by the workout app.';
  // tree entries for the readable files that differ from what is on GitHub. They are a copy: a problem here never stops a save
  async function readable(c, head, db) {
    if (!globalThis.Readable) return [];
    try {
      const want = Readable.build(Engine.state(db, localTime().slice(0, 10))), have = new Map((await gh('GET', `/repos/${c.repo}/git/trees/${head}?recursive=1`, null, c)).tree.filter(x => x.type === 'blob').map(x => [x.path, x.sha])), out = [];
      for (const [p, text] of Object.entries(want)) if (have.get(`${c.dir}/${p}`) !== blobSha(text)) out.push({ path: `${c.dir}/${p}`, mode: '100644', type: 'blob', content: text });
      for (const p of have.keys()) if (new RegExp(`^${c.dir}/(log|progress)/\\d{4}/[^/]+\\.md$`).test(p) && !(p.slice(c.dir.length + 1) in want)) out.push({ path: p, mode: '100644', type: 'blob', sha: null });
      return out;
    } catch (e) { if (e instanceof TypeError && /fetch/i.test(e.message) || e.name === 'AbortError') throw e; console.warn('readable files:', e.message); return []; }
  }
  /* The running session: live.json (one row per set) and live.md (the same, for reading) on the branch "live", or in the data folder of
     your own server. The app and an assistant both write live.json, so nothing is ever forced: a write only goes on top of the version
     that was read. get('live') = {head, sha, text: that version, wrote, mine: what this phone wrote last, trying: a write without an answer yet} */
  const liveNow = () => ({ head: null, sha: '', text: '', ...(get('live') || {}) });
  // is commit b newer than a? ahead (yes), behind (no: GitHub answers late sometimes), diverged
  async function order(c, a, b) { try { return a === b ? 'identical' : (await gh('GET', `/repos/${c.repo}/compare/${a}...${b}`, null, c)).status; } catch (e) { if (e.status !== 404) throw e; return 'diverged'; } }
  async function liveRead() {
    const was = liveNow(), t = was.trying, own = { wrote: t?.sha, mine: t?.text }; let v;
    if (get('mode') === 'server') { const r = await srv('GET', '/api/live'); v = { sha: r.sha || '', text: r.text || '', ...(t?.sha === r.sha ? own : {}) }; } else {
      const c = cfg(); let head;
      try { head = (await gh('GET', `/repos/${c.repo}/git/ref/heads/live`, null, c)).object.sha; } catch (e) { if (e.status !== 404) throw e; head = null; }
      if (!head && was.head && !was.gone) { set('live', { ...was, gone: true }); throw Object.assign(new Error('The branch "live" was not found. Looking again.'), { status: 503 }); }      // once is no proof
      if (head && was.head && (head === was.head || await order(c, was.head, head) === 'behind')) { if (was.gone) set('live', { ...was, gone: false }); return was; }
      if (!head) v = { head: null, sha: '', text: '' }; else {
        const f = (await gh('GET', `/repos/${c.repo}/git/trees/${head}`, null, c)).tree.find(x => x.path === 'live.json');
        // a write whose answer got lost is still this phone's own, also when somebody wrote on top of it since
        v = { head, sha: f?.sha || '', text: !f ? '' : f.sha === was.sha ? was.text : fromB64((await gh('GET', `/repos/${c.repo}/git/blobs/${f.sha}`, null, c)).content), ...(t?.commit && ['ahead', 'identical'].includes(await order(c, t.commit, head)) ? own : {}) };
      }
    }
    set('live', { ...was, ...v, trying: null, gone: false }); return liveNow();
  }
  // seen: the version of live.json this one was made from. Status 409: somebody was faster, read again
  async function liveWrite(text, md, seen, message) {
    const faster = () => { throw Object.assign(new Error('The live file changed meanwhile.'), { status: 409 }); }, v = liveNow(), sha = blobSha(text);
    if (v.sha !== seen && v.text !== text) faster();
    const done = { sha, text, wrote: sha, mine: text, trying: null };
    if (get('mode') === 'server') { set('live', { ...v, trying: { sha, text } }); await srv('PUT', '/api/live', { json: text, md, seen: v.sha }); set('live', { ...v, ...done }); return; }
    const c = cfg(), tree = await gh('POST', `/repos/${c.repo}/git/trees`, { tree: [['live.json', text], ['live.md', md]].map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) }, c);
    const head = (await gh('POST', `/repos/${c.repo}/git/commits`, { message, tree: tree.sha, parents: v.head ? [v.head] : [] }, c)).sha;
    set('live', { ...v, trying: { sha, text, commit: head } });
    try {
      if (v.head) await gh('PATCH', `/repos/${c.repo}/git/refs/heads/live`, { sha: head, force: false }, c);
      else await gh('POST', `/repos/${c.repo}/git/refs`, { ref: 'refs/heads/live', sha: head }, c);
    } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; set('live', { ...v, trying: null }); faster(); }
    set('live', { ...v, ...done, head });
  }

  async function syncOnce() {
    const c = cfg();
    for (let attempt = 0; attempt < 5; attempt++) {
      let b = base(), head = await getHead(c);
      if (!head) throw new Error(`Can't find the branch "${c.branch}" in ${c.repo}.`);
      // a save whose answer never arrived: see whether it reached GitHub, so it isn't applied twice
      const sent = get('sent');
      if (sent) {
        let landed = head === sent.commit;
        if (!landed && head !== sent.parent) {
          try { landed = ['ahead', 'identical'].includes((await gh('GET', `/repos/${c.repo}/compare/${sent.commit}...${head}`, null, c)).status); } catch (e) { if (e.status !== 404) throw e; }
        }
        if (landed) set('queue', (get('queue') || []).filter(o => !sent.ids.includes(o.id)));
        set('sent', null);
      }
      const moved = head !== b.head;
      // an older commit than the one we have: GitHub answers late sometimes. When it stays that way, somebody went back on purpose
      if (moved && b.head && await order(c, b.head, head) === 'behind') {
        const t = get('behind'), since = t?.head === head ? t.at : Date.now(); set('behind', { head, at: since });
        if (Date.now() - since < 12e4) { if (attempt > 1) throw new Error('GitHub gave an old answer: trying again soon.'); await new Promise(r => setTimeout(r, 700 * (attempt + 1))); continue; }
      }
      set('behind', null);
      if (moved) {
        const got = await pull(c, head, b);
        if (!got.found && !isEmpty(b.db)) throw new Error(`The folder "${c.dir}" is gone from ${c.repo}. Nothing was changed on this phone. Bring it back from the repo's history on GitHub.`);
        b = got.base; set('base', b); view = null; emit('data'); }
      const ops = get('queue') || [];
      if (!ops.length && !(moved && globalThis.Readable)) return;
      const { db, dropped, clash } = replay(Engine.clone(b.db), ops);
      const changed = Engine.TABLES.filter(t => Engine.serialise(t, db[t]) !== Engine.serialise(t, b.db[t]));
      let next = b;
      let parent = null, texts = [];
      if (changed.length || moved && globalThis.Readable) {
        parent = await gh('GET', `/repos/${c.repo}/git/commits/${head}`, null, c);
        // the readable files follow every change; another phone has already written them for its own (two app versions must not take turns)
        if (changed.length || !parent.message?.includes(MARK)) texts = await readable(c, head, db);
      }
      if (changed.length || texts.length) {
        const tree = await gh('POST', `/repos/${c.repo}/git/trees`, { base_tree: parent.tree.sha, tree: changed.map(t => ({ path: `${c.dir}/${t}.json`, mode: '100644', type: 'blob', content: Engine.serialise(t, db[t]) })).concat(texts) }, c);
        const commit = await gh('POST', `/repos/${c.repo}/git/commits`, { message: (changed.length ? describe(ops) : 'Readable files') + (clash.length ? '\n\nChanged in the app and elsewhere, the app won:\n' + [...new Set(clash)].slice(0, 30).map(x => '- ' + x).join('\n') : '') + '\n\n' + MARK, tree: tree.sha, parents: [head] }, c);
        set('sent', { commit: commit.sha, parent: head, ids: ops.map(o => o.id) });
        try { await gh('PATCH', `/repos/${c.repo}/git/refs/heads/${c.branch}`, { sha: commit.sha, force: false }, c); } catch (e) {
          if (e.status === 422 || e.status === 409) { set('sent', null); await new Promise(r => setTimeout(r, 300 * (attempt + 1))); continue; }   // someone saved first
          throw e;
        }
        const shas = { ...b.shas };
        for (const t of changed) delete shas[t];
        next = { head: commit.sha, shas, db };
      }
      const done = new Set(ops.map(o => o.id));
      set('base', next);
      set('queue', (get('queue') || []).filter(o => !done.has(o.id)));
      set('sent', null);
      view = null;
      if (dropped.length) { emit('data'); emit({ dropped }); }
      if (!(get('queue') || []).length) return;
    }
    throw new Error('GitHub is busy: trying again soon.');
  }

  const syncAny = () => get('mode') === 'server' ? syncServer() : syncOnce();
  function schedule(ms) {
    if (!remote()) return;
    clearTimeout(timer); timer = setTimeout(() => sync(), ms);
  }
  // one sync at a time, across tabs too
  function sync() {
    if (!remote()) return Promise.resolve();
    clearTimeout(timer);
    return running ||= (async () => {
      setStatus('saving');
      try {
        if (globalThis.navigator?.locks) await navigator.locks.request(PREFIX + 'sync', syncAny); else await syncAny();
        delay = 0; setStatus('ok');
        if ((get('queue') || []).length) schedule(500);
      } catch (e) {
        const offline = e.name === 'AbortError' || e instanceof TypeError;
        if (offline) setStatus('offline', 'No connection. Changes are kept on this device and sent later.');
        else setStatus('error', explain(e));
        delay = Math.min(300000, (delay || 7500) * 2); schedule(delay);
      } finally { running = null; }
    })();
  }
  function explain(e, server = get('mode') === 'server') {
    if (server) return e.status === 401 ? 'The server does not accept this key.' : e.status === 404 ? 'There is no workout server at this address.' : e.message;
    if (e.status === 401) return 'GitHub no longer accepts the token. It may have expired: make a new one and paste it here.';
    if (e.status === 403 && /rate limit/i.test(e.message)) return 'GitHub asks to slow down. Trying again in a few minutes.';
    if (e.status === 403) return "The token can't save to this repo. It needs the permission Contents: Read and write.";
    if (e.status === 404) return "Can't open the repo. Check its name, and that the token was given access to it.";
    return e.message;
  }

  /* ---------- setup ---------- */
  // checks the repo and token, then loads the data (or creates it from the starter plan)
  // the data comes along to an empty place: what was logged while trying the app out, or what was saved elsewhere before
  const isEmpty = db => Engine.TABLES.every(t => !Array.isArray(db[t]) || !db[t].length);
  async function connectServer({ server, token }) {
    server = String(server || '').trim().replace(/\/+$/, ''); token = String(token || '').trim();
    if (server && !/^https?:\/\//.test(server)) server = 'https://' + server;
    if (!server) throw new Error('Enter the address of the server.');
    if (!token) throw new Error('Paste the key.');
    try {
      const got = await srv('GET', '/api/store', null, { server, token }), before = get('conn'), queue = get('queue') || [], same = get('mode') === 'server' && before?.server === server;
      if (!got.rev || !got.db) throw new GitHubError(404, '');
      if (queue.length && !same) throw new Error(`There are ${queue.length} changes not sent yet. Sync them first.`);
      const mine = get('mode') ? current() : null;
      set('conn', { server, token }); set('base', { head: got.rev, shas: {}, db: Engine.normalise(got.db) }); set('mode', 'server'); set('sent', null); view = null;
      if (isEmpty(got.db)) await seed(mine);
    } catch (e) { throw new Error(e instanceof TypeError || e.name === 'AbortError' ? `Can't reach ${server}. Is the address right, with https, and is the server running?` : explain(e, true)); }
    await sync();
    emit('data');
  }
  async function connect({ repo, token, server }) {
    if (server) return connectServer({ server, token });
    repo = String(repo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/(\.git)?\/*$/, ''); token = String(token || '').trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Write the repo as owner/name, for example sam/workout-data.');
    if (!token) throw new Error('Paste the token.');
    const c = { ...cfg(), repo, token };
    try {
      const r = await gh('GET', `/repos/${repo}`, null, c);
      if (!r.private) throw new Error(`${repo} is public: anyone could read your weight and health notes. Make it private on GitHub (Settings → General → Danger Zone), then try again.`);
      let head = await getHead(c);
      if (!head) {   // a new, empty repo needs a first commit
        await gh('PUT', `/repos/${repo}/contents/${c.dir}/README.md`, { message: 'data: start', content: toB64('# Workout data\n\nSaved by the workout app. See AGENTS.md in the app repo for the format.\n'), branch: c.branch }, c);
        head = await getHead(c);
      } else await gh('POST', `/repos/${repo}/git/blobs`, { content: 'write check', encoding: 'utf-8' }, c);   // proves the token can write; leaves nothing behind
      if (!head) throw new Error(`Can't find the branch "${c.branch}" in ${repo}.`);
      const got = await pull(c, head, { shas: {}, db: Engine.emptyDb() });
      const before = get('conn'), queue = get('queue') || [];
      // changes still waiting for a different repo, or made while trying the app out, don't follow along
      if (queue.length && (before?.server || before?.repo && before.repo !== repo)) throw new Error(`There are ${queue.length} unsaved changes for ${before.server || before.repo}. Reconnect there first.`);
      const local = get('mode') ? current() : null;
      set('conn', { repo, token }); set('base', got.base); set('mode', 'github'); view = null;
      if (isEmpty(got.base.db)) await seed(local);
    } catch (e) { throw new Error(explain(e, false)); }
    await sync();
    emit('data');
  }
  async function starterPlans() {
    const plans = await (await fetch('starter-plan.json')).json(), today = localTime().slice(0, 10);
    return plans.map(p => ({ ...p, start: today }));
  }
  // first plan for an empty repo; what was logged while trying the app without GitHub comes along
  async function seed(local) {
    const ops = [], add = (path, body, at) => ops.push({ method: 'POST', path, body, id: nextId(), at: at || localTime() });
    const src = local && !isEmpty(local) ? local : { ...Engine.emptyDb(), plans: await starterPlans() };
    const pid = {};   // the plans get new ids; the dates set in the calendar follow them
    for (const p of src.plans) { add('plans', p); pid[p.id] = ops.at(-1).id; }
    for (const { id, ...m } of src.schedule) if (!m.plan_id || pid[m.plan_id]) ops.push({ method: 'PUT', path: 'schedule', body: { ...m, ...(m.plan_id ? { plan_id: pid[m.plan_id] } : {}) }, id: nextId(), at: localTime() });
    const days = {};   // gym days from the phone app stay together
    for (const t of ['entries', 'sessions', 'skips']) for (const r of src[t]) if (r.app) ((days[r.app] ||= { day: r.day, entries: [], sessions: [], skips: [] })[t]).push(r);
    for (const [uid, body] of Object.entries(days)) { const op = { method: 'PUT', path: 'app_days/' + uid, body, id: nextId(), at: localTime() }; set('lastId', op.id + 200); ops.push(op); }
    for (const e of src.entries) if (!e.app) add('entries', e, e.created);
    for (const s of src.sessions) if (!s.app) add('sessions', s);
    for (const k of src.skips) if (!k.app) add('skips', k);
    for (const a of src.alternates) ops.push({ method: 'PUT', path: 'alternates', body: a, id: nextId(), at: localTime() });
    for (const b of src.body) add('body', b);
    for (const s of src.scans) add('scans', s);
    for (const f of src.foods) add('foods', f);
    for (const l of src.food_log) add('food_log', l);
    if (Object.keys(src.settings).length) add('settings', src.settings);
    for (const x of src.diary) ops.push({ method: 'PUT', path: 'diary/' + Engine.diaryUid(x), body: x, id: nextId(), at: localTime() });
    if (Object.keys(src.app).length) ops.push({ method: 'PUT', path: 'app', body: src.app, id: nextId(), at: localTime() });
    set('queue', ops);
  }
  async function tryLocally() {
    set('mode', 'local'); set('base', { head: null, shas: {}, db: { ...Engine.emptyDb(), plans: Engine.normalise({ plans: await starterPlans() }).plans } });
    view = null; emit('data');
  }
  function disconnect() { for (const k of ['conn', 'base', 'queue', 'sent', 'mode', 'live']) set(k, null); view = null; clearTimeout(timer); }
  // a link that sets up another phone; the part after # never reaches a server
  const setupLink = () => { const { repo, token, server } = cfg(), own = get('mode') === 'server'; return (own ? server + '/phone.html' : location.href.split('#')[0]) + '#setup=' + encodeURIComponent(toB64(JSON.stringify(own ? { server, token } : { repo, token }))); };
  function readSetupLink() {
    const m = location.hash.match(/^#setup=(.+)$/);
    if (!m) return null;
    history.replaceState(null, '', location.pathname + location.search);
    try { return JSON.parse(fromB64(decodeURIComponent(m[1]))); } catch { return null; }
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('online', () => sync());
    window.addEventListener('storage', e => { if (e.key?.startsWith(PREFIX)) { view = null; if (/:(base|queue)$/.test(e.key)) emit('data'); } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' || info().pending) sync(); });
    setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 5 * 60e3);
  }
  return { request, sync, liveRead, liveWrite, blobSha, db: () => Engine.clone(current()), prefix: PREFIX, connect, tryLocally, disconnect, setupLink, readSetupLink, info, get, set, cfg, onChange: f => listeners.add(f) };
})();
if (typeof module !== 'undefined') module.exports = Store;
