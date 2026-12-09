// The learning assessment (EGRA / EGMA child test). Since 2026-12-09 the data service sends TOTALS ONLY - one row per
// day x school x grade x counted x round-28 cell (sql/egra.sql), the spread of the three rates for medians
// (sql/egra_hist.sql) and the random sample per school, quarter and status (sql/egra_draws.sql). No child id, no
// per-test record and no computed text leave BigQuery (learning-assessment-rules.md, serving gate from 2026-12-07).
// The page gets masked aggregates only: a group of 1-2 children shows "fewer than 3" (rules §3-§4 say 1-4 / "fewer than 5";
// the owner lowered it to 3 on 2026-12-09 because coaches test 3 children per class, so a class or school visit never reached 5).
// Children over several cells are added up: a child tested on two days of a range counts twice (rules §1: at most once
// new and once returning per cycle), so "children" here is children-tests per day, which the page labels as tested.

const TASKS = [
  ['ur.letter_names5', 'Urdu', 'Letter names'], ['ur.letter_sounds5', 'Urdu', 'Letter sounds'], ['ur.words4', 'Urdu', 'Reading words'],
  ['ur.story_w3', 'Urdu', 'Reading a passage (words a minute)'], ['ur.story_comp_w3', 'Urdu', 'Understanding the passage'],
  ['en.letter_names5', 'English', 'Letter names'], ['en.letter_sounds5', 'English', 'Letter sounds'], ['en.words4', 'English', 'Reading words'],
  ['en.story_w3', 'English', 'Reading a passage (words a minute)'], ['en.story_comp_w3', 'English', 'Understanding the passage'],
  ['ma.number_id8', 'Maths', 'Number identification'], ['ma.discrimination2', 'Maths', 'Which number is bigger'], ['ma.missing4', 'Maths', 'Missing number'],
  ['ma.add2i', 'Maths', 'Addition'], ['ma.sub2i', 'Maths', 'Subtraction'], ['ma.mul2i', 'Maths', 'Multiplication'], ['ma.fluency1m', 'Maths', 'Number fluency (a minute)'],
];
const RATE = { 3: 1, 8: 2, 16: 3 };   // rate subtasks -> their spread in egra_hist (1 Urdu wpm, 2 English wpm, 3 maths fluency)
const MIN_GROUP = 3;   // owner decision 2026-12-09 (was 5, as the governed rule says)

const n = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const withheld = (rows, name) => { for (const r of rows) for (const v of Object.values(r)) if (typeof v === 'string' && v.includes('redacted')) throw new Error(`${name}: data withheld by the data service`); };
const schoolOf = (ro, id) => { const si = ro.schoolIndex.get(id); return si === undefined ? -1 : si; };

// Cells: [{ si, sector, d, g, counted, r28, tests, children, completed, voice, ur: {s, b[4], cs, cm}, en: {...}, ma: {s, m}, s[17], x[17] }]
// Spread: [{ si, d, g, counted, r28, m, v, n }]
function buildEgra(cellRows, histRows, ro) {
  withheld(cellRows, 'egra'); withheld(histRows, 'egra');
  const sectorOf = (si) => (si >= 0 && ro.schools && ro.schools[si] ? ro.schools[si].sector : '(no sector)');
  const cells = cellRows.map((r) => {
    const si = schoolOf(ro, r.school_id), lang = (p) => ({ s: n(r[`${p}_s`]), b: [0, 1, 2, 3].map((i) => n(r[`${p}_b${i}`])), cs: n(r[`${p}_cs`]), cm: n(r[`${p}_cm`]) });
    if (!Number.isFinite(Number(r.day)) || !Number.isFinite(Number(r.tests))) throw new Error('egra: malformed cell');
    return { si, sector: sectorOf(si), d: n(r.day), g: n(r.g) < 0 ? null : n(r.g), counted: n(r.cnt) === 1, r28: n(r.r) === 1,
      tests: n(r.tests), children: n(r.children), completed: n(r.completed), voice: n(r.voice), ur: lang('ur'), en: lang('en'),
      ma: { s: n(r.ma_s), m: n(r.ma_m) }, s: TASKS.map((_, i) => n(r[`s${i}`])), x: TASKS.map((_, i) => n(r[`x${i}`])) };
  });
  const hist = histRows.map((r) => ({ si: schoolOf(ro, r.school_id), d: n(r.day), g: n(r.g) < 0 ? null : n(r.g), counted: n(r.cnt) === 1, r28: n(r.r) === 1, m: n(r.m), v: n(r.v), n: n(r.n) }));
  for (const h of hist) h.sector = sectorOf(h.si);
  return { cells, hist };
}

// { schoolIndex: { 'ICT-YYYY-Qn|status': count } }
function buildEgraDraws(rows, ro) {
  withheld(rows, 'egra_draws');
  const out = {};
  for (const r of rows) {
    const si = ro.schoolIndex.get(r.school_id);
    if (si === undefined) continue;
    if (!/^\d{4}$/.test(String(r.y)) || !/^[1-4]$/.test(String(r.q)) || !/^[a-z_]{1,30}$/.test(String(r.status))) throw new Error('egra_draws: malformed row');
    const k = `ICT-${r.y}-Q${r.q}|${r.status}`;
    (out[si] = out[si] || {})[k] = (out[si][k] || 0) + n(r.k);
  }
  return out;
}

