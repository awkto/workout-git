'use strict';
/* Keeps the phone's own copy of a finished gym day in step with changes made elsewhere: the web page, GitHub, an assistant.
   The data files have simple rows (entries, sessions, skips); the phone needs more: an id and time for every set, groups,
   breaks. When a row changed elsewhere, the same change is made in the phone's copy, so the day stays complete and editable.
   Each row knows what it came from: "ref" is [workout, exercise, [sets]] in entries, [workouts] in sessions, [workout, skip] in
   skips. What can't be carried over (another date, a deleted workout) throws Unfit: the phone then shows that day read only.
   Pure functions, no network and no DOM. */
const AppDays = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');
  class Unfit extends Error { }
  const COLS = { weights: 'kg', rir: 'rir', dist: 'km', hr_avg: 'hra', hr_max: 'hr', incline: 'incline', climb: 'climb' };
  const J = x => JSON.stringify(x ?? null), at = (r, k, i) => r?.[k]?.[i] ?? null, need = (x, why) => { if (!x) throw new Unfit(why); return x; };
  let n = 0; const uid = () => 's' + Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 8);

  // a row's splits as the phone's speed bars
  function speeds(sp, km) {
    if (!sp?.spd?.length || !sp.spd.every(Boolean) || !km) return null;
    const r = [];
    sp.spd.forEach((v, j) => { const to = Math.min(km, E.round((j + 1) * sp.step, 2)); if (r.length && sp.step < .5 && r.at(-1).v === v) r.at(-1).to = to; else r.push({ to, v, t: 1 }); });
    return { m: { 1: '1', .5: '0.5' }[sp.step] || 'own', r };
  }
  const putLaps = (v, sp) => { if (sp?.sec) v.ks = { st: sp.step, s: sp.sec }; else delete v.ks; };      // the time of each km, outdoors
  // write what changed between set i of the old row and set j of the new one
  function put(v, old, i, now, j, timed) {
    if (at(old, 'reps', i) !== now.reps[j]) v[timed ? 'time' : 'reps'] = now.reps[j];
    for (const [col, k] of Object.entries(COLS)) {
      const b = at(now, col, j); if (at(old, col, i) === b) continue;
      if (b !== null) v[k] = b; else if (k === 'kg' && 'kg' in v) v.kg = 0; else delete v[k];
    }
    const a = at(old, 'splits', i), b = at(now, 'splits', j);
    if (J(a) !== J(b) || b && at(old, 'dist', i) !== at(now, 'dist', j)) { const sp = speeds(b, v.km); if (sp) v.sp = sp; else if (a) delete v.sp; putLaps(v, b); }
    if ((now.device || '') !== (old?.device || '')) v.dev = now.device || '';
  }
  const ownNote = t => String(t || '').replace(/^kg per hand(\. |$)/, '');
  function putRest(item, row) {
    const r = row.rest || [], given = r.slice(0, -1).filter(x => x != null); delete item.rs;
    if (given.length) {
      item.rest = given.reduce((m, x) => given.filter(y => y === x).length > given.filter(y => y === m).length ? x : m);
      if (r.slice(0, -1).some(x => x !== item.rest) || r.at(-1) != null) item.rs = r;     // not the same after every set
    } else if (r.length || 'rest' in item) item.rest = 0;
  }
  function entry(p, old, now, key) {
    need(old.ref, 'no ref'); const [hid, iid, ids] = old.ref, h = need(p.hist.find(x => x.id === hid), 'workout not found'), item = need(h.items.find(x => x.id === iid), 'exercise not found');
    const mine = new Map(item.sets.map(s => [s.id, s])); need(ids?.length && ids.every(x => mine.has(x)), 'set not found');
    if (!now) {
      item.sets = item.sets.filter(s => !ids.includes(s.id)); h.items = h.items.filter(x => x.sets.length); p.hist = p.hist.filter(x => x.items.length || x.sk?.length);
      need(p.hist.length, 'nothing left'); return;
    }
    need(now.day === old.day && now.session === old.session, 'moved');
    const timed = !('reps' in mine.get(ids[0]).v), sets = [];
    for (const [i, j] of E.align(old, now)) {
      let s;
      if (i === null) {      // a new set: like the one before it, without a time of its own
        const v = Object.fromEntries(Object.entries((sets.at(-1) || mine.get(ids[0])).v).filter(([k]) => ['reps', 'time', 'kg', 'km'].includes(k)));
        s = { id: uid(), v, done: true }; v[timed ? 'time' : 'reps'] = now.reps[j];
        for (const [col, k] of Object.entries(COLS)) { const b = at(now, col, j); if (b === null) delete v[k]; else v[k] = b; }
        const sp = speeds(at(now, 'splits', j), v.km); if (sp) v.sp = sp; putLaps(v, at(now, 'splits', j)); if (now.device) v.dev = now.device;
      } else { s = need(mine.get(ids[i]), 'set not found'); put(s.v, old, i, now, j, timed); }
      sets.push(s);
    }
    const first = item.sets.findIndex(s => ids.includes(s.id)), rest = item.sets.filter(s => !ids.includes(s.id));
    item.sets = [...rest.slice(0, first), ...sets, ...rest.slice(first)];
    if (now.exercise !== old.exercise) item.ex = key(now.exercise);
    if ((now.instead_of || '') !== (old.instead_of || '')) { delete item.io; if (now.instead_of) item.io = key(now.instead_of); }
    if (E.tidy({ r: now.rest }) !== E.tidy({ r: old.rest })) putRest(item, now);
    if ((now.note || '') !== (old.note || '')) {
      const was = ownNote(old.note), my = item.note || '', extra = was.startsWith(my) ? was.slice(my.length) : ''; let t = ownNote(now.note);     // extra: what the app adds itself, from own fields
      if (extra && t.endsWith(extra)) t = t.slice(0, -extra.length);
      item.note = t;
    }
  }
  function skip(p, old, now, key) {
    need(old.ref, 'no ref'); const [hid, kid] = old.ref, h = need(p.hist.find(x => x.id === hid), 'workout not found'), k = need(h.sk?.find(x => x.id === kid), 'skip not found');
    if (!now) { h.sk = h.sk.filter(x => x !== k); if (!h.sk.length) delete h.sk; return; }
    need(now.day === old.day && now.session === old.session, 'moved');
    k.n = now.skipped; k.of = now.planned; if (now.exercise !== old.exercise) k.ex = key(now.exercise);
    delete k.why; if (now.reason) k.why = now.reason;
  }
  // alone: the only workout of its gym day, whose clock is then the day's clock
  function session(p, old, now, alone) {
    need(now && now.day === old.day && old.ref, 'workout deleted or moved');
    const hs = [...p.hist].reverse().filter(h => old.ref.includes(h.id)), d = p.day, ms = x => Date.parse(x), changed = k => (now[k] ?? null) !== (old[k] ?? null); need(hs.length, 'workout not found');
    if (now.name !== old.name) for (const h of hs) h.name = now.name;
    if ((now.note || '') !== (old.note || '')) {
      const t = now.note || '', cut = t.indexOf('. Gym day: '), text = cut < 0 ? t : t.slice(0, cut), gym = cut < 0 ? '' : t.slice(cut + 11);
      if (d?.note && cut < 0 && !hs.some(h => h.note)) d.note = text;       // there was only a note for the whole day
      else {
        for (const h of hs) delete h.note;
        if (text) hs[0].note = text;
        if (d && (cut >= 0 || alone)) { delete d.note; if (gym) d.note = gym; }
      }
    }
    const ot = old.times || {}, nt = now.times || {}, brk = (ot.break || 0) !== (nt.break || 0), clock = ['started', 'finished', 'minutes'].some(changed) || brk;
    if (d && alone && clock) {
      if (now.started && changed('started')) d.start = ms(now.started);
      if (now.finished && changed('finished')) d.end = ms(now.finished);
      need(d.end > d.start, 'finished before it started');
      if (brk) d.br = (nt.break || 0) * 6e4;
      // the minutes in the log stay what they were set to; "gap" is time that doesn't count
      const span = d.end - d.start - (d.br || 0);
      if (now.minutes && Math.round((span - (d.gap || 0)) / 6e4) !== now.minutes) d.gap = span - now.minutes * 6e4;
    } else if (clock) {
      if (now.minutes && changed('minutes')) { for (const h of hs) h.min = 0; hs[0].min = now.minutes; }
      if (now.started && changed('started') && (hs[0].at || !d)) hs[0].at = now.started.slice(11, 16);
    }
    for (const g of new Set([...Object.keys(ot), ...Object.keys(nt)])) if (g !== 'break' && (ot[g] || 0) !== (nt[g] || 0)) {
      let left = (nt[g] || 0) * 60;
      for (const h of p.hist) if (h.gs && g in h.gs) { if (left) h.gs[g] = left; else delete h.gs[g]; left = 0; }     // the first one gets the new total
      if (left) (hs[0].gs ||= {})[g] = left;
    }
  }
  // a row somebody added to a workout of the phone: it joins that workout. Returns its ref
  function add(p, t, row, sessions, key) {
    const s = need(sessions.find(x => x.name.toLowerCase() === String(row.session).toLowerCase()), 'workout not found'), h = need(p.hist.find(x => x.id === s.ref?.[0]), 'workout not found');
    if (t === 'skips') { const k = { id: uid(), ex: key(row.exercise), n: row.skipped, of: row.planned, ...(row.reason ? { why: row.reason } : {}) }; (h.sk ||= []).push(k); return [h.id, k.id]; }
    const timed = !!row.dist?.length || !row.weights?.length && /Plank|Headstand|Hang\b|Run\b/.test(row.exercise), item = { id: uid(), ex: key(row.exercise), sec: 0, sets: [] };
    if (row.instead_of) item.io = key(row.instead_of);
    if (ownNote(row.note)) item.note = ownNote(row.note);
    row.reps.forEach((_, j) => { const v = {}; put(v, null, null, row, j, timed); item.sets.push({ id: uid(), v, done: true }); });
    if (row.rest?.length) putRest(item, row);
    h.items.push(item); return [h.id, item.id, item.sets.map(x => x.id)];
  }

  /* p = the phone's copy {day, hist}; was = its rows as the phone saved them, now = the same rows in the data now, extra = rows without
     "app" that were added to its workouts; key(name) = the phone's own key for an exercise. Changes p; returns [[ref, id]] of the added rows */
  function take(p, was, now, extra, key) {
    const joined = [];
    for (const [t, f] of [['entries', entry], ['skips', skip], ['sessions', session]]) {
      const left = [...now[t]];
      for (const o of was[t]) { const x = E.takeRow(left, o, t); if (!x || E.tidy(x) !== E.tidy(o)) f(p, o, x, t === 'sessions' ? now.sessions.length === 1 : key); }
      need(t !== 'sessions' || !left.length, 'a new workout');
      if (t !== 'sessions') for (const x of [...left, ...extra[t]]) joined.push([add(p, t, x, was.sessions, key), x.id]);
    }
    return joined;
  }
  return { take, Unfit };
})();
if (typeof module !== 'undefined') module.exports = AppDays;
