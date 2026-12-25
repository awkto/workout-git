'use strict';
/* Scans: full body-composition scans (Evolt 360 …), one per day. Every metric can be graphed over time.
   The metric list comes from the server (S.scan_metrics); ranges (recommendations) are stored as key_lo / key_hi.
   Loaded after app.js and graphs.js; shares their globals. */

let scanMetric = localGet('scanMetric') || 'lean_mass';
let scanEdit = null;   // day of the scan open in the form, or '' for a new one; null = form closed

const smeta = k => (S.scan_metrics || []).find(m => m.key === k);
const isKg = m => m.unit === 'kg';
const sunit = m => isKg(m) ? wu('body') : m.unit;
const sconv = (m, v) => v == null ? null : isKg(m) ? conv('body', v) : v;
const sfmt = v => v == null ? '–' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : String(Math.round(v * 100) / 100);
function scanCell(m, sc) {
  const g = k => sconv(m, sc.metrics[k]);
  if (!m.range) return sfmt(g(m.key));
  const lo = g(m.key + '_lo'), hi = g(m.key + '_hi');
  return lo == null && hi == null ? '–' : `${sfmt(lo)}–${sfmt(hi)}`;
}
const scanHas = (m, sc) => m.range ? sc.metrics[m.key + '_lo'] != null || sc.metrics[m.key + '_hi'] != null : sc.metrics[m.key] != null;
function scanDelta(m, a, b) {
  if (m.range || a?.metrics[m.key] == null || b?.metrics[m.key] == null) return '';
  const d = sconv(m, b.metrics[m.key]) - sconv(m, a.metrics[m.key]);
  const r = Math.round(d * 100) / 100;
  return r === 0 ? '0' : (r > 0 ? '+' : '−') + sfmt(Math.abs(r));
}

function renderScans() {
  const box = $('#scans'); if (!box) return;
  const all = S.scans || [], metrics = S.scan_metrics || [];
  const asc = [...all].reverse();
  const shown = asc.slice(-4);                       // the last 4 scans as columns, oldest first
  const prev = asc.at(-2), last = asc.at(-1), first = asc[0];
  const used = metrics.filter(m => all.some(sc => scanHas(m, sc)));
  if (!used.find(m => m.key === scanMetric)) scanMetric = used.find(m => m.key === 'lean_mass')?.key || used[0]?.key || scanMetric;

  let rows = '', group = null;
  for (const m of used) {
    if (m.group !== group) { group = m.group; rows += `<tr class="sgroup"><th colspan="${shown.length + 3}">${esc(group)}</th></tr>`; }
    rows += `<tr class="smetric${m.key === scanMetric ? ' on' : ''}" data-metric="${m.key}">
      <td>${esc(m.label)}${sunit(m) ? ` <span class="muted">${esc(sunit(m))}</span>` : ''}</td>
      ${shown.map(sc => `<td class="n">${scanCell(m, sc)}</td>`).join('')}
      ${asc.length > 1 ? `<td class="n delta">${scanDelta(m, prev, last)}</td>` : ''}
      ${asc.length > 2 ? `<td class="n delta">${scanDelta(m, first, last)}</td>` : ''}</tr>`;
  }
  const head = `<tr><th>Measurement</th>${shown.map(sc => `<th class="n"><button class="link" data-sedit="${sc.day}" title="Edit this scan">${short(sc.day)}${sc.day.slice(0, 4) !== iso(new Date()).slice(0, 4) ? ' ' + sc.day.slice(0, 4) : ''}</button></th>`).join('')}
    ${asc.length > 1 ? '<th class="n">Change</th>' : ''}${asc.length > 2 ? `<th class="n">Since ${short(first.day)}${first.day.slice(0, 4) !== last.day.slice(0, 4) ? ' ' + first.day.slice(0, 4) : ''}</th>` : ''}</tr>`;

  box.innerHTML = `<div class="shd"><h2>Body scans <span class="muted small">· ${all.length ? `${all.length} scan${all.length > 1 ? 's' : ''}, tap a measurement to graph it` : 'none yet'}</span></h2>
      <span class="spacer"></span><span class="unitsw" data-key="body"></span>
      <button class="primary" data-snew>Add scan</button></div>
    ${scanEdit !== null ? scanForm() : ''}
    ${all.length ? `<div class="schart"><div class="shd"><select id="scanPick" aria-label="Measurement">${used.map(m => `<option value="${m.key}" ${m.key === scanMetric ? 'selected' : ''}>${esc(m.group === 'Recommendations' ? 'Recommended ' + m.label.toLowerCase() : m.label)}</option>`).join('')}</select>
      <span id="scanSum" class="muted small"></span></div><div class="chart"><canvas id="cScan"></canvas></div></div>
    <div class="sheet stable"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>
    ${asc.some(sc => sc.note) ? `<div class="snotes">${[...all].filter(sc => sc.note).map(sc => `<p><b>${short(sc.day)} ${sc.day.slice(0, 4)}</b> ${esc(sc.note)}</p>`).join('')}</div>` : ''}`
    : '<p class="empty">Enter a scan from the gym scanner (Evolt 360 or similar). Each measurement gets its own graph once there are two or more scans.</p>'}`;
  syncUnitSwitches();
  if (all.length) renderScanChart();
}

