'use strict';
/* Saves the data as JSON files in a GitHub repo.
   Every change is applied on this device at once and put in a queue; the queue is committed to GitHub in the
   background. Offline, changes wait in the queue. If the repo changed meanwhile (another phone, an assistant),
   the newest files are fetched and the queued changes are applied on top of them. */
const Store = (() => {
  const API = 'https://api.github.com';
  // pages of the same github.io account share localStorage, so keys carry this app's path
  const PREFIX = 'workout:' + (typeof location === 'undefined' ? '' : location.pathname.replace(/[^/]*$/, '')) + ':';
  const get = k => { try { return JSON.parse(localStorage.getItem(PREFIX + k)); } catch { return null; } };
  const set = (k, v) => { if (v == null) localStorage.removeItem(PREFIX + k); else localStorage.setItem(PREFIX + k, JSON.stringify(v)); };
  const cfg = () => ({ branch: 'main', dir: 'data', ...(globalThis.APP_CONFIG || {}), ...(get('conn') || {}) });
  const listeners = new Set();
  let status = { state: 'idle', message: '' }, timer = null, running = null, delay = 0, view = null;

  function setStatus(state, message = '') { status = { state, message }; emit('status'); }
  function emit(kind) { for (const f of listeners) f(kind); }
  const info = () => ({ ...status, pending: (get('queue') || []).length, repo: cfg().repo, mode: get('mode') });

  /* ---------- the data on this device ---------- */
  // base = the files as last seen on GitHub: {head, shas: {file: blob sha}, db}
  const base = () => get('base') || { head: null, shas: {}, db: Engine.emptyDb() };
  function replay(db, ops) {
    const dropped = [];
    for (const op of ops) {
      const before = Engine.clone(db);
      try { Engine.apply(db, op); } catch (e) { if (!e.status) throw e; db = before; dropped.push({ op, why: e.message }); }
    }
    return { db, dropped };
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
    view = null;   // another tab may have saved since: start from what is stored
    const next = Engine.clone(current()), res = Engine.apply(next, op);
    if (get('mode') === 'local') { const b = base(); set('base', { ...b, db: next }); }
    else set('queue', [...(get('queue') || []), op]);
    view = next;
    emit('status');
    schedule(4000);
    return res;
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
      if (t === 'entries') return del ? 'delete entry' : `${b.exercise} ${b.day}`;
      if (t === 'plans') return del ? 'delete plan' : `plan: ${b.name}`;
      if (t === 'sessions') return del ? 'delete workout record' : `finish ${b.name} ${b.day}`;
      return `${del ? 'delete ' : ''}${t.replace('_', ' ')} ${b.name || b.day || k || ''}`.trim();
    };
    const all = [...new Set(ops.map(one))];
    return 'data: ' + all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : '');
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
      if (head !== b.head) { b = (await pull(c, head, b)).base; set('base', b); view = null; emit('data'); }
      const ops = get('queue') || [];
      if (!ops.length) return;
      const { db, dropped } = replay(Engine.clone(b.db), ops);
      const changed = Engine.TABLES.filter(t => Engine.serialise(t, db[t]) !== Engine.serialise(t, b.db[t]));
      let next = b;
      if (changed.length) {
        const parent = await gh('GET', `/repos/${c.repo}/git/commits/${head}`, null, c);
        const tree = await gh('POST', `/repos/${c.repo}/git/trees`, { base_tree: parent.tree.sha, tree: changed.map(t => ({ path: `${c.dir}/${t}.json`, mode: '100644', type: 'blob', content: Engine.serialise(t, db[t]) })) }, c);
        const commit = await gh('POST', `/repos/${c.repo}/git/commits`, { message: describe(ops), tree: tree.sha, parents: [head] }, c);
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

  function schedule(ms) {
    if (get('mode') !== 'github') return;
    clearTimeout(timer); timer = setTimeout(() => sync(), ms);
  }
  // one sync at a time, across tabs too
  function sync() {
    if (get('mode') !== 'github') return Promise.resolve();
    clearTimeout(timer);
    return running ||= (async () => {
      setStatus('saving');
      try {
        if (globalThis.navigator?.locks) await navigator.locks.request(PREFIX + 'sync', syncOnce); else await syncOnce();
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
  function explain(e) {
    if (e.status === 401) return 'GitHub no longer accepts the token. It may have expired: make a new one and paste it here.';
    if (e.status === 403 && /rate limit/i.test(e.message)) return 'GitHub asks to slow down. Trying again in a few minutes.';
    if (e.status === 403) return "The token can't save to this repo. It needs the permission Contents: Read and write.";
    if (e.status === 404) return "Can't open the repo. Check its name, and that the token was given access to it.";
    return e.message;
  }

  /* ---------- setup ---------- */
  // checks the repo and token, then loads the data (or creates it from the starter plan)
  async function connect({ repo, token }) {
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
      if (queue.length && before?.repo && before.repo !== repo) throw new Error(`There are ${queue.length} unsaved changes for ${before.repo}. Reconnect to that repo first.`);
      const local = get('mode') === 'local' ? base().db : null;
      set('conn', { repo, token }); set('base', got.base); set('mode', 'github'); view = null;
      const empty = Engine.TABLES.every(t => t === 'settings' || !got.base.db[t].length);
      if (empty) await seed(local);
    } catch (e) { throw new Error(explain(e)); }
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
    const src = local || { ...Engine.emptyDb(), plans: await starterPlans() };
    for (const p of src.plans) add('plans', p);
    for (const e of src.entries) add('entries', e, e.created);
    for (const s of src.sessions) add('sessions', s);
    for (const b of src.body) add('body', b);
    for (const s of src.scans) add('scans', s);
    for (const f of src.foods) add('foods', f);
    for (const l of src.food_log) add('food_log', l);
    if (Object.keys(src.settings).length) add('settings', src.settings);
    set('queue', ops);
  }
  async function tryLocally() {
    set('mode', 'local'); set('base', { head: null, shas: {}, db: { ...Engine.emptyDb(), plans: Engine.normalise({ plans: await starterPlans() }).plans } });
    view = null; emit('data');
  }
  function disconnect() { for (const k of ['conn', 'base', 'queue', 'sent', 'mode']) set(k, null); view = null; clearTimeout(timer); }
  // a link that sets up another phone; the part after # never reaches a server
  const setupLink = () => { const { repo, token } = cfg(); return location.href.split('#')[0] + '#setup=' + encodeURIComponent(toB64(JSON.stringify({ repo, token }))); };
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
  return { request, sync, connect, tryLocally, disconnect, setupLink, readSetupLink, info, get, set, cfg, onChange: f => listeners.add(f) };
})();
if (typeof module !== 'undefined') module.exports = Store;