// Median of a spread { value: count } (the two middle values averaged when the count is even).
function medianOf(spread) {
  const vs = Object.keys(spread).map(Number).sort((a, b) => a - b);
  const total = vs.reduce((s, v) => s + spread[v], 0);
  if (!total) return null;
  const at = (k) => { let c = 0; for (const v of vs) { c += spread[v]; if (c > k) return v; } return vs[vs.length - 1]; };
  return total % 2 ? at((total - 1) / 2) : (at(total / 2 - 1) + at(total / 2)) / 2;
}

// Measures over a set of cells (and their rate spreads), against the results page's proposed benchmarks.
function measures(cells, hist) {
  const sum = (f) => cells.reduce((s, c) => s + f(c), 0);
  const children = sum((c) => c.children);
  if (children < MIN_GROUP) return { masked: true, children: children ? 'fewer than 3' : 0 };
  const spread = (m) => { const o = {}; for (const h of hist) if (h.m === m) o[h.v] = (o[h.v] || 0) + h.n; return o; };
  // Comprehension: a spoken question before round 28, a tapped multiple choice from it (rules §1b) - never pooled.
  // When a group holds both, the latest instrument (round 28) is shown and compPeriod says so.
  const comp = (p) => {
    const after = cells.filter((c) => c.r28 && c[p].cs), before = cells.filter((c) => !c.r28 && c[p].cs);
    const use = after.length ? after : before;
    return { compScored: use.reduce((s, c) => s + c[p].cs, 0), compMet: use.reduce((s, c) => s + c[p].cm, 0),
      compPeriod: after.length ? (before.length ? 'r28-only' : 'r28') : before.length ? 'before' : null };
  };
  const lang = (p, m) => ({ scored: sum((c) => c[p].s), bands: [0, 1, 2, 3].map((i) => sum((c) => c[p].b[i])), median: medianOf(spread(m)), ...comp(p) });
  return {
    children, tests: sum((c) => c.tests), completed: sum((c) => c.completed), voice: sum((c) => c.voice),
    ur: lang('ur', 1), en: lang('en', 2),
    maths: { scored: sum((c) => c.ma.s), met: sum((c) => c.ma.m), fluencyMedian: medianOf(spread(3)), fluencyScored: sum((c) => c.s[16]) },
    tasks: TASKS.map(([id, area, label], i) => {
      const scored = sum((c) => c.s[i]);
      if (RATE[i]) return { id, area, label, rate: true, scored, median: medianOf(spread(RATE[i])) };
      return { id, area, label, scored, pct: scored ? (100 * sum((c) => c.x[i])) / scored : null };
    }),
  };
}

// What the page asks for: a period and an optional sector / school, in day indexes since 2026-08-01.
function egraSummary(E, draws, data, q) {
  if (!E || !Array.isArray(E.cells)) return { ready: false };   // an older per-test copy from before 2026-12-09
  const from = Number.isFinite(+q.from) ? +q.from : 0, to = Number.isFinite(+q.to) ? +q.to : Infinity;
  const school = q.school === undefined || q.school === '' ? null : +q.school;
  const inScope = (x) => x.d >= from && x.d <= to && (!q.sector || x.sector === q.sector) && (school === null || x.si === school);
  const cells = E.cells.filter((x) => x.counted && inScope(x));
  const hist = E.hist.filter((x) => x.counted && inScope(x));
  const excluded = E.cells.filter((x) => !x.counted && x.d >= from && x.d <= to).reduce((s, x) => s + x.tests, 0);
  const group = (keyOf) => {
    const m = new Map();
    for (const x of cells) { const k = keyOf(x); if (!m.has(k)) m.set(k, { c: [], h: [] }); m.get(k).c.push(x); }
    for (const x of hist) { const k = keyOf(x); if (m.has(k)) m.get(k).h.push(x); }
    return [...m.entries()].map(([key, g]) => ({ key, ...measures(g.c, g.h) }));
  };
  const days = new Map();
  for (const x of cells) days.set(x.d, (days.get(x.d) || 0) + x.children);
  // sampling: the draws in scope, by quarter
  const sample = {};
  const schools = data ? data.schools : [];
  for (const [si, m] of Object.entries(draws || {})) {
    const S = schools[si];
    if (!S || (q.sector && S.sector !== q.sector) || (school !== null && +si !== school)) continue;
    for (const [k, v] of Object.entries(m)) { const [cycle, status] = k.split('|'); (sample[cycle] = sample[cycle] || {})[status] = (sample[cycle][status] || 0) + v; }
  }
  const gname = (g) => (g === null ? 'No grade' : `Grade ${g}`);
  return {
    ready: true, minGroup: MIN_GROUP, excluded, schools: new Set(cells.filter((x) => x.si >= 0).map((x) => x.si)).size,
    all: measures(cells, hist),
    days: [...days.entries()].sort((a, b) => a[0] - b[0]).map(([d, c]) => ({ d, children: c < MIN_GROUP ? 'fewer than 3' : c })),
    grades: group((x) => gname(x.g)).sort((a, b) => String(a.key).localeCompare(String(b.key))),
    sectors: group((x) => x.sector).sort((a, b) => String(a.key).localeCompare(String(b.key))),
    // schools with at least three tested children only (smaller schools are left out entirely, not masked by name)
    schoolRows: group((x) => x.si).filter((g) => !g.masked && g.key >= 0).map(({ key, children, ur, en, maths }) => ({ key, children, ur, en, maths })),
    sample,
  };
}

module.exports = { TASKS, MIN_GROUP, buildEgra, buildEgraDraws, medianOf, measures, egraSummary };
