'use strict';
/* Workout mode: landing (today's scheduled workout / pick another / custom), then one big screen per set,
   a rest screen between sets, and a summary. Plus the plan editor for workouts (groups) and blocks.
   Loaded after app.js and shares its globals (S, api, load, esc, iso, …). */

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const rng = it => it.rep_lo === it.rep_hi ? `${it.rep_lo}` : `${it.rep_lo}–${it.rep_hi}`;
const mmss = s => `${Math.floor(s / 60)}:${pad(s % 60)}`;
const weekdayOf = isoDay => (parseISO(isoDay).getDay() + 6) % 7;
const lc = s => String(s || '').toLowerCase();
const today = () => iso(new Date());
const unitWord = it => it.unit === 'reps' ? 'reps' : it.unit;
let addOpen = false;        // "add exercise" form open
let editI = null;           // index of a logged set being corrected, else null
let extraFor = null;        // exercise (lower) where the user asked for an extra set
let editFrom = null;        // 'plan' when a set correction was opened from the plan view
let scrollToCur = false;    // scroll the plan view to the current exercise on the next render

function itemSets(it, block) { return it.custom || !block?.max_sets ? it.sets : Math.min(it.sets, block.max_sets); }
/* Each run is its own entry. On the workout screen a day's runs of one exercise are shown as one item with a
   run per "set": this merges them (oldest first), keeping the entries in parts / ids. Strength entries pass through. */
function mergeRuns(list) {
  if (list.length < 2 || !list.every(isRun)) return list[0];
  const asc = [...list].reverse(), per = k => asc.flatMap(e => e.reps.map((_, i) => e[k]?.[i] ?? null));
  const v = { ...asc[0], parts: asc, ids: asc.map(e => e.id), note: asc[0].note };
  for (const k of ['weights', 'rir', ...CARDIO, 'rest', 'splits']) v[k] = per(k);
  v.reps = asc.flatMap(e => e.reps); v.sets = v.reps.length; v.total = v.reps.reduce((a, b) => a + b, 0);
  v.km = Math.round(asc.reduce((a, e) => a + (e.km || 0), 0) * 100) / 100;
  return v;
}
function todayEntry(ex, day = today()) { return mergeRuns(S.entries.filter(e => e.day === day && lc(e.exercise) === lc(ex))); }
function lastEntry(ex, before = today()) {
  const f = S.entries.find(e => e.day < before && lc(e.exercise) === lc(ex));
  return f && mergeRuns(S.entries.filter(e => e.day === f.day && lc(e.exercise) === lc(ex)));
}

/* ---------- session (persisted per day, so a reload or a locked phone resumes) ---------- */

function sessGet() {
  try { const x = JSON.parse(localGet('sess') || 'null'); return x && x.day === today() ? x : null; } catch { return null; }
}
function sessSet(x) { localSet('sess', x ? JSON.stringify(x) : ''); }
function sessItems(x) {
  const g = x.group && activePlan()?.days?.find(d => d.name === x.group);
  const items = [...(g ? g.items : []), ...(x.custom || []).map(c => ({ ...c, custom: true }))];
  // extras logged under this workout elsewhere (another phone, or entered later) show up too
  const have = new Set(items.map(it => lc(it.exercise))), name = lc(x.name || x.group || '');
  for (const e of [...S.entries].reverse()) {
    if (e.day !== x.day || lc(e.session || '') !== name || have.has(lc(e.exercise))) continue;
    have.add(lc(e.exercise));
    const r = e.reps.filter(v => v != null);
    items.push({ exercise: e.exercise, sets: e.sets, rep_lo: Math.min(...r), rep_hi: Math.max(...r),
      unit: e.dist?.some(Boolean) ? 'km' : 'reps', rest: 0, custom: true, extra: true });
  }
  return items;
}
/* What to do today: a workout already started today; else the first unfinished workout this week whose
   day has come (so a missed or shifted day rolls forward); else today's own workout if not already done. */
/* Rotation plans: the next workout follows the last one done (any day), after its rest days. */
function rotationState(plan, day) {
  const seq = (plan?.days || []).filter(g => !g.optional);
  if (!seq.length) return null;
  const isSeq = name => seq.findIndex(g => lc(g.name) === lc(name));
  const startedToday = S.entries.find(e => e.day === day && e.session && plan.days.some(g => lc(g.name) === lc(e.session)));
  if (startedToday) return { kind: 'today', group: plan.days.find(g => lc(g.name) === lc(startedToday.session)) };
  // the server works out what comes next: the first workout still open in the cycle, dated by the goal or the rest days
  const c = (S.summary.coming || [])[0];
  if (!c) return { kind: 'next', group: seq[0] };
  const last = S.entries.find(e => e.day < day && isSeq(e.session) >= 0), left = Math.round((parseISO(c.date) - parseISO(day)) / 864e5);
  const group = seq[isSeq(c.workout)] || seq[0];
  return left > 0 ? { kind: 'rest', group, after: last ? seq[isSeq(last.session)] : group, left } : { kind: 'next', group };
}

function scheduledGroup(plan, day) {
  const groups = plan?.days || [], wd = weekdayOf(day);
  const doneWeek = new Set((S.summary.groups || []).filter(g => g.done_on.length).map(g => g.name));
  const startedToday = S.entries.find(e => e.day === day && e.session && groups.some(g => lc(g.name) === lc(e.session)));
  if (startedToday) return groups.find(g => lc(g.name) === lc(startedToday.session));
  const overdue = groups.find(g => !g.optional && g.weekday != null && g.weekday < wd && !doneWeek.has(g.name));
  if (overdue) return overdue;
  const own = groups.find(g => g.weekday === wd);
  return own && !doneWeek.has(own.name) ? own : null;
}
function loggedSets(it) { return todayEntry(it.exercise)?.sets || 0; }
function isDone(it, block = S.summary.block) { return loggedSets(it) >= itemSets(it, block); }
function nextUnfinished(x, from) {
  const items = sessItems(x);
  for (let i = from + 1; i < items.length; i++) if (!isDone(items[i])) return i;
  for (let i = 0; i < from; i++) if (!isDone(items[i])) return i;
  return -1;
}

/* workout time: the app records when a workout starts and when Done is tapped; editable on the summary */
function sessRecord(name, day = today()) { return (S.sessions || []).find(r => r.day === day && lc(r.name) === lc(name)); }
const elapsedMin = x => x.started ? Math.max(1, Math.round((Date.now() - Date.parse(x.started)) / 60000)) : null;

function startSession(group, name) {
  const prev = sessGet(), nm = name || group;
  const started = (prev && lc(prev.name) === lc(nm) && prev.started) || sessRecord(nm)?.started || new Date().toISOString();
  const x = { day: today(), group, name: nm, custom: [], idx: 0, view: 'plan', started };
  const items = sessItems(x);
  x.idx = Math.max(0, items.findIndex(it => !isDone(it)));   // resume at the first unfinished exercise
  sessSet(x); addOpen = !items.length; editI = null; extraFor = null;
  wakeLock(true); window.scrollTo(0, 0); renderAll();
}

function renderAll() { renderWorkout(); renderToday(); }
// sticky bars sit just under the (sticky, variable-height) header
const syncHdr = () => document.documentElement.style.setProperty('--hdr', $('header').offsetHeight + 'px');
window.addEventListener('resize', syncHdr); document.addEventListener('DOMContentLoaded', syncHdr);

/* ---------- keep the screen on during a workout ---------- */

let lock = null;
async function wakeLock(on) {
  try {
    if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.onrelease = () => lock = null; }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { lock = null; }
}
document.addEventListener('visibilitychange', () => {
  const x = sessGet();
  if (document.visibilityState === 'visible' && x && !x.done) wakeLock(true);
});

/* ---------- render ---------- */

function renderWorkout() {
  const card = $('#workout'), plan = activePlan(), x = sessGet();
  const inMode = !!x && !x.done;
  document.body.classList.toggle('inworkout', inMode);
  document.body.classList.toggle('planview', inMode && x.view === 'plan');
  if (!inMode) wakeLock(false);
  card.hidden = false;
  card.innerHTML = !inMode ? landingHTML(plan, x)
    : x.view === 'summary' ? summaryHTML(x)
    : x.view === 'plan' ? planHTML(x)
    : sessionHTML(x);
  if (inMode && x.view !== 'summary') { wireRestDisplay(); updateRunCalc(); }
  if (typeof syncRoute === 'function') syncRoute();
  if (inMode && x.view === 'plan' && scrollToCur) { scrollToCur = false; $('.pcard.cur', card)?.scrollIntoView({ block: 'center' }); }
}

