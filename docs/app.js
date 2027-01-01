'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dow = s => DOW[parseISO(s).getDay()];
const short = s => parseISO(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const repsText = r => r.length && r.every(x => x === r[0]) ? String(r[0]) : r.join(',');
// per-set optional values (kg, RIR): "" when none, one value when all sets match, else a list
const perSetText = a => !a || !a.length ? '' : a.every(x => x === a[0]) ? (a[0] ?? '') + '' : a.map(x => x ?? '-').join(',');
const mmss2 = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const isRun = e => e.dist?.some(d => d != null);
const CARDIO = ['dist', 'spd_lo', 'spd_hi', 'incline', 'hr_avg', 'hr_max'];
// run i of an entry: "2 km · 12:00 · 6:00/km · 10.0 km/h (8–12) · 1% incline · HR 150/163"
function runText(e, i) {
  const at = k => e[k]?.[i] ?? null, d = at('dist'), sec = e.reps[i], lo = at('spd_lo'), hi = at('spd_hi');
  const hr = at('hr_avg') && at('hr_max') ? `HR ${at('hr_avg')} avg / ${at('hr_max')} peak`
    : at('hr_avg') ? `HR ${at('hr_avg')} avg` : at('hr_max') ? `HR ${at('hr_max')} peak` : null;
  return [d != null ? `${d} km` : null, mmss2(sec), d ? `${mmss2(sec / d)}/km` : null,
    d ? `${(d / sec * 3600).toFixed(1)} km/h${lo != null || hi != null ? ` (${lo ?? '?'}–${hi ?? '?'})` : ''}` : null,
    at('incline') != null ? `${at('incline')}% incline` : null, at('climb') ? `${at('climb')} m climb` : null, hr, at('splits') ? splitsText(at('splits')) : null]
    .filter(Boolean).join(' · ');
}
// "8, 8.5, 9" with repeats folded ("8 ×3, 9"); "?" where a split has no value
function seriesText(a) {
  const out = [];
  for (const v of a) { if (out.length && out.at(-1)[0] === v) out.at(-1)[1]++; else out.push([v, 1]); }
  return out.map(([v, n]) => (v ?? '?') + (n > 1 ? ` ×${n}` : '')).join(', ');
}
// a run's splits ({step, spd, hr_avg, hr_max}, one value per split): "1 km splits 8, 8.5, 9 km/h, HR 140, 150, 158, peak 150, 160, 170"
function splitsText(sp) {
  if (sp.ends) return sp.ends.map((end,i)=>[end+' km',sp.spd?.[i] && sp.spd[i]+' km/h',sp.elapsed?.[i] && mmss2(Math.round(sp.elapsed[i])),sp.hr_end?.[i] && sp.hr_end[i]+' bpm'].filter(Boolean).join(' · ')).join(', ');
  return `${sp.step} km splits ` + [sp.sec && sp.sec.map(x => x == null ? '?' : mmss2(x)).join(', '), sp.spd && seriesText(sp.spd) + ' km/h', sp.hr_avg && 'HR ' + seriesText(sp.hr_avg),
    sp.hr_max && 'peak ' + seriesText(sp.hr_max)].filter(Boolean).join(', ');
}
// a bar per split, as tall as its speed (the slowest split sits at a third of the height)
function splitBars(sp) {
  const v = (sp?.spd || []).filter(x => x != null);
  if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v);
  return `<span class="spbars" aria-hidden="true">${sp.spd.map(x => `<i style="height:${x == null ? 0 : Math.round(34 + 66 * (hi > lo ? (x - lo) / (hi - lo) : 1))}%"></i>`).join('')}</span>`;
}
const repsCell = e => isRun(e) ? e.reps.map(mmss2).join(',') : repsText(e.reps);
const kgSets = e => isRun(e) ? e.reps.map((_, i) => runText(e, i)).join('; ')
  : e.weights?.some(w => w != null)
  ? e.reps.map((r, i) => e.weights[i] == null ? `${r}` : `${e.weights[i]}×${r}`).join(', ') + (e.hand ? ' per hand' : '')
  : e.reps.join(', ');
// resize a per-set list to n sets: trim, or repeat the last value
const fitSets = (txt, n) => {
  const t = String(txt ?? '').trim();
  if (!t || !/[,/;]/.test(t)) return t;
  const l = t.split(/[,/;]/);
  return (l.length >= n ? l.slice(0, n) : l.concat(Array(n - l.length).fill(l.at(-1)))).join(',');
};
const fmtWeeks = p => p.to_week == null ? `${p.from_week}+` : p.from_week === p.to_week ? `${p.from_week}` : `${p.from_week}–${p.to_week}`;

