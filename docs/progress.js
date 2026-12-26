'use strict';
/* Graphs tab, Progress: strength per exercise, runs, and sets per muscle group per week. Loaded after graphs.js. */

const MUSCLES = [   // first match wins
  ['Shoulders', /Shoulder|Overhead Press|Lateral Raise|Reverse (Pec|Fly)/i], ['Chest', /Chest Press|Bench|Pec Deck|Fly|Pushup|Push-up/i],
  ['Back', /Pulldown|Row|Pull-?up/i], ['Triceps', /Triceps/i], ['Hamstrings, glutes', /Leg Curl|Romanian|Hip Thrust|Back Extension|Deadlift/i],
  ['Quads', /Leg Press|Leg Extension|Squat|Lunge/i], ['Calves', /Calf/i], ['Biceps', /Curl/i], ['Core', /Crunch|Plank|Headstand|Dead Bug/i]];
const MUSCLE_ORDER = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Quads', 'Hamstrings, glutes', 'Calves', 'Core', 'Other'];
const muscleOf = n => /Triceps/i.test(n) ? 'Triceps' : /Chest-Supported Row|Bent-Over Row/i.test(n) ? 'Back' : MUSCLES.find(([, r]) => r.test(n))?.[0] || 'Other';
const timedEx = n => /Plank|Headstand|Hang\b/.test(n);

/* one number per day: the best estimated one-rep max (Epley, sets of up to 15 reps), or the longest hold */
function strengthRows() {
  const by = new Map();
  for (const e of [...S.entries].reverse()) {
    if (isRun(e)) continue;
    const hold = timedEx(e.exercise) && !e.weights?.some(w => w);
    const v = hold ? Math.max(...e.reps) : Math.max(0, ...e.reps.map((r, i) => e.weights?.[i] && r >= 1 && r <= 15 ? e.weights[i] * (1 + r / 30) : 0));
    if (!v) continue;
    const x = by.get(e.exercise) || by.set(e.exercise, { name: e.exercise, hold, hand: e.hand, days: new Map() }).get(e.exercise);
    x.days.set(e.day, Math.max(x.days.get(e.day) || 0, v));
  }
  return [...by.values()].map(x => ({ ...x, pts: [...x.days].sort((a, b) => a[0] < b[0] ? -1 : 1) })).filter(x => x.pts.length >= 3)
    .sort((a, b) => MUSCLE_ORDER.indexOf(muscleOf(a.name)) - MUSCLE_ORDER.indexOf(muscleOf(b.name)) || a.name.localeCompare(b.name));
}