function groupMeta(g, block) {
  return `${g.items.length} exercises · ${g.items.reduce((a, it) => a + itemSets(it, block), 0)} sets`;
}

function landingHTML(plan, x) {
  const day = today(), s = S.summary, block = s.block, started = plan && s.plan_week >= 1;
  const rot = plan?.schedule === 'rotation' ? rotationState(plan, day) : null;
  const sched = rot ? (rot.kind === 'rest' ? null : rot.group) : started ? scheduledGroup(plan, day) : null;
  const dayLabel = g => rot || plan?.schedule === 'rotation'
    ? (g.optional ? 'optional extra' : `day ${(plan.days.filter(d => !d.optional).indexOf(g)) + 1}${g.rest_after && !plan.goal ? ` · then ${g.rest_after} rest day${g.rest_after > 1 ? 's' : ''}` : ''}`)
    : (g.weekday != null ? WD[g.weekday] : 'any day') + (g.optional ? ' · optional' : '');
  const doneToday = new Set(S.entries.filter(e => e.day === day && e.session).map(e => lc(e.session)));
  const weekDone = Object.fromEntries((s.groups || []).map(g => [g.name, g.done_on.length > 0]));
  let html = `<div class="land-date">${DOW[new Date().getDay()]} ${short(day)}${started ? ` · ${s.period || 'week'} ${s.plan_week}${block ? ' · ' + esc(block.name) : ''}` : ''}</div>`;
  // finished: Done tapped on this phone, or the server has today's workout as done (other device, entered later)
  const rec = !x || x.done ? (x ? sessRecord(x.name) : (S.sessions || []).find(r => r.day === day && (r.finished || r.minutes))) : null;
  const fin = x?.done ? x : rec ? { name: rec.name } : null;
  if (fin) {
    html += `<div class="land-main done"><div class="kicker">Finished today</div><h2>${ICON.check}${esc(fin.name)}</h2>
      <div class="muted">${sessionTotals(fin)}${rec?.minutes ? ` · ${rec.minutes} min` : ''}</div>
      ${rec?.note ? `<div class="muted small">${esc(rec.note)}</div>` : ''}
      <div class="land-btns"><button data-act="reopen" data-name="${esc(fin.name)}">Reopen</button><button data-act="summary" data-name="${esc(fin.name)}">Summary</button></div></div>`;
  } else if (sched) {
    const kick = doneToday.has(lc(sched.name)) ? "Today's workout"
      : rot ? `Up next · ${dayLabel(sched).split(' · ')[0]}`
      : sched.weekday === weekdayOf(day) || sched.weekday == null ? "Today's workout" : `Up next · planned for ${WD[sched.weekday]}`;
    html += `<div class="land-main"><div class="kicker">${kick}</div><h2>${esc(sched.name)}</h2>
      <div class="muted">${groupMeta(sched, block)}${block?.rir ? ` · RIR ${esc(block.rir)}` : ''}</div>
      <ol class="preview">${sched.items.map(it => `<li><span>${esc(it.exercise)}</span> <span class="muted">${itemSets(it, block)} × ${rng(it)}${it.unit === 'reps' ? '' : ' ' + it.unit}</span></li>`).join('')}</ol>
      <button class="primary big" data-act="start" data-group="${esc(sched.name)}">${doneToday.has(lc(sched.name)) ? 'Resume' : 'Start workout'}</button></div>`;
  } else if (rot?.kind === 'rest') {
    html += `<div class="land-main rest"><div class="kicker">Rest day</div><h2>Recover today</h2>
      <div class="muted">Rest after ${esc(rot.after.name)}${rot.left > 1 ? ` (${rot.left} rest days left)` : ''}. Next up: <b>${esc(rot.group.name)}</b>.</div>
      <button class="big" data-act="start" data-group="${esc(rot.group.name)}">Start ${esc(rot.group.name)} anyway</button></div>`;
  } else {
    html += `<div class="land-main rest"><div class="kicker">${plan?.days?.length ? (started ? 'Rest day' : `Plan starts ${short(plan.start)}`) : 'No plan'}</div>
      <h2>${started ? 'Nothing scheduled today' : 'Pick a workout'}</h2><div class="muted">Choose one below, or build your own.</div></div>`;
  }
  const others = (plan?.days || []).filter(g => g !== sched && g !== (rot?.kind === 'rest' ? rot.group : null));
  html += `<div class="kicker other">${sched ? 'Or do a different workout' : 'Workouts'}</div><div class="pick">
    ${others.map(g => `<button data-act="start" data-group="${esc(g.name)}" class="${weekDone[g.name] ? 'wdone' : ''}">
      <b>${weekDone[g.name] ? ICON.check : ''}${esc(g.name)}</b><small>${dayLabel(g)} · ${groupMeta(g, block)}</small></button>`).join('')}
    <button data-act="custom" class="custom"><b>+ Custom workout</b><small>start empty, add exercises as you go</small></button></div>`;
  return html;
}

function sessionTotals(x) {
  const es = S.entries.filter(e => e.day === today() && lc(e.session) === lc(x.name));
  const sets = es.reduce((a, e) => a + e.sets, 0), vol = es.reduce((a, e) => a + (e.volume || 0), 0);
  return `${es.length} exercise${es.length === 1 ? '' : 's'} · ${sets} set${sets === 1 ? '' : 's'}${vol ? ` · ${Math.round(vol).toLocaleString()} kg lifted` : ''}`;
}

const ICON = {
  clock: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
  check: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  back: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  play: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
};

function setCounts(items, block = S.summary.block) {
  return items.reduce((a, t) => { const n = itemSets(t, block); a.tot += n; a.got += Math.min(loggedSets(t), n); return a; }, { tot: 0, got: 0 });
}

function topBar(x, items) {
  const block = S.summary.block, c = setCounts(items, block);
  const dots = items.map((t, i) => `<button class="dot ${i === x.idx ? 'cur' : ''} ${isDone(t) ? 'ok' : loggedSets(t) ? 'part' : ''}" data-act="jump" data-i="${i}" title="${esc(t.exercise)}" aria-label="${esc(t.exercise)}">${isDone(t) ? ICON.check : i + 1}</button>`).join('');
  return `<div class="ws-head">
      ${x.view === 'plan' ? `<button class="link navl" data-act="exit">${ICON.back}Exit</button>` : `<button class="link navl" data-act="toplan">${ICON.back}Plan</button>`}
      <div class="ws-title"><b>${esc(x.name)}</b><span class="muted small">${x.group ? [S.summary.plan_week >= 1 ? `${S.summary.period === 'cycle' ? 'Cycle' : 'Week'} ${S.summary.plan_week}` : '', block?.rir ? `RIR ${esc(block.rir)}` : ''].filter(Boolean).join(' · ') || 'plan' : 'custom'}${c.tot ? ` · ${c.got}/${c.tot} sets` : ''}${elapsedMin(x) ? ` · ${elapsedMin(x)} min` : ''}</span></div>
      <button class="link navr" data-act="finish">Finish</button></div>
    <div class="wprog" aria-hidden="true"><div style="width:${c.tot ? 100 * c.got / c.tot : 0}%"></div></div>
    ${timerBar(x, items)}
    ${x.view === 'plan' ? '' : `<div class="dots">${dots}<button class="dot add" data-act="addex" title="Add an exercise" aria-label="Add an exercise">${ICON.plus}</button></div>`}`;
}

/* quick rest timer: idle shows the current exercise's planned rest; running shows the countdown.
   On a set screen the big rest screen shows a running timer, so the bar only appears idle there. */
function timerBar(x, items) {
  const left = restLeft();
  if (left > 0) return x.view === 'plan' ? `<div class="restbar"><span class="rb-l">${ICON.clock}<span class="rb-k">Rest</span><b id="bigRest">${mmss(left)}</b></span>
    <button data-act="rest30">+30 s</button><button data-act="skiprest">Stop</button>
    <div class="rb-prog" aria-hidden="true"><div id="restArcBar" style="width:${restPct()}%"></div></div></div>` : '';
  const it = items[x.view === 'plan' ? Math.max(0, items.findIndex(t => !isDone(t))) : x.idx];
  const sec = it?.rest || 90;
  return `<div class="restbar idle"><span class="rb-l">${ICON.clock}<span class="rb-k">Rest</span><b>${mmss(sec)}</b>${it?.rest ? `<span class="rb-ex">${esc(it.exercise)}</span>` : ''}</span>
    <button data-act="timer" data-s="${sec}">${ICON.play}Start</button></div>`;
}

