'use strict';
/* Food: named foods with nutrition per serving (any of it can be filled in later), servings logged per
   day, protein total against a target. Loaded after app.js; shares its globals. */

const NUT = [['protein', 'Protein', 'g'], ['kcal', 'Calories', 'kcal'], ['carbs', 'Carbs', 'g'], ['fat', 'Fat', 'g']];
let foodDay = null;   // day shown in the Food tab, default today

const foodOf = name => (S.foods || []).find(f => lc(f.name) === lc(name));
const fmt1 = v => String(Math.round(v * 10) / 10);

/* totals for one day: known sum per nutrient, plus whether any logged food lacks that value */
function dayTotals(day) {
  const rows = (S.food_log || []).filter(l => l.day === day);
  const t = { rows };
  for (const [k] of NUT) {
    const vals = rows.map(l => ({ l, v: foodOf(l.name)?.[k] }));
    t[k] = { sum: vals.reduce((a, { l, v }) => a + (v != null ? v * l.servings : 0), 0),
             known: vals.some(x => x.v != null), missing: vals.some(x => x.v == null) };
  }
  return t;
}
const nutText = (n, unit) => !n.known ? (n.missing ? '?' : '–') : `${Math.round(n.sum)}${unit === 'kcal' ? '' : ' ' + unit}${n.missing ? ' +?' : ''}`;

function proteinBar(t) {
  const goal = S.protein_target?.grams || 0, p = t.protein, pct = goal ? Math.min(100, 100 * p.sum / goal) : 0;
  return `<div class="pbar"><div class="pfig"><b>${Math.round(p.sum)}</b><span> / ${goal} g protein</span>${p.missing ? '<em title="Some foods have no protein value yet">+?</em>' : ''}</div>
    <div class="bar ${p.sum >= goal && goal ? 'done' : ''}"><div style="width:${pct}%"></div></div></div>`;
}

function chips(day, n = 12) {
  const foods = (S.foods || []).slice(0, n);
  return foods.length ? `<div class="fchips">${foods.map(f =>
    `<button data-addfood="${esc(f.name)}" data-day="${day}" title="Add 1 serving${f.serving ? ': ' + esc(f.serving) : ''}">+ ${esc(f.name)}</button>`).join('')}</div>` : '';
}

function renderFood() {
  const card = $('#food'); if (!card) return;
  const day = foodDay || iso(new Date()), t = dayTotals(day), isToday = day === iso(new Date());
  const f = card.querySelector('form.fadd');
  const keep = f ? Object.fromEntries([...new FormData(f)]) : {};
  const open = card.querySelector('details')?.open;
  card.innerHTML = `<div class="fhead"><button data-fday="-1" aria-label="Previous day">‹</button>
      <h2>${isToday ? 'Today' : `${dow(day)} ${short(day)}`}</h2>
      <button data-fday="1" aria-label="Next day" ${isToday ? 'disabled' : ''}>›</button>
      ${isToday ? '' : '<button class="link" data-fday="0">Today</button>'}</div>
    ${proteinBar(t)}
    <div class="fnuts muted small">${NUT.slice(1).map(([k, label, unit]) => `${label} ${nutText(t[k], unit)}${unit === 'kcal' ? ' kcal' : ''}`).join(' · ')}</div>
    ${t.rows.length ? `<div class="flist">${t.rows.map(l => {
      const fd = foodOf(l.name), pr = fd?.protein;
      return `<div class="frow"><span class="fname"><b>${esc(l.name)}</b><small class="muted">${esc(fd?.serving || '')}</small></span>
        <span class="fstep"><button data-serv="${l.id}" data-d="-1" aria-label="One less">−</button><b>${fmt1(l.servings)}</b><button data-serv="${l.id}" data-d="1" aria-label="One more">+</button></span>
        <span class="fp">${pr != null ? Math.round(pr * l.servings) + ' g' : '<span class="muted" title="No protein value yet">? g</span>'}</span>
        <button class="x" data-dellog="${l.id}" title="Remove">✕</button></div>`;
    }).join('')}</div>` : '<div class="empty">Nothing logged for this day.</div>'}
    ${chips(day)}
    <form class="fadd">
      <label class="grow">Food <input name="name" list="foodlist" placeholder="e.g. Chicken breast" autocomplete="off" required value="${esc(keep.name || '')}"></label>
      <label class="num">Servings <input name="servings" inputmode="decimal" value="${esc(keep.servings || '1')}"></label>
      <button class="primary" type="submit">Add</button>
      <details ${open ? 'open' : ''}><summary>Per serving (optional, can be added later)</summary>
        <div class="fnut"><label class="wide">Serving <input name="serving" placeholder="e.g. 1 bottle 350 ml" value="${esc(keep.serving || '')}"></label>
        ${NUT.map(([k, label, unit]) => `<label>${label} (${unit})<input name="${k}" inputmode="decimal" value="${esc(keep[k] || '')}"></label>`).join('')}</div>
      </details>
    </form>
    <datalist id="foodlist">${(S.foods || []).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>`;
  renderFoodDays(); renderFoodLib(); renderFoodToday();
}

