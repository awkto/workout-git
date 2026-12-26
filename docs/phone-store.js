'use strict';
/* Connects the phone app (phone.html) to the data in store.js. The app speaks a small set of calls, "http(method, path, body)":
     PUT/DELETE /api/app/days/<id>    one finished gym day          PUT/DELETE /api/app/diary/<id>   one diary entry
     PUT /api/app/plan                the exercises of one workout  PUT /api/app/state/settings      the app's own settings
     PUT /api/app/goal                how often, and on which days  PUT /api/app/schedule            a date or a skip for a coming session
     PUT /api/app/state/live          the session running now       GET /api/app                     everything the phone needs
   Every change is kept on the phone first; store.js sends it to GitHub or to your server. */
const Backend = (() => {
  // the gym days this phone logged: {id: how their records looked when they were saved}
  const own = () => Store.get('phoneDays') || {}, keep = o => Store.set('phoneDays', o);
  const sorted = r => Object.keys(r).sort().filter(k => k !== 'id' && k !== 'created' && r[k] !== '' && r[k] != null).map(k => [k, r[k]]);
  const look = uid => { const db = Store.db(); return JSON.stringify([db.entries, db.sessions].map(l => l.filter(r => r.app === uid).sort((a, b) => a.id - b.id).map(sorted))); };
  let liveText = null, liveBusy = false;
  async function pushLive() {   // the newest text wins; what was missed meanwhile doesn't matter
    if (liveBusy) return;
    liveBusy = true;
    try { while (liveText != null) { const t = liveText; liveText = null; await Store.pushLive(t); } } catch (e) { console.warn('live session not sent:', e.message); } finally { liveBusy = false; }
  }
  const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  async function call(m, path, body) {
    const [kind, key] = path.replace('/api/app', '').split('/').filter(Boolean);
    if (kind === 'days') {
      if (m === 'DELETE') { Store.request('DELETE', '/api/app_days/' + key); const o = own(); delete o[key]; keep(o); return { ok: true }; }
      const { payload, ...rest } = body;
      Store.request('PUT', '/api/app_days/' + key, rest);
      keep({ ...own(), [key]: look(key) });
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
    if (key === 'live') {
      if (Store.info().remote && Store.cfg().live !== false) { liveText = Readable.live(Engine.state(Store.db(), today()), body, Store.db().app, Date.now()); pushLive(); }
      return { ok: true };
    }
    await Store.sync();
    const st = Engine.state(Store.db(), today()), o = own(), changed = new Set(Object.keys(o).filter(k => look(k) !== o[k])), i = Store.info();
    const uids = new Map([...Store.db().entries, ...Store.db().sessions].filter(r => r.app).map(r => [r.id, r.app])), mine = r => { const u = uids.get(r.id); return u && o[u] && !changed.has(u); };
    return { today: today(), plan: st.plans.find(p => p.active) || null, groups: st.summary.groups, schedule: st.schedule, past_cycles: Engine.pastCycles(st.entries, st.plans, today()), entries: st.entries.filter(e => !mine(e)), sessions: st.sessions.filter(s => !mine(s)),
      days: [], gone: [...changed], diary: st.diary, state: { settings: Object.keys(Store.db().app).length ? Store.db().app : null }, apk: null, backup: null,
      error: i.state === 'error' || i.state === 'offline' ? i.message : null };
  }
  const http = (m, path, body) => call(m, path, body === undefined ? undefined : Engine.clone(body)).catch(e => { throw Object.assign(new Error(e.message), { code: e.status || 0 }); });
  return { http };
})();