function sessionHTML(x) {
  const items = sessItems(x), block = S.summary.block;
  if (x.idx >= items.length) x.idx = Math.max(0, items.length - 1);
  const it = items[x.idx];
  let body = '';
  if (addOpen || !it) body = addFormHTML(!it);
  else if (restLeft() > 0 && editI === null) body = restHTML(x, items);
  else body = setHTML(x, it, block, items);
  return topBar(x, items) + body;
}

/* what to suggest for set i: last time's same set first (weights aren't in the plan), then today's previous set */
function suggest(it, i) {
  const e = todayEntry(it.exercise), last = lastEntry(it.exercise);
  return {
    kg: last?.weights?.[i] ?? e?.weights?.[i - 1] ?? last?.weights?.at(-1) ?? '',
    reps: last?.reps[i] ?? e?.reps[i - 1] ?? it.rep_lo,
    dist: last?.dist?.[i] ?? e?.dist?.[i - 1] ?? it.rep_lo,
    secs: last?.dist?.[i] != null ? last.reps[i] : null,
  };
}

function setLine(it, e, j) {   // a logged set in words
  if (isRun(e)) return runText(e, j);
  const kg = e.weights?.[j], rir = e.rir?.[j];
  return `${kg != null ? `${kg} kg × ` : ''}${e.reps[j]}${it.unit === 'reps' ? '' : ' ' + it.unit}${rir != null ? ` · RIR ${rir}` : ''}${e.rest?.[j] != null ? ` · ${mmss(e.rest[j])} rest` : ''}`;
}

/* the workout's home: every exercise and set, plan vs actual; tap the next set to log it */
function planHTML(x) {
  const items = sessItems(x), block = S.summary.block;
  const cur = items.findIndex(t => !isDone(t));
  const planText = (it, sg) => it.unit === 'km' ? `${sg.dist} km${sg.secs ? ` · last ${mmss2(sg.secs)}` : ''}`
    : `${sg.kg !== '' && it.unit === 'reps' ? `${sg.kg} kg × ` : ''}${rng(it)} ${unitWord(it)}`;
  const cards = items.map((it, i) => {
    const n = itemSets(it, block), e = todayEntry(it.exercise), last = lastEntry(it.exercise);
    const logged = e?.sets || 0, run = it.unit === 'km', done = logged >= n;
    let rows = '';
    for (let j = 0; j < Math.max(n, logged); j++) {
      if (j < logged) {
        rows += `<button class="prow done" data-act="editset" data-i="${i}" data-j="${j}"><span class="pn">${j + 1}</span><span class="pv">${esc(setLine(it, e, j))}</span><span class="pe">Edit</span></button>`;
        continue;
      }
      const plan = planText(it, suggest(it, j));
      rows += j === logged
        ? `<button class="prow next" data-act="openset" data-i="${i}"><span class="pn">${j + 1}</span><span class="pv">${esc(plan)}</span><span class="go">Log<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></span></button>`
        : `<div class="prow todo"><span class="pn">${j + 1}</span><span class="pv">${esc(plan)}</span><span></span></div>`;
    }
    const state = i === cur ? 'cur' : done ? 'done' : logged ? 'part' : 'up';
    return `<section class="pcard ${state}${done ? ' done' : ''}">
      <div class="phead"><span class="pidx">${done ? ICON.check : i + 1}</span>
        <div class="pname"><b>${esc(it.exercise)}</b><span class="pmeta">${n} × ${rng(it)} ${unitWord(it)}${it.rest ? ` · rest ${mmss(it.rest)}` : ''}</span></div>
        <span class="pcount">${Math.min(logged, n)}/${n}</span></div>
      ${last && !done ? `<div class="plast">Last ${dow(last.day)} ${short(last.day)} · <b>${esc(kgSets(last))}</b></div>` : ''}
      <div class="prows">${rows}</div>
      ${done ? `<button class="link small extra" data-act="openset" data-i="${i}" data-extra="1">+ Extra ${run ? 'run' : 'set'}</button>` : ''}
    </section>`;
  }).join('');
  const allDone = items.length && cur === -1;
  let dock = '';
  if (cur >= 0) {
    const ci = items[cur], j = todayEntry(ci.exercise)?.sets || 0;
    dock = `<div class="nextdock"><button class="primary big nextbtn" data-act="openset" data-i="${cur}">
      <span class="nb-txt"><span class="nb-k">${ci.unit === 'km' ? 'Run' : 'Set'} ${j + 1} of ${itemSets(ci, block)} · ${esc(planText(ci, suggest(ci, j)))}</span>
      <span class="nb-v">${esc(ci.exercise)}</span></span><span class="nb-go">Go</span></button></div>`;
  } else if (allDone) {
    dock = `<div class="nextdock"><button class="primary big" data-act="finish">${ICON.check} Finish workout</button></div>`;
  }
  return topBar(x, items) + (addOpen ? addFormHTML(!items.length) : '') + `<div class="plist">${cards}</div>` + `
    <div class="pfoot"><button data-act="addex">${ICON.plus}Add exercise</button>
      <button class="${allDone ? 'primary' : ''}" data-act="finish">Finish workout</button></div>` + dock;
}

