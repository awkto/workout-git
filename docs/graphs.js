'use strict';
/* Graphs tab, top half: the week at a glance (actuals on past days, the plan projected onto future days),
   then body composition, sleep and water over time. Loaded after app.js, gym.js and food.js. */

let ovWeek = 0;   // offset from now: weeks, or cycles when the overview shows cycles
const ovMode = () => { const m = localGet('ovMode'); return m === 'week' || m === 'cycle' ? m : S.summary?.period === 'cycle' ? 'cycle' : 'week'; };

/* days of the cycle on screen. The current cycle runs on past today until the plan's projection has
   every remaining required workout in it (max 3 weeks ahead). */
function ovCycleDays() {
  const cs = S.summary?.cycles || [];
  if (!cs.length) return null;
  const i = Math.max(0, cs.length - 1 + Math.min(0, ovWeek)), c = cs[i], today = isoToday();
  let end = c.end, projected = false;
  if (!c.closed) {
    const plan = activePlan(), req = (plan?.days || []).filter(g => !g.optional).map(g => lc(g.name));
    const done = new Set(S.entries.filter(e => e.day >= c.start && e.day <= today && e.session).map(e => lc(e.session)));
    const left = new Set(req.filter(n => !done.has(n)));
    const until = iso(addDays(parseISO(today), 21)), proj = projectPlan(until);
    for (const d of Object.keys(proj).sort()) {
      if (!left.size) break;
      left.delete(lc(proj[d].name)); end = d; projected = d > today;
    }
  }
  const days = []; for (let d = c.start; d <= end; d = iso(addDays(parseISO(d), 1))) days.push(d);
  return { n: c.cycle, days, closed: c.closed, projected, last: i === cs.length - 1, first: i === 0 };
}

/* kg or lb, chosen per graph ('ov', 'body', 'ex'); data is always stored in kg */
const LB = 2.20462;
const wu = key => localGet('unit.' + key) === 'lb' ? 'lb' : 'kg';
const conv = (key, v) => v == null ? v : wu(key) === 'lb' ? Math.round(v * LB * 10) / 10 : v;
function syncUnitSwitches() {
  for (const el of $$('.unitsw')) {
    const u = wu(el.dataset.key);
    el.innerHTML = ['kg', 'lb'].map(x => `<button type="button" data-u="${x}" class="${x === u ? 'on' : ''}" aria-pressed="${x === u}">${x}</button>`).join('');
  }
}   // 0 = this week, -1 = last week, 1 = next week

const isoToday = () => iso(new Date());
const dayGap = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5);
const catOf = name => (String(name).match(/^[A-Za-z]+/) || [''])[0].toLowerCase();

/* the plan projected forward: { day: group } from today to `until`. Today counts only if nothing is done yet. */
function projectPlan(until) {
  const plan = activePlan(), out = {}, today = isoToday();
  if (!plan?.days?.length || until < today) return out;
  const doneToday = S.entries.some(e => e.day === today && e.session);
  if (plan.schedule === 'rotation') {
    const seq = plan.days.filter(g => !g.optional); if (!seq.length) return out;
    const idx = name => seq.findIndex(g => lc(g.name) === lc(name));
    const last = S.entries.find(e => e.day <= today && idx(e.session) >= 0);   // newest first
    let li = last ? idx(last.session) : -1, lastDay = last?.day ?? null;
    for (let d = today; d <= until; d = iso(addDays(parseISO(d), 1))) {
      if (d === today && doneToday) continue;
      const rest = li >= 0 ? seq[li].rest_after || 0 : 0;
      if (lastDay && d !== lastDay && dayGap(lastDay, d) - 1 < rest) continue;
      if (lastDay === d) continue;
      li = (li + 1) % seq.length; lastDay = d; out[d] = seq[li];
    }
  } else {
    for (let d = today; d <= until; d = iso(addDays(parseISO(d), 1))) {
      if (d === today && doneToday) continue;
      const g = plan.days.find(x => !x.optional && x.weekday === weekdayOf(d));
      if (g) out[d] = g;
    }
  }
  return out;
}

function ovFilters() {
  const groups = activePlan()?.days || [];
  const cats = [...new Set(groups.map(g => catOf(g.name)).filter(Boolean))].filter(c => groups.filter(g => catOf(g.name) === c).length > 1);
  return [['all', 'All workouts'], ...cats.map(c => ['cat:' + c, `${c[0].toUpperCase() + c.slice(1)} workouts`]),
    ...groups.map(g => ['g:' + g.name, g.name]), ['run', 'Runs (km)'], ['protein', 'Protein (g)'], ['food', 'Food (calories)']];
}
const matches = (f, name) => f === 'all' ? !!name : f.startsWith('cat:') ? catOf(name) === f.slice(4) : f.startsWith('g:') ? lc(name) === lc(f.slice(2)) : false;

