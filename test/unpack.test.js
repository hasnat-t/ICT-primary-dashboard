const test = require('node:test');
const assert = require('node:assert');
const U = require('../unpack.js');

const roster = () => U.buildRoster([
  { school_id: 'sB', emis: '20', sector: 'Tarnol', school_name: 'IMCG G-14/4', n: 2, t: 'aaaa1111|Fouzia|P~bbbb2222|Ayesha Latif|PM' },
  { school_id: 'sA', emis: '10', sector: 'B.K', school_name: 'IMSB Bhara Kahu', n: 1, t: 'cccc3333||P' },
], 1);

test('roster: schools sorted by sector, teachers indexed, blank name labelled', () => {
  const ro = roster();
  assert.deepStrictEqual(ro.schools.map((s) => s.sector), ['B.K', 'Tarnol']);
  assert.strictEqual(ro.teachers.length, 3);
  assert.strictEqual(ro.teachers[0].name, '(no name)');
  assert.strictEqual(ro.index.get('sB:bbbb2222'), 2);
  assert.strictEqual(ro.teachers[2].lv, 'PM');
});

test('roster: too few schools, count mismatch and redaction all refuse to publish', () => {
  assert.throws(() => U.buildRoster([{ school_id: 'x', n: 1, t: 'a|b|P' }]), /only 1 schools/);
  assert.throws(() => U.buildRoster([{ school_id: 'x', n: 2, t: 'a|b|P' }], 1), /count mismatch/);
  assert.throws(() => U.buildRoster([{ school_id: 'x', n: 1, t: '<redacted:policy>' }], 1), /withheld/);
});

test('lp and observations unpack to arrays; unknown teachers fail the part', () => {
  const ro = roster();
  assert.deepStrictEqual(U.buildLp([{ school_id: 'sA', n: 1, t: 'cccc3333:5:1:0:2:1:1:3' }], ro), [[0, 5, 1, 0, 2, 1, 1, 3]]);
  assert.throws(() => U.buildLp([{ school_id: 'sA', n: 1, t: 'zzzz9999:5:1:0:2:1:1:0' }], ro), /not in the roster/);
  const o = U.buildObservations([{ school_id: 'sB', n: 2, observe2_excluded: 2, t: 'aaaa1111:40:H:C:18:24:30:48:20:28:::::cccc0001:r::::::~aaaa1111:117:D:-:::::::::m:r3:::14:20:5:8:10:16' }], ro);
  assert.deepStrictEqual(o.rows, [[1, 40, 'H', 'C', 18, 24, 30, 48, 20, 28, null, null, '', '', 'cccc0001', 'r'],   // no v6 fields when not scored on v6
    [1, 117, 'D', '-', null, null, null, null, null, null, null, null, 'm', 'r3', '', '', 14, 20, 5, 8, 10, 16]]);
  assert.throws(() => U.buildObservations([{ school_id: 'sB', n: 1, t: 'aaaa1111:40:H:C:18:24:30:48:20:28:::::cccc0001:r' }], ro), /malformed/);
  assert.deepStrictEqual(U.buildCoaches([{ school_id: 'coaches', n: 2, t: 'cccc0001|Ayesha K|coach~cccc0002||coach' }]),
    [{ id: 'cccc0001', name: 'Ayesha K', role: 'coach' }, { id: 'cccc0002', name: '', role: 'coach' }]);
  assert.throws(() => U.buildCoaches([{ school_id: 'coaches', n: 2, t: 'cccc0001|A|coach~cccc0001|B|coach' }]), /duplicate/);
  assert.deepStrictEqual(U.buildCoaches([{ school_id: 'coaches', n: 3, t: 'cccc0001|A|coach~cccc0002|B|principal~cccc0003|C|coach' }],
    { hide_roles: ['principal'], hide: { cccc0003: 'C' }, rename: { cccc0001: 'A2' } }).map((c) => [c.name, !!c.hide]), [['A2', false], ['B', true], ['C', true]]);
  assert.deepStrictEqual(U.buildTeacherGrades([{ school_id: 'sB', n: 1, t: 'aaaa1111|4,5' }], ro), [[1, '4,5']]);
  assert.strictEqual(o.observe2_excluded, 2);
});