/* one big screen per set */
function setHTML(x, it, block, items) {
  const n = itemSets(it, block), e = todayEntry(it.exercise), last = lastEntry(it.exercise);
  const logged = e?.sets || 0, k = lc(it.exercise);
  const done = logged >= n && extraFor !== k && editI === null;
  const i = editI ?? logged;                      // set index on screen
  const weighted = it.unit === 'reps', run = it.unit === 'km';
  let kg, reps, rir = null, dist = '', time = '', cv = {}, sp = null;
  if (editI !== null) {
    sp = e.splits?.[i] ?? null;
    kg = e.weights?.[i] ?? ''; reps = e.reps[i]; rir = e.rir?.[i] ?? null;
    dist = e.dist?.[i] ?? ''; time = mmss2(e.reps[i]);
    cv = Object.fromEntries(CARDIO.map(k => [k, e[k]?.[i] ?? '']));
  } else {
    const sg = suggest(it, i);
    kg = sg.kg; reps = sg.reps; dist = sg.dist; time = sg.secs ? mmss2(sg.secs) : '';
    // speed range and incline usually repeat run to run, so offer last time's; heart rate starts empty
    const prev = k => last?.[k]?.[i] ?? last?.[k]?.at(-1) ?? '';
    cv = { spd_lo: prev('spd_lo'), spd_hi: prev('spd_hi'), incline: prev('incline') };
  }
  const lastTxt = last ? `Last time · ${dow(last.day)} ${short(last.day)}<b>${esc(kgSets(last))}</b>`
    : run ? 'First run logged here: enter distance and time; incline, speed range and heart rate are optional.'
    : 'First time: choose a weight you can lift for the low end of the range with good form.';
  const up = last && it.unit === 'reps' && last.reps.length >= n && last.reps.slice(0, n).every(r => r >= it.rep_hi)
    ? `<div class="hint up">↑ You hit ${it.rep_hi} on every set last time: add weight today</div>` : '';
  const loggedList = logged ? `<div class="logged">${e.reps.map((r, j) => `
      <button class="lset ${editI === j ? 'editing' : ''}" data-act="edit" data-i="${j}">
        <span class="sn">${j + 1}</span><span>${isRun(e) ? esc(runText(e, j)) + splitBars(e.splits?.[j]) : `${e.weights?.[j] != null ? `${e.weights[j]} kg × ` : ''}${r}${it.unit === 'reps' ? '' : ' ' + it.unit}`}</span>
        <span class="muted">${!isRun(e) && e.rir?.[j] != null ? 'RIR ' + e.rir[j] : ''}</span></button>`).join('')}</div>` : '';
  const nextIt = items[x.idx + 1];

  const head = `<div class="ex-head"><div class="ex-name">${esc(it.exercise)}${it.custom && !logged ? ' <button class="link small" data-act="rmex">remove</button>' : ''}</div>
    <div class="ex-target">${n} × ${rng(it)} ${unitWord(it)}${it.rest ? ` · rest ${mmss(it.rest)}` : ''}${n < it.sets ? ` <span class="capped">(${it.sets} sets from ${S.summary.period || 'week'} ${block?.to_week ? block.to_week + 1 : 'later'})</span>` : ''}</div>
    <div class="ex-last${last ? '' : ' first'}">${lastTxt}${last?.note ? `<span class="ex-lnote">${esc(last.note)}</span>` : ''}</div>${up}
    ${(() => { const nt = e?.note || x.notes?.[k] || '';
      return `<button class="ex-note${nt ? ' has' : ''}" data-act="note">${nt ? `<span>Note</span>${esc(nt)}` : '+ Add note (machine settings, how it felt…)'}</button>`; })()}</div>`;

  if (done) {
    return `<div class="setscreen">${head}${loggedList}
      <div class="exdone">${ICON.check}${esc(it.exercise)} done</div>
      ${nextIt ? `<button class="primary big" data-act="next">Next: ${esc(nextIt.exercise)}</button>` : `<button class="primary big" data-act="finish">Finish workout</button>`}
      <div class="row2"><button data-act="extra">${ICON.plus}Extra set</button><button data-act="toplan">Back to plan</button></div></div>`;
  }
  const stepKg = 2.5, stepReps = it.unit === 'sec' ? 5 : 1;
  const rirBtns = [0, 1, 2, 3, 4, 5].map(v => `<button class="rir ${rir === v ? 'on' : ''}" data-act="rir" data-v="${v}">${v}${v === 5 ? '+' : ''}</button>`).join('');
  const of = Math.max(n, i + 1);
  const pips = `<div class="pips" aria-hidden="true">${Array.from({ length: of }, (_, j) => `<span class="${j === i ? 'on' : j < logged ? 'ok' : ''}"></span>`).join('')}</div>`;
  const stepper = (f, d, val, unit, mode, ph = '') => `<div class="stepper st-${f}">
      <button data-act="step" data-f="${f}" data-d="${-d}" aria-label="Less ${unit}">${ICON.minus}</button>
      <label><input name="${f}" value="${val}" inputmode="${mode}" placeholder="${ph}"><span>${unit}</span></label>
      <button data-act="step" data-f="${f}" data-d="${d}" aria-label="More ${unit}">${ICON.plus}</button></div>`;
  return `<div class="setscreen">${head}
    <div class="setno">${editI !== null ? `Fix ${run ? 'run' : 'set'} ${i + 1}` : `${run ? 'Run' : 'Set'} ${i + 1} <span class="muted">of ${of}</span>`}${pips}</div>
    ${run ? `${stepper('dist', 0.5, dist, 'km', 'decimal')}
    ${stepper('time', 30, time, 'time', 'numeric', 'm:ss')}
    <div class="runcalc" id="runCalc"></div>
    <div class="runopt">
      <div class="rlabel">Speed range <span class="muted">km/h, optional</span></div>
      <div class="pair"><input name="spd_lo" value="${cv.spd_lo ?? ''}" inputmode="decimal" placeholder="min"><span>–</span><input name="spd_hi" value="${cv.spd_hi ?? ''}" inputmode="decimal" placeholder="max"></div>
      <div class="rlabel">Incline <span class="muted">%, 0 = flat</span></div>
      <div class="pair"><input name="incline" value="${cv.incline ?? ''}" inputmode="decimal" placeholder="0"></div>
      <div class="rlabel">Heart rate <span class="muted">bpm, optional</span></div>
      <div class="pair"><input name="hr_avg" value="${cv.hr_avg ?? ''}" inputmode="numeric" placeholder="avg"><span>/</span><input name="hr_max" value="${cv.hr_max ?? ''}" inputmode="numeric" placeholder="peak"></div>
    </div>
    ${(() => { if (sp?.ends) return `<div class="muted" data-marks="${esc(JSON.stringify(sp))}">${sp.ends.length} recorded splits · Edit individual marks on the phone</div>`;
      const step = sp?.step ?? last?.splits?.find(Boolean)?.step ?? 1, steps = [...new Set([1, 0.5, 0.1, step])];
      return `<details class="splits"${sp ? ' open' : ''}>
      <summary>Splits <span class="muted">speed and heart rate per km, optional</span></summary>
      <div class="spstep"><span class="muted">Every</span>${steps.map(v => `<button type="button" class="${v === step ? 'on' : ''}" data-act="spstep" data-v="${v}">${v} km</button>`).join('')}</div>
      <input name="sp_fill" inputmode="text" autocomplete="off" placeholder="Fill speeds: 8 8.5 9 … or 8+0.5">
      <div class="sprows" id="spRows" data-step="${step}"${sp ? ` data-init="${esc(JSON.stringify(sp))}"` : ''}></div>
      <div class="spcalc" id="spCalc"></div></details>`; })()}` : ''}
    ${weighted ? stepper('kg', stepKg, kg, 'kg', 'decimal', '–') : ''}
    ${run ? '' : `${stepper('reps', stepReps, reps, unitWord(it), 'numeric')}
    <div class="rirrow"><span class="rirlabel">Reps in reserve <span class="muted">· RIR</span></span><div class="rirs" data-rir="${rir ?? ''}">${rirBtns}</div></div>`}
    <div class="logdock">${editI !== null
      ? `<div class="row2"><button data-act="canceledit">Cancel</button>${editI === logged - 1 ? '<button class="danger" data-act="delset">Delete</button>' : ''}<button class="primary" data-act="saveedit">Save</button></div>`
      : `<button class="primary big log" data-act="log">${ICON.check}Log ${run ? 'run' : 'set'} ${i + 1}</button>`}</div>
    ${loggedList}
    <div class="row2 navrow"><button data-act="prev" ${x.idx ? '' : 'disabled'}>Prev exercise</button>${nextIt ? `<button data-act="next">Skip to ${esc(nextIt.exercise)}</button>` : ''}</div>
  </div>`;
}

function restHTML(x, items) {
  const it = items[x.idx], left = restLeft();
  let next;
  if (it && !isDone(it)) {
    const e = todayEntry(it.exercise), i = e?.sets || 0;
    next = `${esc(it.exercise)} · set ${i + 1}${e?.weights?.[i - 1] != null ? ` at ${e.weights[i - 1]} kg` : ''}`;
  } else next = it ? esc(it.exercise) : '';
  return `<div class="restscreen">
    <div class="ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="54"/>
      <circle class="arc" id="restArc" cx="60" cy="60" r="54" pathLength="100" style="stroke-dashoffset:${100 - restPct()}"/></svg>
      <div class="ringin"><div class="kicker">Rest</div><div class="bigtime" id="bigRest">${mmss(left)}</div></div></div>
    <div class="restnext"><span class="muted">Next</span><b>${next}</b></div>
    <div class="row2"><button data-act="rest30">+30 s</button><button class="primary" data-act="skiprest">Skip rest</button></div>
  </div>`;
}

function addFormHTML(empty) {
  return `<form class="addex" data-form="addex">
    <div class="kicker">${empty ? 'Add your first exercise' : 'Add an exercise'}</div>
    <label class="grow">Exercise <input name="exercise" list="exlist" required autocomplete="off" placeholder="e.g. Cable Fly"></label>
    <label class="num">Sets <input name="sets" type="number" min="1" max="20" value="3" inputmode="numeric"></label>
    <label class="num">Reps <input name="rng" value="8-12" inputmode="numeric"></label>
    <label class="num">Unit <select name="unit"><option>reps</option><option>sec</option><option>min</option><option>km</option></select></label>
    <label class="num">Rest s <input name="rest" type="number" min="0" step="15" value="90" inputmode="numeric"></label>
    <div class="row2"><button type="button" data-act="addex">Cancel</button><button class="primary" type="submit">Add</button></div></form>`;
}