let S = { entries: [], plans: [], sessions: [], foods: [], food_log: [], summary: null };
let tab = localGet('tab') || 'today';
let editPlanId = null, newByDefault = false;   // newByDefault: an empty new plan is shown only because there was none yet
const charts = {};

// one namespace per copy of the app: pages of the same github.io account share localStorage
const LOCAL = 'workout-ui:' + location.pathname.replace(/[^/]*$/, '') + ':';
function localGet(k) { try { return localStorage.getItem(LOCAL + k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(LOCAL + k, v); } catch { } }

async function api(method, path, body) {
  return Store.request(method, path, body);   // answered on this device; GitHub follows in the background
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2200);
}

let loadSeq = 0;
async function load() {
  const my = ++loadSeq;   // a slower, older response must not overwrite a newer one
  const st = await api('GET', '/api/state?today=' + iso(new Date()));
  if (my !== loadSeq) return;
  S = st;
  render();
}

const activePlan = () => S.plans.find(p => p.active);
const exercises = () => {
  const seen = new Map();
  for (const e of S.entries) if (!seen.has(e.exercise.toLowerCase())) seen.set(e.exercise.toLowerCase(), e.exercise);
  for (const p of S.plans) for (const ph of p.phases) if (!seen.has(ph.exercise.toLowerCase())) seen.set(ph.exercise.toLowerCase(), ph.exercise);
  return [...seen.values()];
};

function render() {
  $('#exlist').innerHTML = exercises().map(x => `<option value="${esc(x)}">`).join('');
  renderWorkout();
  renderBody();
  renderFood();
  renderToday();
  renderEntries();
  renderDiary();
  renderPlan();
  if (tab === 'graph') renderGraphs();
  if (tab === 'scans') renderScans();
}

function showTab(t) {
  tab = t; localSet('tab', t);
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('main > section').forEach(s => s.hidden = s.id !== 'tab-' + t);
  if (t === 'graph') renderGraphs();
  if (t === 'scans') renderScans();
  document.body.dataset.tab = t;
  if (typeof syncRoute === 'function') syncRoute();
}

/* ---------- Today ---------- */

function renderToday() {
  const f = $('#quick');
  if (!f.day.value) f.day.value = iso(new Date());
  const s = S.summary, plan = activePlan();
  const ws = monday(new Date()), todayIso = iso(new Date());
  const days = [...Array(7)].map((_, i) => iso(addDays(ws, i)));

  // one-click buttons for the planned session
  $('#planned').innerHTML = s.current.map(r =>
    `<button data-ex="${esc(r.exercise)}" data-sets="${r.sets}" data-reps="${r.reps}">+ ${esc(r.exercise)} ${r.sets}×${r.reps}</button>`).join('');
  if (!f.exercise.value && s.current[0]) {
    f.exercise.value = s.current[0].exercise; f.sets.value = s.current[0].sets; f.reps.value = s.current[0].reps;
  }
  renderLastTime();

  const cyc = s.period === 'cycle' && s.group_weeks?.length ? s.group_weeks.at(-1) : null;
  $('#weekTitle').innerHTML = cyc
    ? `This cycle <span class="muted small">· ${esc(plan.name)}, cycle ${s.plan_week} · since ${short(cyc.start)} (day ${cyc.length})</span>`
    : plan && s.plan_week >= 1
    ? `This week <span class="muted small">· ${esc(plan.name)}, week ${s.plan_week} · ${short(days[0])} – ${short(days[6])}</span>`
    : `This week <span class="muted small">· ${short(days[0])} – ${short(days[6])}</span>`;

  const byEx = new Map();
  for (const e of S.entries) if (e.day >= days[0] && e.day <= days[6]) {
    const k = e.exercise.toLowerCase();
    if (!byEx.has(k)) byEx.set(k, { name: e.exercise, per: Object.fromEntries(days.map(d => [d, 0])) });
    byEx.get(k).per[e.day] += e.total;
  }
  const dayStrip = per => `<div class="days">${days.map(d =>
    `<div class="${per[d] ? 'hit' : ''} ${d === todayIso ? 'today' : ''}"><b>${dow(d)}</b>${per[d] || '·'}</div>`).join('')}</div>`;

  let html = renderGroupWeek();
  $('#quickTitle').textContent = 'Quick log';
  for (const r of s.current) {
    const k = r.exercise.toLowerCase(), per = byEx.get(k)?.per || Object.fromEntries(days.map(d => [d, 0]));
    byEx.delete(k);
    const pct = Math.min(100, r.target ? 100 * r.done / r.target : 0);
    html += `<div class="ex">
      <div class="name">${esc(r.exercise)}<div class="sub">${r.days}×/wk · ${r.sets}×${r.reps} = ${r.per_session}/session</div></div>
      <div class="bar ${r.done >= r.target ? 'done' : ''}"><div style="width:${pct}%"></div></div>
      <div class="fig"><b>${r.done}</b> / ${r.target} · ${r.sessions}/${r.days} sessions</div>
      ${dayStrip(per)}</div>`;
  }
  const inGroups = new Set((plan?.days || []).flatMap(g => g.items.map(i => i.exercise.toLowerCase())));
  for (const [k, { name, per }] of byEx) {
    if (inGroups.has(k)) continue;
    const tot = Object.values(per).reduce((a, b) => a + b, 0);
    html += `<div class="ex"><div class="name">${esc(name)}<div class="sub">not in plan</div></div><div></div>
      <div class="fig"><b>${tot}</b> this week</div>${dayStrip(per)}</div>`;
  }
  $('#weekBody').innerHTML = html || `<div class="empty">Nothing planned or logged this week yet. ${plan ? '' : 'Set up a plan in the <b>Plan</b> tab.'}</div>`;
}

