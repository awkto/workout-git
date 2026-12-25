'use strict';
/* Body: weigh-ins and body composition (one row per day). Loaded after app.js; shares its globals. */

const BODY = [
  // field, label, unit, short column header. lean_pct is worked out (100 - fat %), not stored.
  ['weight', 'Weight', 'kg', 'Weight'], ['fat_mass', 'Fat mass', 'kg', 'Fat kg'], ['body_fat', 'Fat', '%', 'Fat %'],
  ['lean_mass', 'Lean mass', 'kg', 'Lean kg'], ['lean_pct', 'Lean', '%', 'Lean %'], ['sleep', 'Sleep', 'h', 'Sleep'], ['water', 'Water', 'L', 'Water'],
  // older fields: shown in the table only when a row has them
  ['waist', 'Waist', 'cm', 'Waist'], ['muscle', 'Skeletal muscle', 'kg', 'Muscle'], ['visceral', 'Visceral fat', 'level', 'Visc.'],
];
const COMP = ['fat_mass', 'body_fat', 'lean_mass', 'lean_pct'];
const bval = (b, k) => k === 'lean_pct' ? (b.body_fat != null ? num1(100 - b.body_fat) : null) : b[k];

/* fill the other composition fields from weight and the one typed (src); same rules as the server */
function calcComp(form) {
  const src = form.dataset.src, n = k => { const v = parseFloat(String(form[k].value).replace(',', '.')); return isNaN(v) ? null : v; };
  const w = n('weight') ?? (S.body || []).find(b => b.day === form.day.value)?.weight ?? null;
  for (const k of COMP) if (k !== src) { form[k].value = ''; form[k].classList.add('calc'); }
  if (!src) return;
  form[src].classList.remove('calc');
  const v = n(src); if (v == null || !w) return;
  const fat = src === 'fat_mass' ? v : src === 'lean_mass' ? w - v : src === 'body_fat' ? w * v / 100 : w * (100 - v) / 100;
  if (!(fat > 0 && fat < w)) return;
  const out = { fat_mass: num1(fat), body_fat: num1(100 * fat / w), lean_mass: num1(w - fat), lean_pct: num1(100 - 100 * fat / w) };
  for (const k of COMP) if (k !== src) form[k].value = out[k];
}
const num1 = v => Math.round(v * 10) / 10;

function sleepStat() {
  const rows = (S.body || []).filter(b => b.sleep != null); if (!rows.length) return '';
  const cutoff = iso(addDays(parseISO(rows[0].day), -6)), week = rows.filter(b => b.day >= cutoff);
  return `<div><span><b>${num1(week.reduce((a, b) => a + b.sleep, 0) / week.length)}</b> h</span><small>sleep${week.length > 1 ? `, 7-day average (${week.length})` : ` (${short(rows[0].day)})`}</small></div>`;
}

function compStat() {
  const b = (S.body || []).find(x => x.fat_mass != null); if (!b) return '';
  return `<div><span><b>${num1(b.body_fat)}</b> % fat</span><small>${num1(b.fat_mass)} kg fat · ${num1(b.lean_mass)} kg lean (${short(b.day)})</small></div>`;
}

function bodyStats() {
  const rows = (S.body || []).filter(b => b.weight != null);
  if (!rows.length) return (S.body || []).some(b => b.sleep != null) ? `<div class="bstats">${sleepStat()}</div>` : '';
  const last = rows[0], cutoff = iso(addDays(parseISO(last.day), -6));
  const week = rows.filter(b => b.day >= cutoff);
  const first = rows.at(-1);
  const diff = num1(last.weight - first.weight);
  return `<div class="bstats">
    <div><span><b>${last.weight}</b> kg</span><small>${dow(last.day)} ${short(last.day)}</small></div>
    ${week.length > 1 ? `<div><span><b>${num1(week.reduce((a, b) => a + b.weight, 0) / week.length)}</b> kg</span><small>7-day average (${week.length})</small></div>` : ''}
    ${compStat()}
    ${sleepStat()}
    ${rows.length > 1 ? `<div><span><b>${diff > 0 ? '+' : ''}${diff}</b> kg</span><small>since ${short(first.day)}</small></div>` : ''}
  </div>`;
}