function summaryHTML(x) {
  const block = S.summary.block, items = sessItems(x);
  const rows = items.map(it => {
    const e = todayEntry(it.exercise), n = itemSets(it, block), st = isDone(it) ? 'ok' : e ? 'part' : 'skip';
    return `<div class="srow ${st}"><span class="smark" aria-hidden="true">${st === 'ok' ? ICON.check : st === 'part' ? '' : ICON.minus}</span>
      <span class="sname"><b>${esc(it.exercise)}</b><span>${e ? esc(kgSets(e)) : 'Skipped'}</span></span><span class="scount">${e?.sets || 0}/${n}</span></div>`;
  }).join('');
  const es = S.entries.filter(e => e.day === today() && lc(e.session) === lc(x.name));
  const sets = es.reduce((a, e) => a + e.sets, 0), vol = Math.round(es.reduce((a, e) => a + (e.volume || 0), 0));
  const c = setCounts(items, block);
  return `<div class="ws-head"><button class="link navl" data-act="back">${ICON.back}Back</button>
      <div class="ws-title"><b>${esc(x.name)}</b><span class="muted small">Summary</span></div><span></span></div>
    <div class="sumstats"><div><b>${new Set(es.map(e => lc(e.exercise))).size}<span>/${items.length}</span></b><small>exercises</small></div>
      <div><b>${sets}<span>/${c.tot}</span></b><small>sets</small></div>
      <div><b>${vol.toLocaleString()}</b><small>kg lifted</small></div></div>
    <div class="slist">${rows}</div>
    <div class="sumtime"><label>Workout time (min)<input name="minutes" type="number" min="1" max="600" inputmode="numeric" value="${sessRecord(x.name)?.minutes ?? elapsedMin(x) ?? ''}" placeholder="min"></label>
      <label>How it went <input name="snote" maxlength="500" placeholder="e.g. exhausted by the end" value="${esc(sessRecord(x.name)?.note || '')}"></label></div>
    <div class="row2"><button data-act="back">Keep going</button><button class="primary" data-act="done">${ICON.check}Done</button></div>`;
}

/* ---------- saving ---------- */

async function saveSets(it, sets, session) {
  const e = todayEntry(it.exercise);
  if (it.unit === 'km' || (e && isRun(e)) || sets.some(s => s.dist != null && s.dist !== '')) return saveRuns(it, e, sets, session);
  if (!sets.length) { if (e) await api('DELETE', '/api/entries/' + e.id); return; }
  const body = {
    day: today(), exercise: it.exercise, session, note: e?.note || sessGet()?.notes?.[lc(it.exercise)] || '',
    reps: sets.map(s => s.reps).join(','),
    weights: sets.map(s => s.kg === '' || s.kg == null ? '-' : s.kg).join(','),
    rir: sets.some(s => s.rir != null && s.rir !== '') ? sets.map(s => s.rir == null || s.rir === '' ? '-' : s.rir).join(',') : ''
  };
  const opt = k => sets.some(s => s[k] != null && s[k] !== '') ? sets.map(s => s[k] == null || s[k] === '' ? '-' : s[k]).join(',') : '';
  for (const k of CARDIO) body[k] = opt(k);
  body.rest = opt('rest');
  return e ? api('PUT', '/api/entries/' + e.id, body) : api('POST', '/api/entries', body);
}
/* runs: one entry per run. Each run keeps its entry (_id) and note; new runs are added, removed ones deleted. */
async function saveRuns(it, e, sets, session) {
  const ids = e ? (e.ids || [e.id]) : [], used = new Set();
  for (const [i, s] of sets.entries()) {
    const id = s._id != null && !used.has(s._id) ? s._id : null;
    const body = { day: today(), exercise: it.exercise, session, reps: String(s.reps), weights: '', rir: '',
      note: id != null ? s._note ?? '' : i === 0 ? sessGet()?.notes?.[lc(it.exercise)] || '' : '',
      rest: s.rest == null || s.rest === '' ? '' : String(s.rest) };
    for (const k of CARDIO) body[k] = s[k] == null || s[k] === '' ? '' : String(s[k]);
    body.splits = s.splits ? [s.splits] : [];
    if (id != null) { used.add(id); await api('PUT', '/api/entries/' + id, body); }
    else await api('POST', '/api/entries', body);
  }
  for (const id of ids) if (!used.has(id)) await api('DELETE', '/api/entries/' + id);
}
function savedSets(it) {
  const e = todayEntry(it.exercise);
  const own = e ? (e.parts || [e]).flatMap(p => p.reps.map(() => p)) : [];
  return (e?.reps || []).map((r, i) => ({ kg: e.weights?.[i] ?? '', reps: r, rir: e.rir?.[i] ?? null, ...Object.fromEntries(CARDIO.map(k => [k, e[k]?.[i] ?? null])), rest: e.rest?.[i] ?? null, splits: e.splits?.[i] ?? null,
    _id: own[i]?.id, _note: own[i]?.note }));
}
// "12:05" -> 725, "12" -> 720 (minutes), "" -> null
function parseTime(t) {
  t = String(t || '').trim();
  let m;
  if ((m = t.match(/^(\d+):([0-5]?\d)$/))) return +m[1] * 60 + +m[2];
  if ((m = t.match(/^\d+(\.\d+)?$/))) return Math.round(parseFloat(t) * 60);
  return null;
}
// live "6:00/km · avg 10.0 km/h" under the distance and time steppers
function updateRunCalc() {
  const out = $('#runCalc'); if (!out) return;
  syncSplits();
  const d = parseFloat($('#workout [name=dist]').value), sec = parseTime($('#workout [name=time]').value);
  out.textContent = d > 0 && sec > 0 ? `${mmss2(sec / d)}/km · avg ${(d / sec * 3600).toFixed(1)} km/h` : '';
}
/* splits on the run screen: a row per split (speed, average and peak HR), as many as the distance needs at the chosen step */
const SPLIT_COLS = { spd: 'sp_spd', hr_avg: 'sp_hr', hr_max: 'sp_hrx' }, MAX_SPLIT_ROWS = 300;
const splitCols = box => Object.fromEntries(Object.entries(SPLIT_COLS).map(([k, n]) => [k, $$(`[name=${n}]`, box).map(i => i.value.trim().replace(',', '.'))]));
function syncSplits(vals) {
  const box = $('#spRows'); if (!box) return;
  if (box.dataset.init) { vals = JSON.parse(box.dataset.init); delete box.dataset.init; if (vals.sec) box.dataset.sec = JSON.stringify(vals.sec); }
  const step = +box.dataset.step, d = parseFloat($('#workout [name=dist]').value);
  const n = d > 0 ? Math.ceil(d / step - 1e-6) : 0;
  if (!vals && box.dataset.n === n + '/' + d) return;
  vals ||= splitCols(box);
  box.dataset.n = n + '/' + d;
  const at = (k, j) => esc(vals[k]?.[j] ?? '');
  box.innerHTML = !n ? '<div class="muted small">Enter the distance first.</div>'
    : n > MAX_SPLIT_ROWS ? `<div class="muted small">${n} splits is too many to type: pick a longer step.</div>`
    : '<div class="sprow sphead"><span></span><span>km/h</span><span>HR avg</span><span>HR peak</span></div>' + Array.from({ length: n }, (_, j) => `<div class="sprow">
      <span class="spk">${+Math.min((j + 1) * step, d).toFixed(2)} km</span><input name="sp_spd" value="${at('spd', j)}" inputmode="decimal" aria-label="Speed, split ${j + 1}">
      <input name="sp_hr" value="${at('hr_avg', j)}" inputmode="numeric" aria-label="Average HR, split ${j + 1}"><input name="sp_hrx" value="${at('hr_max', j)}" inputmode="numeric" aria-label="Peak HR, split ${j + 1}"></div>`).join('');
  splitCalc(false);
}
// what was typed, as the API wants it: null when every row is blank
function readSplits(card) {
  const saved = $('[data-marks]', card);
  if (saved) return JSON.parse(saved.dataset.marks);
  const box = $('#spRows', card); if (!box) return null;
  const sp = { step: +box.dataset.step };
  for (const [k, col] of Object.entries(splitCols(box))) {
    if (col.some(x => x !== '')) sp[k] = col.map(x => x === '' ? null : isNaN(+x) ? x : +x);
  }
  // the time per km comes from the phone and has no box here: it stays as long as the splits are the same ones
  const sec = JSON.parse(box.dataset.sec || 'null');
  if (sec && sec.length === $$('[name=sp_spd]', box).length) sp.sec = sec;
  return Object.keys(sp).length > 1 ? sp : null;
}
// "6 splits · 8–10.5 km/h · 39:07 at these speeds"; typing split speeds also sets the run's speed range
function splitCalc(typed) {
  const box = $('#spRows'), out = $('#spCalc'); if (!box || !out) return;
  const step = +box.dataset.step, d = parseFloat($('#workout [name=dist]').value);
  const all = splitCols(box).spd.map(x => x === '' ? null : +x), v = all.filter(x => x > 0);
  if (!v.length) { out.textContent = ''; return; }
  const lo = Math.min(...v), hi = Math.max(...v);
  if (typed) { $('#workout [name=spd_lo]').value = lo; $('#workout [name=spd_hi]').value = hi; }
  const sec = v.length === all.length ? Math.round(all.reduce((a, x, j) => a + (j < all.length - 1 ? step : d - step * (all.length - 1)) / x * 3600, 0)) : 0;
  out.innerHTML = `${v.length} split${v.length > 1 ? 's' : ''} · ${lo === hi ? lo : `${lo}–${hi}`} km/h`
    + (sec > 0 ? ` · <button type="button" class="link" data-act="sptime" data-s="${sec}">${mmss2(sec)} at these speeds: use as time</button>` : '');
}
// the quick-fill box: "8 8.5 9" fills the rows in order, "8+0.5" starts at 8 and adds 0.5 every split
function fillSplits(text) {
  const inputs = $$('#spRows [name=sp_spd]'), ramp = text.match(/^\s*(\d+(?:[.,]\d+)?)\s*\+\s*(\d+(?:[.,]\d+)?)\s*$/);
  const num = t => +t.replace(',', '.');
  const list = ramp ? inputs.map((_, j) => Math.round((num(ramp[1]) + j * num(ramp[2])) * 100) / 100)
    : (/[\s;/]/.test(text.trim()) || !/,.*[.,]/.test(text) ? text.split(/[\s;/]+|,\s+/) : text.split(',')).filter(t => t !== '' && !isNaN(num(t))).map(num);
  inputs.forEach((inp, j) => { if (j < list.length) inp.value = list[j]; });
}
function screenValues(card) {
  if ($('[name=time]', card)) {
    const secs = parseTime($('[name=time]', card).value);
    return { kg: '', reps: secs ? String(secs) : '', rir: null, ...Object.fromEntries(CARDIO.map(k => [k, $(`[name=${k}]`, card).value.trim()])), splits: readSplits(card) };
  }
  const kg = $('[name=kg]', card)?.value.trim() ?? '', reps = $('[name=reps]', card).value.trim();
  const r = $('.rirs', card).dataset.rir;
  return { kg, reps, rir: r === '' ? null : +r };
}