function scanForm() {
  const sc = (S.scans || []).find(x => x.day === scanEdit), latest = (S.scans || [])[0];
  const val = k => sc?.metrics[k] ?? '';
  let html = '', group = null;
  for (const m of S.scan_metrics || []) {
    if (m.group !== group) { if (group) html += '</div></fieldset>'; group = m.group; html += `<fieldset><legend>${esc(group)}</legend><div class="sgrid">`; }
    const ph = k => latest?.metrics[k] != null ? `placeholder="${latest.metrics[k]}"` : '';
    html += m.range
      ? `<label>${esc(m.label)} <span class="muted">${esc(m.unit)}</span><span class="pair"><input name="${m.key}_lo" value="${val(m.key + '_lo')}" ${ph(m.key + '_lo')} inputmode="decimal"><span>–</span><input name="${m.key}_hi" value="${val(m.key + '_hi')}" ${ph(m.key + '_hi')} inputmode="decimal"></span></label>`
      : `<label>${esc(m.label)} <span class="muted">${esc(m.unit)}</span><input name="${m.key}" value="${val(m.key)}" ${ph(m.key)} inputmode="decimal"></label>`;
  }
  html += '</div></fieldset>';
  return `<form class="sform" id="scanForm">
    <div class="shead"><label>Date <input type="date" name="day" value="${sc?.day || iso(new Date())}" required></label>
      <label>Time <input type="time" name="time" value="${sc?.time || ''}"></label>
      <label>Scanner <input name="source" value="${esc(sc?.source || latest?.source || 'Evolt 360')}"></label></div>
    <p class="muted small">Weights in kg. Grey numbers are your latest scan; leave anything you don't have empty. Weight and fat mass also go into Body for that day.</p>
    ${html}
    <label class="wide">Note <input name="note" value="${esc(sc?.note || '')}" placeholder="gym, time of day, fasted, after a workout…"></label>
    <div class="row2">${sc ? '<button type="button" class="danger" data-sdel>Delete</button>' : ''}<button type="button" data-scancel>Cancel</button><button class="primary" type="submit">Save scan</button></div>
  </form>`;
}

