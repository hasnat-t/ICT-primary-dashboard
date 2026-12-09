// Write a synthetic data/data.json (made-up schools and teachers, realistic volumes) so the page can be tried
// locally without the data service: node scripts/fixture.js && node server.js
const fs = require('fs');
const path = require('path');

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const today = Math.round((Date.parse(new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)) - Date.parse('2026-08-01')) / 86400000);
const sectors = ['B.K', 'Nilore', 'Sihala', 'Tarnol', 'Urban-I', 'Urban-II'];
const schools = [], teachers = [], exams = [], lp = [], obs = [], made = [], sit = [], buckets = [], training = [];
for (let s = 0; s < 354; s++) {
  schools.push({ emis: String(100 + s), sector: sectors[s % 6], name: `Sample School ${s + 1}`, n: 0 });
}
schools.sort((a, b) => a.sector.localeCompare(b.sector));
schools.forEach((sc, si) => {
  const n = 3 + Math.floor(rnd() * 15);
  sc.n = n;
  for (let k = 0; k < n; k++) {
    const ti = teachers.length;
    teachers.push({ s: si, name: `Teacher ${ti + 1}`, lv: rnd() < 0.2 ? 'PM' : 'P' });
    const keen = rnd();
    for (let d = 0; d <= today; d++) {
      if (rnd() < keen * 0.5) lp.push([ti, d, 1, rnd() < 0.1 ? 1 : 0, 1 + Math.floor(rnd() * 2), rnd() < 0.3 ? 1 : 0, rnd() < 0.4 ? 1 : 0]);
      if (rnd() < keen * 0.12) {
        const v3 = d >= 38;
        obs.push([ti, d, 'D', '-', v3 ? 12 + Math.round(rnd() * 10) : 14 + Math.round(rnd() * 14), v3 ? pick([24, 24, 24, 20, 28]) : 32,
          20 + Math.round(rnd() * 26), 48, 12 + Math.round(rnd() * 15), 28, rnd() < 0.5 ? 15 + Math.round(rnd() * 24) : null, rnd() < 0.5 ? 40 : null, pick(['u', 'u', 'm', 'm', 'e', 'e', 'i', 's', 'c', 'g', 'o', '']), rnd() < 0.3 ? 'r' + (1 + Math.floor(rnd() * 5)) : rnd() < 0.15 ? 't' + (1 + Math.floor(rnd() * 5)) : '', '', '']);
        if (obs[obs.length - 1][10] === null) obs[obs.length - 1][11] = null;
      }
      if (rnd() < 0.015) {
        const v3 = d >= 38;
        obs.push([ti, d, 'H', pick(['C', 'C', 'C', 'P', 'A']), v3 ? 14 : 18, v3 ? 24 : 32, 28, 48, 18, 28, 22, 40, '', '', 'c' + String(Math.floor(rnd() * 60)).padStart(7, '0'), pick(['u', 'n', 'n', 'r', 'r', 'r'])]);
      }
      if (d > 36 && rnd() < keen * 0.05) { const ok = rnd() < 0.95 ? 1 : 0; exams.push([ti, d, 1, ok, 1 - ok, 0, rnd() < 0.1 ? 1 : 0]); }
      if (d > 30 && rnd() < keen * 0.08) {
        made.push([ti, d, 1]);
        const kids = 5 + Math.floor(rnd() * 25);
        sit.push([ti, d, 'L', kids, Math.floor(kids * 0.8), kids]);
      }
    }
    if (rnd() < 0.85) training.push([ti, 1, 46, Math.floor(rnd() * 47), Math.floor(rnd() * 20), 0, rnd() < 0.8 ? (rnd() < 0.6 ? '12' : '1') : '']);
  }
});
// Whole-period, monthly and weekly children per teacher (fixture: assume a class of fixed children).
const kidsBy = new Map();
for (const r of sit) kidsBy.set(r[0], Math.max(kidsBy.get(r[0]) || 0, r[5]));
for (const [ti, k] of kidsBy) buckets.push([ti, 'a', '', 'L', k]);
const quiz_sectors = { ALL: [['a', '', 'L', [...kidsBy.values()].reduce((a, b) => a + b, 0)]] };
const subs = ['urdu', 'english', 'math', 'general_science', 'islamiat'];
const lessons = [{ id: '', grade: '', subject: '', title: 'Typed topic (no curriculum lesson)' }];
for (let i = 0; i < 80; i++) { const g = 1 + (i % 5), sb = subs[i % 5]; lessons.push({ id: `grade_${g}_${sb}_ch${1 + (i % 7)}_seg${i}`, grade: String(g), subject: sb, title: `Sample lesson ${i + 1}` }); }
const gen = [], taughtL = [];
for (const r of lp) { if (!r[2]) continue; const li = rnd() < 0.06 ? 0 : 1 + Math.floor(rnd() * rnd() * 80); gen.push([r[0], r[1], 7 + Math.floor(rnd() * rnd() * 16), li, r[4]]); if (li && rnd() < 0.06) taughtL.push([r[0], r[1] + 1, li, 1]); }
const qscore = [];
const qg = ['1', '2', '3', '4', '5', '1-2', '3-5'], qsub = ['urdu', 'maths', 'english', 'science', 'sst'];
for (const r of sit) { const f = r[4]; if (!f) continue; const ans = f * 8, cor = Math.round(ans * (0.6 + rnd() * 0.35)); const m = Math.round(f * cor / ans * 0.8); const n = Math.round((f - m) * 0.4); qscore.push([r[0], r[1], pick(qg), pick(qsub), f, cor, ans, m, f - m - n, n]); }
const exd = [];
for (const r of exams) exd.push([r[0], r[1], 8 + Math.floor(rnd() * 12), String(1 + Math.floor(rnd() * 5)), pick(['english', 'maths', 'urdu', 'science', 'islamiat']), pick(['s', 's', 'b', 'u']), pick(['w', 'p']), rnd() < 0.3 ? String(1 + Math.floor(rnd() * 8)) : '', r[2], r[3], 15, 12, 3, r[1] > 75 && rnd() < 0.3 ? pick(['f', 'f', 'f', 'c', 'p']) : '']);
const tgr = teachers.map((_, i) => [i, rnd() < 0.15 ? null : rnd() < 0.8 ? String(1 + Math.floor(rnd() * 5)) : pick(['1,2', '3,4', '4,5', 'ey,1', '5,6'])]).filter((r) => r[1]);
const o2 = [];
for (const r of obs) if (r[2] === 'H' && r[1] >= 70 && rnd() < 0.25) o2.push([r[0], r[1], r[14], r[3], Array.from({ length: 17 }, () => pick(['1', '2', '2', '3', '3', '3', '4', 'n'])).join(''),
  pick(['C7', 'C7', 'D5', 'plan', 'C1']), rnd() < 0.5 ? ['D1'] : [], rnd() < 0.4 ? [pick(['recall', 'recall', 'new', 'why'])] : [], 40 + Math.round(rnd() * 40), null, null]);
