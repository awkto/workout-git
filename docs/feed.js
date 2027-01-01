'use strict';
/* The whole log as markdown, for pasting into an AI assistant ("Copy for AI") */
const Feed = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');
  const { g, round } = E, DAYS = 120;
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dt = d => new Date(d + 'T00:00:00Z'), wd = d => WD[(dt(d).getUTCDay() + 6) % 7];
  const dshort = d => `${wd(d)} ${d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
  const cell = s => String(s).replaceAll('|', '/').replaceAll('\n', ' ');
  const mmss = s => `${Math.floor(Math.trunc(s) / 60)}:${String(Math.trunc(s) % 60).padStart(2, '0')}`;
  const weeks = p => p.to_week === null ? `${p.from_week}+` : p.from_week === p.to_week ? `${p.from_week}` : `${p.from_week}–${p.to_week}`;
  const dash = v => v == null ? '–' : g(v);
  const rule = n => '|' + '---|'.repeat(n);
  function series(vals) {
    const out = [];
    for (const v of vals) { if (out.length && out.at(-1)[0] === v) out.at(-1)[1]++; else out.push([v, 1]); }
    return out.map(([v, n]) => (v === null ? '?' : g(v)) + (n > 1 ? ` ×${n}` : '')).join(', ');
  }
  const splits = sp => sp.ends ? 'splits: ' + sp.ends.map((end,i) =>
    [end + ' km', sp.spd?.[i] && sp.spd[i] + ' km/h', sp.elapsed?.[i] && mmss(Math.round(sp.elapsed[i])), sp.hr_end?.[i] && sp.hr_end[i] + ' bpm'].filter(Boolean).join(' · ')).join(', ') : `splits every ${g(sp.step)} km: ` + [sp.sec && sp.sec.map(x => x === null ? '?' : mmss(x)).join(', '), sp.spd && `${series(sp.spd)} km/h`, sp.hr_avg && `HR avg ${series(sp.hr_avg)}`, sp.hr_max && `HR peak ${series(sp.hr_max)}`].filter(Boolean).join(', ');
  function run(e, i) {
    const at = k => e[k]?.[i] ?? null, d = at('dist') || 0, sec = e.reps[i], parts = [];
    if (d && sec) parts.push(`${mmss(sec / d)}/km, avg ${(d / sec * 3600).toFixed(1)} km/h`);
    if (at('spd_lo') !== null || at('spd_hi') !== null) parts.push(`range ${at('spd_lo') ?? '?'}–${at('spd_hi') ?? '?'} km/h`);
    if (at('incline') !== null) parts.push(`incline ${g(at('incline'))}%`);
    if (at('climb')) parts.push(`climb ${at('climb')} m`);
    const hr = [at('hr_avg') && `avg ${at('hr_avg')}`, at('hr_max') && `peak ${at('hr_max')}`].filter(Boolean).join(' / ');
    return `${g(d)} km in ${mmss(sec)}` + (parts.length ? ` (${parts.join(', ')})` : '') + (hr ? `, HR ${hr}` : '') + (at('splits') ? `, ${splits(at('splits'))}` : '');
  }
  function sets(e) {
    if (e.dist.some(Boolean)) return e.reps.map((_, i) => run(e, i)).join('; ');
    if (!e.weights.some(w => w !== null)) return e.reps.join(', ');
    return e.reps.map((r, i) => e.weights[i] == null ? `${r}` : `${g(e.weights[i])} × ${r}`).join(', ');
  }
  function duration(x) {
    if (!x.minutes) return '–';
    const span = Math.round((Date.parse(x.finished) - Date.parse(x.started)) / 6e4);
    const t = x.times ? Object.entries(x.times).filter(([k]) => k !== 'break').map(([k, m]) => `${k} ${m}`).join(', ') : '';
    return `${x.minutes} min` + (x.started && x.finished && span - x.minutes >= 3 ? ` (${span} elapsed)` : '') + (t ? `; ${t}` : '') + (x.times?.break ? `, breaks ${x.times.break} (not counted)` : '');
  }

  function markdown(st, now = new Date()) {
    const s = st.summary, plan = st.plans.find(p => p.active), unit = s.period, out = [];
    out.push('# Workout log', '', `As of ${now.toString().slice(0, 21)}. Today is ${dshort(s.today)}. Weeks run Monday–Sunday. Numbers are reps unless the note says otherwise; weights are kg (one hand for dumbbells; their volume counts both), `
      + 'RIR = reps in reserve (estimated reps left before failure).', '');
    if (plan) {
      out.push(`## Current plan: ${plan.name}`, '', (unit === 'cycle'
        ? `Starts ${dshort(plan.start)}. Progress is counted in **cycles**, not calendar weeks: a cycle ends once every required (non-optional) workout has been done once, however many days that takes, and the next cycle starts the day after. Block ranges below are in cycles. `
        : `Starts ${dshort(plan.start)}. Week ${plan.first_week} is the Mon–Sun week containing the start date. `)
        + (plan.first_week > 1 ? `Numbering starts at ${unit} ${plan.first_week}: this plan replaced an earlier one, carrying on its count (see Other plans). ` : '')
        + ((s.plan_week || 0) >= 1 ? `This is **${unit} ${s.plan_week}**.` : 'It has not started yet.'), '');
      if (plan.notes) out.push(plan.notes, '');
      if (plan.blocks.length) {
        out.push('### Blocks (stages)', '', `| ${unit === 'cycle' ? 'Cycles' : 'Weeks'} | Block | Max working sets | Target RIR | Notes |`, rule(5));
        for (const b of plan.blocks) out.push(`| ${weeks(b)} | ${b.name} | ${b.max_sets || 'as prescribed'} | ${b.rir || '–'} | ${cell(b.notes)} |`);
        out.push('');
        if (s.block) out.push(`Current block: **${s.block.name}**.`, '');
      }
      const rot = plan.schedule === 'rotation';
      if (rot && plan.days.length) {
        const seq = plan.days.filter(d => !d.optional), len = E.cycleLen(plan.goal), [n, per] = plan.goal.split('/');
        out.push('**Schedule: rotation.** Workouts follow each other in this order, then repeat: ' + seq.flatMap(d => [d.name, ...Array(plan.goal ? 0 : d.rest_after).fill('rest')]).join(' → ')
          + '. The next one is the first that is still open in the cycle, so one that was jumped over comes back unless it is skipped. Optional workouts are extras, done any day.', '');
        if (plan.goal) out.push(`**Goal: ${n} cycle${n === '1' ? '' : 's'} per ${per}**, ${E.hasDays(plan) ? 'each workout on its own weekday' : 'on any days'}. Rest days follow from the goal (${len - seq.length} in every ${len} days). `
          + 'It is a goal, not a deadline: a late session moves everything after it, and progress is counted in cycles.', '');
      }
      if (s.coming.length) out.push('### Coming sessions', '', '| Date | Workout | Cycle | |', rule(4), ...s.coming.slice(0, 8).map(c => `| ${dshort(c.date)} | ${cell(c.workout)} | ${c.cycle} | ${c.set ? 'date set by the owner' : 'expected'} |`), '');
      for (const d of plan.days) {
        const when = rot ? (d.optional ? 'optional extra' : plan.goal ? 'in the rotation' : `rest ${d.rest_after} day(s) after`) : d.weekday !== null ? WD[d.weekday] : 'any day';
        out.push(`### ${d.name} (${when}${d.optional && !rot ? ', optional' : ''})`, '', '| Exercise | Sets | Reps | Rest |', rule(4));
        for (const i of d.items) out.push(`| ${i.exercise} | ${i.sets} | ${i.rep_lo === i.rep_hi ? i.rep_lo : `${i.rep_lo}–${i.rep_hi}`}${i.unit === 'reps' ? '' : ' ' + i.unit} | ${i.rest} s |`);
        out.push('');
      }
      if (plan.phases.length) {
        out.push('| Weeks | Exercise | Days/week | Sets × reps | Per session | Per week |', rule(6));
        for (const p of plan.phases) out.push(`| ${weeks(p)} | ${p.exercise} | ${p.days} | ${p.sets} × ${p.reps} | ${p.sets * p.reps} | ${p.days * p.sets * p.reps} |`);
        out.push('');
      }
    } else out.push('## Current plan', '', 'No active plan.', '');
    if (s.current.length || s.unplanned.length) {
      out.push(`## This week (${s.current.length ? `week ${s.plan_week}, ` : ''}${dshort(s.week_start)} – ${dshort(E.addDays(s.week_start, 6))})`, '',
        '| Exercise | Target | Done | Remaining | Sessions done / planned | Mon–Sun totals |', rule(6));
      for (const r of s.current) out.push(`| ${r.exercise} | ${r.target} | ${r.done} | ${Math.max(0, r.target - r.done)} | ${r.sessions} / ${r.days} | ${r.per_day.join(' · ')} |`);
      for (const r of s.unplanned) out.push(`| ${r.exercise} (not in plan) | – | ${r.done} | – | ${r.sessions} / – | ${r.per_day.join(' · ')} |`);
      out.push('');
    }
    if (s.group_weeks.length) {
      out.push(`## Workouts, ${unit} by ${unit}`, '', `| ${unit === 'cycle' ? 'Cycle' : 'Week'} | Dates | Block | Sessions | Working sets done / planned | % | Done |`, rule(7));
      for (const r of [...s.group_weeks].reverse()) {
        const done = r.groups.filter(x => x.done_on.length).map(x => `${x.name} (${x.done_on.map(dshort).join(', ')})`).join('; ') || '–';
        const span = `${dshort(r.start)} – ${dshort(r.end)}` + (unit === 'cycle' ? ` (${r.length} days${r.closed ? '' : ', in progress'})` : '');
        out.push(`| ${r.week} | ${span} | ${r.block || '–'} | ${r.sessions_done} / ${r.sessions_planned}${r.extra_done ? ` +${r.extra_done} optional` : ''} | ${r.sets_done} / ${r.sets_planned} | ${r.pct ?? '–'}% | ${cell(done)} |`);
      }
      out.push('');
    }
    if (s.weeks.length) {
      out.push('## Plan history, week by week', '', '| Week | Dates | Exercise | Target | Done | % | Sessions / planned |', rule(7));
      for (const r of [...s.weeks].reverse()) out.push(`| ${r.week} | ${dshort(r.start)} – ${dshort(r.end)} | ${r.exercise} | ${r.target} | ${r.done} | ${r.pct}% | ${r.sessions} / ${r.days} |`);
      out.push('');
    }
    if (s.stats.length) {
      const runs = s.stats.filter(x => x.km);
      if (runs.length) {
        out.push('## Cardio, all-time', '', '| Exercise | Total km | Sessions | Longest | Best pace | First | Last |', rule(7));
        for (const x of runs) out.push(`| ${x.exercise} | ${g(x.km)} | ${x.days} | ${g(x.longest_km)} km | ${mmss(x.best_pace)}/km | ${x.first} | ${x.last} |`);
        out.push('');
      }
      out.push('## Strength, all-time', '', '| Exercise | Total reps | Days logged | Best day (reps) | Most reps in a set | Heaviest set | First | Last |', rule(8));
      for (const x of s.stats) if (!x.km) out.push(`| ${x.exercise} | ${x.total} | ${x.days} | ${x.best_day} (${x.best_day_date}) | ${x.best_set} | ${x.top_weight !== null ? `${g(x.top_weight)} kg × ${x.top_weight_reps} (${x.top_weight_date})` : '–'} | ${x.first} | ${x.last} |`);
      out.push('');
    }
    if (st.sessions.length) {
      out.push('## Workouts done (newest first)', '', '| Date | Day | Workout | Duration | Note |', rule(5));
      for (const x of st.sessions.slice(0, DAYS)) out.push(`| ${x.day} | ${wd(x.day)} | ${cell(x.name)} | ${duration(x)} | ${cell(x.note)} |`);
      out.push('');
    }
    if (st.skips?.length) out.push('## Skipped sets and exercises (newest first)', '', 'Planned, but not done that day; the reason is optional.', '', ...st.skips.slice(0, DAYS).map(x => `- ${x.day} ${x.session}: ${E.fmtSkip(x)}`), '');
    if (st.alternates?.length) out.push('## Machines that can stand in', '', 'When the usual one is busy. The plan itself stays the same.', '', '| Exercise in the plan | Usual | Alternates |', rule(3), ...st.alternates.map(a => `| ${cell(a.exercise)} | ${cell(a.usual || a.exercise)} | ${cell(a.alternates.join(', ')) || '–'} |`), '');
    if (st.diary?.length) out.push('## Diary (newest first)', '', ...st.diary.slice(0, DAYS).map(x => `- ${x.day}${x.time ? ' ' + x.time : ''} (${x.author}): ${x.text.replace(/\s+/g, ' ')}`), '');
    if (st.food_log.length) food(st, out);
    if (st.body.length) {
      const cols = Object.keys(E.BODY_FIELDS).filter(f => st.body.some(b => b[f] !== null));
      out.push('## Body measurements and sleep (newest first)', '', 'Sleep is hours slept the night before that date; water is litres drunk that day.', '',
        '| Date | ' + cols.map(f => `${E.BODY_FIELDS[f][0]} (${E.BODY_FIELDS[f][1]})`).join(' | ') + ' | Note |', rule(cols.length + 2));
      for (const b of st.body.slice(0, DAYS)) out.push(`| ${b.day} | ${cols.map(f => dash(b[f])).join(' | ')} | ${cell(b.note)} |`);
      out.push('');
    }
    if (st.scans.length) scans(st.scans.slice(0, 6).reverse(), out);
    const cutoff = E.addDays(s.today, -DAYS), recent = st.entries.filter(e => e.day >= cutoff);
    out.push(`## Entries, last ${DAYS} days (${recent.length} of ${st.entries.length} total, newest first)`, '');
    if (recent.length) {
      out.push('| Date | Day | Workout | Exercise | Sets (kg × reps, or runs) | RIR per set | Rest after each set | Total reps | Volume kg | Note |', rule(10));
      for (const e of recent) out.push(`| ${e.day} | ${wd(e.day)} | ${cell(e.session || '–')} | ${e.exercise}${e.instead_of ? ` (instead of ${cell(e.instead_of)})` : ''} | ${sets(e)} | ${e.rir.map(x => x ?? '–').join(', ') || '–'} | `
        + `${e.rest.map(x => x === null ? '–' : mmss(x)).join(', ') || '–'} | ${e.km ? '–' : e.total} | ${e.volume ? g(e.volume) : '–'} | ${cell(e.note)} |`);
    } else out.push('No entries yet.');
    const others = st.plans.filter(p => !p.active);
    if (others.length) {
      out.push('', '## Other (inactive) plans', '');
      for (const p of others) out.push(`- ${p.name} (${p.start} – ${p.ends || 'open'}, inactive): ` + p.phases.map(x => `weeks ${weeks(x)} ${x.exercise} ${x.days}×/wk ${x.sets}×${x.reps}`).join('; '));
    }
    return out.join('\n') + '\n';
  }

  function food(st, out) {
    const t = st.protein_target, byName = new Map(st.foods.map(f => [f.name.toLowerCase(), f])), days = new Map(), keys = Object.keys(E.NUTRIENTS);
    for (const f of st.food_log) { if (!days.has(f.day)) days.set(f.day, []); days.get(f.day).push(f); }
    out.push('## Food and protein (newest first)', '', `Daily protein target ${t.grams} g (${g(t.per_kg)} g/kg × ${g(t.kg || E.FALLBACK_KG)} kg${t.kg ? '' : ', no weigh-in yet'}). `
      + "Day totals are servings × the food's values per serving; '+?' means some foods that day have no value entered yet.", '',
    '### Foods (per serving)', '', '| Food | Serving | Protein g | kcal | Carbs g | Fat g |', rule(6));
    for (const f of st.foods) out.push(`| ${cell(f.name)} | ${cell(f.serving || '–')} | ${keys.map(k => dash(f[k])).join(' | ')} |`);
    out.push('', '### Days', '', '| Date | Day | Protein g | % of protein target | kcal | Carbs g | Fat g | Foods (servings) |', rule(8));
    for (const d of [...days.keys()].sort().reverse().slice(0, DAYS)) {
      const list = days.get(d), tot = {}, raw = {};
      for (const k of keys) {
        const vals = list.map(f => byName.get(f.name.toLowerCase())?.[k] ?? null);
        raw[k] = round(vals.reduce((a, v, i) => a + (v === null ? 0 : v * list[i].servings), 0));
        tot[k] = vals.every(v => v === null) ? '–' : raw[k] + (vals.includes(null) ? ' +?' : '');
      }
      out.push(`| ${d} | ${wd(d)} | ${tot.protein} | ${tot.protein === '–' ? '–' : round(100 * raw.protein / t.grams) + '%'} | ${tot.kcal} | ${tot.carbs} | ${tot.fat} | ${cell(list.map(f => `${f.name} ×${g(f.servings)}`).join(', '))} |`);
    }
    out.push('');
  }
  function scans(list, out) {
    const two = list.length > 1;
    const val = (m, x) => x.range ? (m[x.key + '_lo'] == null && m[x.key + '_hi'] == null ? null : `${m[x.key + '_lo'] == null ? '?' : g(m[x.key + '_lo'])}–${m[x.key + '_hi'] == null ? '?' : g(m[x.key + '_hi'])}`) : m[x.key] == null ? null : g(m[x.key]);
    out.push('## Body scans (oldest first)', '', "Full body-composition scans (bioimpedance). Device estimates: small changes can be hydration or measurement noise. Recommendations are the device's, not targets the owner set.", '',
      '| Measurement | ' + list.map(s => s.day + (s.time ? ' ' + s.time : '')).join(' | ') + (two ? ' | Change (last two) |' : ' |'), rule(list.length + 1 + (two ? 1 : 0)));
    let group = null;
    for (const m of E.SCAN_METRICS) {
      const vals = list.map(s => val(s.metrics, m));
      if (vals.every(v => v === null)) continue;
      if (m.group !== group) out.push(`| **${group = m.group}** |` + ' |'.repeat(list.length) + (two ? ' |' : ''));
      let row = `| ${m.label}${m.unit ? ` (${m.unit})` : ''} | ${vals.map(v => v ?? '–').join(' | ')} |`;
      if (two) { const a = list.at(-2).metrics[m.key], b = list.at(-1).metrics[m.key]; row += a != null && b != null ? ` ${b - a >= 0 ? '+' : ''}${g(b - a, 3)} |` : ' |'; }
      out.push(row);
    }
    const notes = list.filter(s => s.note).map(s => `- ${s.day} (${s.source}): ${s.note}`);
    out.push('', ...(notes.length ? [...notes, ''] : []));
  }
  return { markdown, sets, duration, mmss, dshort, wd, cell };
})();
if (typeof module !== 'undefined') module.exports = Feed;