function renderScanChart() {
  if (!window.Chart) return setTimeout(renderScanChart, 100);
  chartDefaults();
  const m = smeta(scanMetric); if (!m) return;
  const rows = [...(S.scans || [])].reverse().filter(sc => scanHas(m, sc));
  const t = d => parseISO(d).getTime(), accent = css('--chart') || css('--accent');
  const line = (label, k, color, extra = {}) => ({ label, data: rows.filter(sc => sc.metrics[k] != null).map(sc => ({ x: t(sc.day), y: sconv(m, sc.metrics[k]), day: sc.day })),
    borderColor: color, backgroundColor: color, tension: .2, pointRadius: 4, spanGaps: true, ...extra });
  const sets = m.range ? [line('High', m.key + '_hi', css('--warn')), line('Low', m.key + '_lo', accent)] : [line(m.label, m.key, accent)];
  const vals = rows.map(sc => sc.metrics[m.key]).filter(v => v != null);
  $('#scanSum').textContent = m.range || vals.length < 2 ? (rows.length === 1 ? 'one scan so far: the line starts at the second' : '')
    : `${sfmt(sconv(m, vals.at(-1)))} ${sunit(m)} now, ${scanDelta(m, rows[0], rows.at(-1))} since ${short(rows[0].day)} ${rows[0].day.slice(0, 4)}`;
  charts.scan?.destroy();
  const span = rows.length > 1 ? t(rows.at(-1).day) - t(rows[0].day) : 0;
  const fmtX = v => new Date(v).toLocaleDateString(undefined, span < 864e5 * 150 ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' });
  charts.scan = new Chart($('#cScan'), { type: 'line', data: { datasets: sets }, options: {
    responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', intersect: false },
    plugins: { legend: { display: m.range, labels: { boxWidth: 12 } },
      tooltip: { callbacks: { title: i => { const d = i[0].raw.day; return `${short(d)} ${d.slice(0, 4)}`; },
        label: c => `${c.dataset.label}: ${sfmt(c.parsed.y)} ${sunit(m)}` } } },
    scales: { x: { type: 'linear', grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 18, callback: fmtX },
                   ...(rows.length === 1 ? { min: t(rows[0].day) - 864e6 * 15, max: t(rows[0].day) + 864e6 * 15 } : {}) },
              y: { beginAtZero: false, title: { display: !!sunit(m), text: sunit(m) }, grace: '10%' } } } });
}

document.addEventListener('DOMContentLoaded', () => {
  const box = $('#scans'); if (!box) return;
  box.addEventListener('click', async ev => {
    const b = ev.target.closest('button, tr.smetric'); if (!b) return;
    if (b.matches('tr.smetric')) { scanMetric = b.dataset.metric; localSet('scanMetric', scanMetric); return renderScans(); }
    if (b.closest('.unitsw')) { localSet('unit.body', b.dataset.u); return renderScans(); }
    if (b.dataset.snew != null) { scanEdit = ''; renderScans(); return $('#scanForm')?.scrollIntoView({ block: 'start' }); }
    if (b.dataset.sedit) { scanEdit = b.dataset.sedit; renderScans(); return $('#scanForm')?.scrollIntoView({ block: 'start' }); }
    if (b.dataset.scancel != null) { scanEdit = null; return renderScans(); }
    if (b.dataset.sdel != null) {
      if (!confirm(`Delete the scan of ${scanEdit}? Its Body row stays.`)) return;
      try { await api('DELETE', '/api/scans/' + scanEdit); scanEdit = null; toast('Scan deleted'); await load(); } catch (e) { toast(e.message); }
    }
  });
  box.addEventListener('change', ev => {
    if (ev.target.id === 'scanPick') { scanMetric = ev.target.value; localSet('scanMetric', scanMetric); renderScans(); }
  });
  box.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, metrics = {};
    for (const m of S.scan_metrics || []) for (const k of m.range ? [m.key + '_lo', m.key + '_hi'] : [m.key]) {
      const v = f[k].value.trim().replace(',', '.'); if (v) metrics[k] = v;
    }
    try {
      await api('POST', '/api/scans', { day: f.day.value, time: f.time.value, source: f.source.value, note: f.note.value, metrics });
      scanEdit = null; toast('Scan saved'); await load();
    } catch (e) { toast(e.message); }
  });
});
