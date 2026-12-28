'use strict';
/* Readable files next to the data, for AI assistants: small enough to open whole, split the way questions are asked.
     feed.md  the last 7 days and what is next      INDEX.md  which months, workouts and exercises exist
     plan.md, body.md, records.md                   log/YYYY/YYYY-MM.md  everything, day by day, with the diary
     progress/YYYY/<exercise>.md  one exercise over a year
   They are made from the data on every save (store.js), so nothing in them is edited by hand. Pure functions, no network. */
const Readable = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : require('./engine.js'), F = typeof Feed !== 'undefined' ? Feed : require('./feed.js');
  const NOTE = 'Written by the app from the `.json` files here. To change something, edit those (rules: AGENTS.md of the app).';
  const UNITS = 'Sets are kg × reps; planks and holds are seconds. RIR = reps left in reserve. Weights include a machine\'s base weight; "per hand" means the number is one dumbbell of two.';
  const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'exercise';
  const line = s => String(s ?? '').replace(/\s+/g, ' ').trim(), timed = n => /Plank|Headstand|Hang\b/.test(n), kgs = e => e.weights.some(Boolean);
  const group = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const e1rm = e => Math.max(0, ...e.reps.map((r, i) => e.weights[i] && r >= 1 && r <= 15 ? e.weights[i] * (1 + r / 30) : 0));

  function entry(e) {
    const p = [F.sets(e) + (e.hand && kgs(e) ? ' per hand' : !kgs(e) && !e.km && timed(e.exercise) ? ' s' : '')], rest = e.rest.filter(Boolean);
    if (e.rir.some(x => x != null)) p.push('RIR ' + e.rir.map(x => x ?? '–').join(', '));
    if (rest.length) p.push('rest ' + (new Set(rest).size === 1 ? F.mmss(rest[0]) : rest.map(F.mmss).join(', ')));
    const note = line(e.note).replace(/^kg per hand\.?\s*/, '');
    return `- ${e.exercise}${e.instead_of ? `, instead of ${line(e.instead_of)}` : ''} (#${e.id}): ${p.join('; ')}${note ? '. ' + note : ''}`;
  }
  function day(d, by) {
    const out = [`## ${d} ${F.wd(d)}`, ''], ses = by.sessions.get(d) || [], groups = group(by.entries.get(d) || [], e => e.session), skips = by.skips.get(d) || [];
    for (const k of skips) if (![...groups.keys()].some(n => n.toLowerCase() === k.session.toLowerCase())) groups.set(k.session, []);
    for (const s of ses) if (!groups.has(s.name)) groups.set(s.name, []);
    for (const [name, es] of groups) {
      const s = ses.find(x => x.name.toLowerCase() === name.toLowerCase());
      out.push(`**${name || 'Outside a workout'}**${s ? ', ' + F.duration(s) : ''}`, ...es.map(entry), ...skips.filter(k => k.session.toLowerCase() === name.toLowerCase()).map(k => `- Skipped: ${line(E.fmtSkip(k))} (#${k.id})`), ...(s?.note ? [`- Session note: ${line(s.note)}`] : []), '');
    }
    for (const b of by.body.get(d) || []) out.push('Body: ' + Object.entries(E.BODY_FIELDS).filter(([k]) => b[k] != null).map(([k, [l, u]]) => `${l.toLowerCase()} ${E.g(b[k])} ${u}`).join(', ') + (b.note ? `. ${line(b.note)}` : ''), '');
    if (by.food_log.get(d)) out.push('Food: ' + by.food_log.get(d).map(f => `${f.name} ×${E.g(f.servings)}`).join(', '), '');
    for (const x of by.diary.get(d) || []) out.push(`Diary${x.time ? ' ' + x.time : ''} (${x.author}, #${x.id}): ${line(x.text)}`, '');
    return out;
  }
  function next(st) {
    const c = st.summary.coming[0], last = st.entries.find(e => e.session);
    return c ? `**${c.workout}** (cycle ${c.cycle}), ${c.set ? 'date set by the owner:' : 'about'} ${F.dshort(c.date)}${last ? ` (last done: ${last.session}, ${last.day})` : ''}` : '';
  }

  /* {path: text} for everything in the log; st = Engine.state() */
  function build(st) {
    const today = st.summary.today, sec = [], out = {};
    for (const l of F.markdown(st).split('\n')) { if (l.startsWith('## ') || !sec.length) sec.push([]); sec.at(-1).push(l); }
    const pick = (...starts) => starts.flatMap(s => sec.filter(x => x[0].startsWith('## ' + s)).map(x => x.join('\n').trimEnd() + '\n'));
    const up = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || (a.time || '').localeCompare(b.time || '') || (a.id || 0) - (b.id || 0), by = {};
    for (const k of ['entries', 'sessions', 'body', 'food_log', 'diary', 'skips']) by[k] = group([...st[k]].sort(up), r => r.day);
    const days = [...new Set(Object.values(by).flatMap(m => [...m.keys()]))].sort(), months = group(days, d => d.slice(0, 7));
    for (const [m, ds] of months) out[`log/${m.slice(0, 4)}/${m}.md`] = [`# ${m}`, '', NOTE, UNITS, '', ...ds.flatMap(d => day(d, by)), `End of ${m}.`, ''].join('\n');

    const names = {}, ex = group([...st.entries].sort(up), e => e.exercise), index = [];
    for (const [name, all] of [...ex].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      let s = slug(name); while (names[s]) s += '-2'; names[s] = 1;
      const years = group(all, e => e.day.slice(0, 4));
      index.push(`| ${name} | ${s} | ${[...years.keys()].join(', ')} | ${new Set(all.map(e => e.day)).size} | ${all.at(-1).day} |`);
      for (const [y, es] of years) {
        const run = es.some(e => e.km), kg = es.some(kgs) && !run;
        const head = run ? ['Date', 'Workout', 'Run'] : kg ? ['Date', 'Workout', 'kg × reps', 'RIR', 'Volume kg', 'Estimated 1-rep max kg'] : ['Date', 'Workout', 'Sets'];
        out[`progress/${y}/${s}.md`] = [`# ${name}, ${y}`, '', NOTE + (kg && es.at(-1).hand ? ' Weight is per hand; volume counts both hands.' : '') + (!kg && !run && timed(name) ? ' Seconds per set.' : ''), '',
          `| ${head.join(' | ')} |`, '|' + '---|'.repeat(head.length),
          ...es.map(e => `| ${[e.day, F.cell(e.session || '–'), F.cell(F.sets(e)), ...(kg ? [e.rir.map(x => x ?? '–').join(', ') || '–', e.volume ? E.g(e.volume) : '–', e1rm(e) ? e1rm(e).toFixed(1) : '–'] : [])].join(' | ')} |`), ''].join('\n');
      }
    }
    out['plan.md'] = ['# Training plan', '', NOTE, '', ...pick('Current plan', 'Machines that can', 'Other (inactive)')].join('\n');
    out['body.md'] = ['# Body, scans and food', '', NOTE + ' Older days are in `log/`.', '', ...pick('Body measurements', 'Body scans', 'Food and protein')].join('\n');
    out['records.md'] = ['# All-time totals and bests', '', NOTE, '', ...pick('Cardio, all', 'Strength, all')].join('\n');
    const recent = group(st.entries.filter(e => e.session), e => e.session);
    out['INDEX.md'] = ['# Index', '', NOTE, '', '## Months', '', '| Month | Training days | km run | Diary entries | File |', '|---|---|---|---|---|',
      ...[...months].reverse().map(([m, ds]) => `| ${m} | ${ds.filter(d => by.entries.has(d)).length} | ${E.round(ds.flatMap(d => by.entries.get(d) || []).reduce((a, e) => a + (e.km || 0), 0), 1)} | ${ds.reduce((a, d) => a + (by.diary.get(d)?.length || 0), 0)} | log/${m.slice(0, 4)}/${m}.md |`), '',
      '## Workouts, last 6 dates', '', ...[...recent].map(([n, es]) => `- ${n}: ${[...new Set(es.map(e => e.day))].slice(0, 6).join(', ')}`), '',
      '## Exercises', '', 'One file per exercise and year: `progress/<year>/<file>.md`.', '', '| Exercise | File | Years | Days | Last |', '|---|---|---|---|---|', ...index, ''].join('\n');
    const n = next(st), w = st.body.find(b => b.weight != null), week = Array.from({ length: 7 }, (_, i) => E.addDays(today, -i)).filter(d => days.includes(d));
    out['feed.md'] = ['# Now', '', `As of ${F.dshort(today)} ${today.slice(0, 4)}. ${NOTE} ${UNITS}`, '', 'Older or more: `INDEX.md` lists everything.', '',
      ...(n ? [`Next workout: ${n}. Details in \`plan.md\`.`, ''] : []), ...pick('Workouts, '),
      ...(w ? [`Latest weigh-in ${w.day}: ${E.g(w.weight)} kg${w.body_fat != null ? `, ${w.body_fat.toFixed(1)}% fat` : ''}.`, ''] : []),
      '# Last 7 days, newest first', '', ...(week.length ? week.flatMap(d => day(d, by)) : ['Nothing logged.', ''])].join('\n');
    return out;
  }

  /* ---------- live.md: the session that is running now ---------- */
  const clock = s => { const m = Math.round(Math.max(0, s) / 60); return m >= 60 ? `${m / 60 | 0} h ${m % 60} min` : `${m} min`; };
  const long = s => { s = Math.round(s || 0); return s >= 3600 ? `${s / 3600 | 0}:${String(s % 3600 / 60 | 0).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : F.mmss(s); };
  function setText(v, fields) {
    let t = v.km ? `${v.km} km${v.time ? ' in ' + long(v.time) : ''}${v.hra ? `, HR ${v.hra} avg` : ''}${v.hr ? `, HR ${v.hr} max` : ''}${v.climb ? `, climb ${v.climb} m` : ''}` : v.reps != null ? (v.kg ? `${v.kg} kg x ${v.reps}` : `${v.reps} reps`) : v.time ? long(v.time) : 'done';
    if (v.rir != null) t += `, RIR ${v.rir}`;
    for (const [k, x] of Object.entries(v)) if (fields[k] && !['kg', 'reps', 'rir', 'time', 'km', 'hra', 'hr'].includes(k) && x) t += `, ${line(fields[k].n)}${x === true ? '' : ` ${x} ${line(fields[k].u)}`}`;
    return t;
  }
  /* what the phone sent ({D: {day, active, hist}} or {}), app = the phone's own settings, now = ms */
  function live(st, sent, app, now) {
    const D = sent?.D, stamp = new Date(now).toString().slice(0, 21), hm = t => new Date(t).toString().slice(16, 21);
    if (!D?.day) return `# Live session\n\nStatus: **no session running**, since ${stamp}.\n\nA finished session is on the main branch shortly after: see \`feed.md\`.\n`;
    const d = D.day, a = D.active, ex = app?.ex || {}, fields = app?.fields || {}, items = a?.items || [], c = {}, done = i => i.sets.filter(s => s.done), off = i => i.sets.filter(s => s.off && !s.done).length, why = x => x.why ? ` (${line(x.why)})` : '', skipped = i => `${off(i)} set${off(i) > 1 ? 's' : ''} skipped${why(i)}`, grp = i => i.bonus ? 'Bonus' : i.g || 'Weights';
    const add = (g, s) => { c[g] = (c[g] || 0) + s; }, own = n => ex[n] || {}, usual = k => st.alternates.find(a => a.exercise === k)?.usual || k, cell = s => line(s).replaceAll('|', '/');
    const name = i => cell(own(i.ex).name || i.ex) + (!own(i.ex).base && (own(i.ex).hand ?? /Dumbbell/.test(own(i.ex).name || i.ex)) ? ' (kg per hand)' : '') + (!i.bonus && i.pe && usual(i.pe) !== i.ex ? `, instead of ${cell(own(usual(i.pe)).name || usual(i.pe))}` : '');
    const last = i => { const n = (own(i.ex).name || i.ex).toLowerCase(), day0 = new Date(d.start), t = `${day0.getFullYear()}-${String(day0.getMonth() + 1).padStart(2, '0')}-${String(day0.getDate()).padStart(2, '0')}`, l = st.entries.filter(e => e.exercise.toLowerCase() === n && e.day < t), x = l.filter(e => e.day === l[0].day).reverse(); return x.length ? `${x[0].day}: ${cell(x.map(F.sets).join('; '))}` : 'first time'; };
    for (const h of D.hist || []) for (const [g, s] of Object.entries(h.gs || {})) add(g, s);
    for (const [g, t] of Object.entries(a?.gt || {})) add(g, ((t.acc || 0) + (t.from ? now - t.from : 0)) / 1000);
    for (const i of items) for (const s of done(i)) if (s.v.km) add(grp(i), s.v.time || 0);
    const clocks = Object.entries(c).filter(([, s]) => s >= 30).map(([g, s]) => `${line(g)} ${clock(s)}`).join(', ');
    const out = ['# Live session', '', `Status: **${d.p ? 'on a break' : 'running'}**, as of **${stamp}**. Nothing new for over 20 minutes usually means a long run, a break, or a phone without connection.`, '',
      'This file is for reading; the app rewrites it. To change something in the running session, edit `live.json` next to it (rules: AGENTS.md of the app).', '',
      `**${a ? cell(a.name) : 'Between workouts'}**, gym time ${clock(((d.p || now) - d.start - (d.br || 0) - (d.gap || 0)) / 1000)}, started ${hm(d.start)}.${clocks ? ` ${clocks}.` : ''} Weights are totals, including a machine's base weight.`, ''];
    const [k, n] = a?.pos || [0, 0]; let cur = items[Math.min(k, items.length - 1)];
    if (cur && done(cur).length && done(cur).length + off(cur) === cur.sets.length) cur = null;
    if (cur) {
      const s = cur.sets[Math.min(n, cur.sets.length - 1)];
      out.push(`## ${done(cur).length || cur.rt === 'on' || a.work ? 'Now' : 'Next up'}: ${name(cur)}`, '', 'km' in s.v ? `- Run${cur.rt === 'on' ? ', being timed now' : ''}`
        : `- Set ${n + 1} of ${cur.sets.length}, target ${cur.lo}-${cur.hi} ${'reps' in s.v ? 'reps' : 's'}, rest ${F.mmss(cur.rest || 0)} between sets${s.v.kg ? `, weight set to ${s.v.kg} kg` : ''}`,
      ...cur.sets.flatMap((x, j) => x.done ? [`- Set ${j + 1}: ${setText(x.v, fields)}`] : []), ...(off(cur) ? [`- ${skipped(cur)}`] : []), `- Last time, ${last(cur)}`, ...(cur.note ? [`- Note: ${line(cur.note)}`] : []), '');
    }
    const row = i => `| ${name(i)}${done(i).length < i.sets.length ? ` (${done(i).length} of ${i.sets.length} sets${off(i) ? ', ' + skipped(i) : ''})` : ''} | ${done(i).map(s => cell(setText(s.v, fields))).join('; ')} | ${last(i)} | ${cell(i.note)} |`;
    const rows = [...[...D.hist || []].reverse().flatMap(h => h.items), ...items.filter(i => i !== cur)].filter(i => done(i).length).map(row), todo = items.filter(i => i !== cur && !done(i).length);
    if (rows.length) out.push('## Done', '', '| Exercise | Sets | Last time | Note |', '|---|---|---|---|', ...rows, '');
    if (todo.length) out.push('## Still to do', '', ...todo.map(i => { const v = i.sets[0]?.v || {}; return `- ${name(i)}: ${'km' in v ? 'run' : `${i.sets.length} x ${i.lo}-${i.hi} ${'reps' in v ? 'reps' : 's'}, rest ${F.mmss(i.rest || 0)}`}${i.skip ? `, **skipped**${why(i)}` : ''}`; }), '');
    const gone = (D.hist || []).flatMap(h => h.sk || []).map(k => `- ${name(k)}: ${k.n} of ${k.of} sets${why(k)}`);
    if (gone.length) out.push('## Skipped in the workouts already finished today', '', ...gone, '');
    if (sent.log?.length) out.push('## Changes from live.json', '', ...sent.log.map(x => `- ${x.at} ${x.no ? '**not taken over**, ' : ''}${line(x.t)}`), '');
    const notes = [a?.note, d.note].filter(Boolean).map(x => `- ${line(x)}`);
    if (notes.length) out.push('## Notes', '', ...notes, '');
    return out.join('\n');
  }
  return { build, live };
})();
globalThis.Readable = Readable;   // store.js looks for it there: a page without this file still saves
if (typeof module !== 'undefined') module.exports = Readable;