/* ---------- alarm: bell sound (Web Audio) + system notification when the app isn't in front ---------- */

let actx = null;
function unlockAudio() {   // browsers only allow sound after a tap, so create/resume on taps
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { }
}
function bell() {
  if (!actx) return;
  const t0 = actx.currentTime;
  for (const [k, at] of [[0, 0], [1, 0.55], [2, 1.1]]) {           // three strikes
    for (const [ratio, vol] of [[1, 0.5], [2.76, 0.18], [5.4, 0.08]]) {  // bell-like partials
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = 880 * ratio; o.type = 'sine';
      g.gain.setValueAtTime(vol, t0 + at); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.4);
      o.connect(g).connect(actx.destination); o.start(t0 + at); o.stop(t0 + at + 1.5);
    }
  }
}
async function askNotify() {
  try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch { }
}
async function notify(title, body) {
  if (document.visibilityState === 'visible') return;           // in front: the bell and screen are enough
  try {
    if (Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, tag: 'rest', renotify: true, vibrate: [300, 150, 300], icon: 'icon.svg' });
    else new Notification(title, { body, tag: 'rest' });
  } catch { }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });

/* ---------- rest timer (header pill + big rest screen) ---------- */

let restEnd = 0, restTick = null, restTotal = 0;
const restLeft = () => Math.max(0, Math.round((restEnd - Date.now()) / 1000));
const restPct = () => restTotal ? Math.min(100, 100 * restLeft() / restTotal) : 0;   // share of the rest still to go
/* actual rest: from "Log set" until the rest ends (Skip, Stop, the timer running out, or the next set
   being logged first), saved on the set it followed. Kept apart from the session state so a stale
   copy of that can't bring it back. */
const pendGet = () => { try { return JSON.parse(localGet('pend') || 'null'); } catch { return null; } };
const pendSet = p => localSet('pend', p ? JSON.stringify(p) : '');
async function finishRest(t = Date.now()) {
  const p = pendGet(); if (!p) return;
  pendSet(null);
  if (p.day !== today()) return;
  const sec = Math.round((Math.min(t, p.end) - p.at) / 1000);
  const it = { exercise: p.ex }, e = todayEntry(p.ex);
  if (sec < 1 || !e || e.sets <= p.i) return;
  const sets = savedSets(it); sets[p.i].rest = sec;
  try { await saveSets(it, sets, e.session); await load(); } catch (err) { toast('Rest time not saved: ' + err.message); }
}

function startRest(sec) {
  restEnd = sec ? Date.now() + sec * 1000 : 0; restTotal = sec || 0;
  clearInterval(restTick);
  const bar = $('#rest');
  if (!sec) { bar.hidden = true; return; }
  const tick = () => {
    const left = restLeft();
    const big = $('#bigRest');
    if (big) big.textContent = mmss(left);
    const arc = $('#restArc'), rb = $('#restArcBar');
    if (arc) arc.style.strokeDashoffset = 100 - restPct();
    if (rb) rb.style.width = restPct() + '%';
    if (left <= 0) {
      clearInterval(restTick);
      finishRest(restEnd);
      bar.textContent = '✓ Go'; bar.className = 'go';
      try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { }
      bell();
      notify('Rest over', 'Time for your next set');
      setTimeout(() => { if (!restLeft()) bar.hidden = true; }, 5000);
      if (big) renderWorkout();                     // back to the set screen
      return;
    }
    bar.textContent = `⏱ ${mmss(left)}`; bar.className = ''; bar.hidden = false;
  };
  tick(); restTick = setInterval(tick, 500);
}
function wireRestDisplay() { /* the tick loop updates #bigRest when it exists */ }

/* ---------- This week (groups) ---------- */

function renderGroupWeek() {
  const s = S.summary, plan = activePlan();
  if (!plan?.days?.length || !s.groups?.length) return '';
  const r = s.group_weeks.at(-1);
  const pct = r.sets_planned ? Math.min(100, 100 * r.sets_done / r.sets_planned) : 0;
  return `<div class="gweek">
    <div class="gstats"><div><b>${r.sessions_done}<span>/${r.sessions_planned}</span></b><small>workouts${r.extra_done ? ` · +${r.extra_done} optional` : ''}</small></div>
      <div><b>${r.sets_done}<span>/${r.sets_planned}</span></b><small>working sets</small></div></div>
    <div class="bar ${r.sets_done >= r.sets_planned ? 'done' : ''}"><div style="width:${pct}%"></div></div>
    ${s.groups.map(g => `<div class="grow ${g.done_on.length ? 'hit' : ''}"><span class="gname"><span class="gmark" aria-hidden="true">${g.done_on.length ? ICON.check : ''}</span>${esc(g.name)}${g.optional ? ' <span class="muted small">optional</span>' : ''}</span>
      <span class="muted small">${g.done_on.length ? g.done_on.map(d => s.period === 'cycle' ? dow(d) + ' ' + short(d) : dow(d)).join(', ') : (activePlan()?.schedule !== 'rotation' && g.weekday != null ? WD[g.weekday] : 'not yet')} · ${g.sets_done}/${g.sets_planned}</span></div>`).join('')}
  </div>`;
}

function renderGroupProgress() {
  const s = S.summary;
  if (!s.group_weeks?.length) return false;
  const cyc = s.period === 'cycle';
  $('#progTable thead').innerHTML = `<tr><th class="n">${cyc ? 'Cycle' : 'Week'}</th><th>Dates</th>${cyc ? '<th class="n">Days</th>' : ''}<th>Block</th><th class="n">Workouts</th><th class="n">Sets done</th><th class="n">Planned</th><th>%</th></tr>`;
  $('#progTable tbody').innerHTML = [...s.group_weeks].reverse().map(r => {
    const cls = r.pct >= 100 ? 'good' : r.pct >= 60 ? 'mid' : 'low';
    return `<tr class="${r.week === s.plan_week ? 'cur' : ''}"><td class="ro n">${r.week}</td><td class="ro">${short(r.start)} – ${cyc && !r.closed ? 'now' : short(r.end)}</td>${cyc ? `<td class="ro n">${r.length}</td>` : ''}
      <td class="ro">${esc(r.block || '–')}</td><td class="ro n">${r.sessions_done}/${r.sessions_planned}${r.extra_done ? ` +${r.extra_done}` : ''}</td>
      <td class="ro n"><b>${r.sets_done}</b></td><td class="ro n">${r.sets_planned}</td>
      <td class="ro"><span class="pct ${r.week === s.plan_week && r.pct < 100 ? '' : cls}">${r.pct ?? '–'}%</span></td></tr>`;
  }).join('');
  return true;
}

/* ---------- Plan editor: groups + blocks ---------- */