function renderLastTime() {
  const f = $('#quick'), k = f.exercise.value.trim().toLowerCase();
  const last = k && S.entries.find(e => e.exercise.toLowerCase() === k);
  if (!last) { $('#lastTime').innerHTML = ''; return; }
  const rir = last.rir?.some(x => x != null) ? ` · RIR ${perSetText(last.rir)}` : '';
  $('#lastTime').innerHTML = `Last time (${dow(last.day)} ${short(last.day)}): <b>${esc(kgSets(last))}</b>${rir}
    <button type="button" id="useLast" class="link">use these</button>`;
  $('#useLast').onclick = () => {
    f.sets.value = last.sets; f.reps.value = repsText(last.reps);
    f.weights.value = perSetText(last.weights); f.rir.value = '';
    f.rir.focus();
  };
}

async function addEntry(body) {
  const e = await api('POST', '/api/entries', body);
  await load();
  toast(`Logged ${e.exercise}: ${kgSets(e)}`);
}

/* ---------- Entries (spreadsheet) ---------- */

const splitsCell = e => (e.splits || []).map(sp => sp ? splitsText(sp) : '–').join('; ');
function entryRow(e, prevDay) {
  return `<tr data-id="${e.id}" class="${prevDay && prevDay !== e.day ? 'daybreak' : ''}">
    <td><input type="date" name="day" value="${e.day}"></td>
    <td class="ro" title="${esc(e.session || '')}">${dow(e.day)}${e.session ? ' <span class="sess">' + esc(e.session.split(/\s+/).slice(0, 2).join(' ')) + '</span>' : ''}</td>
    <td><input name="exercise" list="exlist" value="${esc(e.exercise)}"></td>
    <td><input name="sets" type="number" min="1" max="100" value="${e.sets}"></td>
    <td><input name="reps" value="${repsCell(e)}" title="${isRun(e) ? 'time per run, m:ss' : ''}"></td>
    <td><input name="weights" value="${perSetText(e.weights)}" inputmode="decimal"></td>
    <td><input name="rir" value="${perSetText(e.rir)}" inputmode="numeric"></td>
    <td><input name="dist" value="${perSetText(e.dist)}" inputmode="decimal"></td>
    <td class="ro splits" title="${esc(splitsCell(e))}">${esc(splitsCell(e))}</td>
    <td class="ro n total">${isRun(e) ? '' : e.total}</td>
    <td class="ro n vol">${e.volume || ''}</td>
    <td><input name="note" value="${esc(e.note)}"></td>
    <td><button class="x" title="Delete" aria-label="Delete">✕</button></td></tr>`;
}