// learning assessment as the server holds it since 2026-12-09: totals per day x school x grade cell + rate spreads
const egra = { cells: [], hist: [] };
for (let k = 0; k < 90; k++) {
  const si = Math.floor(rnd() * 30), ur = rnd() < 0.1 ? 0 : Math.round(rnd() * 70), en = rnd() < 0.2 ? 0 : Math.round(rnd() * 50);
  const d = 86 + (k % 3), g = 2 + (k % 4), counted = rnd() < 0.85, band = (v) => [v === 0, v > 0 && v < 20, v >= 20 && v < 40, v >= 40].map(Number);
  const it = () => rnd(), cm = rnd() < 0.3 ? 1 : 0, mm = rnd() < 0.4 ? 1 : 0;
  egra.cells.push({ si, sector: schools[si].sector, d, g, counted, r28: false, tests: 1, children: 1, completed: rnd() < 0.9 ? 1 : 0, voice: rnd() < 0.3 ? 1 : 0,
    ur: { s: 1, b: band(ur), cs: 1, cm }, en: { s: 1, b: band(en), cs: 1, cm: rnd() < 0.2 ? 1 : 0 }, ma: { s: 1, m: mm },
    s: Array(17).fill(1), x: Array.from({ length: 17 }, it) });
  for (const [m, v] of [[1, ur], [2, en], [3, Math.round(rnd() * 20)]]) egra.hist.push({ si, sector: schools[si].sector, d, g, counted, r28: false, m, v, n: 1 });
}
const egraDraws = { 0: { 'ICT-2026-Q4|pending': 30, 'ICT-2026-Q4|tested': 8, 'ICT-2026-Q4|absent': 2 }, 1: { 'ICT-2026-Q4|pending': 25, 'ICT-2026-Q4|tested': 5 } };
const fi = [];
for (let si = 0; si < schools.length; si++) for (const k of ['D', 'H']) for (let w = 0; w < 8; w++) {
  if (rnd() < (k === 'D' ? 0.3 : 0.6)) continue;
  fi.push([si, k, w, Array.from({ length: 37 }, (_, i) => { if (k === 'H' && i >= 33 && i <= 35) return ''; const n = 1 + Math.floor(rnd() * (k === 'D' ? 12 : 3)); return `${Math.round(n * (1.6 + (i % 7) * 0.3 + rnd()))}/${n}`; }).join(',')]);
}
const pilot = [];
{ const L = () => pick(['1', '2', '2', '3', '3', '4']); const lv = (f) => Array.from({ length: 17 }, (_, i) => f(i)).join('');
  for (let k = 0; k < 120; k++) {
    const ti = Math.floor(rnd() * 400), sec = schools[teachers[ti].s].sector, d = 70 + Math.floor(rnd() * 18), fin = lv((i) => (i === 3 && rnd() < 0.5 ? 'n' : L()));
    const prov = [...fin].map((v, i) => (i >= 13 ? '-' : rnd() < 0.1 ? L() : v)).join('');
    const dc = [...fin].map((v, i) => (['C1', 'C2', 'C4', 'C6', 'D1', 'D4', 'D5'].includes(['C1','C2','C3','C4','C5','C6','C7','C8','D1','D2','D3','D4','D5','F1','F2','F3','F4'][i]) ? (rnd() < 0.7 ? v : L()) : '-')).join('');
    const p = pick(['C7', 'D5', 'C1', 'plan']);
    pilot.push({ f: 'f' + k, c: 'c' + String(k % 12).padStart(7, '0'), t: 't' + ti, ti, sector: sec, d, st: rnd() < 0.85 ? 'c' : 's', prov, dc, fin, pp: p, fp: rnd() < 0.95 ? p : 'C1',
      ev: [3, 0, 2, 1, 1, 0, 1, 0], holes: rnd() < 0.5 ? 1 : 0, fid: [3, 2, 1, 1, 0], linked: rnd() < 0.8, min: [40, 15] });
    if (k % 5 === 0) pilot.push({ ...pilot[pilot.length - 1], f: 'g' + k, c: 'c' + String((k + 1) % 12).padStart(7, '0') });
    if (k % 3 === 0) pilot.push({ ...pilot[pilot.length - 1], f: 'h' + k, c: 'c' + String((k + 2) % 12).padStart(7, '0'), d: d + 7 });
  } }