function itemRow(it = {}) {
  return `<tr>
    <td><input name="exercise" list="exlist" value="${esc(it.exercise || '')}" placeholder="Exercise"></td>
    <td><input name="sets" type="number" min="1" value="${it.sets || 3}"></td>
    <td><input name="rep_lo" type="number" min="1" value="${it.rep_lo || 8}"></td>
    <td><input name="rep_hi" type="number" min="1" value="${it.rep_hi || 12}"></td>
    <td><select name="unit">${['reps', 'sec', 'min', 'km'].map(u => `<option ${u === (it.unit || 'reps') ? 'selected' : ''}>${u}</option>`).join('')}</select></td>
    <td><input name="rest" type="number" min="0" step="15" value="${it.rest ?? 90}"></td>
    <td><button class="x rmItem" title="Remove">✕</button></td></tr>`;
}

function groupCard(g = {}) {
  return `<div class="gcard">
    <div class="ghead">
      <label class="grow">Workout <input name="gname" value="${esc(g.name || '')}" placeholder="Push A"></label>
      <label class="wdfield">Day <select name="weekday"><option value="">Any</option>${WD.map((d, i) => `<option value="${i}" ${g.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <label class="restfield">Rest days after <select name="rest_after">${[0, 1, 2, 3].map(n => `<option ${(g.rest_after || 0) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="chk"><input type="checkbox" name="optional" ${g.optional ? 'checked' : ''}> Optional</label>
      <button class="x rmGroup" title="Remove workout">✕</button>
    </div>
    <div class="sheet"><table class="items"><thead><tr><th>Exercise</th><th>Sets</th><th>Reps from</th><th>to</th><th>Unit</th><th>Rest s</th><th></th></tr></thead>
      <tbody>${(g.items || [{}]).map(itemRow).join('')}</tbody></table></div>
    <button class="addItem">+ Exercise</button>
  </div>`;
}

function blockRow(b = {}) {
  return `<tr>
    <td><input name="name" value="${esc(b.name || '')}" placeholder="Foundation"></td>
    <td><input name="from_week" type="number" min="1" value="${b.from_week || 1}"></td>
    <td><input name="to_week" type="number" min="1" value="${b.to_week ?? ''}" placeholder="∞"></td>
    <td><input name="max_sets" type="number" min="1" value="${b.max_sets ?? ''}" placeholder="all"></td>
    <td><input name="rir" value="${esc(b.rir || '')}" placeholder="2–3"></td>
    <td><input name="notes" value="${esc(b.notes || '')}"></td>
    <td><button class="x rmBlock" title="Remove">✕</button></td></tr>`;
}

function groupsEditorHTML(p) {
  return `<h3>Schedule</h3>
    <select name="schedule">
      <option value="rotation" ${p.schedule === 'rotation' ? 'selected' : ''}>Rotation: workouts in order (Day 1, Day 2, rest, Day 3…), any weekday</option>
      <option value="weekdays" ${p.schedule !== 'rotation' ? 'selected' : ''}>Fixed weekdays: each workout on its own day of the week</option>
    </select>
    <div class="restfield"><h3>Goal</h3>
    <select name="goal">${[['', 'No goal: use the rest days below'], ...[1, 2, 3, 4, 5, 6, 7].map(n => [`${n}/week`, `${n} cycle${n > 1 ? 's' : ''} per week`]), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [`${n}/month`, `${n} cycle${n > 1 ? 's' : ''} per month`])]
      .map(([v, t]) => `<option value="${v}" ${(p.goal || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <div class="hint">With a goal, the rest days are spread evenly by themselves. A session late moves everything after it. Dates can be moved in the phone app's calendar.</div></div>
    <h3>Count progress in</h3>
    <select name="weeks">
      <option value="cycles" ${p.weeks === 'cycles' ? 'selected' : ''}>Cycles: a cycle ends when every workout is done once, however many days it takes</option>
      <option value="calendar" ${p.weeks !== 'cycles' ? 'selected' : ''}>Calendar weeks: Monday to Sunday</option>
    </select>
    <div class="hint">With cycles, block ranges below count cycles instead of weeks, so a missed day never pushes you into the next stage.</div>
    <h3>Workouts</h3>
    <div class="hint wdfield">A workout is a group of exercises done together, e.g. Push A on Monday. Mark extras optional so they don't count against the week.</div>
    <div class="hint restfield">Workouts run in this order and repeat. After each one, the app suggests its rest days, then the next workout, whatever day it is. Optional workouts are extras outside the rotation.</div>
    <div id="groups">${(p.days || []).map(groupCard).join('')}</div>
    <button id="addGroup">+ Workout</button>
    <h3>Blocks</h3>
    <div class="hint">Stages by week (or cycle). "Max sets" caps every exercise's working sets (e.g. weeks 1–2 at 2 sets); empty = as prescribed.</div>
    <div class="sheet"><table id="blocks"><thead><tr><th>Block</th><th>From</th><th>To</th><th>Max sets</th><th>RIR</th><th>Notes</th><th></th></tr></thead>
      <tbody>${(p.blocks || []).map(blockRow).join('')}</tbody></table></div>
    <button id="addBlock">+ Block</button>`;
}

function collectGroups() {
  return $$('#groups .gcard').map(c => ({
    name: $('[name=gname]', c).value, weekday: $('[name=weekday]', c).value, rest_after: $('[name=rest_after]', c).value, optional: $('[name=optional]', c).checked,
    items: $$('tbody tr', c).map(tr => Object.fromEntries(['exercise', 'sets', 'rep_lo', 'rep_hi', 'unit', 'rest'].map(n => [n, $(`[name=${n}]`, tr).value])))
      .filter(it => it.exercise.trim())
  })).filter(g => g.name.trim() || g.items.length);
}

function collectBlocks() {
  return $$('#blocks tbody tr').map(tr => Object.fromEntries(['name', 'from_week', 'to_week', 'max_sets', 'rir', 'notes'].map(n => [n, $(`[name=${n}]`, tr).value])))
    .filter(b => b.name.trim() || b.from_week);
}

/* ---------- wiring ---------- */

document.addEventListener('DOMContentLoaded', () => {
  const card = $('#workout');

  card.addEventListener('input', ev => {
    const n = ev.target.name;
    if (['dist', 'time'].includes(n)) updateRunCalc();
    else if (n === 'sp_fill') { fillSplits(ev.target.value); splitCalc(true); }
    else if (n === 'sp_spd') splitCalc(true);
  });
  card.addEventListener('submit', ev => {
    if (ev.target.dataset.form !== 'addex') return;
    ev.preventDefault();
    const f = ev.target, x = sessGet(), m = String(f.rng.value).match(/^\s*(\d+)\s*(?:[-–to]+\s*(\d+))?\s*$/);
    if (!m) return toast('Reps: e.g. 10 or 8-12');
    const name = f.exercise.value.trim(); if (!name) return;
    x.custom = [...(x.custom || []), { exercise: name, sets: +f.sets.value || 3, rep_lo: +m[1], rep_hi: +(m[2] || m[1]), unit: f.unit.value, rest: +f.rest.value || 0 }];
    x.idx = sessItems(x).length - 1; sessSet(x); addOpen = false; renderWorkout();
  });

  card.addEventListener('click', async ev => {
    unlockAudio();
    const btn = ev.target.closest('[data-act]'); if (!btn || btn.disabled) return;
    const act = btn.dataset.act, x = sessGet();
    const items = x ? sessItems(x) : [], it = x ? items[x.idx] : null;
    const go = () => { sessSet(x); window.scrollTo(0, 0); renderAll(); };
    try {
      switch (act) {
        case 'start': askNotify(); return startSession(btn.dataset.group);
        case 'custom': {
          const name = prompt('Name this workout', 'Custom');
          if (name !== null) startSession(null, name.trim() || 'Custom');
          return;
        }
        case 'reopen': case 'summary': {
          if (!x) {   // finished elsewhere: rebuild the session from the server's record
            const nm = btn.dataset.name, g = activePlan()?.days?.find(d => lc(d.name) === lc(nm));
            startSession(g ? g.name : null, nm);
            const y = sessGet(); y.view = act === 'reopen' ? 'plan' : 'summary';
            y.started = sessRecord(nm)?.started || null;   // no clock for a workout timed elsewhere
            sessSet(y);
            if (act === 'summary') wakeLock(false);
            return renderAll();
          }
          x.done = false; x.view = act === 'reopen' ? 'plan' : 'summary';
          if (act === 'reopen') wakeLock(true);
          return go();
        }
      }
      if (!x) return;
      switch (act) {
        case 'exit': await finishRest(); sessSet(null); addOpen = false; editI = null; startRest(0); return renderAll();
        case 'jump': x.idx = +btn.dataset.i; x.view = 'ex'; editI = null; extraFor = null; addOpen = false; return go();
        case 'prev': x.idx = Math.max(0, x.idx - 1); editI = null; extraFor = null; return go();
        case 'next': finishRest(); x.idx = Math.min(items.length - 1, x.idx + 1); editI = null; extraFor = null; startRest(0); return go();
        case 'finish': x.view = 'summary'; editI = null; return go();
        case 'back': x.view = 'plan'; return go();
        case 'toplan': x.view = 'plan'; editI = null; extraFor = null; addOpen = false; scrollToCur = true; sessSet(x); return renderAll();
        case 'openset':
          x.idx = +btn.dataset.i; x.view = 'ex'; editI = null; addOpen = false;
          extraFor = btn.dataset.extra ? lc(items[x.idx].exercise) : null;
          return go();
        case 'editset': x.idx = +btn.dataset.i; x.view = 'ex'; editI = +btn.dataset.j; editFrom = 'plan'; return go();
        case 'done': {
          const rec = sessRecord(x.name), mins = $('[name=minutes]', card)?.value, note = $('[name=snote]', card)?.value;
          await api('POST', '/api/sessions', { day: x.day, name: x.name, minutes: mins || '', note: note ?? rec?.note ?? '',
            started: x.started || rec?.started || null, finished: new Date().toISOString() });
          await finishRest(); x.done = true; x.view = 'ex'; startRest(0); sessSet(x); await load();
          toast(`Workout saved: ${sessionTotals(x)}${mins ? ` · ${mins} min` : ''}`); return go();
        }
        case 'addex': addOpen = !addOpen; return renderWorkout();
        case 'rmex': x.custom = (x.custom || []).filter(c => lc(c.exercise) !== lc(it.exercise)); return go();
        case 'note': {
          const k = lc(it.exercise), e = todayEntry(it.exercise)?.parts?.[0] ?? todayEntry(it.exercise), last = lastEntry(it.exercise);
          const cur = e?.note || x.notes?.[k] || '';
          const v = prompt(`Note for ${it.exercise}` + (last?.note && !cur ? `\nLast time: ${last.note}` : ''), cur || last?.note || '');
          if (v === null) return;
          const note = v.trim().slice(0, 500);
          if (e) {
            try {
              await api('PUT', '/api/entries/' + e.id, { day: e.day, exercise: e.exercise, session: e.session, note,
                reps: e.reps.join(','), weights: (e.weights || []).map(w => w ?? '-').join(','),
                rir: (e.rir || []).some(r => r != null) ? e.rir.map(r => r ?? '-').join(',') : '' });
              await load();
            } catch (err) { return toast('Note not saved: ' + err.message); }
          } else { x.notes = { ...(x.notes || {}), [k]: note }; }   // saved with the first set
          return go();
        }
        case 'extra': extraFor = lc(it.exercise); return renderWorkout();
        case 'edit': editI = +btn.dataset.i; editFrom = null; return renderWorkout();
        case 'canceledit':
          editI = null;
          if (editFrom === 'plan') { editFrom = null; x.view = 'plan'; scrollToCur = true; sessSet(x); }
          return renderWorkout();
        case 'rest30': { const p = pendGet(); if (p) { p.end += 30000; pendSet(p); } }
          restEnd += 30000; restTotal = Math.max(restTotal, restLeft()); return;
        case 'timer': finishRest(); startRest(+btn.dataset.s); return renderWorkout();
        case 'skiprest': finishRest(); startRest(0); return renderWorkout();
        case 'step': {
          const inp = $(`[name=${btn.dataset.f}]`, card), d = +btn.dataset.d;
          if (btn.dataset.f === 'time') inp.value = mmss2(Math.max(0, (parseTime(inp.value) ?? 0) + d));
          else inp.value = Math.round(Math.max(0, (parseFloat(inp.value) || 0) + d) * 100) / 100;
          return updateRunCalc();
        }
        case 'spstep': {   // another split length: the values move to the splits that cover the same distance
          const box = $('#spRows', card), old = +box.dataset.step, step = +btn.dataset.v, d = parseFloat($('[name=dist]', card).value) || 0;
          const cur = splitCols(box), n = Math.min(MAX_SPLIT_ROWS, Math.ceil(d / step - 1e-6));
          const vals = Object.fromEntries(Object.entries(cur).map(([k, col]) => [k, Array.from({ length: n }, (_, j) => col[Math.floor((j + 0.5) * step / old)] ?? '')]));
          box.dataset.step = step;
          $$('.spstep button', card).forEach(b => b.classList.toggle('on', b === btn));
          return syncSplits(vals);
        }
        case 'sptime': $('[name=time]', card).value = mmss2(+btn.dataset.s); return updateRunCalc();
        case 'rir': {
          const box = btn.closest('.rirs'), v = btn.dataset.v;
          const on = box.dataset.rir === v ? '' : v;           // tap again to clear
          box.dataset.rir = on;
          $$('.rir', box).forEach(b => b.classList.toggle('on', b.dataset.v === on));
          return;
        }
        case 'log': {
          const v = screenValues(card);
          if (!v.reps || !(+v.reps > 0)) return toast($('[name=time]', card) ? 'Enter your time, e.g. 12:00' : 'Enter the reps you did');
          btn.disabled = true;
          const wasExtra = extraFor === lc(it.exercise);
          await finishRest();                            // a rest still running ends when the next set is logged
          const sets = [...savedSets(it), v];
          await saveSets(it, sets, x.name);
          if (it.rest > 0) pendSet({ day: today(), ex: it.exercise, i: sets.length - 1, at: Date.now(), end: Date.now() + it.rest * 1000 });
          extraFor = null;
          await load();
          const y = sessGet();
          if (!wasExtra && isDone(it)) {                // exercise finished: back to the plan, next one highlighted
            const nx = nextUnfinished(y, y.idx);
            if (nx >= 0) y.idx = nx; else toast('Every exercise done: tap Finish');
            y.view = 'plan'; scrollToCur = true; sessSet(y);
          } else if (wasExtra) { y.view = 'plan'; scrollToCur = true; sessSet(y); }
          startRest(it.rest);
          window.scrollTo(0, 0);
          return renderWorkout();
        }
        case 'saveedit': case 'delset': {
          const sets = savedSets(it);
          if (act === 'delset') sets.splice(editI, 1);
          else {
            const v = screenValues(card);
            if (!(+v.reps > 0)) return toast('Enter the reps');
            sets[editI] = { ...sets[editI], ...v };
          }
          editI = null;
          if (editFrom === 'plan') { editFrom = null; x.view = 'plan'; scrollToCur = true; sessSet(x); }
          await saveSets(it, sets, x.name);
          await load();
          return toast(act === 'delset' ? 'Set deleted' : 'Set updated');
        }
      }
    } catch (err) { toast(err.message); renderWorkout(); }
  });

  // tab bar: show the AI links only on the Plan tab on phones
  const syncTabClass = () => document.body.dataset.tab = tab;
  $$('nav button').forEach(b => b.addEventListener('click', syncTabClass));
  syncTabClass();

  $('#rest').onclick = () => { finishRest(); startRest(0); renderWorkout(); };

  $('#planEditor').addEventListener('change', ev => {
    if (ev.target.name === 'schedule') $('#planEditor').dataset.schedule = ev.target.value;
  });
  $('#planEditor').addEventListener('click', ev => {
    const t = ev.target;
    if (t.id === 'addGroup') $('#groups').insertAdjacentHTML('beforeend', groupCard({ items: [{}] }));
    else if (t.matches('.addItem')) $('tbody', t.closest('.gcard')).insertAdjacentHTML('beforeend', itemRow());
    else if (t.matches('.rmItem')) t.closest('tr').remove();
    else if (t.matches('.rmGroup')) { if (confirm('Remove this workout?')) t.closest('.gcard').remove(); }
    else if (t.id === 'addBlock') {
      const last = $$('#blocks tbody tr').at(-1), to = last && +$('[name=to_week]', last).value;
      $('#blocks tbody').insertAdjacentHTML('beforeend', blockRow({ from_week: to ? to + 1 : 1 }));
    } else if (t.matches('.rmBlock')) t.closest('tr').remove();
  });
});