function renderEntries() {
  const sel = $('#entFilter'), cur = sel.value;
  sel.innerHTML = '<option value="">All exercises</option>' + exercises().map(x => `<option>${esc(x)}</option>`).join('');
  sel.value = exercises().includes(cur) ? cur : '';
  const rows = S.entries.filter(e => !sel.value || e.exercise === sel.value);
  const last = S.entries[0];
  let html = `<tr class="newrow">
    <td><input type="date" name="day" value="${iso(new Date())}"></td><td class="ro muted">new</td>
    <td><input name="exercise" list="exlist" value="${esc(sel.value || last?.exercise || '')}" placeholder="Exercise"></td>
    <td><input name="sets" type="number" min="1" max="100" value="${last?.sets || 1}"></td>
    <td><input name="reps" placeholder="12 or 12,11,10" value=""></td>
    <td><input name="weights" placeholder="kg" value="${esc(perSetText(last?.weights))}" inputmode="decimal"></td>
    <td><input name="rir" placeholder="RIR" inputmode="numeric"></td>
    <td><input name="dist" placeholder="km" inputmode="decimal"></td><td></td>
    <td class="ro n muted">↵</td><td></td><td><input name="note" placeholder="Enter to add"></td><td></td></tr>`;
  let prev = null;
  for (const e of rows) { html += entryRow(e, prev); prev = e.day; }
  $('#entTable tbody').innerHTML = html;
  const tot = rows.reduce((a, e) => a + e.total, 0), sets = rows.reduce((a, e) => a + e.sets, 0);
  const vol = rows.reduce((a, e) => a + (e.volume || 0), 0);
  $('#entTable tfoot').innerHTML = `<tr><td colspan="3">${rows.length} entries · ${new Set(rows.map(e => e.day)).size} days</td><td class="n">${sets}</td><td colspan="5"></td><td class="n">${sel.value ? tot : ''}</td><td class="n">${vol ? Math.round(vol) : ''}</td><td colspan="2" class="muted">${sel.value ? '' : 'pick an exercise for rep totals'}</td></tr>`;
  $('#entCount').textContent = '';
  // phone: history as cards, one per day
  const byDay = new Map();
  for (const e of rows) { if (!byDay.has(e.day)) byDay.set(e.day, []); byDay.get(e.day).push(e); }
  $('#entCards').innerHTML = [...byDay].map(([d, es]) => {
    const sess = [...new Set(es.map(e => e.session).filter(Boolean))].join(' + ');
    const vol = es.reduce((a, e) => a + (e.volume || 0), 0);
    const recs = (S.sessions || []).filter(r => r.day === d), mins = recs.reduce((a, r) => a + (r.minutes || 0), 0);
    const notes = recs.filter(r => r.note).map(r => esc(r.note)).join(' · ');
    return `<div class="daycard"><div class="dhead"><span class="ddate"><b>${dow(d)}</b> ${short(d)}</span><span class="dsess">${esc(sess)}${mins ? `<span>${mins} min</span>` : ''}${vol ? `<span>${Math.round(vol).toLocaleString()} kg</span>` : ''}</span></div>
      ${notes ? `<div class="dnote muted small">${notes}</div>` : ''}
      ${[...es].reverse().map(e => `<div class="dline"><b>${esc(e.exercise)}</b>${e.instead_of ? `<span class="muted">instead of ${esc(e.instead_of)}</span>` : ''}<span class="muted">${esc(kgSets(e))}${e.rir?.some(x => x != null) ? ` · RIR ${perSetText(e.rir)}` : ''}${e.rest?.some(x => x != null) ? ` · rest ${e.rest.map(r => r == null ? '–' : mmss2(r)).join(', ')}` : ''}</span></div>`).join('')}${(S.skips || []).filter(k => k.day === d).map(k => `<div class="dline muted"><b>${esc(k.exercise)}</b><span>skipped ${k.skipped} of ${k.planned} sets${k.reason ? ' · ' + esc(k.reason) : ''}</span></div>`).join('')}</div>`;
  }).join('') || '<div class="empty">Nothing logged yet.</div>';
}

function rowBody(tr) {
  const v = n => $(`[name=${n}]`, tr).value;
  return { day: v('day'), exercise: v('exercise'), sets: v('sets'), reps: v('reps'), weights: v('weights'), rir: v('rir'), dist: v('dist'), note: v('note') };
}

