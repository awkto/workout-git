'use strict';
/* The app's rules: checks what is saved, and works out plans, cycles, totals and records.
   Pure functions over a "db" object (one list per file in the data folder), no network and no DOM,
   so it runs the same in the browser and in Node (tests, scripts/check-data.js). */
const Engine = (() => {
  class Bad extends Error { constructor(m) { super(m); this.status = 400; } }
  class Missing extends Error { constructor(m = 'not found') { super(m); this.status = 404; } }

  const TABLES = ['entries', 'plans', 'sessions', 'body', 'scans', 'foods', 'food_log', 'diary', 'schedule', 'skips', 'alternates', 'settings', 'app'];
  const OBJECTS = ['settings', 'app'];   // one object instead of a list. app: the phone app's own settings
  const SCHEDULES = ['weekdays', 'rotation'], WEEK_MODES = ['calendar', 'cycles'], UNITS = ['reps', 'sec', 'min', 'km'];
  // per-set lists besides reps/weights/rir: [label, whole number?, max]
  const CARDIO = {
    dist: ['distance (km)', false, 300], spd_lo: ['min speed (km/h)', false, 60], spd_hi: ['max speed (km/h)', false, 60],
    incline: ['incline (%)', false, 40], hr_avg: ['average HR', true, 250], hr_max: ['peak HR', true, 250],
    climb: ['climb (m)', true, 9000], rest: ['rest (s)', true, 3600],
  };
  const SPLIT_FIELDS = {
    ends: ['split end (km)', false, 300], elapsed: ['split seconds', false, 360000], hr_end: ['HR at split', true, 300],
    spd: ['split speed (km/h)', false, 60], hr_avg: ['split average HR', true, 250], hr_max: ['split peak HR', true, 250], sec: ['split time (s)', true, 36000] };
  const MAX_SPLITS = 1000;
  const BODY_FIELDS = {
    weight: ['Weight', 'kg', 400], waist: ['Waist', 'cm', 300], body_fat: ['Body fat', '%', 80],
    muscle: ['Skeletal muscle', 'kg', 200], visceral: ['Visceral fat', 'level', 60],
    fat_mass: ['Fat mass', 'kg', 300], lean_mass: ['Lean mass', 'kg', 300],
    sleep: ['Sleep', 'h', 24], water: ['Water', 'L', 20],
  };
  const COMPOSITION = ['body_fat', 'fat_mass', 'lean_mass'];
  const SCAN_METRICS = [
    ['General', [['weight', 'Weight', 'kg', 400], ['height', 'Height', 'cm', 250], ['age', 'Age', 'years', 120],
      ['bio_age', 'Bio age', 'years', 120], ['bwi', 'BWI score', '/10', 10]]],
    ['Body composition', [['lean_mass', 'Lean body mass', 'kg', 300], ['skeletal_muscle', 'Skeletal muscle mass', 'kg', 200],
      ['protein', 'Protein', 'kg', 100], ['mineral', 'Mineral', 'kg', 50], ['body_water', 'Total body water', 'kg', 200],
      ['fat_mass', 'Body fat mass', 'kg', 300], ['body_fat', 'Body fat', '%', 80],
      ['subcut_fat', 'Subcutaneous fat mass', 'kg', 300], ['visceral_mass', 'Visceral fat mass', 'kg', 50],
      ['visceral_area', 'Visceral fat area', 'cm²', 1000], ['visceral_level', 'Visceral fat level', 'level', 60],
      ['icf', 'Intracellular fluid', 'kg', 200], ['ecf', 'Extracellular fluid', 'kg', 200]]],
    ['Segmental lean', [['lean_arm_l', 'Left arm lean', 'kg', 50], ['lean_arm_r', 'Right arm lean', 'kg', 50],
      ['lean_torso', 'Torso lean', 'kg', 150], ['lean_leg_l', 'Left leg lean', 'kg', 80], ['lean_leg_r', 'Right leg lean', 'kg', 80]]],
    ['Segmental fat', [['fat_arm_l', 'Left arm fat', 'kg', 50], ['fat_arm_r', 'Right arm fat', 'kg', 50],
      ['fat_torso', 'Torso fat', 'kg', 150], ['fat_leg_l', 'Left leg fat', 'kg', 80], ['fat_leg_r', 'Right leg fat', 'kg', 80]]],
    ['Waist and metabolism', [['abdominal', 'Abdominal circumference', 'cm', 300], ['whr', 'Waist-to-hip ratio', '', 3],
      ['bmr', 'Basal metabolic rate', 'kcal', 10000], ['tee', 'Total energy expenditure', 'kcal', 15000]]],
    ['Recommendations', [['rec_kcal', 'Daily calories', 'kcal', 10000, true], ['rec_protein', 'Protein', 'g', 1000, true],
      ['rec_carbs', 'Carbohydrates', 'g', 2000, true], ['rec_fat', 'Fat', 'g', 1000, true]]],
  ].flatMap(([group, items]) => items.map(([key, label, unit, hi, range]) => ({ key, label, unit, group, hi, range: !!range })));
  const SCAN_KEYS = {};
  for (const m of SCAN_METRICS) {
    if (m.range) { SCAN_KEYS[m.key + '_lo'] = [m.label + ' (low)', m.hi]; SCAN_KEYS[m.key + '_hi'] = [m.label + ' (high)', m.hi]; }
    else SCAN_KEYS[m.key] = [m.label, m.hi];
  }
  const NUTRIENTS = { protein: ['Protein', 'g', 300], kcal: ['Calories', 'kcal', 5000], carbs: ['Carbs', 'g', 1000], fat: ['Fat', 'g', 500] };
  const SETTINGS = { protein_per_kg: [1.6, 0.5, 4] };   // default, min, max
  const FALLBACK_KG = 75;

  /* ---------- small helpers ---------- */
  const lc = s => String(s ?? '').toLowerCase();
  const blank = v => v === null || v === undefined || v === '';
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const squash = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  // round to n decimals; exact halves go to the even digit
  function round(x, n = 0) {
    const p = 10 ** n, s = x * p;
    if (Math.abs(s % 1) === 0.5 && Number.isInteger(x * 2 ** (n + 1))) { const f = Math.floor(s); return (f % 2 === 0 ? f : f + 1) / p; }
    return Number(x.toFixed(n)) || 0;
  }
  function parseNum(v) {
    const s = String(v).trim();
    return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN;
  }
  function num(v, label, lo, hi) {
    const x = parseNum(String(v).replace(',', '.'));
    if (Number.isNaN(x)) throw new Bad(`${label} must be a number`);
    if (x < lo || x > hi) throw new Bad(`${label} out of range`);
    return x;
  }
  function int(v, name, lo = 0, hi = 100000, allowNone = false) {
    if (allowNone && blank(v)) return null;
    const n = typeof v === 'number' ? Math.trunc(v) : /^\s*[+-]?\d+\s*$/.test(String(v)) ? Number(v) : NaN;
    if (!Number.isFinite(n)) throw new Bad(`${name} must be a whole number`);
    if (n < lo || n > hi) throw new Bad(`${name} must be between ${lo} and ${hi}`);
    return n;
  }

  /* ---------- dates: ISO day strings, counted in UTC so daylight saving never shifts a day ---------- */
  const toMs = d => Date.parse(d + 'T00:00:00Z');
  const toDay = ms => new Date(ms).toISOString().slice(0, 10);
  const addDays = (d, n) => toDay(toMs(d) + n * 864e5);
  const dayDiff = (a, b) => Math.round((toMs(b) - toMs(a)) / 864e5);
  const weekdayMon = d => (new Date(toMs(d)).getUTCDay() + 6) % 7;
  const monday = d => addDays(d, -weekdayMon(d));
  function parseDay(v) {
    const s = String(v);
    if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number.isNaN(toMs(s)) || toDay(toMs(s)) !== s) throw new Bad(`bad date: ${s}`);
    return s;
  }

  /* ---------- parsing what people type ---------- */
  // [20,18,15], "20,18,15", "3x20", or "20" (+ sets); times as m:ss become seconds
  function parseReps(v, sets) {
    let reps;
    if (Array.isArray(v)) reps = v.map(x => int(x, 'reps'));
    else {
      const s = lc(v).replace(/\s+/g, '');
      let m;
      if (s.includes(':')) reps = s.split(/[,/+]/).map(t => {
        const x = t.match(/^(\d+):([0-5]\d)$/);
        if (!x) throw new Bad('time: use m:ss, e.g. 12:00');
        return +x[1] * 60 + +x[2];
      });
      else if ((m = s.match(/^(\d+)[x×*](\d+)$/))) { if (+m[1] > 100) throw new Bad('reps out of range'); reps = Array(+m[1]).fill(+m[2]); }
      else if (/^\d+(?:[,/+]\d+)+$/.test(s)) reps = s.split(/[,/+]/).map(Number);
      else if (/^\d+$/.test(s)) reps = Array(blank(sets) ? 1 : int(sets, 'sets', 1, 100)).fill(+s);
      else throw new Bad('reps: use 20, 3x20 or 20,18,15');
    }
    if (!reps.length || reps.length > 100 || reps.some(r => r < 0 || r > 100000)) throw new Bad('reps out of range');
    return reps;
  }
  // optional numbers per set: a list, "60,60,57.5", "60" (all sets) or "". Fewer values than sets: the last carries on
  function parsePerSet(v, n, name, whole, hi) {
    let raw;
    if (Array.isArray(v)) raw = v.map(x => x == null ? '' : String(x));
    else { const s = lc(v).replace(/\s+/g, '').replaceAll('kg', ''); raw = s ? s.split(/[,/;]/) : []; }
    const out = raw.map(x => {
      if (x === '' || x === '-' || x === 'bw') return null;
      const val = whole && !/^[+-]?\d+$/.test(x) ? NaN : parseNum(x);
      if (Number.isNaN(val)) throw new Bad(`${name}: use a number per set, e.g. 60,60,57.5`);
      if (val < 0 || val > hi) throw new Bad(`${name} out of range`);
      return round(val, name === 'distance (km)' ? 6 : 2);
    });
    if (!out.some(x => x !== null)) return [];
    if (out.length > n) throw new Bad(`${name}: ${out.length} values for ${n} sets`);
    while (out.length < n) out.push(out.at(-1));
    return out;
  }
  // splits of each run: one item per set, null or {step: km, spd: [...], sec: [...], hr_avg: [...], hr_max: [...]}
  function parseSplits(v, dists) {
    if (typeof v === 'string') {
      try { v = v.trim() ? JSON.parse(v) : null; } catch { throw new Bad('splits: send a list with one item per set'); }
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) v = Object.keys(v).length ? [v] : null;
    if (!v || v.length === 0) return [];
    if (!Array.isArray(v)) throw new Bad('splits: send a list with one item per set');
    if (v.length > dists.length) throw new Bad(`splits: ${v.length} items for ${dists.length} sets`);
    const out = v.map((sp, i) => parseSplit(sp, dists[i], i));
    if (!out.some(Boolean)) return [];
    while (out.length < dists.length) out.push(null);
    return out;
  }
  function parseSplit(sp, dist, i) {
    if (sp == null || sp === '' || (typeof sp === 'object' && !Object.keys(sp).length)) return null;
    const where = `set ${i + 1} splits`;
    if (typeof sp !== 'object' || Array.isArray(sp)) throw new Bad(`${where}: use an object like {"step": 1, "spd": [8, 8.5, 9]}`);
    const extra = Object.keys(sp).filter(k => k !== 'step' && !has(SPLIT_FIELDS, k)).sort();
    if (extra.length) throw new Bad(`${where}: unknown field '${extra[0]}'`);
    const lists = {};
    for (const [k, [label, whole, hi]] of Object.entries(SPLIT_FIELDS)) {
      let raw = sp[k];
      if (typeof raw === 'string') raw = raw.trim().split(/[,;/\s]+/).filter(Boolean);
      if (raw == null) continue;
      if (!Array.isArray(raw)) throw new Bad(`${where}: ${k} must be a list, one value per split`);
      const vals = raw.map(x => {
        if (x === null || x === '' || x === '-') return null;
        const val = whole && !/^\d+$/.test(String(x)) ? NaN : parseNum(x);
        if (Number.isNaN(val)) throw new Bad(`${label}: use a number per split, e.g. 8, 8.5, 9`);
        if (val <= 0 || val > hi) throw new Bad(`${label} out of range`);
        return round(val, k === 'ends' || k === 'elapsed' ? 6 : 2);
      });
      if (vals.some(x => x !== null)) lists[k] = vals;
    }
    const keys = Object.keys(lists);
    if (!keys.length) return null;
    const n = lists[keys[0]].length;
    if (keys.some(k => lists[k].length !== n)) throw new Bad(`${where}: ${keys.map(k => `${lists[k].length} ${k}`).join(', ')} values: give one per split`);
    if (n > MAX_SPLITS) throw new Bad(`${where}: at most ${MAX_SPLITS} splits`);
    let step = blank(sp.step) ? 1 : parseNum(sp.step);
    if (Number.isNaN(step)) throw new Bad(`${where}: step must be a distance in km, e.g. 1, 0.5 or 0.1`);
    if (step < 0.01 || step > 100) throw new Bad(`${where}: step must be between 0.01 and 100 km`);
    step = round(step, 3);
    if (!dist) throw new Bad(`${where}: the run needs a distance`);
    if (lists.ends) {
      if (lists.ends.some((x,j) => x == null || x <= (lists.ends[j-1] || 0)) || Math.abs(lists.ends.at(-1) - dist) > 1e-5)
        throw new Bad(`${where}: split marks must increase and end at the run distance`);
      if (!lists.spd && !lists.elapsed) throw new Bad(`${where}: split marks need speeds or times`);
    } else if (!((n - 1) * step + 1e-6 < dist && dist <= n * step + step * 0.1 + 1e-6))
      throw new Bad(`${where}: ${n} splits of ${g(step)} km don't fit ${g(dist)} km (that is ${Math.max(1, Math.ceil((dist - 1e-6) / step))} splits)`);
    (lists.hr_avg || []).forEach((a, j) => {
      const m = lists.hr_max?.[j];
      if (a != null && m != null && a > m) throw new Bad(`${where}: split ${j + 1} average HR is above its peak`);
    });
    return lists.ends ? lists : { step, ...lists };
  }

  /* ---------- the db ---------- */
  function emptyDb() { return { entries: [], plans: [], sessions: [], body: [], scans: [], foods: [], food_log: [], diary: [], schedule: [], skips: [], alternates: [], settings: {}, app: {} }; }
  const clone = x => JSON.parse(JSON.stringify(x));

  // Files may be edited by hand or by an assistant: fill in ids that are missing or used twice.
  function normalise(db) {
    const out = { ...emptyDb(), ...db };
    for (const t of TABLES) {
      if (OBJECTS.includes(t)) { if (!out[t] || typeof out[t] !== 'object' || Array.isArray(out[t])) throw new Error(`${t}.json must be an object`); continue; }
      if (!Array.isArray(out[t])) throw new Error(`${t}.json must be a list`);
      if (['body', 'scans', 'alternates'].includes(t)) continue;
      if (DAY.includes(t)) for (const r of out[t]) if (r && 'ref' in r && !refOk(t, r.ref)) delete r.ref;       // a broken one is no use: the name counts then
      const seen = new Set();
      let max = out[t].reduce((m, r) => Number.isInteger(r?.id) ? Math.max(m, r.id) : m, 0);
      for (const r of out[t]) { if (!Number.isInteger(r.id) || seen.has(r.id)) r.id = ++max; seen.add(r.id); }
    }
    return out;
  }
  // one record per line, so each change is a small, readable diff
  function serialise(table, value) {
    if (OBJECTS.includes(table) || table === 'plans') return JSON.stringify(value, null, 2) + '\n';
    return value.length ? '[\n' + value.map(r => JSON.stringify(r)).join(',\n') + '\n]\n' : '[]\n';
  }

  function canonExercise(db, name, extra) {
    name = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60) throw new Bad('exercise name required (max 60 chars)');
    const k = lc(name);
    const hit = db.entries.find(e => lc(e.exercise) === k)?.exercise
      ?? db.plans.flatMap(p => p.phases || []).find(p => lc(p.exercise) === k)?.exercise
      ?? db.plans.flatMap(p => p.days || []).flatMap(d => d.items || []).find(i => lc(i.exercise) === k)?.exercise ?? name;
    if (!extra) return hit;
    if (!extra.has(k)) extra.set(k, hit);
    return extra.get(k);
  }

  /* ---------- writes ---------- */
  function saveEntry(db, body, ctx, id) {
    const day = parseDay(body.day), exercise = canonExercise(db, body.exercise);
    const reps = parseReps(body.reps, body.sets), n = reps.length;
    const weights = parsePerSet(body.weights, n, 'weight (kg)', false, 1000);
    const rir = parsePerSet(body.rir, n, 'RIR', true, 20);
    const old = id != null ? db.entries.find(e => e.id === id) : null;
    if (id != null && !old) throw new Missing();
    // a list left out of an update keeps what is stored
    const keep = k => has(body, k) || !old ? body[k] : (old[k] || []).slice(0, n);
    const cardio = {};
    for (const [k, [label, whole, hi]] of Object.entries(CARDIO)) cardio[k] = parsePerSet(keep(k), n, label, whole, hi);
    const splits = parseSplits(keep('splits'), cardio.dist.length ? cardio.dist : Array(n).fill(null));
    splits.forEach((sp, i) => {   // the speed range follows the splits unless this request gives one
      const spd = (sp?.spd || []).filter(x => x !== null);
      if (!spd.length) return;
      for (const [k, v] of [['spd_lo', Math.min(...spd)], ['spd_hi', Math.max(...spd)]]) {
        if (!cardio[k].length) cardio[k] = Array(n).fill(null);
        if (!has(body, k) || cardio[k][i] === null) cardio[k][i] = v;
      }
    });
    cardio.spd_lo.forEach((lo, i) => { const hi = cardio.spd_hi[i]; if (lo != null && hi != null && lo > hi) throw new Bad(`set ${i + 1}: min speed is above max speed`); });
    const rec = { id: old ? old.id : ctx.id, day, session: squash(body.session, 60), exercise, reps };
    for (const [k, v] of Object.entries({ weights, rir, ...cardio, splits })) if (v.length) rec[k] = v;
    const io = has(body, 'instead_of') || !old ? body.instead_of : old.instead_of;     // the exercise of the plan this one was done for
    if (io && lc(canonExercise(db, io)) !== lc(exercise)) rec.instead_of = canonExercise(db, io);
    const device = squash(has(body, 'device') || !old ? body.device : old.device, 40); if (device) rec.device = device;     // what a run was recorded with
    if (old?.app) rec.app = old.app;
    if (old?.ref) rec.ref = old.ref;
    rec.note = text(body.note, 500);
    rec.created = old?.created || ctx.at;
    if (old) db.entries[db.entries.indexOf(old)] = rec; else put(db.entries, rec);
    return entryOut(rec);
  }
  function put(list, rec) { const i = list.findIndex(r => r.id === rec.id); if (i >= 0) list[i] = rec; else list.push(rec); }

  function savePlan(db, body, ctx, id) {
    const name = text(body.name, 80) || 'Plan', start = parseDay(body.start), notes = text(body.notes, 5000);
    const schedule = body.schedule || 'weekdays', weeks = body.weeks || 'calendar';
    if (!SCHEDULES.includes(schedule)) throw new Bad('schedule must be weekdays or rotation');
    if (!WEEK_MODES.includes(weeks)) throw new Bad('weeks must be calendar or cycles');
    const first_week = int(body.first_week || 1, 'first week/cycle', 1, 1000);
    const ends = body.ends ? parseDay(body.ends) : null;
    if (ends && ends < start) throw new Bad('the plan ends before it starts');
    const seen = new Map();
    const range = (x, what) => {
      const from_week = int(x.from_week, `${what} from week`, 1, 1000), to_week = int(x.to_week, `${what} to week`, 1, 1000, true);
      if (to_week !== null && to_week < from_week) throw new Bad(`${what}: 'to week' is before 'from week'`);
      return { from_week, to_week };
    };
    const phases = (body.phases || []).map((p, i) => ({
      exercise: canonExercise(db, p.exercise, seen), ...range(p, `phase ${i + 1}`),
      days: int(p.days, 'days/week', 1, 7), sets: int(p.sets, 'sets', 1, 100), reps: int(p.reps, 'reps', 1, 100000),
    }));
    const days = (body.days || []).map((d, i) => {
      const dname = squash(d.name, 60);
      if (!dname) throw new Bad(`workout ${i + 1}: name required`);
      return {
        name: dname, weekday: int(d.weekday, 'weekday', 0, 6, true), rest_after: int(d.rest_after || 0, 'rest days after', 0, 7), optional: !!d.optional,
        items: (d.items || []).map((it, j) => {
          const rep_lo = int(it.rep_lo, 'reps from', 1, 100000), rep_hi = int(it.rep_hi, 'reps to', 1, 100000, true) || rep_lo;
          if (rep_hi < rep_lo) throw new Bad(`${dname}, exercise ${j + 1}: rep range is backwards`);
          const unit = it.unit || 'reps';
          if (!UNITS.includes(unit)) throw new Bad(`unit must be one of ${UNITS.join(', ')}`);
          return { exercise: canonExercise(db, it.exercise, seen), sets: int(it.sets, 'sets', 1, 100), rep_lo, rep_hi, unit, rest: int(blank(it.rest) ? 90 : it.rest, 'rest (s)', 0, 3600) };
        }),
      };
    });
    const blocks = (body.blocks || []).map((b, i) => ({
      name: text(b.name, 60) || `Block ${i + 1}`, ...range(b, `block ${i + 1}`),
      max_sets: int(b.max_sets, 'max sets', 1, 100, true), rir: text(b.rir, 20), notes: text(b.notes, 1000),
    }));
    const old = id != null ? db.plans.find(p => p.id === id) : null;
    if (id != null && !old) throw new Missing();
    // not mentioned: stays as it is, so an older page or an assistant can't lose it by accident
    const goal = String((has(body, 'goal') ? body.goal : old?.goal) || ''), fixed_days = !!(has(body, 'fixed_days') ? body.fixed_days : old?.fixed_days);
    const m = goal.match(/^([1-9]\d?)\/(week|month)$/);
    if (goal && (!m || m[1] * days.filter(d => !d.optional).length > (m[2] === 'week' ? 7 : 30))) throw new Bad('goal must be like 1/week or 3/month (cycles), with at most one session a day');
    const rec = { id: old ? old.id : ctx.id, name, start, ends, active: !!body.active, schedule, weeks, first_week, ...(goal ? { goal } : {}), ...(fixed_days ? { fixed_days } : {}), notes, days, blocks, phases };
    if (rec.active) for (const p of db.plans) p.active = false;
    if (old) db.plans[db.plans.indexOf(old)] = rec; else put(db.plans, rec);
    return { id: rec.id };
  }

  // a date or a skip for one workout of one cycle. Neither = back to the expected date (the record goes)
  function saveSchedule(db, body, ctx) {
    const plan = db.plans.find(p => blank(body.plan_id) ? p.active : p.id === +body.plan_id), d = planSeq(plan).find(d => lc(d.name) === lc(squash(body.workout, 60)));
    if (!d) throw new Bad('workout must be a non-optional workout of the plan, by its exact name');
    const cycle = int(body.cycle, 'cycle', 1, 10000), skip = !!body.skip, date = !skip && body.date ? parseDay(body.date) : null;
    const rest = marksOf(db, plan).filter(m => m.cycle !== cycle || m.workout !== d.name), old = db.schedule.find(m => (m.plan_id ?? plan.id) === plan.id && m.cycle === cycle && lc(m.workout) === lc(d.name));
    if (skip && rest.filter(m => m.cycle === cycle && m.skip).length + 1 >= planSeq(plan).length) throw new Bad("a cycle needs at least one workout that isn't skipped");
    db.schedule = db.schedule.filter(m => (m.plan_id ?? plan.id) !== plan.id || m.cycle !== cycle || lc(m.workout) !== lc(d.name));
    if (skip || date) db.schedule.push({ id: old?.id ?? ctx.id, plan_id: plan.id, cycle, workout: d.name, ...(skip ? { skip } : { date }) });
    return { ok: true };
  }
  // the dates and skips of a plan. Written by hand they may be odd: what can't be right is left out
  function marksOf(db, plan) {
    const out = new Map(), seq = planSeq(plan);
    for (const m of plan ? db.schedule : []) {
      const d = seq.find(d => lc(d.name) === lc(m.workout)), key = m.cycle + '|' + d?.name, day = /^\d{4}-\d\d-\d\d$/.test(m.date || '') && toMs(m.date) === toMs(m.date);
      if ((m.plan_id ?? (plan.active ? plan.id : null)) !== plan.id || !d || !Number.isInteger(m.cycle)) continue;
      if (m.skip ? [...out.values()].filter(x => x.cycle === m.cycle && x.skip && x.workout !== d.name).length + 1 < seq.length : day) out.set(key, { cycle: m.cycle, workout: d.name, date: m.skip ? null : m.date, skip: !!m.skip });
    }
    return [...out.values()];
  }

  const bodyRow = r => ({ day: r.day, ...Object.fromEntries(Object.keys(BODY_FIELDS).map(k => [k, r[k] ?? null])), note: r.note || '' });
  function saveBody(db, body) {
    const day = parseDay(body.day), vals = {};
    for (const [f, [label, , hi]] of Object.entries(BODY_FIELDS)) {
      if (!has(body, f) || body[f] === '' || body[f] === undefined) continue;
      if (body[f] === null) { vals[f] = null; continue; }
      const v = parseNum(String(body[f]).replace(',', '.'));
      if (Number.isNaN(v)) throw new Bad(`${label} must be a number`);
      if (v <= 0 || v > hi) throw new Bad(`${label} out of range`);
      vals[f] = round(v, 2);
    }
    if (!blank(body.lean_pct) && !has(vals, 'body_fat')) vals.body_fat = round(100 - num(body.lean_pct, 'Lean %', 20, 100), 2);
    if (has(body, 'note')) vals.note = text(body.note, 1000);
    if (!Object.keys(vals).length) throw new Bad('nothing to save');
    let row = db.body.find(b => b.day === day);
    composition(row, vals);
    if (!row) db.body.push(row = { day });
    for (const [k, v] of Object.entries(vals)) if (v === null || v === '') delete row[k]; else row[k] = v;
    return bodyRow(row);
  }
  // keep weight = fat + lean and fat % = fat / weight, from whichever of them was sent
  function composition(old, vals) {
    let { weight: w = null, body_fat: p = null, fat_mass: f = null } = vals;
    const l = vals.lean_mass ?? null;
    if (!COMPOSITION.some(k => vals[k] != null)) {
      if (w !== null && old?.body_fat != null) p = old.body_fat; else return;
    }
    if (w === null) {
      if (f !== null && l !== null) w = f + l;
      else if (p !== null && f !== null) w = f * 100 / p;
      else if (p !== null && l !== null) w = l * 100 / (100 - p);
      else if (old?.weight != null) w = old.weight;
      else throw new Bad('enter your weight too, so fat and lean can be worked out');
    }
    if (p !== null) { if (p < 1 || p > 80) throw new Bad('Fat % out of range'); f = w * p / 100; }
    else if (f !== null) { if (f >= w) throw new Bad('fat mass must be less than weight'); }
    else { if (l >= w) throw new Bad('lean mass must be less than weight'); f = w - l; }
    Object.assign(vals, { weight: round(w, 2), fat_mass: round(f, 2), lean_mass: round(w - f, 2), body_fat: round(100 * f / w, 2) });
  }

  const scanRow = r => ({ day: r.day, time: r.time || '', source: r.source || '', metrics: { ...(r.metrics || {}) }, note: r.note || '' });
  function saveScan(db, body) {
    const day = parseDay(body.day), raw = body.metrics || {}, metrics = {};
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new Bad('metrics must be an object');
    for (const [k, v] of Object.entries(raw)) {
      if (!has(SCAN_KEYS, k)) throw new Bad(`unknown scan metric ${k}`);
      if (v == null || String(v).trim() === '') continue;
      metrics[k] = round(num(v, SCAN_KEYS[k][0], 0, SCAN_KEYS[k][1]), 3);
    }
    for (const m of SCAN_METRICS) if (m.range && metrics[m.key + '_lo'] > metrics[m.key + '_hi']) throw new Bad(`${m.label} (low) is above the high end`);
    if (!Object.keys(metrics).length) throw new Bad('enter at least one measurement');
    const time = String(body.time || '').trim();
    if (time && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) throw new Bad('time must be HH:MM');
    const rec = { day, time, source: squash(body.source || 'Body scan', 60), metrics, note: text(body.note, 1000) };
    if (has(metrics, 'weight')) {   // the scan also fills that day's Body row
      const sync = { day, weight: metrics.weight };
      for (const [src, dst] of [['fat_mass', 'fat_mass'], ['skeletal_muscle', 'muscle'], ['visceral_level', 'visceral']]) if (has(metrics, src)) sync[dst] = metrics[src];
      if (!has(metrics, 'fat_mass') && has(metrics, 'lean_mass')) sync.lean_mass = metrics.lean_mass;
      if (!has(sync, 'fat_mass') && !has(sync, 'lean_mass') && has(metrics, 'body_fat')) sync.body_fat = metrics.body_fat;
      saveBody(db, sync);
    }
    const i = db.scans.findIndex(s => s.day === day);
    if (i >= 0) db.scans[i] = rec; else db.scans.push(rec);
    return scanRow(rec);
  }

  const sessionRow = r => ({ id: r.id, day: r.day, name: r.name, minutes: r.minutes ?? null, started: r.started || null, finished: r.finished || null, note: r.note || '', times: r.times || null });
  function saveSession(db, body, ctx) {
    const day = parseDay(body.day), name = squash(body.name, 60), vals = {};
    if (!name) throw new Bad('workout name is required');
    if (has(body, 'minutes')) vals.minutes = blank(body.minutes) ? null : Math.trunc(num(body.minutes, 'minutes', 1, 600));
    for (const k of ['started', 'finished']) if (has(body, k)) {
      if (body[k] && Number.isNaN(Date.parse(body[k]))) throw new Bad(`bad ${k} time`);
      vals[k] = body[k] || null;
    }
    if (has(body, 'note')) vals.note = text(body.note, 2000);
    if (has(body, 'times')) {   // minutes per group and break, e.g. {"Weights":50,"Run":30,"break":10}
      const t = Object.entries(body.times || {}).map(([k, v]) => [String(k).slice(0, 30), Math.trunc(num(v, 'minutes', 0, 1440))]);
      vals.times = t.length ? Object.fromEntries(t) : null;
    }
    let row = db.sessions.find(s => s.day === day && s.name === name);
    if (!row) put(db.sessions, row = { id: ctx.id, day, name });
    Object.assign(row, vals);
    return sessionRow(row);
  }

  /* ---------- the phone app ---------- */
  const uidOk = u => { if (!/^[A-Za-z0-9_-]{2,60}$/.test(u || '')) throw new Bad('bad id'); return u; };
  // one gym day from the phone. Sending it again replaces it, and its records keep their ids
  // sets, or a whole exercise, that were planned for a workout and not done
  const skipRow = r => ({ id: r.id, day: r.day, session: r.session || '', exercise: r.exercise, skipped: r.skipped, planned: r.planned || r.skipped, reason: r.reason || '' });
  function saveSkip(db, body, ctx, id) {
    const day = parseDay(body.day), session = squash(body.session, 60), old = id != null ? db.skips.find(r => r.id === id) : null;
    if (id != null && !old) throw new Missing();
    if (!session) throw new Bad('session is required');
    const skipped = Math.trunc(num(body.skipped, 'skipped sets', 1, 100)), planned = Math.trunc(num(body.planned || skipped, 'planned sets', 1, 100));
    if (skipped > planned) throw new Bad('more sets skipped than planned');
    const rec = { id: old ? old.id : ctx.id, day, session, exercise: canonExercise(db, body.exercise), skipped, planned, reason: squash(body.reason, 200), ...(old?.app ? { app: old.app, ref: old.ref } : {}) };
    if (old) db.skips[db.skips.indexOf(old)] = rec; else put(db.skips, rec);
    return skipRow(rec);
  }
  // 'Plank, all 3 sets (sore)'
  const fmtSkip = x => `${x.exercise}, ${x.planned > 1 ? (x.skipped >= x.planned ? `all ${x.planned}` : `${x.skipped} of ${x.planned}`) + ' sets' : 'not done'}${x.reason ? ` (${squash(x.reason, 200)})` : ''}`;
  // the machines for one exercise of the plan: the usual one and what can replace it. Nothing given = no list
  const altRow = r => ({ exercise: r.exercise, usual: r.usual || '', alternates: r.alternates || [] });
  function saveAlternates(db, body) {
    const exercise = canonExercise(db, body.exercise), names = [], given = body.alternates || [];
    let usual = body.usual ? canonExercise(db, body.usual) : '';
    if (lc(usual) === lc(exercise)) usual = '';
    if (!Array.isArray(given) || given.length > 20 || given.some(n => typeof n !== 'string')) throw new Bad('alternates must be a list of at most 20 exercise names');
    for (const x of given) { const n = canonExercise(db, x); if (lc(n) !== lc(usual || exercise) && !names.some(y => lc(y) === lc(n))) names.push(n); }
    db.alternates = db.alternates.filter(r => lc(r.exercise) !== lc(exercise));
    if (usual || names.length) { db.alternates.push({ exercise, usual, alternates: names }); db.alternates.sort((a, b) => cmp(lc(a.exercise), lc(b.exercise))); }
    return { ok: true };
  }

  /* ---------- gym days from the phone ----------
     A day is saved as rows with "app" (its id) and "ref" (what the row came from on the phone). body.was = these rows as the phone saw
     them last: what was changed elsewhere since stays, and where both changed the same thing the phone wins. */
  const DAY = ['entries', 'sessions', 'skips'];
  const none = v => v == null || v === '' || Array.isArray(v) && v.every(x => x == null), val = v => none(v) ? 'null' : JSON.stringify(v);
  const NOT = ['id', 'app', 'ref', 'created'], tidy = r => JSON.stringify(Object.keys(r).sort().filter(k => !NOT.includes(k) && !none(r[k])).map(k => [k, r[k]]));
  const str = x => typeof x === 'string' && !!x, refOk = (t, r) => Array.isArray(r) && r.length > 0 && JSON.stringify(r).length < 5000 && (t === 'sessions' ? r.every(str) : str(r[0]) && str(r[1]) && (t === 'skips' || Array.isArray(r[2]) && r[2].length > 0 && r[2].every(str)));
  const sameRef = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && (!a[2] || !b[2] || a[2].some(x => b[2].includes(x))), rowName = (r, t) => lc(t === 'sessions' ? r.name : r.exercise);
  // take the row that is the same record as r out of the list: the same ref, or the same name when one of them has no ref
  function takeRow(list, r, t) {
    const hit = x => t === 'sessions' ? !!x.ref?.some(y => r.ref?.includes(y)) : sameRef(x.ref, r.ref);
    let i = list.findIndex(hit); if (i < 0) i = list.findIndex(x => rowName(x, t) === rowName(r, t) && !(r.ref && x.ref));
    return i < 0 ? null : list.splice(i, 1)[0];
  }
  // [[index in old or null, index in new]]: which set is which. Not in it = removed. By the ids of the sets when both have them,
  // else by position, else (another number of sets) by what is in them
  function align(a, b) {
    const ids = r => { const l = r.ref?.[2]; return Array.isArray(l) && l.length === r.reps.length && new Set(l).size === l.length ? l : null; }, p = ids(a), q = ids(b);
    if (p && q && q.some(x => p.includes(x))) return q.map((x, j) => [p.includes(x) ? p.indexOf(x) : null, j]);
    const key = (r, i) => JSON.stringify(['reps', 'weights', 'rir', 'dist'].map(k => r[k]?.[i] ?? null)), x = a.reps.map((_, i) => key(a, i)), y = b.reps.map((_, i) => key(b, i));
    if (x.length === y.length) return x.map((_, i) => [i, i]);
    const T = Array.from({ length: x.length + 1 }, () => Array(y.length + 1).fill(0));      // longest common part
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) T[i][j] = x[i] === y[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
    const out = []; let i = 0, j = 0, free = [];
    while (j < y.length) {
      if (i < x.length && x[i] === y[j]) { out.push([i++, j++]); free = []; }
      else if (i < x.length && T[i + 1][j] >= T[i][j + 1]) free.push(i++);
      else out.push([free.length ? free.shift() : null, j++]);
    }
    return out;
  }
  // three versions of a record: b = what both started from, cur = in the data now, r = from the phone. null = nothing left of it
  function mergeRow(t, b, cur, r, clash) {
    if (tidy(cur) === tidy(b)) return r;
    if (tidy(r) === tidy(b)) return { ...cur, ref: cur.ref || r.ref };
    const lost = (k, c, m) => clash.push(`${r.day} ${r.exercise || r.name}, ${k}: ${c} was refused, the app has ${m}`), out = { ...r };
    const pick = (x, y, z, k) => val(y) === val(x) || val(y) === val(z) ? z : val(z) === val(x) ? y : (lost(k, val(y), val(z)), z);
    const keys = [...new Set([b, cur, r].flatMap(Object.keys))].filter(k => !NOT.includes(k)), lists = r.reps ? keys.filter(k => [b, cur, r].some(x => Array.isArray(x[k]))) : [];
    for (const k of keys) if (!lists.includes(k)) { const v = pick(b[k], cur[k], r[k], k); if (v === undefined) delete out[k]; else out[k] = v; }
    if (r.reps) {
      const set = (x, i) => Object.fromEntries(lists.map(k => [k, x[k]?.[i] ?? null])), now = align(b, cur), at = new Map(now.filter(x => x[0] !== null)), sets = [];
      for (const [i, j] of align(b, r)) {
        const z = set(r, j); if (i === null) { sets.push(z); continue; }
        const x = set(b, i);
        if (!at.has(i)) { if (JSON.stringify(x) !== JSON.stringify(z)) { lost(`set ${j + 1}`, 'removing it', 'changed it'); sets.push(z); } continue; }
        const y = set(cur, at.get(i)); sets.push(Object.fromEntries(lists.map(k => [k, pick(x[k], y[k], z[k], `set ${j + 1} ${k}`) ?? null])));
      }
      for (const [i, j] of now) if (i === null) sets.splice(Math.min(j, sets.length), 0, set(cur, j));       // added elsewhere
      if (!sets.length) return null;
      for (const k of lists) { const l = sets.map(x => x[k]); if (k !== 'reps' && none(l)) delete out[k]; else out[k] = l; }
    }
    if (t === 'skips' && out.skipped > out.planned) { lost('sets', `${cur.skipped} of ${cur.planned}`, `${r.skipped} of ${r.planned}`); out.skipped = r.skipped; out.planned = r.planned; }
    return out;
  }
  // the same sets, written down twice? Heart rate may be missing on one side
  const twice = (a, b) => ['reps', 'weights', 'dist'].every(k => val(a[k]) === val(b[k])) && ['hr_avg', 'hr_max'].every(k => none(a[k]) || none(b[k]) || val(a[k]) === val(b[k]));
  /* body.took: the phone has just taken over what was changed elsewhere (body.was = the rows as they were then), and only writes down which
     set is which. body.joined = [[ref, id]]: rows somebody added that are part of the phone's copy now */
  function saveAppDay(db, uid, body, ctx) {
    uidOk(uid);
    const day = parseDay(body.day), was = body.was, clash = [], joined = [...(body.joined || [])];
    let n = 0;
    for (const t of DAY) {
      if (!body[t] && t === 'skips') continue;        // an app that doesn't know skips leaves them alone
      const mine = db[t].filter(r => r.app === uid), before = [...(was?.[t] || [])], add = [];
      db[t] = db[t].filter(r => r.app !== uid);
      for (const x of body[t] || []) {
        const id = ctx.id + n++, row = { ...x, day }, saved = t === 'entries' ? saveEntry(db, row, { ...ctx, id }) : t === 'skips' ? saveSkip(db, row, { ...ctx, id }) : saveSession(db, row, { ...ctx, id });
        let rec = { ...db[t].find(r => r.id === saved.id), ...(refOk(t, x.ref) ? { ref: x.ref } : {}) }, cur = null; db[t] = db[t].filter(r => r.id !== saved.id);
        const k = t === 'sessions' ? -1 : joined.findIndex(j => sameRef(j[0], rec.ref));
        if (k >= 0) {
          const from = joined.splice(k, 1)[0][1], own = mine.findIndex(r => r.id === from);
          cur = own >= 0 ? mine.splice(own, 1)[0] : db[t].find(r => !r.app && r.id === from) || null; if (cur && own < 0) db[t] = db[t].filter(r => r.id !== from);
        }
        const b = takeRow(before, rec, t); cur ||= takeRow(mine, rec, t);
        if (b && !cur && (body.took || tidy(b) === tidy(rec))) continue;       // deleted elsewhere, and not changed here since
        if (body.took) { if (cur && cur.reps?.length === rec.reps?.length) rec = { ...cur, ...(t === 'sessions' ? {} : { session: rec.session }), ref: rec.ref }; }
        else if (b && cur) { rec = mergeRow(t, b, cur, rec, clash); if (!rec) continue; }
        if (!cur && t !== 'sessions') {       // the same exercise written into the data by somebody else while the workout was running
          cur = db[t].find(r => !r.app && r.day === day && lc(r.session) === lc(rec.session) && lc(r.exercise) === lc(rec.exercise) && (t === 'skips' || twice(r, rec))) || null;
          if (cur) { const c = cur; db[t] = db[t].filter(r => r !== c); }
        }
        add.push({ ...rec, id: cur?.id ?? rec.id, ...(cur?.created ? { created: cur.created } : {}), app: uid });
      }
      // deleted on the phone, but changed or added elsewhere: it stays, and the phone takes it over
      if (was) for (const r of mine) { const b = takeRow(before, r, t); if (!b || tidy(b) !== tidy(r)) add.push(r); }
      for (const r of add) put(db[t], r);
    }
    return { ok: true, clash };
  }
  // the rows of one gym day, as they are in the data; with a body: as that would be saved on its own
  function dayRows(db, uid, body) {
    if (body) { db = { ...clone(db), skips: [], sessions: [] }; db.entries = db.entries.filter(r => r.app !== uid && r.day !== body.day); saveAppDay(db, uid, { ...body, was: null, joined: null }, { id: 1, at: '' }); }
    return Object.fromEntries(DAY.map(t => [t, db[t].filter(r => r.app === uid).sort((a, b) => a.id - b.id).map(({ app, created, ...r }) => clone(r))]));
  }

  function dropAppDay(db, uid) { for (const t of DAY) db[t] = db[t].filter(r => r.app !== uid); return { ok: true }; }
  const diaryUid = r => r.app || 'g' + r.id;
  function saveDiary(db, uid, body, ctx) {
    uidOk(uid);
    const day = parseDay(body.day), txt = text(body.text, 10000), time = String(body.time || '');
    if (!txt) throw new Bad('the diary entry is empty');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Bad('time must be HH:MM');
    const old = db.diary.find(r => diaryUid(r) === uid);
    const rec = { id: old?.id ?? ctx.id, day, ...(time ? { time } : {}), author: squash(body.author, 40) || 'me', text: txt, ...(old && !old.app ? {} : { app: uid }) };
    if (old) db.diary[db.diary.indexOf(old)] = rec; else db.diary.push(rec);
    return { ok: true };
  }

  const foodRow = r => ({ id: r.id, name: r.name, serving: r.serving || '', ...Object.fromEntries(Object.keys(NUTRIENTS).map(k => [k, r[k] ?? null])) });
  function foodName(v) { const n = squash(v, 80); if (!n) throw new Bad('food name is required'); return n; }
  function saveFood(db, body, ctx, id) {
    const old = id != null ? db.foods.find(f => f.id === id) : null;
    const vals = {};
    if (id == null || has(body, 'name')) vals.name = foodName(body.name);
    if (has(body, 'serving')) vals.serving = text(body.serving, 60);
    for (const [k, [label, unit, hi]] of Object.entries(NUTRIENTS)) if (has(body, k)) vals[k] = blank(body[k]) ? null : round(num(body[k], `${label} (${unit})`, 0, hi), 1);
    if (id != null && !old) throw new Missing();
    const rowId = old ? old.id : ctx.id;
    if (vals.name && db.foods.some(f => f.id !== rowId && lc(f.name) === lc(vals.name))) throw new Bad(`${vals.name} is already in your foods`);
    if (old) {
      if (vals.name && vals.name !== old.name) for (const l of db.food_log) if (lc(l.name) === lc(old.name)) l.name = vals.name;
      Object.assign(old, vals);
      return foodRow(old);
    }
    const rec = { id: rowId, ...vals };
    put(db.foods, rec);
    return foodRow(rec);
  }
  function logFood(db, body, ctx) {
    const day = parseDay(body.day), given = foodName(body.name), servings = num(body.servings || 1, 'servings', 0.05, 50);
    const extra = Object.fromEntries(['serving', ...Object.keys(NUTRIENTS)].filter(k => !blank(body[k])).map(k => [k, body[k]]));
    let food = db.foods.find(f => lc(f.name) === lc(given));
    if (!food) food = saveFood(db, { name: given, ...extra }, ctx);
    else if (Object.keys(extra).length) food = saveFood(db, extra, ctx, food.id);
    let row = db.food_log.find(l => l.day === day && lc(l.name) === lc(food.name));
    if (row) row.servings = round(row.servings + servings, 2);
    else put(db.food_log, row = { id: ctx.id, day, name: food.name, servings: round(servings, 2), created: ctx.at });
    return { ...row };
  }
  function setServings(db, body, id) {
    const servings = num(body.servings, 'servings', 0, 50), i = db.food_log.findIndex(l => l.id === id);
    if (servings === 0) { if (i >= 0) db.food_log.splice(i, 1); return { ok: true }; }
    if (i < 0) throw new Missing();
    db.food_log[i].servings = round(servings, 2);
    return { ...db.food_log[i] };
  }
  function saveSettings(db, body) {
    for (const [k, v] of Object.entries(body)) {
      if (!has(SETTINGS, k)) throw new Bad(`unknown setting ${k}`);
      db.settings[k] = num(v, k, SETTINGS[k][1], SETTINGS[k][2]);
    }
    return getSettings(db);
  }

  // op: {method, path: "entries/12", body, id: id for a new record, at: ISO time}. Changes db in place; throws Bad or Missing.
  function apply(db, op) {
    const [table, key] = op.path.split('/'), body = op.body || {}, m = op.method;
    const drop = (list, test) => { const i = list.findIndex(test); if (i >= 0) list.splice(i, 1); return { ok: true }; };
    if (m === 'DELETE') {
      if (table === 'body' || table === 'scans') return drop(db[table], r => r.day === parseDay(key));
      if (table === 'foods') {
        const f = db.foods.find(x => x.id === +key);
        if (f && db.food_log.some(l => lc(l.name) === lc(f.name))) throw new Bad('this food is in your log: remove it from those days first');
      }
      if (table === 'app_days') return dropAppDay(db, uidOk(key));
      if (table === 'plans') db.schedule = db.schedule.filter(m => m.plan_id !== +key);
      if (table === 'diary') return drop(db.diary, r => diaryUid(r) === key);
      if (['entries', 'plans', 'sessions', 'foods', 'food_log', 'skips'].includes(table)) return drop(db[table], r => r.id === +key);
      throw new Missing();
    }
    const id = m === 'PUT' ? +key : null;
    switch (`${m} ${table}`) {
      case 'POST entries': case 'PUT entries': return saveEntry(db, body, op, id);
      case 'POST plans': case 'PUT plans': return savePlan(db, body, op, id);
      case 'POST body': return saveBody(db, body);
      case 'POST scans': return saveScan(db, body);
      case 'POST sessions': return saveSession(db, body, op);
      case 'POST foods': case 'PUT foods': return saveFood(db, body, op, id);
      case 'POST food_log': return logFood(db, body, op);
      case 'PUT food_log': return setServings(db, body, id);
      case 'PUT plan_items': {   // the exercises of one workout; the rest of the plan stays as it is now
        const plan = clone(getPlans(db).find(p => p.id === id)), d = plan?.days.find(d => lc(d.name) === lc(body.name));
        if (!d) throw new Missing('that workout is no longer in the plan');
        d.items = body.items; return savePlan(db, plan, op, id);
      }
      case 'PUT plan_goal': {   // how often: the goal, and the workouts' own weekdays; the rest of the plan stays as it is now
        const plan = clone(getPlans(db).find(p => p.id === id) || null);
        if (!plan) throw new Missing('that plan is gone');
        for (const d of plan.days) if (has(body.weekdays || {}, d.name)) d.weekday = body.weekdays[d.name];
        return savePlan(db, { ...plan, goal: body.goal, fixed_days: body.fixed_days }, op, id);
      }
      case 'POST skips': case 'PUT skips': return saveSkip(db, body, op, id);
      case 'PUT alternates': return saveAlternates(db, body);
      case 'PUT schedule': return saveSchedule(db, body, op);
      case 'PUT app_days': return saveAppDay(db, key, body, op);
      case 'PUT diary': return saveDiary(db, key, body, op);
      case 'PUT app': db.app = clone(body); return { ok: true };
      case 'POST settings': return saveSettings(db, body);
    }
    throw new Missing();
  }

  /* ---------- reads ---------- */
  // dumbbells are logged with the weight in one hand, unless changed for that exercise in the phone app
  function handRule(db) {
    const own = new Map();
    for (const [k, e] of Object.entries(db.app?.ex || {})) for (const n of [k, e?.name || k]) own.set(lc(n), e?.base ? false : e?.hand);
    return name => own.get(lc(name)) ?? /Dumbbell/.test(name);
  }
  function entryOut(r, hand = false) {
    const reps = r.reps, weights = r.weights || [], known = weights.filter(w => w != null), dist = r.dist || [];
    const out = {
      id: r.id, day: r.day, exercise: r.exercise, reps, sets: reps.length, total: reps.reduce((a, b) => a + b, 0), weights, rir: r.rir || [],
      volume: round(weights.reduce((a, w, i) => a + (w != null && reps[i] != null ? w * reps[i] : 0), 0) * (hand ? 2 : 1), 1), hand, top: known.length ? Math.max(...known) : null,
    };
    for (const k of Object.keys(CARDIO)) out[k] = r[k] || [];
    out.km = dist.length ? round(dist.reduce((a, d) => a + (d || 0), 0), 2) : null;
    return { ...out, splits: r.splits || [], session: r.session || '', instead_of: r.instead_of || '', device: r.device || '', note: r.note || '' };
  }
  const newest = (a, b) => cmp(b.day, a.day) || b.id - a.id;
  function getPlans(db) {
    return db.plans.map(p => ({
      id: p.id, name: p.name, start: p.start, active: !!p.active, notes: p.notes || '', schedule: p.schedule || 'weekdays', weeks: p.weeks || 'calendar',
      first_week: p.first_week || 1, ends: p.ends || null, goal: p.goal || '', fixed_days: !!p.fixed_days, phases: (p.phases || []).map(x => ({ ...x, to_week: x.to_week ?? null })),
      days: (p.days || []).map(d => ({ name: d.name, weekday: d.weekday ?? null, rest_after: d.rest_after || 0, optional: !!d.optional,
        items: (d.items || []).map(i => ({ ...i, rep_hi: i.rep_hi ?? i.rep_lo, unit: i.unit || 'reps', rest: i.rest ?? 90 })) })),
      blocks: (p.blocks || []).map(b => ({ name: b.name, from_week: b.from_week, to_week: b.to_week ?? null, max_sets: b.max_sets ?? null, rir: b.rir || '', notes: b.notes || '' })),
    })).sort((a, b) => b.active - a.active || cmp(b.start, a.start) || b.id - a.id);
  }
  const inWeeks = (x, w) => x.from_week <= w && (x.to_week === null || w <= x.to_week);
  const itemSets = (item, block) => block?.max_sets ? Math.min(item.sets, block.max_sets) : item.sets;

  /* ---------- cycles and the coming sessions ----------
     A cycle ends when every required workout was done or skipped, in whatever order. Next is the first one still open.
     Dates are only a guess, spread over the plan's goal ("1/week", "3/month"), else by its rest days. A date the owner set
     holds as long as the order allows it. A session that is late moves to today and the rest shift behind it.
     done = [[day, workout name]], marks = [{cycle, workout, date | skip}]. The phone app uses these too. */
  const planSeq = plan => (plan?.days || []).filter(d => !d.optional), onDay = (d, wd) => addDays(d, (wd - weekdayMon(d) + 7) % 7);
  const cycleLen = goal => { if (!goal) return 0; const [n, per] = goal.split('/'); return Math.floor((per === 'week' ? 7 : 30.4) / n + 0.5); };
  // do the workouts have their own weekdays?
  const hasDays = plan => (plan.schedule === 'weekdays' || !!plan.fixed_days && plan.goal === '1/week') && planSeq(plan).some(d => d.weekday != null);
  function gaps(plan) {   // days from each workout to the next one
    const rest = planSeq(plan).map(d => d.rest_after || 0);
    if (!plan.goal) return rest.map(r => 1 + r);
    const out = rest.map(() => 1);
    for (let n = cycleLen(plan.goal) - out.length; n > 0; n--) { let b = 0; out.forEach((v, i) => { if (v < out[b] || v === out[b] && rest[i] > rest[b]) b = i; }); out[b]++; }
    return out;
  }
  // [{n, first, last, by: {workout index: [days]}}]; the last one is still open (last = null)
  function cycles(plan, done, marks = []) {
    const names = planSeq(plan).map(d => lc(d.name)), skip = new Set(marks.filter(m => m.skip).map(m => m.cycle + '|' + lc(m.workout))), byDay = new Map(), out = [];
    for (const [day, name] of done) { const i = names.indexOf(lc(name)); if (i >= 0 && day >= plan.start) byDay.set(day, (byDay.get(day) || new Set()).add(i)); }
    let c = { n: plan.first_week || 1, first: plan.start, last: null, by: {} };
    for (const day of [...byDay.keys()].sort()) {
      for (const i of byDay.get(day)) (c.by[i] ||= []).push(day);
      if (names.every((n, i) => c.by[i] || skip.has(c.n + '|' + n))) { out.push({ ...c, last: day }); c = { n: c.n + 1, first: addDays(day, 1), last: null, by: {} }; }
    }
    return [...out, c];
  }
  // [{cycle, i, workout, date, set, late}] from today to the day until (at least the next one). trained = already trained today
  function coming(plan, done, marks, today, until, trained = false) {
    const seq = planSeq(plan), n = seq.length;
    if (!n) return [];
    const names = seq.map(d => lc(d.name)), g = gaps(plan), fx = hasDays(plan), wd = seq.map(d => d.weekday ?? null), cur = cycles(plan, done, marks).at(-1);
    const at = new Map(marks.map(m => [m.cycle + '|' + lc(m.workout), m])), many = Math.max(1, Math.floor(dayDiff(today, until) / Math.max(n, cycleLen(plan.goal))) + 2), q = [];
    for (let c = cur.n; c < cur.n + many; c++) for (let i = 0; i < n; i++) {
      const m = at.get(c + '|' + names[i]) || {};
      if (!(c === cur.n && cur.by[i]) && !m.skip) q.push({ cycle: c, i, workout: seq[i].name, pin: m.date || null });
    }
    const last = done.map(([day, name]) => [day, names.indexOf(lc(name))]).filter(x => x[1] >= 0).sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]).at(-1);
    const from = trained ? addDays(today, 1) : today, free = plan.start > from ? plan.start : from, top = Math.max(-1, ...Object.keys(cur.by).map(Number));
    let [d, prev] = last || [addDays(free, -1), n - 1], gap = last ? g[prev] : 1;
    // t runs along the planned weekdays: a session done a day late still counts for its own weekday
    let t = fx && last && wd[prev] !== null ? onDay(addDays(d, -3), wd[prev]) : d;
    q.forEach((x, k) => {
      const after = addDays(d, 1), lo = k || after > free ? after : free;
      x.late = x.cycle === cur.n && x.i < top;   // jumped over earlier, still to do
      if (x.i !== (prev + 1) % n) gap = Math.max(2, gap);   // out of order: at least one rest day
      prev = x.i;
      const j = fx && !x.late ? q.findIndex((y, j) => j >= k && wd[y.i] !== null) : -1;
      let e;
      if (j < 0) e = addDays(d, gap);
      else { const goal = onDay(addDays(t, j - k + 1), wd[q[j].i]); e = t = j === k ? goal : addDays(t, Math.max(1, Math.floor(dayDiff(t, goal) / (j - k + 1) + 0.5))); }
      x.set = !!x.pin && x.pin >= lo;
      if (x.set) e = x.pin;
      else {
        q.forEach((y, j) => { if (j > k && y.pin) { const z = addDays(y.pin, k - j); if (z < e) e = z; } });
        if (e < lo) e = lo;
      }
      x.date = d = e; gap = g[x.i];
    });
    return q.filter((x, k) => !k || x.date <= until).map(({ pin, ...x }) => x);
  }
  function planCycles(plan, bySession, today, marks = []) {
    if (plan.start > today) return [];
    const done = [...bySession.values()].filter(x => x.sets && x.day <= today).map(x => [x.day, x.name]);
    return cycles(plan, done, marks).filter(c => c.first <= today).map(c => ({ n: c.n, first: c.first, last: c.last || today, closed: !!c.last }));
  }
  function nextSessions(plan, entries, marks, today, days = 42) {
    const done = entries.filter(e => e.session && e.day <= today).map(e => [e.day, e.session]), names = new Set(plan.days.map(d => lc(d.name)));
    return coming(plan, done, marks, today, addDays(today, days), done.some(([d, n]) => d === today && names.has(lc(n))));
  }
  // cycles of earlier plans, so the calendar can show the whole count
  const pastCycles = (entries, plans, today) => plans.filter(p => !p.active && p.ends && p.weeks === 'cycles')
    .flatMap(p => cycles(p, entries.filter(e => e.session && e.day <= (p.ends < today ? p.ends : today)).map(e => [e.day, e.session])).filter(c => c.last).map(c => ({ n: c.n, start: c.first, end: c.last })))
    .sort((a, b) => cmp(a.start, b.start));

  function summary(entries, plans, today, marks = []) {
    const daily = new Map(), names = new Map();   // exercise -> day -> total
    for (const e of entries) {
      const k = lc(e.exercise);
      if (!names.has(k)) { names.set(k, e.exercise); daily.set(k, new Map()); }
      daily.get(k).set(e.day, (daily.get(k).get(e.day) || 0) + e.total);
    }
    const total = (k, d) => daily.get(k)?.get(d) || 0, sum = a => a.reduce((x, y) => x + y, 0);
    const span = (from, n) => Array.from({ length: n }, (_, i) => addDays(from, i));
    const plan = plans.find(p => p.active), weeks = [], current = [];
    let curWeek = null, startMon = null;
    const o = plan?.first_week || 1;
    if (plan) {
      startMon = monday(plan.start);
      curWeek = Math.floor(dayDiff(startMon, monday(today)) / 7) + o;
      for (let w = o; w <= curWeek; w++) {
        const days = span(addDays(startMon, 7 * (w - o)), 7);
        for (const ph of plan.phases.filter(p => inWeeks(p, w))) {
          const per_day = days.map(d => total(lc(ph.exercise), d)), target = ph.days * ph.sets * ph.reps, done = sum(per_day);
          const row = { week: w, start: days[0], end: days[6], exercise: ph.exercise, days: ph.days, sets: ph.sets, reps: ph.reps,
            per_session: ph.sets * ph.reps, target, done, sessions: per_day.filter(t => t > 0).length, per_day, pct: target ? round(100 * done / target) : null };
          weeks.push(row);
          if (w === curWeek) current.push(row);
        }
      }
    }
    const weekDays = span(monday(today), 7);
    let group_weeks = [], groups = [], block = null, cycleList = [];
    const cycles = !!(plan && plan.weeks === 'cycles' && plan.days.length);
    if (plan?.days.length) {
      const bySession = new Map();
      for (const e of entries) if (e.session) {
        const k = lc(e.session) + '\n' + e.day;
        if (!bySession.has(k)) bySession.set(k, { name: lc(e.session), day: e.day, sets: 0 });
        bySession.get(k).sets += e.sets;
      }
      const inCycles = planCycles(plan, bySession, today, marks);
      const periods = cycles ? inCycles : Array.from({ length: Math.max(0, curWeek - o + 1) }, (_, i) => ({ n: i + o, first: addDays(startMon, 7 * i), last: addDays(startMon, 7 * i + 6), closed: false }));
      if (cycles) curWeek = periods.length ? periods.at(-1).n : 0;
      cycleList = inCycles.map(c => ({ cycle: c.n, start: c.first, end: c.last, closed: c.closed }));
      for (const { n: w, first, last, closed } of periods) {
        const days = span(first, dayDiff(first, last) + 1), b = plan.blocks.find(x => inWeeks(x, w)) || null;
        const gs = plan.days.map(d => {
          const sets = days.map(x => bySession.get(lc(d.name) + '\n' + x)?.sets || 0);
          return { name: d.name, weekday: d.weekday, optional: d.optional, done_on: days.filter((_, i) => sets[i]), sets_planned: sum(d.items.map(i => itemSets(i, b))), sets_done: sum(sets) };
        });
        const req = gs.filter(x => !x.optional), planned = sum(req.map(x => x.sets_planned)), done = sum(gs.map(x => x.sets_done));
        group_weeks.push({ week: w, start: days[0], end: days.at(-1), length: days.length, closed, block: b?.name ?? null,
          sessions_planned: req.length, sessions_done: req.filter(x => x.done_on.length).length, extra_done: gs.filter(x => x.optional && x.done_on.length).length,
          sets_planned: planned, sets_done: done, groups: gs, pct: planned ? round(100 * done / planned) : null });
        if (w === curWeek) { groups = gs; block = b; }
      }
    }
    const planned = new Set([...current.map(r => lc(r.exercise)), ...(plan?.days || []).flatMap(d => d.items.map(i => lc(i.exercise)))]);
    const keys = [...names.keys()].sort(cmp), unplanned = [];
    for (const k of keys) {
      const per_day = weekDays.map(d => total(k, d));
      if (!planned.has(k) && per_day.some(Boolean)) unplanned.push({ exercise: names.get(k), done: sum(per_day), per_day, sessions: per_day.filter(t => t > 0).length });
    }
    const stats = keys.map(k => {
      const days = [...daily.get(k)], mine = entries.filter(e => lc(e.exercise) === k);
      const best = days.reduce((a, b) => b[1] > a[1] || (b[1] === a[1] && b[0] > a[0]) ? b : a);
      let heavy = null;
      for (const e of mine) e.weights.forEach((w, i) => {
        const x = [w, e.reps[i], e.day];
        if (w != null && x[1] != null && (!heavy || (cmp(x[0], heavy[0]) || cmp(x[1], heavy[1]) || cmp(x[2], heavy[2])) > 0)) heavy = x;
      });
      const runs = mine.flatMap(e => e.dist.map((d, i) => [d, e.reps[i]])).filter(([d]) => d), sorted = days.map(d => d[0]).sort();
      return { exercise: names.get(k), total: sum(days.map(d => d[1])), days: days.length,
        ...(runs.length ? { km: round(sum(runs.map(r => r[0])), 2), best_pace: Math.min(...runs.map(([d, s]) => s / d)), longest_km: Math.max(...runs.map(r => r[0])) } : {}),
        best_day: best[1], best_day_date: best[0], best_set: Math.max(...mine.flatMap(e => e.reps)),
        top_weight: heavy?.[0] ?? null, top_weight_reps: heavy?.[1] ?? null, top_weight_date: heavy?.[2] ?? null, first: sorted[0], last: sorted.at(-1) };
    });
    return { today, plan_id: plan?.id ?? null, plan_week: curWeek, period: cycles ? 'cycle' : 'week', week_start: weekDays[0], weeks, current, unplanned, stats, group_weeks, groups, block, cycles: cycleList, coming: plan ? nextSessions(plan, entries, marks, today) : [] };
  }

  function getSettings(db) {
    return Object.fromEntries(Object.entries(SETTINGS).map(([k, [d]]) => [k, Number(db.settings[k] ?? d)]));
  }
  function state(db, today) {
    const hand = handRule(db), entries = [...db.entries].sort(newest).map(r => entryOut(r, hand(r.exercise))), plans = getPlans(db), body = db.body.map(bodyRow).sort((a, b) => cmp(b.day, a.day));
    const settings = getSettings(db), kg = body.find(b => b.weight != null)?.weight ?? null;
    const foods = db.foods.map(f => ({ ...foodRow(f), uses: db.food_log.filter(l => lc(l.name) === lc(f.name)).length })).sort((a, b) => b.uses - a.uses || cmp(lc(a.name), lc(b.name)));
    return clone({
      entries, plans, body, sessions: db.sessions.map(sessionRow).sort(newest), scans: db.scans.map(scanRow).sort((a, b) => cmp(b.day, a.day)),
      scan_metrics: SCAN_METRICS.map(({ hi, ...m }) => m), foods, food_log: [...db.food_log].sort((a, b) => cmp(b.day, a.day) || a.id - b.id), settings,
      skips: db.skips.map(skipRow).sort((a, b) => cmp(b.day, a.day) || a.id - b.id), alternates: db.alternates.map(altRow),
      diary: db.diary.map(r => ({ id: r.id, uid: diaryUid(r), day: r.day, time: r.time || '', author: r.author || 'me', text: r.text || '', tags: [...new Set([...(r.text || '').matchAll(/(?:^|[^\w&])#(\w[\w-]*)/g)].map(m => m[1].toLowerCase()))] })).sort((a, b) => cmp(b.day, a.day) || cmp(b.time, a.time) || b.id - a.id),
      protein_target: { per_kg: settings.protein_per_kg, kg, grams: round(settings.protein_per_kg * (kg || FALLBACK_KG)) },
      schedule: marksOf(db, plans.find(p => p.active)), summary: summary(entries, plans, today, marksOf(db, plans.find(p => p.active))),
    });
  }

  // like printf %g: up to 6 significant digits, no trailing zeros
  function g(x, digits = 6) { return String(Number(Number(x).toPrecision(digits))); }

  return { apply, state, cycles, coming, cycleLen, hasDays, pastCycles, handRule, diaryUid, getPlans, dayRows, takeRow, align, tidy, fmtSkip, emptyDb, normalise, serialise, clone, round, g, addDays, monday, TABLES, SCAN_METRICS, BODY_FIELDS, NUTRIENTS, FALLBACK_KG, Bad, Missing };
})();
if (typeof module !== 'undefined') module.exports = Engine;