test('quizzes: teacher and whole-school records', () => {
  const ro = roster();
  const q = U.buildQuizzes([{ school_id: 'sB', n: 5,
    t: 'm:aaaa1111:3:2~s:aaaa1111:3:L:4:3:4~s:*:3:L:4:3:4~w:*:2:L:4~a:aaaa1111:E:4' }], ro);
  assert.deepStrictEqual(q.made, [[1, 3, 2]]);
  assert.deepStrictEqual(q.sit, [[1, 3, 'L', 4, 3, 4], [-2, 3, 'L', 4, 3, 4]]);   // school index 1 -> -2
  assert.deepStrictEqual(q.buckets, [[-2, 'w', '2', 'L', 4], [1, 'a', '', 'E', 4]]);
  const s = U.buildQuizSectors([{ area: 'ALL', n: 2, t: 'a:E:10~d:3:L:4' }]);
  assert.deepStrictEqual(s.ALL, [['a', '', 'E', 10], ['d', '3', 'L', 4]]);
  assert.throws(() => U.buildQuizSectors([{ area: 'B.K', n: 0, t: '' }]), /no all-ICT line/);
});

test('training unpacks per teacher', () => {
  const ro = roster();
  assert.deepStrictEqual(U.buildTraining([{ school_id: 'sB', n: 1, t: 'bbbb2222:1:46:46:3:0:12' }], ro), [[2, 1, 46, 46, 3, 0, '12']]);
});

test('exams unpack per teacher-day', () => {
  const ro = roster();
  assert.deepStrictEqual(U.buildExams([{ school_id: 'sB', n: 1, t: 'aaaa1111:40:3:2:1:0:1' }], ro), [[1, 40, 3, 2, 1, 0, 1]]);
  assert.throws(() => U.buildExams([{ school_id: 'sB', n: 1, t: 'aaaa1111:40:3:2' }], ro), /malformed/);
});

test('lesson detail: catalogue, typed plans and unknown lessons', () => {
  const ro = roster();
  const cat = Array.from({ length: 100 }, (_, i) => ({ id: `grade_1_urdu_ch1_seg${i}`, grade: '1', subject: 'urdu', title: `L${i}` }));
  const d = U.buildLpDetail([{ school_id: 'sB', n: 3, t: 'p:aaaa1111:5:9:grade_1_urdu_ch1_seg3:2~p:aaaa1111:5:10::1~t:aaaa1111:6:grade_4_math_ch2_seg1:1' }], ro, cat);
  assert.deepStrictEqual(d.gen, [[1, 5, 9, 4, 2], [1, 5, 10, 0, 1]]);
  assert.deepStrictEqual(d.taught, [[1, 6, 101, 1]]);
  assert.deepStrictEqual(d.lessons[101], { id: 'grade_4_math_ch2_seg1', grade: '4', subject: 'math', title: '' });
  assert.throws(() => U.buildLessons([{ subject: 'urdu', n: 1, t: 'a|1|x' }]), /only 1 lessons/);
});

test('debriefs: classroom quotes are blanked, advice kept, teachers mapped', () => {
  assert.strictEqual(U.unquote('answers were one word (e.g., "ہم راکٹ کو کیا کرتے ہیں؟" → "لانچ").'), 'answers were one word (e.g., “…” → “…”).');
  assert.strictEqual(U.unquote("Ask an open 'why' or 'how' prompt"), "Ask an open 'why' or 'how' prompt");
  assert.strictEqual(U.unquote("The child said 'میں نے کیا' loudly"), 'The child said ‘…’ loudly');
  assert.strictEqual(U.unquote('Ali said “I know the answer”.'), 'Ali said “…”.');
  const ro = roster();
  const t = JSON.stringify([{ tid: 'aaaa1111', d: 40, c: 'cccc0001', s: 'C', su: 'Good lesson "quote"', st: [{ t: 'Pace', i: 'x' }], gr: [{ a: 'C1', o: 'y', s: ['z'] }], rec: ['r1'], fo: { t: 'F', r: 'R', y: 'Y' } }]);
  const d = U.buildDebriefs([{ school_id: 'sB', n: 1, t }], ro);
  assert.deepStrictEqual(Object.keys(d), ['1']);
  assert.strictEqual(d[1][0].su, 'Good lesson “…”');
  assert.deepStrictEqual(d[1][0].fo, { t: 'F', r: 'R', y: 'Y' });
  assert.throws(() => U.buildDebriefs([{ school_id: 'sB', n: 2, t }], ro), /count mismatch/);
});