async function onSheetChange(ev) {
  const tr = ev.target.closest('tr');
  if (!tr || tr.classList.contains('newrow')) return;
  const id = +tr.dataset.id, body = rowBody(tr);
  // changing sets on uniform reps (e.g. 3 × 20 → 4 × 20) keeps reps per set
  if (ev.target.name === 'sets' && body.reps.includes(':')) {
    const t = body.reps.trim();
    body.reps = /[,/+]/.test(t) ? fitSets(t, +body.sets) : Array(+body.sets).fill(t).join(',');
  } else if (ev.target.name === 'sets' && /^\d+$/.test(body.reps.trim())) body.reps = `${body.sets}x${body.reps.trim()}`;
  else if (ev.target.name === 'sets') {
    const list = body.reps.split(/[,/+]/).map(Number), n = +body.sets;
    body.reps = (list.length >= n ? list.slice(0, n) : list.concat(Array(n - list.length).fill(list.at(-1)))).join(',');
  }
  if (ev.target.name === 'sets') { for (const k of ['weights', 'rir', 'dist']) body[k] = fitSets(body[k], +body.sets); }
  try {
    const e = await api('PUT', '/api/entries/' + id, body);
    ev.target.classList.remove('err');
    Object.assign(S.entries.find(x => x.id === id), e);
    $('[name=sets]', tr).value = e.sets; $('[name=reps]', tr).value = repsCell(e);
    $('[name=exercise]', tr).value = e.exercise; $('.total', tr).textContent = isRun(e) ? '' : e.total;
    $('[name=dist]', tr).value = perSetText(e.dist);
    $('[name=weights]', tr).value = perSetText(e.weights); $('[name=rir]', tr).value = perSetText(e.rir);
    $('.vol', tr).textContent = e.volume || ''; $('.splits', tr).textContent = $('.splits', tr).title = splitsCell(e);
    $('td:nth-child(2)', tr).textContent = dow(e.day);
    refreshQuiet();
  } catch (err) { ev.target.classList.add('err'); toast(err.message); }
}

async function refreshQuiet() {
  S = await api('GET', '/api/state?today=' + iso(new Date()));
  renderWorkout(); renderToday(); renderPlan(); $('#exlist').innerHTML = exercises().map(x => `<option value="${esc(x)}">`).join('');
}

function exportCSV() {
  const q = s => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const ps = a => (a || []).map(x => x ?? '').join(';');
  const lines = ['date,exercise,sets,reps_or_seconds_per_set,kg_per_set,rir_per_set,km_per_set,min_kmh_per_set,max_kmh_per_set,incline_pct_per_set,avg_hr_per_set,peak_hr_per_set,rest_s_per_set,splits_json_per_set,total_reps,volume_kg,note'].concat(
    [...S.entries].reverse().map(e => [e.day, q(e.exercise), e.sets, q(e.reps.join(';')), ps(e.weights), ps(e.rir), ...CARDIO.map(k => ps(e[k])), ps(e.rest), e.splits?.length ? q(JSON.stringify(e.splits)) : '', e.total, e.volume || '', q(e.note)].join(',')));
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' })), download: `workout-${iso(new Date())}.csv`
  });
  a.click(); URL.revokeObjectURL(a.href);
}

/* ---------- Graphs ---------- */

function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }

function targetForWeek(plan, weekStartIso, exLower) {
  if (!plan) return null;
  const o = plan.first_week || 1, w = Math.round((parseISO(weekStartIso) - monday(parseISO(plan.start))) / 6048e5) + o;
  if (w < o) return null;
  const ph = plan.phases.filter(p => p.exercise.toLowerCase() === exLower && p.from_week <= w && (p.to_week == null || w <= p.to_week));
  return ph.length ? ph.reduce((a, p) => a + p.days * p.sets * p.reps, 0) : null;
}