function renderOverview() {
  const sel = $('#ovFilter'), msel = $('#ovMetric');
  const opts = ovFilters(), cur = sel.value || localGet('ovFilter') || 'all';
  sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  sel.value = opts.some(o => o[0] === cur) ? cur : 'all';
  const f = sel.value, workoutish = !['run', 'protein', 'food'].includes(f);
  msel.hidden = !workoutish;
  const metric = msel.value || 'sets';
  $('.unitsw[data-key=ov]').hidden = !(workoutish && metric === 'volume');
  syncUnitSwitches();

  const cyc = ovMode() === 'cycle' ? ovCycleDays() : null;
  $('#ovMode').innerHTML = ['week', 'cycle'].map(m => `<button type="button" data-m="${m}" class="${(cyc ? 'cycle' : 'week') === m ? 'on' : ''}" aria-pressed="${(cyc ? 'cycle' : 'week') === m}">${m === 'week' ? 'Week' : 'Cycle'}</button>`).join('');
  $('#ovMode').hidden = !(S.summary?.cycles || []).length;
  let days;
  if (cyc) {
    days = cyc.days;
    $('#ovTitle').textContent = cyc.last ? 'This cycle' : `Cycle ${cyc.n}`;
    $('#ovRange').textContent = `${cyc.last ? `cycle ${cyc.n} · ` : ''}${short(days[0])} – ${short(days.at(-1))} · ${days.length} days${cyc.projected ? ' (rest projected)' : cyc.closed ? '' : ' so far'}`;
    $('#ovPrev').disabled = cyc.first; $('#ovNext').disabled = cyc.last;
  } else {
    const ws = addDays(monday(new Date()), ovWeek * 7);
    days = [...Array(7)].map((_, i) => iso(addDays(ws, i)));
    $('#ovTitle').textContent = ovWeek === 0 ? 'This week' : ovWeek === -1 ? 'Last week' : ovWeek === 1 ? 'Next week' : `Week of ${short(days[0])}`;
    $('#ovRange').textContent = `${short(days[0])} – ${short(days[6])}`;
    $('#ovPrev').disabled = $('#ovNext').disabled = false;
  }
  $('#ovDays').style.setProperty('--ovn', Math.min(days.length, 11));
  const today = isoToday(), plan = projectPlan(days.at(-1)), block = S.summary?.block;

  const done = [], planned = [], cells = [];
  let unit = '';
  for (const d of days) {
    const es = S.entries.filter(e => e.day === d), pg = plan[d], future = d > today;
    let a = null, p = null, html = '';
    if (workoutish) {
      const mine = es.filter(e => matches(f, e.session || ''));
      const names = [...new Set(mine.map(e => e.session))];
      const mins = (S.sessions || []).filter(r => r.day === d && matches(f, r.name)).reduce((s, r) => s + (r.minutes || 0), 0);
      unit = metric === 'volume' ? wu('ov') : metric === 'minutes' ? 'min' : 'sets';
      if (mine.length) a = metric === 'volume' ? Math.round(conv('ov', mine.reduce((s, e) => s + (e.volume || 0), 0)))
        : metric === 'minutes' ? (mins || null) : mine.reduce((s, e) => s + e.sets, 0);
      const showPlan = pg && matches(f, pg.name);
      if (showPlan && metric === 'sets') p = pg.items.reduce((s, it) => s + itemSets(it, block), 0);
      html = names.map(n => {
        const x = mine.filter(e => e.session === n), r = (S.sessions || []).find(s => s.day === d && lc(s.name) === lc(n));
        return `<div class="ovw done">${ICON.check}<b>${esc(n)}</b><small>${x.reduce((s, e) => s + e.sets, 0)} sets${r?.minutes ? ` · ${r.minutes} min` : ''}</small></div>`;
      }).join('') + (showPlan ? `<div class="ovw plan"><b>${esc(pg.name)}</b><small>planned · ${pg.items.reduce((s, it) => s + itemSets(it, block), 0)} sets</small></div>` : '')
        || `<div class="ovw none">${future ? '' : d === today ? 'nothing yet' : 'rest'}</div>`;
    } else if (f === 'run') {
      unit = 'km';
      const runs = es.filter(e => e.km);
      if (runs.length) a = Math.round(runs.reduce((s, e) => s + e.km, 0) * 100) / 100;
      const pk = pg ? pg.items.filter(it => it.unit === 'km').reduce((s, it) => s + it.sets * it.rep_lo, 0) : 0;
      if (pk) p = pk;
      html = runs.map(e => `<div class="ovw done">${ICON.check}<b>${e.km} km</b><small>${esc(runText(e, 0))}</small></div>`).join('')
        + (pk ? `<div class="ovw plan"><b>${pk} km</b><small>planned · ${esc(pg.name)}</small></div>` : '') || `<div class="ovw none">${future ? '' : '–'}</div>`;
    } else {
      const t = dayTotals(d), k = f === 'protein' ? 'protein' : 'kcal';
      unit = f === 'protein' ? 'g' : 'kcal';
      if (t[k].known) a = Math.round(t[k].sum);
      html = t.rows.length ? `<div class="ovw food"><b>${nutText(t[k], unit)}${unit === 'kcal' && t[k].known ? ' kcal' : ''}</b><small>${t.rows.map(l => `${esc(l.name)}${l.servings !== 1 ? ' ×' + fmt1(l.servings) : ''}`).join(', ')}</small></div>`
        : `<div class="ovw none">${future ? '' : 'nothing logged'}</div>`;
    }
    done.push(a); planned.push(p);
    cells.push(`<div class="ovday ${d === today ? 'today' : ''} ${future ? 'future' : ''}"><div class="ovd"><b>${dow(d)}</b> ${parseISO(d).getDate()}</div>${html}</div>`);
  }
  $('#ovDays').innerHTML = cells.join('');

  chartDefaults();
  const accent = css('--chart') || css('--accent'), ds = [
    { type: 'bar', label: 'Done', data: done, backgroundColor: accent, borderRadius: 4, maxBarThickness: 36, skipNull: true, order: 2 },
  ];
  if (planned.some(v => v != null)) ds.push({ type: 'bar', label: 'Planned', data: planned, backgroundColor: 'transparent', borderColor: css('--muted'), borderWidth: 2, borderDash: [4, 3], borderRadius: 4, maxBarThickness: 36, skipNull: true, order: 3 });
  if (f === 'protein' && S.protein_target?.grams) ds.push({ type: 'line', label: `Target ${S.protein_target.grams} g`, data: days.map(() => S.protein_target.grams), borderColor: css('--warn'), borderDash: [5, 4], pointRadius: 0, borderWidth: 2, order: 1 });
  charts.ov?.destroy();
  charts.ov = new Chart($('#cOv'), {
    data: { labels: days, datasets: ds },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: ds.length > 1, labels: { boxWidth: 12 } },
        tooltip: { callbacks: { title: i => `${dow(i[0].label)} ${short(i[0].label)}`, label: c => `${c.dataset.label}: ${c.raw} ${unit}` } } },
      scales: { x: { grid: { display: false }, ticks: { callback(v) { return dow(this.getLabelForValue(v)); } } },
                y: { beginAtZero: true, title: { display: true, text: unit } } }
    }
  });
  $('#ovEmpty').hidden = done.some(v => v != null) || planned.some(v => v != null);
  $('#ovEmpty').textContent = f === 'food' ? 'No calories yet: add them to your foods (Food tab, Your foods).'
    : f === 'protein' ? 'No protein values yet: add them to your foods (Food tab, Your foods).' : `Nothing done or planned this ${cyc ? 'cycle' : 'week'}.`;
}