function renderBody() {
  const card = $('#body'); if (!card) return;
  const f = card.querySelector('form');
  const keep = f ? Object.fromEntries([...new FormData(f)]) : {};          // don't wipe a half-typed form
  const open = card.querySelector('details')?.open;
  const recent = (S.body || []).slice(0, 6);
  const cols = BODY.filter(([k], i) => i < 7 || recent.some(b => b[k] != null));
  card.innerHTML = `<h2>Body, sleep and water</h2>${bodyStats()}
    <form class="bform">
      <label>Date <input type="date" name="day" value="${keep.day || iso(new Date())}"></label>
      <label>Weight (kg) <input name="weight" inputmode="decimal" placeholder="${S.body?.find(b => b.weight != null)?.weight ?? 'kg'}" value="${esc(keep.weight || '')}"></label>
      <label>Sleep (h) <input name="sleep" inputmode="decimal" placeholder="last night" value="${esc(keep.sleep || '')}"></label>
      <label>Water (L) <input name="water" inputmode="decimal" placeholder="today" value="${esc(keep.water || '')}"></label>
      <button class="primary" type="submit">Save</button>
      <div class="wquick"><span class="muted small">Water today: <b>${num1((S.body || []).find(b => b.day === iso(new Date()))?.water || 0)} L</b></span>
        <button type="button" data-water="0.25">+250 ml</button><button type="button" data-water="0.5">+500 ml</button></div>
      <details ${open ? 'open' : ''}><summary>Body composition (gym scan): enter one, the rest is worked out</summary>
        <div class="bcomp">${COMP.map(k => { const [, label, unit] = BODY.find(x => x[0] === k);
          return `<label>${label} (${unit}) <input name="${k}" inputmode="decimal" value="${esc(keep[k] || '')}"></label>`; }).join('')}
          <label class="wide">Note <input name="note" placeholder="scanner, time of day" value="${esc(keep.note || '')}"></label>
        </div></details>
    </form>
    ${recent.length ? `<div class="bscroll"><table class="btable"><thead><tr><th>Date</th>${cols.map(([, , , h]) => `<th class="n">${h}</th>`).join('')}<th></th></tr></thead><tbody>
      ${recent.map(b => `<tr><td>${short(b.day)}</td>${cols.map(([k]) => { const v = bval(b, k); return `<td class="n">${v == null ? '<span class="muted">–</span>' : num1(v)}</td>`; }).join('')}
        <td><button class="x" data-day="${b.day}" title="Delete this day">✕</button></td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
}

document.addEventListener('DOMContentLoaded', () => {
  const card = $('#body');
  card.addEventListener('input', ev => {
    const f = ev.target.form; if (!f?.classList.contains('bform')) return;
    const k = ev.target.name;
    if (COMP.includes(k)) f.dataset.src = ev.target.value.trim() ? k : '';
    if (COMP.includes(k) || k === 'weight' || k === 'day') calcComp(f);
  });
  card.addEventListener('submit', async ev => {
    ev.preventDefault();
    const src = ev.target.dataset.src;   // send only the composition field typed; the server works out the rest
    const data = Object.fromEntries([...new FormData(ev.target)].filter(([k, v]) =>
      k === 'day' || (String(v).trim() !== '' && (!COMP.includes(k) || !src || k === src))));
    if (Object.keys(data).length < 2) return toast('Enter at least one measurement');
    try {
      await api('POST', '/api/body', data);
      ev.target.reset();
      card.querySelector('form').innerHTML = '';   // force a clean re-render
      await load();
      toast('Saved');
    } catch (err) { toast(err.message); }
  });
  card.addEventListener('click', async ev => {
    const w = ev.target.closest('[data-water]');
    if (w) {
      const day = iso(new Date()), cur = (S.body || []).find(b => b.day === day)?.water || 0;
      try { await api('POST', '/api/body', { day, water: num1(cur + +w.dataset.water) }); await load(); toast(`Water today: ${num1(cur + +w.dataset.water)} L`); } catch (err) { toast(err.message); }
      return;
    }
    const d = ev.target.dataset.day; if (!d || !ev.target.matches('.x')) return;
    if (!confirm(`Delete body measurements for ${d}?`)) return;
    await api('DELETE', '/api/body/' + d); await load();
  });
});