function renderGraphs() {
  if (!window.Chart) return setTimeout(renderGraphs, 100);
  renderOverview(); renderProgress(); renderBodyCharts();
  const exs = exercises(), sel = $('#gEx'), cur = sel.value || localGet('gEx');
  sel.innerHTML = exs.map(x => `<option>${esc(x)}</option>`).join('');
  if (!exs.length) return;
  sel.value = exs.includes(cur) ? cur : (S.summary.current[0]?.exercise || exs[0]);
  const k = sel.value.toLowerCase(), range = +$('#gRange').value;
  const mine = S.entries.filter(e => e.exercise.toLowerCase() === k);
  const today = new Date();
  const first = range ? addDays(today, -range + 1) : (mine.length ? parseISO(mine.at(-1).day) : today);
  const perDay = {};
  for (const e of mine) perDay[e.day] = (perDay[e.day] || 0) + e.total;

  const dayLabels = [], dayVals = [];
  for (let d = new Date(first); d <= today; d = addDays(d, 1)) { dayLabels.push(iso(d)); dayVals.push(perDay[iso(d)] || 0); }
  const plan = activePlan(), wkLabels = [], wkVals = [], wkTarget = [];
  for (let w = monday(first); w <= today; w = addDays(w, 7)) {
    let t = 0; for (let i = 0; i < 7; i++) t += perDay[iso(addDays(w, i))] || 0;
    wkLabels.push(iso(w)); wkVals.push(t); wkTarget.push(targetForWeek(plan, iso(w), k));
  }
  Chart.defaults.color = css('--muted'); Chart.defaults.borderColor = css('--line2');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const accent = css('--chart') || css('--accent'), good = css('--good');
  const opts = (tt) => ({
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: tt, labels: { boxWidth: 12 } }, tooltip: { callbacks: { title: i => i[0].label } } },
    scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14, callback(v) { return short(this.getLabelForValue(v)); } } }, y: { beginAtZero: true } }
  });
  charts.week?.destroy(); charts.day?.destroy(); charts.weight?.destroy();
  // weight: heaviest set and volume per session, only for days with weights recorded
  const wDays = {};
  for (const e of mine) if (e.top != null && parseISO(e.day) >= first) {
    const d = wDays[e.day] ||= { top: 0, vol: 0 };
    d.top = Math.max(d.top, e.top); d.vol += e.volume || 0;
  }
  const wl = Object.keys(wDays).sort();
  $('#wCard').hidden = !wl.length;
  if (wl.length) charts.weight = new Chart($('#cWeight'), {
    data: {
      labels: wl, datasets: [
        { type: 'line', label: `Heaviest set (${wu('ex')})`, data: wl.map(d => conv('ex', wDays[d].top)), borderColor: accent, backgroundColor: accent, yAxisID: 'y', tension: .2, pointRadius: 3, order: 1 },
        { type: 'bar', label: `Volume (${wu('ex')} × reps)`, data: wl.map(d => Math.round(conv('ex', wDays[d].vol))), backgroundColor: css('--chart-soft') || css('--line'), borderRadius: 3, maxBarThickness: 22, yAxisID: 'y2', order: 2 }]
    }, options: (() => { const o = opts(true); o.scales.y = { beginAtZero: false, title: { display: true, text: wu('ex') } }; o.scales.y2 = { position: 'right', beginAtZero: true, grid: { display: false }, title: { display: true, text: 'volume' } }; return o; })()
  });
  charts.week = new Chart($('#cWeek'), {
    data: {
      labels: wkLabels, datasets: [
        { type: 'bar', label: 'Done', data: wkVals, backgroundColor: wkVals.map((v, i) => wkTarget[i] && v >= wkTarget[i] ? good : accent), borderRadius: 4, maxBarThickness: 40, order: 2 },
        { type: 'line', label: 'Plan target', data: wkTarget, borderColor: css('--warn'), borderDash: [5, 4], pointRadius: 0, stepped: 'middle', spanGaps: false, borderWidth: 2, order: 1 }]
    }, options: opts(true)
  });
  charts.day = new Chart($('#cDay'), {
    type: 'bar', data: { labels: dayLabels, datasets: [{ label: sel.value, data: dayVals, backgroundColor: accent, borderRadius: 3, maxBarThickness: 22 }] },
    options: opts(false)
  });
}

/* ---------- Plan ---------- */

function phaseRow(p = {}) {
  return `<tr>
    <td><input name="exercise" list="exlist" value="${esc(p.exercise || '')}" placeholder="Pushups"></td>
    <td><input name="from_week" type="number" min="1" value="${p.from_week || 1}"></td>
    <td><input name="to_week" type="number" min="1" value="${p.to_week ?? ''}" placeholder="∞"></td>
    <td><input name="days" type="number" min="1" max="7" value="${p.days || 3}"></td>
    <td><input name="sets" type="number" min="1" value="${p.sets || 3}"></td>
    <td><input name="reps" type="number" min="1" value="${p.reps || 20}"></td>
    <td class="ro n calc"></td><td class="ro n calcw"></td>
    <td><button class="x" title="Remove">✕</button></td></tr>`;
}