function renderFoodDays() {
  const days = [...new Set((S.food_log || []).map(l => l.day))].sort().reverse().slice(0, 21);
  const goal = S.protein_target?.grams || 0;
  $('#foodDays').innerHTML = `<h2>Days</h2>${days.length ? `<div class="bscroll"><table class="ftable"><thead><tr><th>Date</th><th class="n">Protein</th><th class="n">%</th>${NUT.slice(1).map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>
    ${days.map(d => { const t = dayTotals(d); return `<tr data-fgo="${d}"><td>${dow(d)} ${short(d)}</td><td class="n">${nutText(t.protein, 'g')}</td>
      <td class="n">${t.protein.known && goal ? Math.round(100 * t.protein.sum / goal) + '%' : '–'}</td>
      ${NUT.slice(1).map(([k, , u]) => `<td class="n">${nutText(t[k], u)}</td>`).join('')}</tr>`; }).join('')}
    </tbody></table></div><div class="muted small">+? = some foods that day have no value yet. Tap a day to open it.</div>` : '<div class="empty">No food logged yet.</div>'}`;
}

function renderFoodLib() {
  const el = $('#foodLib'), open = el.open, tg = S.protein_target || {};
  const missing = (S.foods || []).filter(f => f.protein == null).length;
  el.innerHTML = `<summary><h2>Your foods</h2><span class="muted small">${(S.foods || []).length} foods${missing ? ` · ${missing} without protein yet` : ''} · values per serving</span></summary>
    <div class="bscroll"><table class="ftable flib"><thead><tr><th>Food</th><th>Serving</th>${NUT.map(([, l, u]) => `<th class="n">${l} (${u})</th>`).join('')}<th></th></tr></thead><tbody>
    ${(S.foods || []).map(f => `<tr data-food="${f.id}"><td><input name="name" value="${esc(f.name)}"></td><td><input name="serving" value="${esc(f.serving)}" placeholder="1 serving"></td>
      ${NUT.map(([k]) => `<td><input name="${k}" inputmode="decimal" value="${f[k] ?? ''}" placeholder="?"></td>`).join('')}
      <td><button class="x" data-delfood="${f.id}" title="Delete food">✕</button></td></tr>`).join('')}
    </tbody></table></div>
    <form class="ftarget"><label>Protein target (g per kg body weight)<input name="protein_per_kg" inputmode="decimal" value="${tg.per_kg ?? ''}"></label>
      <span class="muted small">= ${tg.grams} g a day at ${tg.kg ?? '75 (no weigh-in yet)'} kg, your latest weigh-in.</span></form>`;
  el.open = open;
}

function renderFoodToday() {
  const el = $('#foodToday'); if (!el) return;
  const day = iso(new Date()), t = dayTotals(day);
  el.innerHTML = `<h2>Food <span class="muted small">· ${t.rows.length ? t.rows.map(l => `${esc(l.name)} ×${fmt1(l.servings)}`).join(', ') : 'nothing logged today'}</span></h2>
    ${proteinBar(t)}${chips(day, 6)}<button class="link" data-gofood>Open Food</button>`;
}

document.addEventListener('DOMContentLoaded', () => {
  const run = async fn => { try { await fn(); await load(); } catch (err) { toast(err.message); } };
  const onClick = async ev => {
    const b = ev.target.closest('button, tr[data-fgo]'); if (!b) return;
    const d = b.dataset;
    if (d.fday != null) { foodDay = +d.fday === 0 ? null : iso(addDays(parseISO(foodDay || iso(new Date())), +d.fday)); if (foodDay >= iso(new Date())) foodDay = null; return renderFood(); }
    if (d.fgo) { foodDay = d.fgo === iso(new Date()) ? null : d.fgo; renderFood(); return window.scrollTo(0, 0); }
    if (d.gofood != null) return showTab('food');
    if (d.addfood) return run(async () => { await api('POST', '/api/food_log', { day: d.day, name: d.addfood, servings: 1 }); toast(`+1 ${d.addfood}`); });
    if (d.serv) {
      const l = S.food_log.find(x => x.id === +d.serv);
      const n = Math.max(0, Math.round((l.servings + (+d.d)) * 100) / 100);
      if (n === 0 && !confirm(`Remove ${l.name}?`)) return;
      return run(() => api('PUT', '/api/food_log/' + l.id, { servings: n }));
    }
    if (d.dellog) return run(() => api('DELETE', '/api/food_log/' + d.dellog));
    if (d.delfood) {
      const f = S.foods.find(x => x.id === +d.delfood);
      if (confirm(`Delete ${f.name} from your foods?`)) return run(() => api('DELETE', '/api/foods/' + f.id));
    }
  };
  for (const id of ['#food', '#foodDays', '#foodLib', '#foodToday']) $(id).addEventListener('click', onClick);

  $('#food').addEventListener('submit', ev => {
    ev.preventDefault();
    const data = Object.fromEntries([...new FormData(ev.target)].filter(([, v]) => String(v).trim() !== ''));
    data.day = foodDay || iso(new Date());
    run(async () => { await api('POST', '/api/food_log', data); ev.target.reset(); ev.target.querySelector('details').open = false; toast(`Added ${data.name}`); });
  });
  // pick a known food: show its serving size as a hint
  $('#food').addEventListener('input', ev => {
    if (ev.target.name !== 'name') return;
    const f = foodOf(ev.target.value), form = ev.target.form;
    if (f) for (const k of ['serving', ...NUT.map(n => n[0])]) form[k].placeholder = f[k] ?? '';
  });
  $('#foodLib').addEventListener('change', ev => {
    if (ev.target.name === 'protein_per_kg') return run(() => api('POST', '/api/settings', { protein_per_kg: ev.target.value }));
    const tr = ev.target.closest('tr[data-food]'); if (!tr) return;
    run(() => api('PUT', '/api/foods/' + tr.dataset.food, { [ev.target.name]: ev.target.value }));
  });
  $('#foodLib').addEventListener('submit', ev => ev.preventDefault());
});