test('headcount: all ICT and sectors, buckets must add up', () => {
  const { buildHeadcount } = require('../unpack');
  const rows = [
    { line: 'B.K', teachers: 868, schools: 79, primary_only: 369, mh_only: 341, both_levels: 150, no_level: 8 },
    { line: '__ALL__', teachers: 6376, schools: 413, primary_only: 2626, mh_only: 3012, both_levels: 647, no_level: 91 },
  ];
  const h = buildHeadcount(rows);
  assert.deepStrictEqual(h.all, { teachers: 6376, schools: 413, primaryOnly: 2626, mhOnly: 3012, both: 647, noLevel: 91 });
  assert.strictEqual(h.sectors['B.K'].both, 150);
  assert.throws(() => buildHeadcount([{ ...rows[1], no_level: 90 }]), /do not add up/);
  assert.throws(() => buildHeadcount([rows[0]]), /no ICT total/);
});

test('hitl_more: primary teachers point into the roster, middle/high teachers get their own list', () => {
  const ro = roster();
  const lv = '42-3-2-32---23333', fin = '42233223223223333';
  const hm = U.buildHitlMore([
    { school_id: 'sB', emis: '20', sector: 'Tarnol', school_name: 'IMCG G-14/4', n: 3,
      t: [`aaaa1111|P|||107|cccc0001|c|C|6|64.7|64.7||||${lv}|${fin}|v6_children=4/8,v6_subject=12/16,v6_teacher=14/20|u`,
        'dddd4444|M|Sana|MH|40|cccc0002|p|P|f|70.9||||m|||high_leverage_practices=34/48|r',
        'dddd4444|M|Sana|MH|107|cccc0002|p|C|e|78.4||Proficient|6|e|||s2b=10/12,s3a=8/8|u'].join('~') },
    { school_id: 'sX', emis: '99', sector: 'Nilore', school_name: 'IMSG Middle', n: 1, t: 'eeee5555|U|  ||101|cccc0001|c|A|m|42.4|||7|m|||i1=2/3,i2=0/3|u' },
  ], ro);
  assert.strictEqual(hm.rows.length, 4);
  assert.deepStrictEqual(hm.rows[0], [1, 107, 'cccc0001', 'c', 'C', '6', 64.7, 64.7, '', null, '', lv, fin, { v6_children: [4, 8], v6_subject: [12, 16], v6_teacher: [14, 20] }, 'u']);
  assert.strictEqual(hm.rows[1][0], -1);
  assert.strictEqual(hm.rows[2][0], -1);                      // same teacher, same index
  assert.deepStrictEqual(hm.teachers, [[0, 'Sana', 'MH', 'M'], [1, '(no name)', '', 'U']]);
  assert.deepStrictEqual(hm.schools[1], ['99', 'Nilore', 'IMSG Middle']);
  assert.deepStrictEqual(hm.rows[3].slice(5, 10), ['m', 42.4, null, '', 7]);
  assert.throws(() => U.buildHitlMore([{ school_id: 'sB', n: 1, t: 'aaaa1111|Q|||1|c|c|C|f||||||||u' }], ro), /malformed/);
  assert.throws(() => U.buildHitlMore([{ school_id: 'sB', n: 1, t: 'zzzz9999|P|||1|cccc0001|c|C|6|||||||||u' }], ro), /not in the roster/);
});

test('coaches: a principal carries their own school', () => {
  assert.deepStrictEqual(U.buildCoaches([{ school_id: 'coaches', n: 2, t: 'cccc0001|A|coach||~cccc0002|B|principal|411|IMSB Said Pur' }], {}),
    [{ id: 'cccc0001', name: 'A', role: 'coach' }, { id: 'cccc0002', name: 'B', role: 'principal', emis: '411', school: 'IMSB Said Pur' }]);
});

test('hitl_more: FICO 6-12 (middle & high FICO) visits unpack and count as middle & high', () => {
  const ro = roster();
  const hm = U.buildHitlMore([{ school_id: 'sZ', emis: '238', sector: 'Urban-I', school_name: 'IMCG (VI-XII) G-8/4', n: 1,
    t: 'ffff6666|M|Hina|MH|122|cccc0001|c|P|s|52.2||Developing|9|s|||A=6/12,B=13/20,C=16/32,D=7/16,E=6/12|u' }], ro);
  assert.deepStrictEqual(hm.rows[0].slice(5, 11), ['s', 52.2, null, 'Developing', 9, 's']);
  assert.deepStrictEqual(hm.rows[0][13], { A: [6, 12], B: [13, 20], C: [16, 32], D: [7, 16], E: [6, 12] });
  const C = require('../public/calc.js');
  assert.strictEqual(C.hmIsMh(hm.rows[0]), true);
  assert.strictEqual(C.HM_FORM.s, 'FICO 6–12 (middle & high)');
  assert.ok(C.HM_FORM_ORDER.includes('s') && C.FDE_SEC.s.E === 'Checking learning');
});
