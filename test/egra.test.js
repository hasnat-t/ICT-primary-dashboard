const test = require('node:test');
const assert = require('node:assert');
const E = require('../egra');

const ro = { schoolIndex: new Map([['sA', 0], ['sB', 1]]), schools: [{ sector: 'Urban-I' }, { sector: 'B.K' }] };
const data = { schools: [{ sector: 'Urban-I' }, { sector: 'B.K' }] };
// one totals row per day x school x grade x counted x round-28 cell, every column a number (sql/egra.sql)
const cell = (o) => {
  const r = { school_id: 'sA', day: 87, g: 3, cnt: 1, r: 0, tests: 0, children: 0, completed: 0, voice: 0,
    ur_s: 0, ur_b0: 0, ur_b1: 0, ur_b2: 0, ur_b3: 0, ur_cs: 0, ur_cm: 0, en_s: 0, en_b0: 0, en_b1: 0, en_b2: 0, en_b3: 0, en_cs: 0, en_cm: 0, ma_s: 0, ma_m: 0 };
  for (let i = 0; i < 17; i++) { r[`s${i}`] = 0; r[`x${i}`] = null; }
  return Object.assign(r, o);
};
const hist = (o) => Object.assign({ school_id: 'sA', day: 87, g: 3, cnt: 1, r: 0, m: 1, v: 0, n: 1 }, o);

test('egra totals: masking under five children, bands, medians from the spread, benchmarks', () => {
  const cells = [
    cell({ day: 87, g: 3, tests: 2, children: 2, completed: 2, ur_s: 2, ur_b0: 1, ur_b2: 1, ur_cs: 2, ur_cm: 1, ma_s: 2, ma_m: 2, s10: 2, x10: 2, s16: 1 }),
    cell({ day: 87, g: 4, tests: 1, children: 1, completed: 1, ur_s: 1, ur_b3: 1, ur_cs: 1, ur_cm: 0, ma_s: 1, ma_m: 1, s10: 1, x10: 1 }),
    cell({ day: 88, g: 4, tests: 1, children: 1, completed: 0, ur_s: 1, ur_b1: 1, ma_s: 1, ma_m: 0, s10: 1, x10: 0.25 }),
    cell({ day: 88, g: 5, tests: 2, children: 2, completed: 2, ur_s: 1, ur_b3: 1, ur_cs: 1, ur_cm: 1 }),
    cell({ day: 88, g: 5, cnt: 0, tests: 1, children: 1 }),                       // a test account / practice school
  ];
  const spread = [hist({ v: 0 }), hist({ v: 25 }), hist({ g: 4, v: 45 }), hist({ day: 88, g: 4, v: 10 }), hist({ day: 88, g: 5, v: 60 }), hist({ m: 3, v: 15 })];
  const all = E.buildEgra(cells, spread, ro);
  assert.strictEqual(all.cells.length, 5);
  assert.strictEqual(all.cells[0].sector, 'Urban-I');
  const s = E.egraSummary(all, {}, data, { from: 0, to: 100 });
  assert.deepStrictEqual([s.all.children, s.all.completed, s.excluded], [6, 5, 1]);
  assert.deepStrictEqual(s.all.ur.bands, [1, 1, 1, 2]);           // 0 | 10 | 25 | 45, 60
  assert.strictEqual(s.all.ur.median, 25);                         // 0, 10, 25, 45, 60
  assert.deepStrictEqual([s.all.ur.compScored, s.all.ur.compMet, s.all.ur.compPeriod], [4, 2, 'before']);
  assert.deepStrictEqual([s.all.maths.scored, s.all.maths.met, s.all.maths.fluencyMedian], [4, 3, 15]);
  assert.strictEqual(s.all.tasks[10].pct, (100 * 3.25) / 4);
  assert.ok(s.grades.every((g) => g.masked));                      // every grade has fewer than 3 children
  assert.deepStrictEqual(s.schoolRows.map((x) => [x.key, x.children]), [[0, 6]]);
  assert.strictEqual(s.schools, 1);
  assert.strictEqual(E.egraSummary(all, {}, data, { from: 88, to: 88 }).all.children, 3);     // 3 children that day: shown (limit 3, owner 2026-12-09)
  assert.strictEqual(E.egraSummary(all, {}, data, { from: 87, to: 87, school: '1' }).all.masked, true);   // none at that school
  assert.deepStrictEqual(s.days, [{ d: 87, children: 3 }, { d: 88, children: 3 }]);
  assert.strictEqual(E.MIN_GROUP, 3);
});

test('egra totals: the two comprehension tests are never pooled; withheld data and old copies', () => {
  const cells = [
    cell({ tests: 3, children: 3, ur_cs: 3, ur_cm: 3 }),
    cell({ day: 120, r: 1, tests: 3, children: 3, ur_cs: 3, ur_cm: 0 }),
  ];
  const s = E.egraSummary(E.buildEgra(cells, [], ro), {}, data, { from: 0, to: 200 });
  assert.deepStrictEqual([s.all.ur.compScored, s.all.ur.compMet, s.all.ur.compPeriod], [3, 0, 'r28-only']);
  assert.throws(() => E.buildEgra([cell({ school_id: '<redacted:policy>' })], [], ro), /withheld/);
  assert.deepStrictEqual(E.egraSummary([{ d: 1 }], {}, data, {}), { ready: false });    // per-test copy from before 2026-12-09
  assert.strictEqual(E.medianOf({ 10: 1, 20: 1 }), 15);
  assert.strictEqual(E.medianOf({}), null);
});

test('egra draws: quarter from the draw date, counts by status', () => {
  const d = E.buildEgraDraws([{ school_id: 'sA', y: 2026, q: 4, status: 'tested', k: 3 }, { school_id: 'sA', y: 2026, q: 4, status: 'absent', k: 2 }, { school_id: 'zz', y: 2026, q: 4, status: 'tested', k: 9 }], ro);
  assert.deepStrictEqual(d, { 0: { 'ICT-2026-Q4|tested': 3, 'ICT-2026-Q4|absent': 2 } });
  assert.throws(() => E.buildEgraDraws([{ school_id: 'sA', y: 2026, q: 4, status: '<redacted:policy>', k: 1 }], ro), /withheld/);
  assert.deepStrictEqual(E.egraSummary({ cells: [], hist: [] }, d, data, {}).sample, { 'ICT-2026-Q4': { tested: 3, absent: 2 } });
});