function renderPlan() {
  const pick = $('#planPick');
  if ((editPlanId !== 'new' || newByDefault) && !S.plans.some(p => p.id === editPlanId)) { editPlanId = (activePlan() || S.plans[0])?.id ?? 'new'; newByDefault = !S.plans.length; }
  pick.innerHTML = S.plans.map(p => `<option value="${p.id}">${esc(p.name)}${p.active ? ' (active)' : ''}</option>`).join('')
    + (editPlanId === 'new' ? '<option value="new">New plan…</option>' : '');
  pick.value = editPlanId;
  pick.hidden = !S.plans.length;

  const p = editPlanId === 'new'
    ? { name: '', start: iso(monday(new Date())), active: true, notes: '', phases: [], schedule: 'rotation', days: [{ name: 'Day 1', weekday: null, rest_after: 0, items: [{}] }], blocks: [] }
    : S.plans.find(x => x.id === editPlanId);
  $('#planEditor').innerHTML = `
    <div class="planhead">
      <label>Plan name <input name="name" value="${esc(p.name)}" placeholder="Pushup base"></label>
      <label>Start date <input type="date" name="start" value="${p.start}"></label>
      <label title="Number of the plan's first week or cycle: more than 1 when this plan carries on from an earlier one">First week/cycle no. <input name="first_week" type="number" min="1" max="1000" value="${p.first_week || 1}"></label>
      <label title="Last day this plan was followed (when a newer plan replaced it)">Ends <input type="date" name="ends" value="${p.ends || ''}"></label>
      <label class="chk"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Active</label>
    </div>
    ${groupsEditorHTML(p)}
    <details class="simple" ${p.phases.length ? 'open' : ''}><summary>Simple weekly rep targets (optional, e.g. 3×20 pushups 3 days a week)</summary>
    <div class="sheet"><table id="phases"><thead><tr><th>Exercise</th><th>From week</th><th>To week</th><th>Days/week</th><th>Sets</th><th>Reps/set</th><th class="n">Per session</th><th class="n">Per week</th><th></th></tr></thead>
      <tbody>${p.phases.map(phaseRow).join('')}</tbody></table></div>
    <div class="hint">Each row is a phase. Leave "To week" empty for "forever". Example: weeks 1–3 at 3×15, then weeks 4+ at 3×20. Add a row per exercise.</div>
    <button id="addPhase">+ Phase</button></details>
    <textarea name="notes" placeholder="Notes (shown to the AI too): goals, rest days, form cues…">${esc(p.notes)}</textarea>
    <div class="planfoot">
      <span class="spacer"></span>
      ${editPlanId !== 'new' ? '<button id="delPlan" class="danger">Delete plan</button>' : ''}
      <button id="savePlan" class="primary">${editPlanId === 'new' ? 'Create plan' : 'Save plan'}</button>
    </div>`;
  calcPhases();
  $('#planEditor').dataset.schedule = p.schedule || 'weekdays';

  const s = S.summary;
  if (renderGroupProgress()) return;
  $('#progTable thead').innerHTML = '<tr><th class="n">Week</th><th>Dates</th><th>Exercise</th><th class="n">Target</th><th class="n">Done</th><th>%</th><th class="n">Sessions</th></tr>';
  $('#progTable tbody').innerHTML = s.weeks.length ? [...s.weeks].reverse().map(r => {
    const cls = r.pct >= 100 ? 'good' : r.pct >= 60 ? 'mid' : 'low';
    return `<tr class="${r.week === s.plan_week ? 'cur' : ''}"><td class="ro n">${r.week}</td><td class="ro">${short(r.start)} – ${short(r.end)}</td>
      <td class="ro">${esc(r.exercise)} <span class="muted small">${r.days}×${r.sets}×${r.reps}</span></td>
      <td class="ro n">${r.target}</td><td class="ro n"><b>${r.done}</b></td>
      <td class="ro"><span class="pct ${r.week === s.plan_week && r.pct < 100 ? '' : cls}">${r.pct}%</span></td>
      <td class="ro n">${r.sessions}/${r.days}</td></tr>`;
  }).join('') : `<tr><td colspan="7" class="ro muted">${activePlan() ? 'The active plan starts in the future.' : 'No active plan.'}</td></tr>`;
}

function calcPhases() {
  for (const tr of $$('#phases tbody tr')) {
    const v = n => +$(`[name=${n}]`, tr).value || 0;
    $('.calc', tr).textContent = v('sets') * v('reps');
    $('.calcw', tr).textContent = v('days') * v('sets') * v('reps');
  }
}

