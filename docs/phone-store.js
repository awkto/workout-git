'use strict';
/* Connects the phone app (phone.html) to the data in store.js. The app speaks a small set of calls, "http(method, path, body)":
     PUT/DELETE /api/app/days/<id>    one finished gym day          PUT/DELETE /api/app/diary/<id>   one diary entry
     PUT /api/app/plan                the exercises of one workout  PUT /api/app/state/settings      the app's own settings
     PUT /api/app/goal                how often, and on which days  PUT /api/app/schedule            a date or a skip for a coming session
     PUT /api/app/alternates          machines for an exercise      GET /api/app                     everything the phone needs
     GET /api/app/live-in, PUT /api/app/state/live   the session running now, shared with an assistant
   Every change is kept on the phone first; store.js sends it to GitHub or to your server. */
const Backend = (() => {
  /* The gym days this phone logged: {id: their rows as the phone knows them}. When the data has something else by now, somebody changed
     it there: the phone's own copy gets the same change (appdays.js), and a day where that doesn't work becomes read only.
     The page sets api.local: a day's id -> what it would save for it ({day, entries, sessions, skips, payload}) */
  const own = () => Store.get('phoneDays') || {}, know = (uid, rows) => Store.set('phoneDays', { ...own(), [uid]: rows }), DAY = ['entries', 'sessions', 'skips'];
  const same = (a, b, t) => { const l = [...b]; return a.length === b.length && a.every(x => { const y = Engine.takeRow(l, x, t); return y && Engine.tidy(x) === Engine.tidy(y); }); };
  const seen = {}, joined = {};   // seen = {id: the rows as they were when the phone took them over}; {id: [[ref, id]]}: rows somebody added that are now part of the phone's copy
  function saveDay(uid, body, force = true) {
    const { payload, ...rest } = body, db = Store.db(), rows = Engine.dayRows(db, uid, rest), was = own()[uid], now = Engine.dayRows(db, uid), refs = d => JSON.stringify(DAY.flatMap(t => d[t].map(r => JSON.stringify(r.ref))).sort());
    if (force || joined[uid] || refs(rows) !== refs(now)) Store.request('PUT', '/api/app_days/' + uid, { ...rest, was: force ? was?.entries ? was : null : seen[uid] || now, ...(force ? {} : { took: true }), ...(joined[uid] ? { joined: joined[uid] } : {}) });
    delete joined[uid]; know(uid, rows);
  }
  // what changed elsewhere: {days: [{uid, payload}], gone: [uid], skip: ids of rows that are about to join a day}
  function changes(db) {
    const out = { days: [], gone: [], skip: new Set() }, st = db.app || {}, key = n => Object.keys(st.ex || {}).find(k => st.ex[k]?.name === n) || n;
    for (const [uid, was] of Object.entries(own())) {
      const l = api.local?.(uid); if (l === undefined) continue;     // the running day
      if (!l) { out.gone.push(uid); continue; }
      if (!was.entries) { saveDay(uid, l, false); continue; }        // saved by an older version of the app
      const now = seen[uid] = Engine.dayRows(db, uid), extra = {};
      for (const t of ['entries', 'skips']) extra[t] = db[t].filter(r => !r.app && was.sessions.some(s => s.day === r.day && s.name.toLowerCase() === String(r.session || '').toLowerCase()));
      const add = [...extra.entries, ...extra.skips]; if (!add.length && DAY.every(t => same(was[t], now[t], t))) continue;
      const p = Engine.clone(l.payload);
      try { joined[uid] = AppDays.take(p, was, now, extra, key); if (!joined[uid].length) delete joined[uid]; out.days.push({ uid, payload: p }); for (const r of add) out.skip.add(r.id); } catch (e) { delete joined[uid]; if (!(e instanceof AppDays.Unfit)) console.warn('gym day', uid, e.message); out.gone.push(uid); }
    }
    return out;
  }

  /* ---------- the running session ---------- */
  const liveOn = () => Store.info().remote && Store.cfg().live !== false;
  async function liveIn() {
    if (!liveOn()) return null;
    const v = await Store.liveRead(), out = { sha: v.sha, rows: [], wrote: v.wrote ?? null, mine: v.mine ? JSON.parse(v.mine) : null };
    if (v.text) try { out.rows = JSON.parse(v.text); if (!Array.isArray(out.rows)) throw new Error('not a list'); } catch (e) { out.rows = null; out.error = `not valid JSON (${e.message})`.slice(0, 200); }
    return out;
  }
  let told = new Set();
  async function liveOut(body) {
    if (!liveOn()) return { ok: true };
    const text = Engine.serialise('live', body.rows), md = Readable.live(Engine.state(Store.db(), today()), body, Store.db().app, Date.now()), no = (body.log || []).filter(x => x.no).map(x => `${x.at} ${x.t}`), fresh = no.filter(x => !told.has(x));
    await Store.liveWrite(text, md, body.seen || '', 'live session' + (fresh.length ? '\n\nNot taken over:\n' + fresh.map(x => '- ' + x).join('\n') : ''));
    told = new Set(no); return { ok: true };
  }
  const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  async function call(m, path, body) {
    const [kind, key] = path.replace('/api/app', '').split('/').filter(Boolean);
    if (kind === 'days') {
      if (m === 'DELETE') { Store.request('DELETE', '/api/app_days/' + key); const o = own(); delete o[key]; Store.set('phoneDays', o); return { ok: true }; }
      saveDay(key, body);
      return { ok: true };
    }
    if (kind === 'diary') return Store.request(m, '/api/diary/' + key, body);
    if (kind === 'plan') {
      Store.request('PUT', '/api/plan_items/' + body.plan_id, { name: body.name, items: body.items });
      return { ok: true };
    }
    if (kind === 'goal') { const { plan_id, ...rest } = body; Store.request('PUT', '/api/plan_goal/' + plan_id, rest); return { ok: true }; }
    if (kind === 'schedule') return Store.request('PUT', '/api/schedule', body);
    if (key === 'settings') return Store.request('PUT', '/api/app', body);
    if (kind === 'alternates') return Store.request('PUT', '/api/alternates', body);
    if (kind === 'live-in') return liveIn();
    if (key === 'live') return liveOut(body);
    await Store.sync();
    const out = changes(Store.db()), db = Store.db(), st = Engine.state(db, today()), o = own(), i = Store.info();
    const uids = new Map([...db.entries, ...db.sessions].filter(r => r.app).map(r => [r.id, r.app])), mine = r => { const u = uids.get(r.id); return out.skip.has(r.id) || u && o[u] && !out.gone.includes(u); };
    return { today: today(), plan: st.plans.find(p => p.active) || null, groups: st.summary.groups, schedule: st.schedule, past_cycles: Engine.pastCycles(st.entries, st.plans, today()), entries: st.entries.filter(e => !mine(e)), sessions: st.sessions.filter(s => !mine(s)),
      days: out.days, gone: out.gone, alternates: st.alternates, skips: st.skips.filter(x => !out.skip.has(x.id) && !(u => u && o[u] && !out.gone.includes(u))(db.skips.find(k => k.id === x.id)?.app)), diary: st.diary, state: { settings: Object.keys(Store.db().app).length ? Store.db().app : null }, apk: null, backup: null,
      error: i.state === 'error' || i.state === 'offline' ? i.message : null };
  }
  const http = (m, path, body) => call(m, path, body === undefined ? undefined : Engine.clone(body)).catch(e => { throw Object.assign(new Error(e.message), { code: e.status || 0 }); });
  // the page took a changed day over: body = what it would save for it now
  const api = { http, local: null, took: (uid, body) => saveDay(uid, body, false) };
  return api;
})();