function sparkline(pts, fmt) {
  const W = 132, H = 34, P = 5, t = pts.map(p => +parseISO(p[0])), v = pts.map(p => p[1]);
  const lo = Math.min(...v), hi = Math.max(...v), x = i => P + (W - 2 * P) * (t[i] - t[0]) / (t.at(-1) - t[0] || 1), y = i => hi > lo ? H - P - (H - 2 * P) * (v[i] - lo) / (hi - lo) : H / 2;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts.map((_, i) => x(i).toFixed(1) + ',' + y(i).toFixed(1)).join(' ')}"/>
    <circle cx="${x(pts.length - 1)}" cy="${y(pts.length - 1)}" r="4"/>${pts.map((p, i) => `<circle class="hit" cx="${x(i)}" cy="${y(i)}" r="9"><title>${short(p[0])}: ${fmt(p[1])}</title></circle>`).join('')}</svg>`;
}

function renderStrength() {
  const rows = strengthRows();
  $('#pgStrength').innerHTML = rows.length ? rows.map(x => {
    const fmt = v => x.hold ? mmss2(v) : `${num1(conv('pg', v))}`, a = x.pts[0][1], b = x.pts.at(-1)[1], pct = Math.round(100 * (b - a) / a);
    return `<button type="button" class="pgrow" data-ex="${esc(x.name)}"><span class="pgn"><b>${esc(x.name)}</b><small>${x.pts.length} days since ${short(x.pts[0][0])}${x.hand ? ', per hand' : x.hold ? ', longest hold' : ''}</small></span>
      ${sparkline(x.pts, v => fmt(v) + (x.hold ? '' : ' ' + wu('pg')))}
      <span class="pgv"><b>${fmt(b)}${x.hold ? '' : ` ${wu('pg')}`}</b><small>${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}% from ${fmt(a)}</small></span></button>`;
  }).join('') : '<div class="empty">Shows an exercise once it was done on 3 days.</div>';
}

function renderMuscles() {
  const n = 8, ws = [...Array(n)].map((_, i) => iso(addDays(monday(new Date()), -7 * (n - 1 - i)))), sum = {};
  for (const e of S.entries) if (!isRun(e)) {
    const w = iso(monday(parseISO(e.day))), i = ws.indexOf(w); if (i < 0) continue;
    (sum[muscleOf(e.exercise)] ||= Array(n).fill(0))[i] += e.sets;
  }
  const max = Math.max(1, ...Object.values(sum).flat()), names = MUSCLE_ORDER.filter(m => sum[m]);
  $('#pgMuscles').innerHTML = names.length ? `<table class="heat"><thead><tr><th>Week from</th>${ws.map((w, i) => `<th>${i === n - 1 ? 'Now' : parseISO(w).toLocaleDateString('en-AU', { day: 'numeric', month: 'numeric' })}</th>`).join('')}</tr></thead><tbody>
    ${names.map(m => `<tr><th>${m}</th>${sum[m].map((v, i) => `<td style="--h:${v ? Math.round(8 + 37 * v / max) : 0}%" title="${m}, week from ${short(ws[i])}: ${v} sets">${v || '·'}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<div class="empty">No sets yet.</div>';
}

function renderRuns() {
  const runs = S.entries.filter(isRun).flatMap(e => e.dist.map((d, i) => d && e.reps[i] ? { day: e.day, id: e.id, km: d, sec: e.reps[i], hr: e.hr_avg?.[i] } : null)).filter(Boolean).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id);
  $('#pgRunCard').hidden = $('#pgKmCard').hidden = !runs.length;
  charts.pgRun?.destroy(); charts.pgKm?.destroy();
  if (!runs.length) return;
  const accent = css('--chart') || css('--accent');
  const base = (unit, title, label) => ({ responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false }, tooltip: { displayColors: false, callbacks: { title, label } } },
    scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14, callback(v) { return short(this.getLabelForValue(v)); } } }, y: { title: { display: true, text: unit } } } });
  // the longest run of each day: the short ones after lifting would hide the trend
  const by = {}; for (const r of runs) if (!by[r.day] || r.km > by[r.day].km) by[r.day] = r;
  const L = Object.values(by);
  charts.pgRun = new Chart($('#cPgRun'), { type: 'line', data: { labels: L.map(r => r.day), datasets: [{ data: L.map(r => Math.round(r.km / r.sec * 36000) / 10), borderColor: accent, backgroundColor: accent, borderWidth: 2, tension: 0, pointRadius: 4 }] },
    options: base('km/h', i => short(i[0].label), c => { const r = L[c.dataIndex]; return [`${r.km} km in ${mmss2(r.sec)}`, `${c.raw} km/h, ${mmss2(r.sec / r.km)}/km`, ...(r.hr ? [`Heart rate ${r.hr} average`] : [])]; }) });
  const first = monday(parseISO(runs[0].day)), wk = []; for (let w = first; w <= new Date(); w = addDays(w, 7)) wk.push(iso(w));
  const km = wk.map(w => { const e = iso(addDays(parseISO(w), 6)); return Math.round(runs.filter(r => r.day >= w && r.day <= e).reduce((s, r) => s + r.km, 0) * 10) / 10; });
  const o = base('km', i => `Week from ${short(i[0].label)}`, c => `${c.raw} km`); o.scales.y.beginAtZero = true;
  charts.pgKm = new Chart($('#cPgKm'), { type: 'bar', data: { labels: wk, datasets: [{ data: km, backgroundColor: accent, borderRadius: 4, maxBarThickness: 24 }] }, options: o });
}

function renderProgress() { chartDefaults(); renderStrength(); renderMuscles(); renderRuns(); syncUnitSwitches(); }

document.addEventListener('DOMContentLoaded', () => {
  $('#pgStrength').onclick = ev => {
    const b = ev.target.closest('.pgrow'); if (!b) return;
    localSet('gEx', b.dataset.ex); $('#gEx').value = b.dataset.ex; renderGraphs(); $('#gEx').scrollIntoView({ block: 'center' });
  };
});
