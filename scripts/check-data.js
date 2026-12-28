#!/usr/bin/env node
/* Checks the data files with the same rules the app uses. Run it after editing data by hand or with an assistant:
     node scripts/check-data.js [folder]     (default: data)
   It changes nothing. Exit code 1 means something needs fixing. */
const fs = require('fs'), path = require('path'), Engine = require('../docs/engine.js');
const dir = process.argv[2] || path.join(__dirname, '..', 'data'), raw = {}, errors = [];
if (!fs.existsSync(dir)) { console.error(`No folder ${dir}`); process.exit(1); }
for (const t of Engine.TABLES) {
  const f = path.join(dir, t + '.json');
  if (!fs.existsSync(f)) continue;
  try { raw[t] = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { errors.push(`${t}.json is not valid JSON: ${e.message}`); }
}
for (const t of ['entries', 'plans', 'sessions', 'foods', 'food_log', 'diary', 'schedule', 'skips']) if (Array.isArray(raw[t])) {
  const seen = new Set();
  raw[t].forEach((r, i) => { if (!Number.isInteger(r.id)) errors.push(`${t}.json record ${i + 1}: needs a whole-number id`); else if (seen.has(r.id)) errors.push(`${t}.json: id ${r.id} is used twice`); seen.add(r.id); });
}
const count = {};
if (!errors.length) {
  const db = Engine.emptyDb(), at = new Date().toISOString();
  const paths = { plans: 'plans', entries: 'entries', sessions: 'sessions', body: 'body', scans: 'scans', foods: 'foods', food_log: 'food_log', diary: 'diary', schedule: 'schedule', skips: 'skips', alternates: 'alternates' };
  for (const t of Object.keys(paths)) (raw[t] || []).forEach((r, i) => {
    try {
      if (t === 'plans' && r.active && db.plans.some(p => p.active)) throw new Error('two plans are active: only one can be');
      if (t === 'food_log' && !(raw.foods || []).some(f => f.name.toLowerCase() === String(r.name).toLowerCase())) throw new Error('not in foods.json');
      Engine.apply(db, { method: ['diary', 'schedule', 'alternates'].includes(t) ? 'PUT' : 'POST', path: t === 'diary' ? 'diary/' + Engine.diaryUid(r) : t, body: Object.fromEntries(Object.entries(r).filter(([k, v]) => !(t === 'body' && v === null))), id: r.id ?? i + 1, at });
      count[t] = (count[t] || 0) + 1;
    } catch (e) { errors.push(`${t}.json record ${i + 1} (${r.day || r.name || r.id}): ${e.message}`); }
  });
  try { if (raw.settings) Engine.apply(db, { method: 'POST', path: 'settings', body: raw.settings }); Engine.state(Engine.normalise(raw), at.slice(0, 10)); } catch (e) { errors.push(e.message); }
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('OK: ' + (Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ') || 'no records yet'));