const deb = {};
for (const r of obs) if (r[2] === 'H') (deb[r[0]] = deb[r[0]] || []).push({ d: r[1], c: r[14], s: r[3], su: 'A well-paced lesson with clear explanations; questioning stayed mostly at recall level.',
  st: [{ t: 'Clear explanations', i: 'Students followed each step of the worked example.' }], gr: [{ a: 'Quality Questioning (C1)', o: 'Most questions were recall; answers were one word (e.g. “…”).', s: ['Ask two open why/how questions and wait 5 seconds.'] }],
  rec: ['Plan two open-ended questions before the lesson.', 'Use Think-Pair-Share once.'], fo: { t: 'Increase open-ended questioning', r: 'Moves student thinking beyond recall.', y: 'Write two why-questions on the board.' } });
// middle & high teachers: their own made-up roster with training per level (same levels as the live catalogue)
const mhLevels = [[3, 'TALEEMABAD', 2, 40, 80], [4, 'TALEEMABAD', 3, 39, 80], [17, 'OXBRIDGE', 4, 7, 70], [18, 'BEACONHOUSE', 1, 55, 70], [19, 'BEACONHOUSE', 2, 51, 70],
  [20, 'BEACONHOUSE', 3, 48, 70], [21, 'BEACONHOUSE', 4, 52, 70], [27, 'ISAPS', 0, 54, 60], [31, 'ISAPS', 1, 53, 60]].map(([id, vendor, order, modules, pass]) => ({ id, vendor, order, modules, pass }));