function chartDefaults() {
  Chart.defaults.color = css('--muted'); Chart.defaults.borderColor = css('--line2');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
}

/* body composition, sleep and water over the chosen range */
function renderBodyCharts() {
  chartDefaults();
  const range = +$('#bRange').value, today = new Date();
  const rows = [...(S.body || [])].reverse();   // oldest first
  const firstDay = range ? iso(addDays(today, -range + 1)) : (rows[0]?.day || isoToday());
  const inRange = rows.filter(b => b.day >= firstDay);
  const accent = css('--chart') || css('--accent');
  const base = (unit) => ({
    responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: true, labels: { boxWidth: 12 } }, tooltip: { callbacks: { title: i => short(i[0].label) } } },
    scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14, callback(v) { return short(this.getLabelForValue(v)); } } },
              y: { beginAtZero: false, title: { display: true, text: unit } } }
  });

  // weight and fat %: every weigh-in, each line on its own scale so small changes show
  const wdays = inRange.filter(b => b.weight != null);
  const bu = wu('body');
  syncUnitSwitches();
  charts.body?.destroy(); charts.comp?.destroy();
  $('#bodyEmpty').hidden = wdays.length > 0;
  if (wdays.length) {
    const sets = [
      { type: 'line', label: `Weight (${bu})`, data: wdays.map(b => conv('body', b.weight)), borderColor: accent, backgroundColor: accent, yAxisID: 'y', spanGaps: true, tension: .2, pointRadius: 3 },
      { type: 'line', label: 'Fat %', data: wdays.map(b => b.body_fat), borderColor: css('--warn'), backgroundColor: css('--warn'), yAxisID: 'y2', spanGaps: true, tension: .2, pointRadius: 4 },
    ].filter(d => d.data.some(v => v != null));
    const o = base(bu);
    if (sets.length > 1) o.scales.y2 = { position: 'right', beginAtZero: false, grid: { display: false }, title: { display: true, text: 'fat %' } };
    charts.body = new Chart($('#cBody'), { data: { labels: wdays.map(b => b.day), datasets: sets }, options: o });
  }
  $('#bodyNote').textContent = wdays.length === 1 ? 'One weigh-in so far: the line appears from the second one.' : '';

  // composition: each scan as lean + fat stacked, so the bar's height is the weight
  const scans = inRange.filter(b => b.fat_mass != null);
  $('#compCard').hidden = !scans.length;
  if (scans.length) {
    const o = base(bu);
    o.scales.x.stacked = true; o.scales.y = { stacked: true, beginAtZero: true, title: { display: true, text: bu } };
    o.plugins.tooltip.callbacks.label = c => { const b = scans[c.dataIndex], kg = c.dataset.key === 'fat' ? b.fat_mass : b.lean_mass;
      return `${c.dataset.label}: ${conv('body', kg)} ${bu} (${num1(100 * kg / b.weight)}%)`; };
    o.plugins.tooltip.callbacks.footer = i => `Weight ${conv('body', scans[i[0].dataIndex].weight)} ${bu}`;
    charts.comp = new Chart($('#cComp'), { type: 'bar', data: { labels: scans.map(b => b.day), datasets: [
      { key: 'lean', label: 'Lean mass', data: scans.map(b => conv('body', b.lean_mass)), backgroundColor: css('--good'), maxBarThickness: 48 },
      { key: 'fat', label: 'Fat mass', data: scans.map(b => conv('body', b.fat_mass)), backgroundColor: css('--warn'), maxBarThickness: 48, borderRadius: { topLeft: 4, topRight: 4 } },
    ] }, options: o });
  }

  // sleep and water: one bar per calendar day, average in the title
  for (const [k, id, unit, label] of [['sleep', 'cSleep', 'h', 'Sleep'], ['water', 'cWater', 'L', 'Water']]) {
    const by = Object.fromEntries(inRange.filter(b => b[k] != null).map(b => [b.day, b[k]]));
    const days = []; for (let d = firstDay; d <= isoToday(); d = iso(addDays(parseISO(d), 1))) days.push(d);
    const vals = days.map(d => by[d] ?? null), have = vals.filter(v => v != null);
    $(`#${id}Avg`).textContent = have.length ? `· average ${num1(have.reduce((a, b) => a + b, 0) / have.length)} ${unit} over ${have.length} day${have.length > 1 ? 's' : ''}` : '· nothing logged yet (Today tab, Body card)';
    charts[k]?.destroy();
    const o = base(unit); o.scales.y.beginAtZero = true; o.plugins.legend.display = false;
    charts[k] = new Chart($('#' + id), { type: 'bar', data: { labels: days, datasets: [{ label, data: vals, backgroundColor: k === 'sleep' ? css('--chart-soft') || accent : accent, borderRadius: 3, maxBarThickness: 22 }] }, options: o });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#ovFilter').onchange = () => { localSet('ovFilter', $('#ovFilter').value); renderOverview(); };
  $('#ovMetric').onchange = renderOverview;
  $('#ovPrev').onclick = () => { ovWeek--; renderOverview(); };
  $('#ovNext').onclick = () => { ovWeek++; renderOverview(); };
  $('#ovNow').onclick = () => { ovWeek = 0; renderOverview(); };
  $('#bRange').onchange = renderBodyCharts;
  $('#tab-graph').addEventListener('click', ev => {
    const m = ev.target.closest('#ovMode button');
    if (m) { localSet('ovMode', m.dataset.m); ovWeek = 0; return renderOverview(); }
    const b = ev.target.closest('.unitsw button'); if (!b) return;
    localSet('unit.' + b.closest('.unitsw').dataset.key, b.dataset.u);
    renderGraphs();
  });
});