async function savePlan() {
  const ed = $('#planEditor');
  const body = {
    name: $('.planhead [name=name]', ed).value, start: $('.planhead [name=start]', ed).value,
    first_week: $('.planhead [name=first_week]', ed).value, ends: $('.planhead [name=ends]', ed).value, active: $('.planhead [name=active]', ed).checked,
    notes: $('textarea[name=notes]', ed).value, schedule: $('[name=schedule]', ed)?.value || 'weekdays', weeks: $('[name=weeks]', ed)?.value || 'calendar', goal: $('[name=goal]', ed)?.value || '',
    phases: $$('#phases tbody tr').map(tr => Object.fromEntries(
      ['exercise', 'from_week', 'to_week', 'days', 'sets', 'reps'].map(n => [n, $(`[name=${n}]`, tr).value]))).filter(p => p.exercise.trim()),
    days: collectGroups(), blocks: collectBlocks()
  };
  try {
    const r = editPlanId === 'new' ? await api('POST', '/api/plans', body) : await api('PUT', '/api/plans/' + editPlanId, body);
    editPlanId = r.id;
    await load();
    toast('Plan saved');
  } catch (err) { toast(err.message); }
}

/* ---------- wiring ---------- */

document.addEventListener('DOMContentLoaded', () => {
  $$('nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

  $('#quick').onsubmit = async ev => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await addEntry({ day: f.day.value, exercise: f.exercise.value, sets: f.sets.value, reps: f.reps.value, weights: f.weights.value, rir: f.rir.value, note: f.note.value });
      f.note.value = ''; f.rir.value = '';
    } catch (err) { toast(err.message); }
  };
  $('#quick').exercise.addEventListener('input', renderLastTime);
  $('#planned').onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    addEntry({ day: $('#quick').day.value, exercise: b.dataset.ex, sets: b.dataset.sets, reps: b.dataset.reps }).catch(e => toast(e.message));
  };

  const tbl = $('#entTable');
  tbl.addEventListener('change', onSheetChange);
  tbl.addEventListener('keydown', async ev => {
    if (ev.key !== 'Enter') return;
    const tr = ev.target.closest('tr');
    if (tr?.classList.contains('newrow')) {
      try { await addEntry(rowBody(tr)); $('.newrow [name=reps]')?.focus(); } catch (err) { toast(err.message); }
    } else ev.target.blur();
  });
  tbl.addEventListener('click', async ev => {
    if (!ev.target.matches('.x')) return;
    const tr = ev.target.closest('tr'), e = S.entries.find(x => x.id === +tr.dataset.id);
    if (!confirm(`Delete ${e.exercise} ${e.total} on ${e.day}?`)) return;
    await api('DELETE', '/api/entries/' + e.id);
    await load();
  });
  $('#entFilter').onchange = renderEntries;
  $('#csv').onclick = exportCSV;

  $('#gEx').onchange = () => { localSet('gEx', $('#gEx').value); renderGraphs(); };
  $('#gRange').onchange = renderGraphs;

  $('#planPick').onchange = ev => { editPlanId = ev.target.value === 'new' ? 'new' : +ev.target.value; renderPlan(); };
  $('#newPlan').onclick = () => { editPlanId = 'new'; newByDefault = false; renderPlan(); };
  $('#planEditor').addEventListener('input', calcPhases);
  $('#planEditor').addEventListener('click', async ev => {
    const id = ev.target.id;
    if (id === 'addPhase') {
      const rows = $$('#phases tbody tr'), lastRow = rows.at(-1);
      const prev = lastRow ? Object.fromEntries(['exercise', 'from_week', 'to_week', 'days', 'sets', 'reps'].map(n => [n, $(`[name=${n}]`, lastRow).value])) : {};
      // next phase starts after the previous one; previous one gets an end if it had none
      if (lastRow && !prev.to_week) { $('[name=to_week]', lastRow).value = +prev.from_week + 2; prev.to_week = +prev.from_week + 2; }
      $('#phases tbody').insertAdjacentHTML('beforeend', phaseRow({ ...prev, from_week: prev.to_week ? +prev.to_week + 1 : 1, to_week: null, days: +prev.days || 3, sets: +prev.sets || 3, reps: +prev.reps || 20 }));
      calcPhases();
    } else if (ev.target.matches('#phases .x')) {
      ev.target.closest('tr').remove();
    } else if (id === 'savePlan') {
      savePlan();
    } else if (id === 'delPlan') {
      if (!confirm('Delete this plan? Entries are kept.')) return;
      await api('DELETE', '/api/plans/' + editPlanId); editPlanId = null; await load();
    }
  });

  $('#copyAI').onclick = async () => {
    try {
      await navigator.clipboard.writeText(Feed.markdown(S));
      toast('Copied: paste it into ChatGPT or Claude');
    } catch { toast("This browser didn't allow copying"); }
  };

  showTab(tab);
  load().catch(err => toast(err.message));
});