const mh = { levels: mhLevels, schools: [], teachers: [] };
for (let s = 0; s < 263; s++) {
  const si = mh.schools.push([String(2000 + s), sectors[s % 6], `Middle/High School ${s + 1}`]) - 1;
  for (let k = 0, n = 4 + Math.floor(rnd() * 20); k < n; k++) {
    const combo = pick(['M', 'H', 'MH', 'MH', 'H', 'PM', 'PH', 'PMH']);
    const mods = {}, certs = [];
    for (const l of mhLevels) {
      if (rnd() < (l.vendor === 'ISAPS' ? 0.08 : 0.5)) { const done = rnd() < 0.6 ? l.modules : 1 + Math.floor(rnd() * l.modules); mods[l.id] = done; if (done === l.modules && rnd() < 0.85) certs.push(l.id); }
    }
    mh.teachers.push([si, `MH Teacher ${mh.teachers.length + 1}`, combo, rnd() < 0.995 ? 1 : 0, mods, certs]);
  }
}
const hc = { all: { teachers: 6376, schools: 413, primaryOnly: 2626, mhOnly: 3012, both: 647, noLevel: 91 }, sectors: {} };
sectors.forEach((n, i) => { hc.sectors[n] = { teachers: 1000 + i, schools: 60 + i, primaryOnly: 400, mhOnly: 450 + i, both: 140, noLevel: 10 }; });
// data quality: every programme school (the primary ones first, then 2 made-up schools with no teachers)
const dq = { schools: [], teachers: [], coaches: ['Coach Unassigned 1', '', 'Demo Coach (test)'] };
schools.forEach((sc, i) => {
  const si = dq.schools.push([sc.emis, sc.sector, sc.name, sc.n + 3, i % 40 === 7 ? '' : `Coach ${i % 55 + 6}`, i % 40 === 7 ? 0 : 1]) - 1;
  if (i % 9 === 0) dq.teachers.push([si, `Teacher NoLevel ${i}`, 'L']);
  if (i % 31 === 0) dq.teachers.push([si, '', 'LN']);
  if (i % 17 === 0) { dq.teachers.push([si, `Same Name ${i}`, 'D']); dq.teachers.push([si, `Same Name ${i}`, 'D']); }
});
dq.schools.push(['9001', 'Nilore', 'Made-up School Without Teachers', 0, 'Coach 9', 1], ['9002', 'Nilore', 'Another Empty School', 0, '', 0]);
const data = { as_of: 'fixture', window_start: '2026-08-01', today, rule_version: 'fixture', schools, teachers, roster_sig: 'fixture', errors: [],
  coaches: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + String(i).padStart(7, '0'), name: i < 5 ? `Head ${i + 1}` : `Coach ${i + 1}`, role: i < 5 ? 'principal' : 'coach', hide: i < 5 })),
  egra, egraDraws, fi, pilot, o2, deb, tgr, lp, obs, observe2_excluded: 12, quiz: { made, sit, buckets }, quiz_sectors, exams, training, mh, hc, dq, qscore, exd, lpd: { lessons, gen, taught: taughtL } };
fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'data', 'data.json'), JSON.stringify(data));
console.log(`fixture: ${schools.length} schools, ${teachers.length} teachers, ${lp.length} LP days, ${obs.length} observations, today=${today}`);
