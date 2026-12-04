// Roll-ups for the ICT Dashboard, shared by the page and the Node tests. Every figure is built from the
// compact arrays in /api/data for a chosen date range (day indexes since data.window_start, Pakistan dates):
//   lp   [teacher, day, g15, g612, plans, taught, answered]
//   obs  [teacher, day, src D|H, stage L|-|C|P|A (DC L = taught a recent Rumi plan), tsk_s, tsk_m, hlp_s, hlp_m, se_s, se_m, lpf_s, lpf_m,
//         subj, pgrade, coach, edit, then on FICO v6 DC lessons only: v6 teacher s,m, children s,m, subject s,m]
//   quiz.made [teacher, day, n]; quiz.sit [who, day, kind L|V, sittings, finished, children];
//   quiz.buckets [who, w|o|a, bucket, kind, children]   (who < 0 = the whole school -1-who)
//   quiz_sectors {sector|ALL: [[d|w|o|a, bucket, kind, children]]}
//   exams [teacher, day, requested, delivered, failed, never finished, edited]
//   training [teacher, on programme, m1, m2, m3, m4, levels certified]
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const DAY = 86400000;
  // FICO section maxima. Only Subject knowledge changed (v2 out of 32 to 7 Sep; v3 out of 20/24/28 from 8 Sep,
  // by the subject items that apply), so it is kept as two separate sections; anything else is an unknown scale.
  const MAX_OK = { hlp: [48], se: [28], lpf: [40] };
  const TSK_V2 = [32];
  const TSK_V3 = [20, 24, 28];
  // Digital Coach moved to FICO v6 on 26 Nov 2026 (framework fico17_v6): three new sections, the teacher (out of 20, or 16
  // when an item does not apply), the children (8) and the subject (16). A new scale, so kept as
  // sections of their own and never pooled with the old ones. DC only: v6 coach visits are on the HITL tab (data.hm).
  // Lesson-plan fidelity is the same grade on both forms (v6: lp_fidelity.fidelity_pct, put in the lpf fields by the SQL as
  // pct x 0.4 of 40), so it stays one unbroken section.
  const V6_DC = ['v6t', 'v6c', 'v6s'];
  const V6_DC_FROM = '2026-11-26';
  const SECTIONS = ['lpf', 'tsk3', 'tsk2', 'hlp', 'se', ...V6_DC];
  const SECTION_LABEL = {
    lpf: 'Lesson-plan fidelity', tsk3: 'Subject knowledge (FICO v3, from 8 Sep)', tsk2: 'Subject knowledge (FICO v2, to 7 Sep)',
    hlp: 'Teaching practices', se: 'Student engagement',
    v6t: 'FICO v6 · The teacher (DC, from 26 Nov)', v6c: 'FICO v6 · The children (DC, from 26 Nov)', v6s: 'FICO v6 · The subject (DC, from 26 Nov)',
  };
  const MODULES = [46, 46, 40, 39];   // NIETE levels 1-4 (niete_primary), live 2026-10-27; replaced by data.modules when present

  function dayToDate(start, i) { return new Date(Date.parse(start) + i * DAY).toISOString().slice(0, 10); }
  function dateToDay(start, iso) { return Math.round((Date.parse(iso) - Date.parse(start)) / DAY); }
  // Monday on or before day i (as a day index). Day 0 is window_start.
  function mondayOf(start, i) {
    const wd = new Date(Date.parse(start) + i * DAY).getUTCDay();   // 0 Sunday
    return i - ((wd + 6) % 7);
  }
  function monthKey(start, i) { return dayToDate(start, i).slice(0, 7).replace('-', ''); }
  // School days are Monday to Friday, as in the Rumi sprint scoreboard (owner, 2026-11-12). Holidays on a weekday
  // still count as school days, as they do there.
  function isSchoolDay(start, i) { const wd = new Date(Date.parse(start) + i * DAY).getUTCDay(); return wd >= 1 && wd <= 5; }
  function schoolDayCount(P, from, to) {
    const lo = Math.max(from, 0), hi = Math.min(to, P.data.today);
    const key = `${lo}:${hi}`;
    P._sdm = P._sdm || new Map();
    if (!P._sdm.has(key)) { let n = 0; for (let d = lo; d <= hi; d++) if (P.sd[d]) n++; P._sdm.set(key, n); }
    return P._sdm.get(key);
  }

  // Which exact distinct-children bucket covers [from, to], given data exists only from day 0 to `today`:
  // a single day, a Monday-Sunday week, a calendar month, or the whole period. Otherwise null.
  function childBucket(start, today, from, to) {
    const lo = Math.max(from, 0), hi = Math.min(to, today);
    if (lo > hi) return null;
    if (lo === 0 && hi === today) return { type: 'a', key: '' };
    if (lo === hi) return { type: 'd', key: String(lo) };
    const mon = mondayOf(start, lo);
    if (mondayOf(start, hi) === mon && Math.max(mon, 0) === lo && (hi === mon + 6 || hi === today)) return { type: 'w', key: String(mon) };
    const mk = monthKey(start, lo);
    if (monthKey(start, hi) === mk) {
      const first = dateToDay(start, `${mk.slice(0, 4)}-${mk.slice(4)}-01`);
      const next = new Date(Date.UTC(+mk.slice(0, 4), +mk.slice(4), 1)).toISOString().slice(0, 10);
      const last = dateToDay(start, next) - 1;
      if (Math.max(first, 0) === lo && (hi === last || hi === today)) return { type: 'o', key: mk };
    }
    return null;
  }

  function blankFico() { const o = {}; for (const s of SECTIONS) o[s] = [0, 0, 0]; return o; }   // score sum, max sum, sessions
  function addFico(f, r) {
    const [tS, tM, hS, hM, sS, sM, lS, lM] = r.slice(4);
    let odd = 0;
    if (tS !== null && tM) {
      const k = TSK_V3.includes(tM) ? 'tsk3' : TSK_V2.includes(tM) ? 'tsk2' : null;
      if (k) { f[k][0] += tS; f[k][1] += tM; f[k][2]++; } else odd++;
    }
    for (const [k, s, m] of [['hlp', hS, hM], ['se', sS, sM], ['lpf', lS, lM]]) {
      if (s === null || !m) continue;
      if (MAX_OK[k].includes(m)) { f[k][0] += s; f[k][1] += m; f[k][2]++; } else odd++;
    }
    if (r[2] === 'D') V6_DC.forEach((k, i) => { const s = r[16 + 2 * i], m = r[17 + 2 * i]; if (s !== null && s !== undefined && m > 0) { f[k][0] += s; f[k][1] += m; f[k][2]++; } });
    return odd;
  }
  // A DC lesson's FICO v6 total (all three sections): [score, max], or null when it was not scored on v6.
  function v6Total(r) {
    let s = 0, m = 0;
    for (let i = 0; i < 3; i++) { const a = r[16 + 2 * i], b = r[17 + 2 * i]; if (a !== null && a !== undefined && b > 0) { s += a; m += b; } }
    return m ? [s, m] : null;
  }
  // Old section -> its FICO v6 counterpart for Digital Coach (owner 2026-12-02): teaching practices -> the teacher,
  // student engagement -> the children, subject knowledge -> the subject; lesson-plan fidelity is the same on both forms.
  const DC_V6_OF = { hlp: 'v6t', se: 'v6c', tsk3: 'v6s', lpf: 'lpf' };
  // Which form a view of DC scores should show: the one with more scored DC lessons in it (f = a group's ficoD).
  // Views that compare groups decide once for the whole view, so every row is on the same scale.
  function dcForm(f) { return f && f.v6t && f.v6t[2] > f.hlp[2] ? 'v6' : 'old'; }
  function dcKey(form, k) { return form === 'v6' ? DC_V6_OF[k] || null : k; }
  function mergeFico(a, b) { for (const s of SECTIONS) for (let i = 0; i < 3; i++) a[s][i] += b[s][i]; }
  const pct = (f) => (f[1] ? (100 * f[0]) / f[1] : null);

  function blankTeacher() {
    return { g15: false, g612: false, lpDays: 0, lpSD: 0, sd: 0, plans: 0, opened: 0, taught: 0, saidTaught: 0, answered: 0,
      dc: 0, hitl: 0, hitlC: 0, hitlP: 0, hitlA: 0, ficoD: blankFico(), ficoH: blankFico(), odd: 0,
      made: 0, sitL: 0, finL: 0, sitV: 0, finV: 0, kidsL: null, kidsV: null, exReq: 0, exOk: 0, exFail: 0, exStuck: 0, exEdit: 0, fde: 0, fdeReq: 0, qF: 0, qC: 0, qA: 0, qM: 0, qD: 0, qN: 0 };
  }

  // Index the rows by teacher once per data load.
  function prepare(data) {
    const nT = data.teachers.length;
    const by = (rows) => { const a = Array.from({ length: nT }, () => []); for (const r of rows || []) if (r[0] >= 0) a[r[0]].push(r); return a; };
    const schoolSit = Array.from({ length: data.schools.length }, () => []);
    const schoolBk = Array.from({ length: data.schools.length }, () => []);
    const q = data.quiz || { made: [], sit: [], buckets: [] };
    for (const r of q.sit) if (r[0] < 0) schoolSit[-1 - r[0]].push(r);
    for (const r of q.buckets) if (r[0] < 0) schoolBk[-1 - r[0]].push(r);
    const training = new Array(nT).fill(null);
    for (const r of data.training || []) training[r[0]] = r;
    const modules = data.modules || MODULES;
    return { data, sd: Array.from({ length: Math.max(data.today || 0, 0) + 8 }, (_, i) => isSchoolDay(data.window_start, i)), lp: by(data.lp), obs: by(data.obs), ex: by(data.exams), fde: by((data.exd || []).filter((r) => r[13])), qs: by(data.qscore), made: by(q.made), sit: by(q.sit), bk: by(q.buckets), schoolSit, schoolBk, training, modules,
      grades: (() => { const g = new Array(nT).fill(null); for (const r of data.tgr || []) g[r[0]] = r[1]; return g; })(),
      parts: { fico_ind: !!data.fi, pilot: !!data.pilot, observe2: !!data.o2, teacher_grades: !!data.tgr, lp: !!data.lp, obs: !!data.obs, exams: !!data.exams, exam_detail: !!data.exd, quiz_scores: !!data.qscore, quiz: !!data.quiz, quiz_sectors: !!data.quiz_sectors, training: !!data.training, mh_training: !!data.mh, headcount: !!data.hc, data_quality: !!data.dq } };
  }

  function kidsFrom(buckets, sits, b, from, to) {
    // Exact distinct children for bucket b from bucket rows, or from daily sitting rows for a single day.
    const out = { L: 0, V: 0 };
    if (!b) return null;
    if (b.type === 'd') { for (const r of sits) if (r[1] === +b.key) out[r[2]] += r[5]; return out; }
    for (const r of buckets) if (r[1] === b.type && r[2] === b.key && (r[3] === 'L' || r[3] === 'V')) out[r[3]] += r[4];
    return out;
  }

  function teacherStats(P, ti, from, to, b) {
    const t = blankTeacher();
    for (const r of P.lp[ti]) {
      if (r[1] < from || r[1] > to) continue;
      if (r[2]) t.g15 = true;
      if (r[3]) t.g612 = true;
      if (r[2] || r[3]) t.lpDays++;
      if (r[2] && P.sd[r[1]]) t.lpSD++;   // a school day on which the teacher used a grade 1-5 plan
      t.plans += r[4]; t.saidTaught += r[5]; t.answered += r[6]; t.opened += r[7] || 0;
    }
    for (const r of P.obs[ti]) {
      if (r[1] < from || r[1] > to) continue;
      if (r[2] === 'D') { t.dc++; if (r[3] === 'L') t.taught++; t.odd += addFico(t.ficoD, r); }
      else { t.hitl++; if (r[3] === 'C') t.hitlC++; else if (r[3] === 'P') t.hitlP++; else t.hitlA++; t.odd += addFico(t.ficoH, r); }
    }
    for (const r of P.made[ti]) if (r[1] >= from && r[1] <= to) t.made += r[2];
    for (const r of P.qs[ti]) {
      if (r[1] < from || r[1] > to) continue;
      t.qF += r[4]; t.qC += r[5]; t.qA += r[6]; t.qM += r[7]; t.qD += r[8]; t.qN += r[9];
    }
    for (const r of P.ex[ti]) {
      if (r[1] < from || r[1] > to) continue;
      t.exReq += r[2]; t.exOk += r[3]; t.exFail += r[4]; t.exStuck += r[5]; t.exEdit += r[6];
    }
    for (const r of P.fde[ti]) if (r[1] >= from && r[1] <= to) { t.fdeReq += r[8]; t.fde += r[9]; }
    for (const r of P.sit[ti]) {
      if (r[1] < from || r[1] > to) continue;
      if (r[2] === 'L') { t.sitL += r[3]; t.finL += r[4]; } else { t.sitV += r[3]; t.finV += r[4]; }
    }
    t.sd = schoolDayCount(P, from, to);
    const k = kidsFrom(P.bk[ti], P.sit[ti], b);
    if (k) { t.kidsL = k.L; t.kidsV = k.V; }
    const tr = P.training[ti];
    t.onProg = !!(tr && tr[1]);
    t.mods = tr ? [tr[2], tr[3], tr[4], tr[5]] : [0, 0, 0, 0];
    t.certs = tr ? tr[6] : '';
    return t;
  }

  function blankGroup() {
    return { teachers: 0, g15: 0, lpSD: 0, sd: 0, lpAny: 0, plans: 0, opened: 0, openedT: 0, generatedT: 0, taught: 0, answered: 0, teachersTaught: 0,
      dc: 0, dcT: 0, hitl: 0, hitlT: 0, hitlC: 0, hitlP: 0, hitlA: 0, ficoD: blankFico(), ficoH: blankFico(), odd: 0,
      made: 0, madeT: 0, sitL: 0, finL: 0, sitV: 0, finV: 0, quizT: 0, quizLT: 0, kidsL: null, kidsV: null,
      exReq: 0, exOk: 0, exFail: 0, exStuck: 0, exEdit: 0, exT: 0, fde: 0, fdeReq: 0, fdeT: 0, qF: 0, qC: 0, qA: 0, qM: 0, qD: 0, qN: 0, qT: 0,
      onProg: 0, didModule: 0, cert: [0, 0, 0, 0], mods: 0, schools: 0 };
  }
  function addToGroup(g, t) {
    g.teachers++;
    if (t.g15) g.g15++;
    if (t.g15 || t.g612) g.lpAny++;
    g.lpSD += t.lpSD; g.sd = t.sd;
    g.plans += t.plans; g.opened += t.opened; if (t.opened) g.openedT++; if (t.plans) g.generatedT++; g.taught += t.taught; g.answered += t.answered; if (t.taught) g.teachersTaught++;
    g.dc += t.dc; if (t.dc) g.dcT++;
    g.hitl += t.hitl; if (t.hitl) g.hitlT++; g.hitlC += t.hitlC; g.hitlP += t.hitlP; g.hitlA += t.hitlA;
    mergeFico(g.ficoD, t.ficoD); mergeFico(g.ficoH, t.ficoH); g.odd += t.odd;
    g.made += t.made; if (t.made) g.madeT++;
    g.sitL += t.sitL; g.finL += t.finL; g.sitV += t.sitV; g.finV += t.finV; if (t.sitL || t.sitV) g.quizT++; if (t.sitL) g.quizLT++;
    g.qF += t.qF; g.qC += t.qC; g.qA += t.qA; g.qM += t.qM; g.qD += t.qD; g.qN += t.qN; if (t.qF) g.qT++;
    g.exReq += t.exReq; g.exOk += t.exOk; g.exFail += t.exFail; g.exStuck += t.exStuck; g.exEdit += t.exEdit; if (t.exOk) g.exT++;
    g.fde += t.fde; g.fdeReq += t.fdeReq; if (t.fde) g.fdeT++;
    if (t.onProg) g.onProg++;
    const m = t.mods[0] + t.mods[1] + t.mods[2] + t.mods[3];
    if (m) g.didModule++;
    g.mods += m;
    for (let l = 1; l <= 4; l++) if (t.certs.includes(String(l))) g.cert[l - 1]++;
  }

  // LP engagement, the Rumi sprint-scoreboard way (owner, 2026-11-12): for each school day (Mon-Fri) the share of the
  // teachers who used a grade 1-5 plan (generated or opened in the app) that day, averaged over the school days in the
  // period. With a fixed teacher list that is: teacher-school-days with a plan / (teachers x school days).
  function lpDay(g) { return g && g.teachers && g.sd ? (100 * g.lpSD) / (g.teachers * g.sd) : null; }

  // Thursday-to-Wednesday weeks (the sprint scoreboard's weeks) since the first Thursday in the data, for the
  // sector/school filter; the date filter does not apply. Per week: school days so far, LP engagement (average school
  // day) and reach (used a plan at least once in the week), for the selection and for each sector.
  function sprintWeeks(P, opts = {}) {
    const { data } = P;
    const first = (4 - new Date(Date.parse(data.window_start)).getUTCDay() + 7) % 7;
    const hasSchool = opts.school !== undefined && opts.school !== null && opts.school !== '';
    const inScope = (T) => !(opts.sector && data.schools[T.s].sector !== opts.sector) && !(hasSchool && T.s !== +opts.school);
    const n = { all: 0 }, secOf = [];
    data.teachers.forEach((T, ti) => {
      if (!inScope(T)) { secOf[ti] = null; return; }
      const sec = data.schools[T.s].sector; secOf[ti] = sec; n.all++; n[sec] = (n[sec] || 0) + 1;
    });
    const weeks = [];
    for (let s = first; s <= data.today; s += 7) {
      weeks.push({ from: s, to: s + 6, partial: s + 6 > data.today, days: schoolDayCount(P, s, s + 6), act: { all: 0 }, who: { all: new Set() } });
    }
    for (const r of data.lp || []) {
      if (r[0] < 0 || !r[2] || r[1] < first || r[1] > data.today) continue;
      const sec = secOf[r[0]]; if (!sec) continue;
      const w = weeks[Math.floor((r[1] - first) / 7)]; if (!w) continue;
      for (const k of ['all', sec]) {
        if (P.sd[r[1]]) w.act[k] = (w.act[k] || 0) + 1;
        (w.who[k] = w.who[k] || new Set()).add(r[0]);
      }
    }
    const fig = (w, k) => ({ teachers: n[k] || 0, avg: n[k] && w.days ? (100 * (w.act[k] || 0)) / (n[k] * w.days) : null, reach: n[k] ? (100 * (w.who[k] ? w.who[k].size : 0)) / n[k] : null });
    return weeks.map((w) => {
      const sectors = {};
      for (const k of Object.keys(n)) if (k !== 'all') sectors[k] = fig(w, k);
      return { from: w.from, to: w.to, partial: w.partial, days: w.days, all: fig(w, 'all'), sectors };
    });
  }

  // One teacher's figures in the same shape as a group, so tables can share column definitions.
  function asGroup(t) { const g = blankGroup(); addToGroup(g, t); g.kidsL = t.kidsL; g.kidsV = t.kidsV; return g; }

  // Everything for one date range and filter: per teacher, per school, per sector and for the selection.
  function rollup(P, opts) {
    const { data } = P;
    const from = opts.from, to = opts.to;
    const b = childBucket(data.window_start, data.today, from, to);
    const teachers = [];
    const schools = new Map();
    const sectors = new Map();
    const all = blankGroup();
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      const S = data.schools[T.s];
      if (opts.sector && S.sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      const t = teacherStats(P, ti, from, to, b);
      t.i = ti; t.name = T.name; t.s = T.s; t.lv = T.lv;
      teachers.push(t);
      if (!schools.has(T.s)) { const g = blankGroup(); g.s = T.s; schools.set(T.s, g); }
      if (!sectors.has(S.sector)) sectors.set(S.sector, blankGroup());
      addToGroup(schools.get(T.s), t); addToGroup(sectors.get(S.sector), t); addToGroup(all, t);
    }
    // Distinct children: a school's own bucket, a sector's and all ICT's from quiz_sectors - never summed from below.
    for (const [si, g] of schools) {
      const k = kidsFrom(P.schoolBk[si], P.schoolSit[si], b);
      if (k) { g.kidsL = k.L; g.kidsV = k.V; }
    }
    const qs = data.quiz_sectors || {};
    const secKids = (area) => {
      const rows = qs[area];
      if (!b || !rows) return null;
      const o = { L: 0, V: 0 };
      for (const r of rows) if (r[0] === b.type && r[1] === b.key && (r[2] === 'L' || r[2] === 'V')) o[r[2]] += r[3];
      return o;
    };
    for (const [name, g] of sectors) {
      const k = secKids(name); if (k) { g.kidsL = k.L; g.kidsV = k.V; }
      g.schools = [...schools.values()].filter((s) => data.schools[s.s].sector === name).length;
    }
    all.schools = schools.size;
    const whole = !opts.sector && (opts.school === undefined || opts.school === null || opts.school === '');
    if (whole) { const k = secKids('ALL'); if (k) { all.kidsL = k.L; all.kidsV = k.V; } }
    else if (opts.school !== undefined && opts.school !== null && opts.school !== '') { const g = schools.get(+opts.school); if (g) { all.kidsL = g.kidsL; all.kidsV = g.kidsV; } }
    else if (opts.sector) { const g = sectors.get(opts.sector); if (g) { all.kidsL = g.kidsL; all.kidsV = g.kidsV; } }
    return { teachers, schools, sectors, all, bucket: b };
  }

  // Time series at day / week / month grain over [from, to] for the filtered teachers.
  function series(P, opts, gran) {
    const { data } = P;
    const start = data.window_start;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const keyOf = (d) => (gran === 'day' ? d : gran === 'week' ? Math.max(mondayOf(start, d), 0) : monthKey(start, d));
    const order = [];
    const map = new Map();
    for (let d = from; d <= to; d++) {
      const k = keyOf(d);
      if (!map.has(k)) {
        const lo = d;
        map.set(k, { key: k, from: lo, to: lo, plans: 0, taught: 0, tPlan: new Set(), dc: 0, tDc: new Set(), hitl: 0, tHitl: new Set(),
          ficoD: blankFico(), ficoH: blankFico(), made: 0, sitL: 0, sitV: 0, kidsL: null, kidsV: null, exOk: 0, tEx: new Set(), qC: 0, qA: 0, qF: 0 });
        order.push(k);
      }
      map.get(k).to = d;
    }
    const inScope = (ti) => {
      const T = data.teachers[ti]; const S = data.schools[T.s];
      if (opts.sector && S.sector !== opts.sector) return false;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) return false;
      return true;
    };
    const at = (d) => (d >= from && d <= to ? map.get(keyOf(d)) : null);
    for (const r of data.lp || []) { const g = at(r[1]); if (!g || !inScope(r[0])) continue; g.plans += r[4]; if (r[2]) g.tPlan.add(r[0]); }
    for (const r of data.obs || []) {
      const g = at(r[1]); if (!g || !inScope(r[0])) continue;
      if (r[2] === 'D') { g.dc++; if (r[3] === 'L') g.taught++; g.tDc.add(r[0]); addFico(g.ficoD, r); } else { g.hitl++; g.tHitl.add(r[0]); addFico(g.ficoH, r); }
    }
    for (const r of data.qscore || []) { const g = at(r[1]); if (!g || !inScope(r[0])) continue; g.qF += r[4]; g.qC += r[5]; g.qA += r[6]; }
    for (const r of data.exams || []) { const g = at(r[1]); if (!g || !inScope(r[0])) continue; g.exOk += r[3]; if (r[3]) g.tEx.add(r[0]); }
    const q = data.quiz || { made: [], sit: [] };
    for (const r of q.made) { const g = at(r[1]); if (g && inScope(r[0])) g.made += r[2]; }
    for (const r of q.sit) { if (r[0] < 0) continue; const g = at(r[1]); if (!g || !inScope(r[0])) continue; if (r[2] === 'L') g.sitL += r[3]; else g.sitV += r[3]; }
    // Distinct children per bucket where an exact count exists for this selection.
    for (const k of order) {
      const g = map.get(k);
      const b = childBucket(start, data.today, g.from, g.to);
      let kids = null;
      if (!opts.sector && (opts.school === undefined || opts.school === null || opts.school === '')) kids = sectorKids(data, 'ALL', b);
      else if (opts.school !== undefined && opts.school !== null && opts.school !== '') kids = kidsFrom(P.schoolBk[+opts.school], P.schoolSit[+opts.school], b);
      else kids = sectorKids(data, opts.sector, b);
      if (kids) { g.kidsL = kids.L; g.kidsV = kids.V; }
    }
    return order.map((k) => {
      const g = map.get(k);
      return { key: k, from: g.from, to: g.to, plans: g.plans, taught: g.taught, teachersWithPlan: g.tPlan.size, dc: g.dc, teachersDc: g.tDc.size,
        hitl: g.hitl, teachersHitl: g.tHitl.size, ficoD: g.ficoD, ficoH: g.ficoH, made: g.made, sitL: g.sitL, sitV: g.sitV, kidsL: g.kidsL, kidsV: g.kidsV, exOk: g.exOk, teachersEx: g.tEx.size, qF: g.qF, qScore: g.qA ? (100 * g.qC) / g.qA : null };
    });
  }

  function sectorKids(data, area, b) {
    const rows = (data.quiz_sectors || {})[area];
    if (!b || !rows) return null;
    const o = { L: 0, V: 0 };
    for (const r of rows) if (r[0] === b.type && r[1] === b.key && (r[2] === 'L' || r[2] === 'V')) o[r[2]] += r[3];
    return o;
  }

  // Lesson-plan analytics for a period and filter, from data.lpd (lessons, gen [teacher, day, hour, lesson, plans],
  // taught [teacher, day, lesson, times]): by subject, grade, weekday, hour and lesson.
  const SUBJECT = {
    urdu: 'Urdu', english: 'English', math: 'Mathematics', maths: 'Mathematics', general_science: 'General science', islamiat: 'Islamiat',
    general_knowledge: 'General knowledge (English)', general_knowledge_en: 'General knowledge (English)', general_knowledge_ur: 'General knowledge (Urdu)',
    social_studies_en: 'Social studies (English)', social_studies_ur: 'Social studies (Urdu)', social_studies: 'Social studies (Urdu)', '': 'Typed topic (no subject)',
  };
  const subjectName = (code) => SUBJECT[code] || code.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  function lessonStats(P, opts) {
    const { data } = P;
    const d = data.lpd;
    if (!d) return null;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const ok = (ti, day) => {
      if (day < from || day > to) return false;
      const T = data.teachers[ti], S = data.schools[T.s];
      if (opts.sector && S.sector !== opts.sector) return false;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) return false;
      return true;
    };
    const weekday = (day) => (new Date(Date.parse(data.window_start) + day * DAY).getUTCDay() + 6) % 7;   // 0 Monday
    const subj = new Map(), grade = new Map(), lesson = new Map();
    const wd = new Array(7).fill(0), wdDays = new Array(7).fill(0), hrs = new Array(24).fill(0);
    const heat = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (let day = from; day <= to; day++) wdDays[weekday(day)]++;
    const bump = (m, k) => { if (!m.has(k)) m.set(k, { key: k, gen: 0, taught: 0, tg: new Set(), tt: new Set() }); return m.get(k); };
    let genTotal = 0, taughtTotal = 0;
    const genTeachers = new Set();
    for (const [ti, day, hr, li, n] of d.gen) {
      if (!ok(ti, day)) continue;
      const L = d.lessons[li];
      genTotal += n; genTeachers.add(ti);
      const w = weekday(day);
      wd[w] += n; hrs[hr] += n; heat[w][hr] += n;
      for (const g of [bump(subj, subjectName(L.subject)), bump(grade, L.grade ? `Grade ${L.grade}` : 'No grade'), bump(lesson, li)]) { g.gen += n; g.tg.add(ti); }
    }
    for (const [ti, day, li, n] of d.taught) {
      if (!ok(ti, day)) continue;
      const L = d.lessons[li];
      taughtTotal += n;
      for (const g of [bump(subj, subjectName(L.subject)), bump(grade, L.grade ? `Grade ${L.grade}` : 'No grade'), bump(lesson, li)]) { g.taught += n; g.tt.add(ti); }
    }
    const flat = (m) => [...m.values()].map((g) => ({ key: g.key, gen: g.gen, taught: g.taught, teachersGen: g.tg.size, teachersTaught: g.tt.size }));
    const lessons = flat(lesson).map((g) => Object.assign(g, { lesson: d.lessons[g.key], subject: subjectName(d.lessons[g.key].subject) }));
    return { genTotal, taughtTotal, teachers: genTeachers.size, subjects: flat(subj), grades: flat(grade), lessons, wd, wdDays, hrs, heat };
  }

  // Children's quiz scores by quiz grade x subject for a period and filter. Score = correct / answered, pooled.
  const QSUBJECT = { maths: 'Mathematics', math: 'Mathematics', english: 'English', urdu: 'Urdu', science: 'Science', sst: 'Social studies',
    genk: 'General knowledge', islamiat: 'Islamiat', islamiyat: 'Islamiat' };
  const quizSubject = (s) => QSUBJECT[s] || 'Other';
  const quizGrade = (g) => { if (!g) return 'No grade'; const m = g.match(/^(\d+)\s*-\s*(\d+)$/); return m ? `Grades ${m[1]}–${m[2]} (exact grade not recorded)` : /^\d+$/.test(g) ? `Grade ${g}` : g; };
  function quizGrid(P, opts) {
    const { data } = P;
    if (!data.qscore) return null;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const cells = new Map(), rows = new Map(), cols = new Map();
    const all = { f: 0, c: 0, a: 0, m: 0, d: 0, n: 0 };
    const add = (o, r) => { o.f += r[4]; o.c += r[5]; o.a += r[6]; o.m += r[7]; o.d += r[8]; o.n += r[9]; };
    const get = (m, k) => { if (!m.has(k)) m.set(k, { f: 0, c: 0, a: 0, m: 0, d: 0, n: 0 }); return m.get(k); };
    for (const r of data.qscore) {
      if (r[1] < from || r[1] > to) continue;
      const T = data.teachers[r[0]], S = data.schools[T.s];
      if (opts.sector && S.sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      const g = quizGrade(r[2]), s = quizSubject(r[3]);
      add(get(cells, `${g}|${s}`), r); add(get(rows, g), r); add(get(cols, s), r); add(all, r);
    }
    // a range sits after the last grade it covers: Grade 1, Grade 2, Grades 1–2, Grade 3 ...
    const order = (g) => { const m = g.match(/(\d+)(?:–(\d+))?/); return m ? (m[2] ? +m[2] * 10 + 5 : +m[1] * 10) : 999; };
    return { cells, rows, cols, all, grades: [...rows.keys()].sort((a, b) => order(a) - order(b)), subjects: [...cols.keys()].sort((a, b) => cols.get(b).f - cols.get(a).f) };
  }

  // Exam-generator analytics for a period and filter: by subject, grade, question source, surface, weekday, hour and chapter.
  const ESUBJECT = { english: 'English', maths: 'Mathematics', math: 'Mathematics', urdu: 'Urdu', science: 'Science', islamiat: 'Islamiat',
    social_studies: 'Social studies', general_knowledge: 'General knowledge' };
  const examSubject = (s) => ESUBJECT[s] || (s ? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'No subject');
  function examStats(P, opts) {
    const { data } = P;
    if (!data.exd) return null;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const weekday = (day) => (new Date(Date.parse(data.window_start) + day * DAY).getUTCDay() + 6) % 7;
    const mk = () => ({ req: 0, gen: 0, q: 0, t: new Set() });
    const subj = new Map(), grade = new Map(), src = new Map(), surf = new Map(), chap = new Map();
    const wd = new Array(7).fill(0), wdDays = new Array(7).fill(0), hrs = new Array(24).fill(0);
    const heat = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (let day = from; day <= to; day++) wdDays[weekday(day)]++;
    const tot = { req: 0, gen: 0, q: 0, obj: 0, subjq: 0, t: new Set() };
    // FDE board-format papers (r[13] set; absent on data cached before the field existed)
    const bd = { req: 0, gen: 0, q: 0, t: new Set(), s: new Set(), first: null, days: new Map() };
    const bSubj = new Map(), bScope = new Map(), bGrade = new Map(), bSurf = new Map();
    const put = (m, k, r) => { if (!m.has(k)) m.set(k, mk()); const o = m.get(k); o.req += r[8]; o.gen += r[9]; o.q += r[10]; o.t.add(r[0]); };
    for (const r of data.exd) {
      const [ti, day, hr] = r;
      if (day < from || day > to) continue;
      const T = data.teachers[ti], S = data.schools[T.s];
      if (opts.sector && S.sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      tot.req += r[8]; tot.gen += r[9]; tot.q += r[10]; tot.obj += r[11]; tot.subjq += r[12]; tot.t.add(ti);
      const w = weekday(day);
      wd[w] += r[9]; hrs[hr] += r[9]; heat[w][hr] += r[9];
      const sb = examSubject(r[4]), gr = r[3] ? `Grade ${r[3]}` : 'No grade';
      put(subj, sb, r); put(grade, gr, r); put(src, r[5], r); put(surf, r[6], r);
      if (r[7]) put(chap, `${gr}|${sb}|${r[7]}`, r);
      if (r[13]) {
        bd.req += r[8]; bd.gen += r[9]; bd.q += r[10]; bd.t.add(ti); bd.s.add(T.s);
        bd.days.set(day, (bd.days.get(day) || 0) + r[9]);
        put(bSubj, sb, r); put(bScope, r[13], r); put(bGrade, gr, r); put(bSurf, r[6], r);
      }
    }
    const flat = (m) => [...m.entries()].map(([k, o]) => ({ key: k, req: o.req, gen: o.gen, q: o.q, teachers: o.t.size }));
    return { req: tot.req, gen: tot.gen, q: tot.q, obj: tot.obj, subjq: tot.subjq, teachers: tot.t.size,
      subjects: flat(subj), grades: flat(grade), sources: flat(src), surfaces: flat(surf), chapters: flat(chap), wd, wdDays, hrs, heat,
      board: { req: bd.req, gen: bd.gen, q: bd.q, teachers: bd.t.size, schools: bd.s.size, days: bd.days,
        subjects: flat(bSubj), scopes: flat(bScope), grades: flat(bGrade), surfaces: flat(bSurf) } };
  }

  // DC observations by lesson subject and grade. Subject is the DC recording's own. Grade, in this order (Hasnat 2026-10-28):
  // the Rumi plan's lesson (r), a clear grade typed in the attached plan (t), else the teacher's roster grades
  // (coaching-query-rules.md §1g: a teacher on two grades counts in each, so grade lines never add up).
  const DC_SUBJECT = { u: 'Urdu', m: 'Mathematics', e: 'English', i: 'Islamiat', s: 'Science', c: 'Social studies', g: 'General knowledge', o: 'Other subjects', '': 'Subject not recorded' };
  const gradeName = (g) => (g === 'ey' ? 'Early years' : +g >= 6 ? 'Grades 6–12' : `Grade ${g}`);
  function dcStats(P, opts, kind = 'D') {
    const { data } = P;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const mk = () => ({ n: 0, t: new Set(), f: blankFico() });
    const subj = new Map(), grade = new Map(), cell = new Map(), all = mk();
    const add = (m, k, ti, r) => { if (!m.has(k)) m.set(k, mk()); const o = m.get(k); o.n++; o.t.add(ti); addFico(o.f, r); };
    let hasSubj = false;
    const gsrc = { r: 0, t: 0, roster: 0, none: 0 };
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      const roster = P.grades[ti] ? [...new Set(P.grades[ti].split(',').map(gradeName))] : null;
      for (const r of P.obs[ti]) {
        if (r[2] !== kind || r[1] < from || r[1] > to) continue;
        if (r[13] !== undefined) hasSubj = true;
        const pg = r[13] || '';
        const gs = pg ? [gradeName(pg.slice(1))] : roster || ['Grade unknown'];
        gsrc[pg ? pg[0] : roster ? 'roster' : 'none']++;
        const sb = DC_SUBJECT[r[12] || ''] || DC_SUBJECT.o;
        all.n++; all.t.add(ti); addFico(all.f, r);
        add(subj, sb, ti, r);
        for (const g of gs) { add(grade, g, ti, r); add(cell, `${g}|${sb}`, ti, r); }
      }
    }
    const flat = (m) => [...m.entries()].map(([k, o]) => ({ key: k, n: o.n, teachers: o.t.size, fico: o.f }));
    const order = (k) => (k === 'Early years' ? 0 : k === 'Grades 6–12' ? 60 : k === 'Grade unknown' ? 99 : +k.replace('Grade ', '') * 10);
    return { n: all.n, teachers: all.t.size, fico: all.f, hasSubj, hasGrades: !!data.tgr, gsrc,
      subjects: flat(subj).sort((a, b) => (/^(Other|Subject not)/.test(a.key) - /^(Other|Subject not)/.test(b.key)) || b.n - a.n), grades: flat(grade).map((r) => Object.assign(r, { ord: order(r.key) })).sort((a, b) => a.ord - b.ord),
      cells: new Map([...cell.entries()].map(([k, o]) => [k, { n: o.n, teachers: o.t.size, fico: o.f }])) };
  }

  // "Does coaching work?" (owner request 2026-11-09; provisional, no governed rule). Each HITL visit in the period
  // and filters is one event. The measure is the teacher's OWN Digital Coach recordings (AI-scored, independent of the
  // coach): their score in the w days before the visit vs the w days after (the visit day itself left out), for one
  // FICO measure. Only visits with both windows complete (w days of data each side) and at least one DC recording on
  // each side count. Comparison: teachers in the same sector who started in the same band (below 60, 60-69.9, 70+ before
  // score), with no HITL visit from w days before to w days after the same day and DC recordings on both sides; net =
  // the visited teacher's change minus their average change. Matching on the starting band takes out most of the
  // 'regression to the mean' (low scores tend to rise and high ones to fall whatever happens).
  // The 95% range is +-1.96 standard errors of the per-visit net change (visits, not teachers, so it is a little
  // narrow when a teacher is visited often). DC and HITL scores are never pooled: HITL is only the event.
  const IMPACT_SEC = ['cp', 'hlp', 'se', 'tsk3', 'lpf'];
  const IMPACT_LABEL = { cp: 'Classroom practice (teaching practices + student engagement)', hlp: 'Teaching practices', se: 'Student engagement', tsk3: 'Subject knowledge (FICO v3)', lpf: 'Lesson-plan fidelity' };
  // From 26 Nov a DC lesson is scored on FICO v6 instead (V6_DC_FROM): its counterpart is used (cp = the teacher + the
  // children; lesson-plan fidelity is unchanged), and coachImpact never compares windows that cross that day (except fidelity).
  function impactVal(r, sec, v6From = Infinity) {
    if (r[1] >= v6From) {
      const v = (i) => { const a = r[16 + 2 * i], b = r[17 + 2 * i]; return a !== null && a !== undefined && b > 0 ? [a, b] : null; };
      const t = v(0), c = v(1);
      if (sec === 'cp') return t && c ? [t[0] + c[0], t[1] + c[1]] : null;
      if (sec === 'lpf') { const [lS, lM] = [r[10], r[11]]; return lS !== null && lS !== undefined && MAX_OK.lpf.includes(lM) ? [lS, lM] : null; }
      return sec === 'hlp' ? t : sec === 'se' ? c : sec === 'tsk3' ? v(2) : null;
    }
    const [tS, tM, hS, hM, sS, sM, lS, lM] = r.slice(4);
    const ok = (k, v, m) => v !== null && v !== undefined && m && MAX_OK[k].includes(m);
    if (sec === 'cp') return ok('hlp', hS, hM) && ok('se', sS, sM) ? [hS + sS, hM + sM] : null;
    if (sec === 'hlp') return ok('hlp', hS, hM) ? [hS, hM] : null;
    if (sec === 'se') return ok('se', sS, sM) ? [sS, sM] : null;
    if (sec === 'lpf') return ok('lpf', lS, lM) ? [lS, lM] : null;
    if (sec === 'tsk3') return tS !== null && tS !== undefined && TSK_V3.includes(tM) ? [tS, tM] : null;
    return null;
  }
  // first index with a[i] >= x
  function lowerBound(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
  // Per teacher, for one measure: DC days sorted with running score / max sums, and HITL visits sorted by day.
  function impactIndex(P, sec) {
    P.impactIx = P.impactIx || {};
    if (P.impactIx[sec]) return P.impactIx[sec];
    const nT = P.data.teachers.length, dc = new Array(nT), visits = new Array(nT), v6From = dateToDay(P.data.window_start, V6_DC_FROM);
    for (let ti = 0; ti < nT; ti++) {
      const d = [], v = [];
      for (const r of P.obs[ti]) {
        if (r[2] === 'H') v.push([r[1], r[14] || '', r[3]]);
        else { const x = impactVal(r, sec, v6From); if (x) d.push([r[1], x[0], x[1]]); }
      }
      d.sort((a, b) => a[0] - b[0]); v.sort((a, b) => a[0] - b[0]);
      const days = d.map((x) => x[0]), cs = [0], cm = [0];
      for (const x of d) { cs.push(cs[cs.length - 1] + x[1]); cm.push(cm[cm.length - 1] + x[2]); }
      dc[ti] = { days, cs, cm };
      visits[ti] = { days: v.map((x) => x[0]), list: v };
    }
    return (P.impactIx[sec] = { dc, visits });
  }
  // A teacher's DC score (%) over days lo..hi, with the number of recordings, or null when none.
  function impactWin(D, lo, hi) {
    const a = lowerBound(D.days, lo), b = lowerBound(D.days, hi + 1);
    if (b <= a) return null;
    const m = D.cm[b] - D.cm[a];
    return m ? { p: (100 * (D.cs[b] - D.cs[a])) / m, n: b - a } : null;
  }
  function impactSummary(list) {
    const n = list.length;
    if (!n) return { n: 0, teachers: 0, before: null, after: null, gain: null, ctrl: null, net: null, ci: null, nNet: 0 };
    // every figure over the visits that have a comparison group (nNet), so before - after - comparison - net add up
    const withC = list.filter((x) => x.ctrl !== null), m = withC.length;
    if (!m) return { n, teachers: new Set(list.map((x) => x.ti)).size, before: null, after: null, gain: null, ctrl: null, net: null, ci: null, nNet: 0 };
    const avg = (f) => withC.reduce((a, x) => a + f(x), 0) / m;
    const mNet = avg((x) => x.gain - x.ctrl);
    const sd = m > 1 ? Math.sqrt(withC.reduce((a, x) => a + (x.gain - x.ctrl - mNet) ** 2, 0) / (m - 1)) : null;
    return { n, teachers: new Set(withC.map((x) => x.ti)).size, before: avg((x) => x.before), after: avg((x) => x.after), gain: avg((x) => x.gain),
      ctrl: avg((x) => x.ctrl), net: mNet, ci: sd === null ? null : (1.96 * sd) / Math.sqrt(m), nNet: m };
  }
  function coachImpact(P, opts) {
    const { data } = P;
    const w = opts.w || 14, sec = IMPACT_SEC.includes(opts.sec) ? opts.sec : 'cp';
    const key = JSON.stringify([opts.from, opts.to, opts.sector || '', opts.school ?? '', w, sec]);
    P.impactMemo = P.impactMemo || new Map();
    if (P.impactMemo.has(key)) return P.impactMemo.get(key);
    const { dc, visits } = impactIndex(P, sec);
    const v6From = dateToDay(data.window_start, V6_DC_FROM);
    const crosses = (lo, hi) => sec !== 'lpf' && lo < v6From && hi >= v6From;   // a stretch with DC lessons on both FICO forms (fidelity is the same on both)
    const secOf = (ti) => data.schools[data.teachers[ti].s].sector;
    const bySector = new Map();
    data.teachers.forEach((t, ti) => { const k = data.schools[t.s].sector; if (!bySector.has(k)) bySector.set(k, []); bySector.get(k).push(ti); });
    const visitedIn = (ti, lo, hi) => { const d = visits[ti].days; const i = lowerBound(d, lo); return i < d.length && d[i] <= hi; };
    // starting band = the FICO band of the teacher's score before (below 60 / 60-69.9 / 70 and above)
    const startBand = (p) => (p < 60 ? 'low' : p < 70 ? 'mid' : 'high');
    const ctrlMemo = new Map();
    // comparison change for a sector, day and starting band: { low, mid, high } (null where fewer than 5 teachers)
    const ctrlOf = (sector, day, band) => {
      const k = `${sector}|${day}`;
      if (!ctrlMemo.has(k)) {
        const acc = { low: [0, 0], mid: [0, 0], high: [0, 0] };
        for (const ti of bySector.get(sector) || []) {
          if (visitedIn(ti, day - w, day + w)) continue;
          const b = impactWin(dc[ti], day - w, day - 1); if (!b) continue;
          const a = impactWin(dc[ti], day + 1, day + w); if (!a) continue;
          const g = acc[startBand(b.p)]; g[0]++; g[1] += a.p - b.p;
        }
        const o = {};
        for (const bd of Object.keys(acc)) o[bd] = acc[bd][0] >= 5 ? acc[bd][1] / acc[bd][0] : null;
        ctrlMemo.set(k, o);
      }
      return ctrlMemo.get(k)[band];
    };
    const inScope = (ti) => {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) return false;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) return false;
      return true;
    };
    const pairs = [];
    let visitsIn = 0, tooRecent = 0, noDc = 0, crossForm = 0;
    for (let ti = 0; ti < data.teachers.length; ti++) {
      if (!inScope(ti)) continue;
      visits[ti].list.forEach(([day, coach, stage], i) => {
        if (day < opts.from || day > opts.to) return;
        visitsIn++;
        if (day > data.today - w) { tooRecent++; return; }
        if (day < w) { noDc++; return; }
        if (crosses(day - w, day + w)) { crossForm++; return; }
        const b = impactWin(dc[ti], day - w, day - 1), a = impactWin(dc[ti], day + 1, day + w);
        if (!b || !a) { noDc++; return; }
        pairs.push({ ti, s: data.teachers[ti].s, sector: secOf(ti), day, coach, stage, nth: i + 1, before: b.p, after: a.p, gain: a.p - b.p, ctrl: ctrlOf(secOf(ti), day, startBand(b.p)) });
      });
    }
    const group = (f) => { const m = new Map(); for (const x of pairs) { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return [...m.entries()].map(([k, l]) => Object.assign({ key: k }, impactSummary(l))); };
    // Score by week around each teacher's FIRST HITL visit since 1 Aug (when it falls in the period): the average of
    // the teachers' weekly DC scores, weeks -4..+8, for teachers with DC recordings both before and after that visit.
    const weeks = [];
    for (let k = -4; k <= 8; k++) weeks.push({ k, sum: 0, n: 0 });
    for (let ti = 0; ti < data.teachers.length; ti++) {
      if (!inScope(ti) || !visits[ti].days.length) continue;
      const f = visits[ti].days[0];
      if (f < opts.from || f > opts.to) continue;
      if (crosses(f - 28, Math.min(f + 63, data.today))) continue;
      const D = dc[ti];
      if (!impactWin(D, f - 28, f - 1) || !impactWin(D, f + 1, f + 63)) continue;
      for (const wk of weeks) {
        const lo = wk.k < 0 ? f + 7 * wk.k : f + 1 + 7 * wk.k, hi = lo + 6;
        if (lo < 0 || hi > data.today) continue;
        const x = impactWin(D, lo, Math.min(hi, wk.k < 0 ? f - 1 : hi));
        if (x) { wk.sum += x.p; wk.n++; }
      }
    }
    const out = { w, sec, label: IMPACT_LABEL[sec], visitsIn, tooRecent, noDc, crossForm, all: impactSummary(pairs), pairs,
      sectors: group((x) => x.sector), schools: group((x) => x.s), coaches: group((x) => x.coach),
      nth: group((x) => Math.min(x.nth, 3)), debrief: group((x) => (x.stage === 'C' ? 'C' : 'N')), start: group((x) => startBand(x.before)),
      weeks: weeks.map((x) => ({ k: x.k, p: x.n ? x.sum / x.n : null, n: x.n })), lastDay: data.today - w };
    P.impactMemo.set(key, out);
    return out;
  }

  // Targets (owner request 2026-11-09): a figure per Monday-Sunday week (Pakistan dates) for All ICT, a sector or a
  // school, counted one of two ways (owner, same day):
  //   'week'   - each week on its own: share of teachers active that week (DC classroom practice: that week's average);
  //   'period' - captured over the target period: share of teachers active at least once from the start date up to
  //              the end of each week (DC classroom practice: the average over the same stretch).
  // Denominator = primary teachers on the current roster in that scope. Keys must match METRICS in targets.js.
  const TARGET_METRICS = {
    lp: { label: 'LP reach', week: 'of teachers used a grade 1–5 lesson plan in the week', period: 'of teachers used a grade 1–5 lesson plan at least once in the target period', short: 'teachers using a lesson plan' },
    dc: { label: 'DC coverage', week: 'of teachers recorded a Digital Coach lesson in the week', period: 'of teachers recorded a Digital Coach lesson at least once in the target period', short: 'teachers recording a DC lesson' },
    hitl: { label: 'HITL coverage', week: 'of teachers observed by a coach in the week', period: 'of teachers observed by a coach at least once in the target period', short: 'teachers observed by a coach' },
    ex: { label: 'Exam generator use', week: 'of teachers who got an exam paper in the week', period: 'of teachers who got an exam paper at least once in the target period', short: 'teachers getting an exam paper' },
    dcfico: { label: 'DC classroom practice', week: 'average DC score (teaching practices + student engagement; FICO v6 from 26 Nov: the teacher + the children) in the week', period: 'average DC score (teaching practices + student engagement; FICO v6 from 26 Nov: the teacher + the children) over the target period', short: 'average Digital Coach classroom-practice score', score: true },
  };
  // opts: { sector, school }; how: { mode: 'week' | 'period', from: start day (period mode; default 0), to: end day (nothing after it) }
  function targetSeries(P, metric, opts, how = {}) {
    const { data } = P;
    const mode = how.mode === 'period' ? 'period' : 'week', from = Math.max(0, how.from || 0);
    const today = Math.min(data.today, how.to === undefined || how.to === null ? Infinity : how.to);   // the target's end caps the count
    const first = mondayOf(data.window_start, 0);
    const nW = Math.floor((data.today - first) / 7) + 1   // every week to today, so cards line up;
    const weeks = Array.from({ length: nW }, (_, i) => ({ mon: first + 7 * i, end: first + 7 * i + 6, hit: new Set(), s: 0, m: 0 }));
    const wi = (d) => Math.floor((d - first) / 7);
    let teachers = 0;
    const firstDay = [];            // period mode: each teacher's first active day on or after `from`
    const scores = [];              // period mode, DC classroom practice: [day, score, max]
    // DC classroom practice from 26 Nov is FICO v6 (the teacher + the children), a new scale: weeks from the one holding
    // that day count v6 lessons only; a period that reaches past it counts only v6 lessons, so the two never pool.
    const v6From = dateToDay(data.window_start, V6_DC_FROM);
    const oldBefore = today < v6From ? Infinity : mode === 'week' ? mondayOf(data.window_start, v6From) : -Infinity;
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      teachers++;
      const days = [];
      if (metric === 'lp') { for (const r of P.lp[ti]) if (r[2]) days.push(r[1]); }
      else if (metric === 'ex') { for (const r of P.ex[ti]) if (r[3]) days.push(r[1]); }
      else if (metric === 'dc' || metric === 'hitl') { const src = metric === 'dc' ? 'D' : 'H'; for (const r of P.obs[ti]) if (r[2] === src) days.push(r[1]); }
      else if (metric === 'dcfico') {
        for (const r of P.obs[ti]) {
          if (r[2] !== 'D' || r[1] < 0 || r[1] > today) continue;
          const x = r[1] >= v6From ? impactVal(r, 'cp', v6From) : r[1] < oldBefore ? impactVal(r, 'cp') : null;
          if (!x) continue;
          if (mode === 'week') { const w = weeks[wi(r[1])]; w.s += x[0]; w.m += x[1]; } else if (r[1] >= from) scores.push([r[1], x[0], x[1]]);
        }
        continue;
      }
      if (mode === 'week') { for (const d of days) if (d >= 0 && d <= today) weeks[wi(d)].hit.add(ti); }
      else { let f = Infinity; for (const d of days) if (d >= from && d <= today && d < f) f = d; if (f <= today) firstDay.push(f); }
    }
    firstDay.sort((a, b) => a - b); scores.sort((a, b) => a[0] - b[0]);
    let cum = 0, k = 0, cs = 0, cm = 0, j = 0;
    return { teachers, mode, from, weeks: weeks.map((w) => {
      let p = null, n = 0;
      if (mode === 'week') {
        p = metric === 'dcfico' ? (w.m ? (100 * w.s) / w.m : null) : teachers ? (100 * w.hit.size) / teachers : null;
        n = metric === 'dcfico' ? w.m : w.hit.size;
      } else if (w.end >= from) {
        const lim = Math.min(w.end, today);
        if (metric === 'dcfico') { while (j < scores.length && scores[j][0] <= lim) { cs += scores[j][1]; cm += scores[j][2]; j++; } p = cm ? (100 * cs) / cm : null; n = cm; }
        else { while (k < firstDay.length && firstDay[k] <= lim) { cum++; k++; } p = teachers ? (100 * cum) / teachers : null; n = cum; }
      }
      if (w.mon > today) { p = null; n = 0; }
      return { mon: w.mon, end: w.end, p, partial: w.end > today, n };
    }) };
  }
  // Progress and a forecast: a least-squares line through the last `fitN` complete weeks (weeks with a value),
  // carried on to the week of the deadline. Status: achieved (latest value at or above the goal), on track (forecast
  // reaches it), close (forecast within 5 points), off track; after the deadline, met or missed on the deadline week.
  function targetForecast(weeks, target, deadline, today, opts = {}) {
    const fitN = opts.fitN || 6, cumulative = !!opts.cumulative, from = opts.from || 0;
    const done = weeks.filter((w) => !w.partial && w.p !== null);
    const lastAny = weeks.filter((w) => w.p !== null);
    const current = (cumulative || opts.live) && lastAny.length ? lastAny[lastAny.length - 1].p : done.length ? done[done.length - 1].p : null;
    // the trend comes from full weeks since the start when there are 3 or more of them, otherwise the last fitN
    const since = done.filter((w) => w.mon >= from);
    const fit = since.length >= 3 ? since.slice(-Math.max(fitN, 0)) : opts.live ? since : done.slice(-fitN);
    let slope = null, icpt = null;
    if (fit.length >= 3) {
      const xs = fit.map((w) => w.mon / 7), ys = fit.map((w) => w.p);
      const mx = xs.reduce((a, x) => a + x, 0) / xs.length, my = ys.reduce((a, y) => a + y, 0) / ys.length;
      let sxy = 0, sxx = 0;
      xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
      slope = sxx ? sxy / sxx : 0; icpt = my - slope * mx;
      if (cumulative && slope < 0) slope = 0;
    }
    const clamp = (v) => Math.max(0, Math.min(100, v));
    const dlMon = deadline - ((deadline - (weeks.length ? weeks[0].mon : 0)) % 7 + 7) % 7;   // Monday of the deadline week
    const lastMon = fit.length ? fit[fit.length - 1].mon : null;
    const weeksLeft = Math.max(0, (deadline - today) / 7);
    let projected = slope === null ? null : clamp(icpt + (slope * dlMon) / 7);
    let line = slope === null ? [] : [[lastMon, clamp(icpt + (slope * lastMon) / 7)], [dlMon, projected]];
    // Reach over a period (share active at least once since the start) grows fast, then slows as fewer teachers are
    // left, so a straight line overshoots. Instead: the share of the teachers not yet reached who were reached each
    // week (average of the last 3 full weeks, the start counting as 0), applied to those still left each week.
    let rate = null;
    if (cumulative) {
      const pts = [0, ...since.map((w) => w.p)].slice(-4);
      const rs = [];
      for (let i = 1; i < pts.length; i++) if (pts[i - 1] < 100) rs.push(Math.max(0, (pts[i] - pts[i - 1]) / (100 - pts[i - 1])));
      if (rs.length >= 2) {
        rate = Math.min(1, rs.reduce((a, x) => a + x, 0) / rs.length);
        const last = since[since.length - 1];
        const at = (mon) => 100 - (100 - last.p) * (1 - rate) ** Math.max(0, (mon - last.mon) / 7);
        projected = clamp(at(dlMon));
        line = [];
        for (let m = last.mon; m < dlMon; m += 7) line.push([m, at(m)]);
        line.push([dlMon, projected]);
        slope = null;
      } else { projected = null; line = []; slope = null; }
    }
    let status;
    if (deadline < today) {
      const at = weeks.filter((w) => w.p !== null && w.mon <= deadline).slice(-1)[0];
      status = at && at.p >= target ? 'met' : 'missed';
    } else if (current !== null && current >= target) status = 'achieved';
    else if (projected === null) status = 'nodata';   // fewer than 3 full weeks (2 for reach over a period)
    else if (projected >= target) status = 'ontrack';
    else if (projected >= target - 5) status = 'close';
    else status = 'off';
    // points a week still needed: only with at least a week to go (less than that, 'a week' means nothing)
    const need = current !== null && weeksLeft >= 1 ? (target - current) / weeksLeft : null;
    return { current, slope, rate, projected, weeksLeft, need, status, line, dlMon, fitWeeks: cumulative ? Math.min(3, since.length) : fit.length, last: lastAny.length ? lastAny[lastAny.length - 1].p : null };
  }

  // Sector league (owner request 2026-11-10): every full Monday-Sunday week since 1 Aug, each sector is ranked on five
  // weekly measures (the same as Targets, each week): LP engagement, DC coverage, HITL coverage, DC classroom practice
  // and exam generator use. Per measure 1st = 6 points ... 6th = 1 (n sectors: n .. 1); tied sectors share the higher
  // points; a sector with no figure gets 0. Week position by points, then LP reach, then name. Season = sums to
  // that week; wins = weeks at 1st; form = last 5 positions; best = best position so far.
  const LEAGUE_MEASURES = ['lp', 'dc', 'hitl', 'dcfico', 'ex'];
  function sectorLeague(P) {
    const { data } = P;
    const sectors = [...new Set(data.schools.map((x) => x.sector))].sort();
    const n = sectors.length;
    const ser = {};
    for (const sec of sectors) { ser[sec] = {}; for (const m of LEAGUE_MEASURES) ser[sec][m] = targetSeries(P, m, { sector: sec }, { mode: 'week' }).weeks; }
    const base = ser[sectors[0]].lp;
    const weeks = [];
    const season = Object.fromEntries(sectors.map((x) => [x, { pts: 0, wins: 0, form: [], best: null }]));
    base.forEach((w, wi) => {
      if (w.mon < 0 || w.partial) return;
      // a week with no activity at all (a holiday week) is skipped
      if (!sectors.some((sec) => LEAGUE_MEASURES.some((m) => ser[sec][m][wi].p))) return;
      const rows = sectors.map((sec) => ({ sector: sec, pts: 0, parts: {} }));
      for (const m of LEAGUE_MEASURES) {
        const vals = rows.map((r) => ser[r.sector][m][wi].p);
        rows.forEach((r, i) => {
          const v = vals[i];
          const better = v === null ? null : vals.filter((x) => x !== null && x > v + 1e-9).length;
          const pts = v === null ? 0 : n - better;
          r.parts[m] = { v, rank: v === null ? null : better + 1, pts };
          r.pts += pts;
        });
      }
      rows.sort((a, b) => b.pts - a.pts || (b.parts.lp.v ?? -1) - (a.parts.lp.v ?? -1) || a.sector.localeCompare(b.sector));
      rows.forEach((r, i) => {
        r.pos = i + 1;
        const S = season[r.sector];
        S.pts += r.pts; if (r.pos === 1) S.wins++; S.form.push(r.pos); S.best = S.best === null ? r.pos : Math.min(S.best, r.pos);
        r.season = S.pts; r.wins = S.wins; r.form = S.form.slice(-5); r.best = S.best;
      });
      const prev = weeks[weeks.length - 1];
      for (const r of rows) {
        const p = prev && prev.rows.find((x) => x.sector === r.sector);
        r.prevPos = p ? p.pos : null; r.move = p ? p.pos - r.pos : 0;
      }
      // season table position (by season points, then wins, then name)
      const bySeason = rows.slice().sort((a, b) => b.season - a.season || b.wins - a.wins || a.sector.localeCompare(b.sector));
      bySeason.forEach((r, i) => { r.seasonPos = i + 1; });
      weeks.push({ mon: w.mon, end: w.end, rows });
    });
    return { sectors, max: n * LEAGUE_MEASURES.length, weeks };
  }

  // HITL analytics: observations per teacher, coaches, how coaches treated the AI's pre-filled form, weekday.
  function hitlStats(P, opts) {
    const { data } = P;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const weekday = (day) => (new Date(Date.parse(data.window_start) + day * DAY).getUTCDay() + 6) % 7;
    const coachName = new Map((data.coaches || []).map((c) => [c.id, c]));
    const coaches = new Map();
    const per = [0, 0, 0, 0, 0];   // teachers with 0, 1, 2, 3, 4+ observations
    const edits = { u: 0, n: 0, r: 0, '': 0 }, stage = { C: 0, P: 0, A: 0 };
    const wd = new Array(7).fill(0), wdDays = new Array(7).fill(0);
    for (let day = from; day <= to; day++) wdDays[weekday(day)]++;
    let n = 0, teachers = 0, hasCoach = false;
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      teachers++;
      let k = 0;
      for (const r of P.obs[ti]) {
        if (r[2] !== 'H' || r[1] < from || r[1] > to) continue;
        n++; k++;
        if (r[14] !== undefined) hasCoach = true;
        stage[r[3]] = (stage[r[3]] || 0) + 1;
        edits[r[15] || ''] = (edits[r[15] || ''] || 0) + 1;
        wd[weekday(r[1])]++;
        const id = r[14] || '';
        if (!coaches.has(id)) coaches.set(id, { n: 0, t: new Set(), s: new Set(), sch: new Map(), sec: new Map(), C: 0, u: 0, nn: 0, r: 0, f: blankFico() });
        const c = coaches.get(id);
        c.n++; c.t.add(ti); c.s.add(T.s); c.sch.set(T.s, (c.sch.get(T.s) || 0) + 1); const sc = data.schools[T.s].sector; c.sec.set(sc, (c.sec.get(sc) || 0) + 1);
        if (r[3] === 'C') c.C++;
        if (r[15] === 'u') c.u++; else if (r[15] === 'n') c.nn++; else if (r[15] === 'r') c.r++;
        addFico(c.f, r);
      }
      per[Math.min(k, 4)]++;
    }
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
    const all = [...coaches.entries()].map(([id, c]) => {
      const m = coachName.get(id);
      return { key: id, name: m ? m.name || '(no name)' : id ? '(not in coach list)' : '(no coach recorded)', role: m ? m.role : '',
        n: c.n, teachers: c.t.size, schools: c.s.size, sector: top(c.sec), school: data.schools[top(c.sch)].name, hide: !!(m && m.hide), C: c.C, u: c.u, nn: c.nn, r: c.r, fico: c.f };
    }).sort((a, b) => b.n - a.n);
    return { n, teachers, observed: teachers - per[0], per, edits, stage, wd, wdDays, coaches: all.filter((c) => !c.hide), principals: all.filter((c) => c.role === 'principal'),
      hidden: all.filter((c) => c.hide && c.role !== 'principal').length, hasCoach, hasCoachList: !!data.coaches };
  }

  // ---------- HITL visits beyond the primary FICO (v3) set (data.hm, sql/hitl_more.sql) ----------
  // FICO v6 (from 13 Nov 2026), the FDE grade 6-12 forms, and every visit of a middle/high teacher. PROVISIONAL (owner
  // 2026-11-17): the rules expect v6 but do not yet say how it is stored. Each form is reported on its own and never pooled
  // with FICO v3 or /observe2 (fico-v6-rules.md §2.1-§2.3). Row: [ref, day, obs8, orole, stage, form, pct, appPct, band,
  // grade, subj, ai17, fin17, secs, edit]; ref >= 0 = primary teacher index, else -1 - index into hm.teachers.
  const HM_FORM = { f: 'FICO (v3)', 6: 'FICO v6', s: 'FICO 6–12 (middle & high)', e: 'FDE English & Urdu form', m: 'FDE Maths & Science form', g: 'FDE General form', h: 'HOTS', x: 'Other form' };
  const HM_FORM_ORDER = ['6', 'f', 's', 'e', 'm', 'g', 'h', 'x'];
  const V6_AI = [0, 1, 3, 5, 7, 8, 12, 13, 14, 15, 16];   // the 11 indicators Rumi scores before the coach reviews (C1 C2 C4 C6 C8 D1 D5 F1-F4)
  // FICO v6's own indicator names, as each v6 visit stores them (analysis_data.domains.v6_*.indicators[].name,
  // checked on 963 visits 2026-10-15..12-01). Same codes as /observe2's fico17; only C1 and C2 are worded differently.
  const V6_IND = [['C1', 'Quality of questions asked by the teacher'], ['C2', 'Helping when a child is wrong'], ['C3', 'Who got to answer'],
    ['C4', "Children's choices"], ['C5', 'Switching activities'], ['C6', 'Safe to be wrong'], ['C7', 'Group work'], ['C8', 'Books and materials'],
    ['D1', "Children's reasoning"], ['D2', 'How many children spoke'], ['D3', 'Children answering each other'], ['D4', 'Trying when unsure'],
    ['D5', "Children's own questions"], ['F1', 'Accuracy of content'], ['F2', 'Subject words'], ['F3', 'Explaining why'], ['F4', 'Links to real life']];
  const FDE_SEC = {
    // FICO 6-12 (fico_s_v1_*), the middle & high FICO, from 19 Nov 2026: five sections, 23 indicators rated 1-4
    s: { A: 'Lesson planning & structure', B: 'Subject knowledge & teaching', C: 'Classroom practice', D: 'Student learning & engagement', E: 'Checking learning' },
    e: { s2: 'Teacher practices', s3: 'Student engagement', s4: 'Language skills', s5: 'Assessment & feedback', s6: 'Inclusivity & differentiation' },
    g: { env: 'Classroom environment', delivery: 'Lesson delivery', management: 'Classroom management', command: 'Command of teaching', assessment: 'Student assessment', work: 'Students’ work' },
    m: { b: 'Before the lesson (indicator 1)', d: 'During the lesson (indicators 2–9)', a: 'After the lesson (indicators 10–11)' },
  };
  const FDE_ITEM = { s2b: 'Lesson planning & objectives', s2c: 'Language instruction (English)', s2d: 'Language instruction (Urdu)', s2e: 'Teaching strategies', s2f: 'Classroom management',
    s2g: 'Use of teaching aids', s3a: 'Participation', s3b: 'Language use', s3c: 'Collaboration', s3d: 'Interest & motivation', s4a: 'Listening', s4b: 'Speaking', s4c: 'Reading', s4d: 'Writing',
    s5: 'Assessment & feedback', s6: 'Inclusivity & differentiation' };
  const FICO_V3_KEY = { teacher_subject_knowledge: 'tsk', high_leverage_practices: 'hlp', student_engagement: 'se', lesson_plan_fidelity: 'lpf' };
  // The grade 6-12 (middle & high) forms: the three FDE forms and, from 19 Nov 2026, FICO 6-12.
  const isFde = (f) => f === 'e' || f === 'm' || f === 'g' || f === 's';
  const fdeGroup = (form, key) => (form === 'e' ? key.slice(0, 2) : form === 'm' ? (key === 'i1' ? 'b' : key === 'i10' || key === 'i11' ? 'a' : 'd') : key);
  // The form decides (owner 2026-11-17): middle & high observations use the grade 6-12 forms (FDE, FICO 6-12); FICO (v3, v6) is the
  // primary form, whatever level the teacher's account carries.
  const hmIsMh = (r) => isFde(r[5]);
  // One row resolved to its teacher and school, or null when outside the filters.
  function hmResolve(P, r, opts) {
    const { data } = P, hm = data.hm;
    let teacher, lv, emis, sector, school, si = null;
    if (r[0] >= 0) {
      const T = data.teachers[r[0]], Sx = data.schools[T.s];
      teacher = T.name; lv = T.lv || 'P'; emis = String(Sx.emis); sector = Sx.sector; school = Sx.name; si = T.s;
    } else {
      const t = hm.teachers[-1 - r[0]], sc = hm.schools[t[0]];
      teacher = t[1]; lv = t[2] || ''; [emis, sector, school] = sc;
    }
    if (opts.sector && sector !== opts.sector) return null;
    if (opts.school !== undefined && opts.school !== null && opts.school !== '') {
      const want = data.schools[+opts.school];
      if (!want || String(want.emis) !== emis) return null;
    }
    if (opts.emis && emis !== String(opts.emis)) return null;
    return { r, key: r[0] >= 0 ? `p${r[0]}` : `m${-1 - r[0]}`, teacher, lv, emis, sector, school, si };
  }
  function hmRows(P, opts) {
    const hm = P.data.hm;
    if (!hm) return null;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, P.data.today);
    const out = [];
    for (const r of hm.rows) {
      if (r[1] < from || r[1] > to) continue;
      const x = hmResolve(P, r, opts);
      if (x) out.push(x);
    }
    return out;
  }
  // Primary visits on a form other than FICO v3, keyed teacher:day:observer, so data.obs rows can be told apart.
  function primaryForms(rows) {
    const m = new Map();
    for (const x of rows) if (x.r[0] >= 0) { const k = `${x.r[0]}:${x.r[1]}:${x.r[2]}`; if (!m.has(k)) m.set(k, []); m.get(k).push(x.r[5]); }
    return m;
  }
  // Every HITL observation in the filters (data.obs src H + teachers not on the primary list), split by FORM: FICO = primary, FDE = middle & high.
  function hitlAll(P, opts) {
    const { data } = P;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const role = new Map((data.coaches || []).map((c) => [c.id, c.role]));
    const rows = hmRows(P, opts) || [];
    const pForm = primaryForms(rows);
    const out = { all: 0, prim: 0, mh: 0, untagged: 0, form: {}, obs: { c: 0, p: 0, o: 0 }, weeks: new Map(), primT: new Set(), mhT: new Set(), hasHm: !!data.hm };
    const add = (d, isMh) => { const w = mondayOf(data.window_start, d); if (!out.weeks.has(w)) out.weeks.set(w, { p: 0, m: 0 }); out.weeks.get(w)[isMh ? 'm' : 'p']++; };
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      const seen = new Map();
      for (const r of P.obs[ti]) {
        if (r[2] !== 'H' || r[1] < from || r[1] > to) continue;
        const k = `${ti}:${r[1]}:${r[14]}`, i = seen.get(k) || 0; seen.set(k, i + 1);
        const f = (pForm.get(k) || [])[i] || 'f';
        const mh = isFde(f);
        out.all++; out[mh ? 'mh' : 'prim']++; out[mh ? 'mhT' : 'primT'].add(`p${ti}`); out.form[f] = (out.form[f] || 0) + 1;
        const ro = role.get(r[14]); out.obs[ro === 'principal' ? 'p' : ro === 'coach' ? 'c' : 'o']++;
        add(r[1], mh);
      }
    }
    for (const x of rows) {
      if (x.r[0] >= 0) continue;         // primary-list teachers are already in data.obs, whatever the form
      const mh = isFde(x.r[5]);
      out.all++; out[mh ? 'mh' : 'prim']++; out[mh ? 'mhT' : 'primT'].add(x.key); out.form[x.r[5]] = (out.form[x.r[5]] || 0) + 1; out.obs[x.r[3]]++;
      if (!mh) out.untagged++;           // primary form, teacher not on the primary list (account level has no Primary)
      add(x.r[1], mh);
    }
    out.weeks = [...out.weeks.entries()].sort((a, b) => a[0] - b[0]).map(([w, v]) => ({ from: w, ...v }));
    out.primT = out.primT.size; out.mhT = out.mhT.size;
    return out;
  }
  const lvlNum = (c) => (c >= '1' && c <= '4' ? +c : null);
  // FICO v6 visits (the primary form, whatever the teacher's account level). Final = the coach's 17 levels (Rumi's 11 until reviewed).
  function v6Stats(P, opts) {
    const rows = hmRows(P, opts);
    if (!rows) return null;
    const v = rows.filter((x) => x.r[5] === '6');
    const ind = V6_IND.map(([id, name], i) => ({ id, name, group: id[0], ai: V6_AI.includes(i), c: { 1: 0, 2: 0, 3: 0, 4: 0, n: 0, i: 0, '-': 0 }, sum: 0, k: 0, same: 0, up: 0, down: 0, cmp: 0 }));
    const T = new Set(), Sc = new Set(), coach = new Map(), sector = new Map();
    let pctS = 0, pctN = 0, aiS = 0, aiN = 0, reviewed = 0, changed = 0, C = 0, first = null;
    const blank = () => ({ n: 0, t: new Set(), s: new Set(), C: 0, pS: 0, pN: 0, aS: 0, aN: 0, rv: 0, ch: 0, g: { C: [0, 0], D: [0, 0], F: [0, 0] } });
    for (const x of v) {
      const r = x.r, fin = r[12] && r[12].replace(/-/g, '').length ? r[12] : r[11] || '';
      if (first === null || r[1] < first) first = r[1];
      T.add(x.key); Sc.add(x.emis); if (r[4] === 'C') C++;
      if (r[14] !== 'a') { reviewed++; if (r[14] === 'r') changed++; }
      const pc = r[6] !== null ? r[6] : r[7];
      if (pc !== null) { pctS += pc; pctN++; }
      let as = 0, an = 0;                // Rumi's own score on its 11 indicators, before the coach
      for (const i of V6_AI) { const l = lvlNum((r[11] || '')[i]); if (l !== null) { as += l; an++; } }
      if (an) { aiS += (100 * as) / (4 * an); aiN++; }
      for (const [m, k] of [[coach, r[2]], [sector, x.sector]]) {
        if (!m.has(k)) m.set(k, blank());
        const g = m.get(k); g.n++; g.t.add(x.key); g.s.add(x.emis); if (r[4] === 'C') g.C++;
        if (pc !== null) { g.pS += pc; g.pN++; }
        if (an) { g.aS += (100 * as) / (4 * an); g.aN++; }
        if (r[14] !== 'a') { g.rv++; if (r[14] === 'r') g.ch++; }
        for (let i = 0; i < 17; i++) { const l = lvlNum(fin[i]); if (l !== null) { g.g[O2[i][0][0]][0] += l; g.g[O2[i][0][0]][1]++; } }
      }
      for (let i = 0; i < 17; i++) {
        const ch = fin[i] || '-', o = ind[i];
        o.c[ch in o.c ? ch : '-']++;
        const l = lvlNum(ch); if (l !== null) { o.sum += l; o.k++; }
        if (o.ai && r[14] !== 'a' && r[12]) {
          const a = lvlNum((r[11] || '')[i]), b = lvlNum(r[12][i]);
          if (a !== null && b !== null) { o.cmp++; if (a === b) o.same++; else if (b > a) o.up++; else o.down++; }
        }
      }
    }
    const grp = (g) => Object.fromEntries(Object.entries(g).map(([k, [s, n]]) => [k, n ? (100 * s) / (4 * n) : null]));
    const roll = (m) => [...m.entries()].map(([key, g]) => ({ key, n: g.n, teachers: g.t.size, schools: g.s.size, C: g.C, pct: g.pN ? g.pS / g.pN : null, ai: g.aN ? g.aS / g.aN : null,
      reviewed: g.rv, changed: g.ch, grp: grp(g.g) })).sort((a, b) => b.n - a.n);
    const groups = { C: [0, 0], D: [0, 0], F: [0, 0] };
    for (const o of ind) { groups[o.group][0] += o.sum; groups[o.group][1] += o.k; }
    return { n: v.length, teachers: T.size, schools: Sc.size, C, reviewed, changed, first, pct: pctN ? pctS / pctN : null, ai: aiN ? aiS / aiN : null, ind,
      grp: grp(groups), coaches: roll(coach), sectors: roll(sector) };
  }
  // Middle & high view: every visit on an FDE grade 6-12 form, whoever was observed.
  function mhObsStats(P, opts) {
    const rows = hmRows(P, opts);
    if (!rows) return null;
    const v = rows.filter((x) => hmIsMh(x.r));
    const blank = () => ({ n: 0, t: new Set(), s: new Set(), C: 0, obs: new Set(), form: {}, pS: {}, pN: {}, p: 0, c: 0, o: 0, last: 0 });
    const tot = blank(), by = { sector: new Map(), school: new Map(), grade: new Map(), subj: new Map(), observer: new Map(), teacher: new Map(), lv: new Map() };
    const forms = {};
    const fv3 = { tsk: [0, 0, 0], hlp: [0, 0, 0], se: [0, 0, 0], lpf: [0, 0, 0] };
    const weeks = new Map();
    for (const x of v) {
      const r = x.r, f = r[5];
      const lvKey = x.lv.includes('P') && (x.lv.includes('M') || x.lv.includes('H')) ? 'Primary + middle/high' : x.lv.includes('H') && x.lv.includes('M') ? 'Middle + high'
        : x.lv.includes('H') ? 'High' : x.lv.includes('M') ? 'Middle' : x.lv === 'P' ? 'Primary (on a grade 6–12 form)' : 'No level on the account';
      const keys = { sector: x.sector, school: x.emis, grade: r[9] ? `Grade ${r[9]}` : 'Grade not recorded', subj: r[10] || '', observer: r[2], teacher: x.key, lv: lvKey };
      const gs = [tot];
      for (const [k, m] of Object.entries(by)) {
        if (!m.has(keys[k])) m.set(keys[k], Object.assign(blank(), { name: k === 'school' ? x.school : k === 'teacher' ? x.teacher : null, sector: x.sector, emis: x.emis, lv: x.lv, school: x.school }));
        gs.push(m.get(keys[k]));
      }
      for (const g of gs) {
        g.n++; g.t.add(x.key); g.s.add(x.emis); if (r[4] === 'C') g.C++; g.obs.add(r[2]); g.form[f] = (g.form[f] || 0) + 1; g[r[3]]++;
        if (r[6] !== null) { g.pS[f] = (g.pS[f] || 0) + r[6]; g.pN[f] = (g.pN[f] || 0) + 1; }
        g.last = Math.max(g.last, r[1]);
      }
      const w = mondayOf(P.data.window_start, r[1]);
      if (!weeks.has(w)) weeks.set(w, {});
      weeks.get(w)[f] = (weeks.get(w)[f] || 0) + 1;
      if (!forms[f]) forms[f] = { n: 0, pS: 0, pN: 0, bands: {}, sec: {}, item: {} };
      const F = forms[f]; F.n++;
      if (r[6] !== null) { F.pS += r[6]; F.pN++; }
      if (r[8]) F.bands[r[8]] = (F.bands[r[8]] || 0) + 1;
      for (const [k, [s, m]] of Object.entries(r[13] || {})) {
        if (s === null || !m) continue;
        if (f === 'f') { const kk = FICO_V3_KEY[k]; if (kk) { fv3[kk][0] += s; fv3[kk][1] += m; fv3[kk][2]++; } continue; }
        if (!isFde(f)) continue;
        const gk = fdeGroup(f, k);
        F.sec[gk] = F.sec[gk] || [0, 0, 0]; F.sec[gk][0] += s; F.sec[gk][1] += m; F.sec[gk][2]++;
        F.item[k] = F.item[k] || [0, 0, 0]; F.item[k][0] += s; F.item[k][1] += m; F.item[k][2]++;
      }
    }
    const fin = (g, key) => ({ key, name: g.name, sector: g.sector, emis: g.emis, lv: g.lv, school: g.school, n: g.n, teachers: g.t.size, schools: g.s.size, C: g.C, observers: g.obs.size,
      form: g.form, pct: Object.fromEntries(Object.keys(g.pN).map((k) => [k, g.pS[k] / g.pN[k]])), c: g.c, p: g.p, o: g.o, last: g.last });
    return { n: v.length, tot: fin(tot, 'all'), forms, fv3, weeks: [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([w, c]) => ({ from: w, c })),
      by: Object.fromEntries(Object.entries(by).map(([k, m]) => [k, [...m.entries()].map(([key, g]) => fin(g, key)).sort((a, b) => b.n - a.n)])) };
  }
  // ---------- Visit over visit (owner 2026-12-04): each teacher's 1st, 2nd and 3rd HITL visit ----------
  // Primary-form coach visits only, numbered per teacher in date order since 1 Aug, each form on its own (fico-v6-rules:
  // never compare or pool v3 with v6):
  //   old  = FICO (v3) form, data.obs src H; score = teaching practices + student engagement pooled (out of 76), the two
  //          sections every old-form visit carries on one scale since 1 Aug; sections hlp, se, tsk3 (v3 subject scale
  //          only), lpf (only visits with a plan) compared where both visits have them.
  //   v6   = FICO v6, data.hm form 6; score = the coach's final % (17 levels); sections = average final level of the
  //          C (teacher), D (children) and F (subject) indicators, as % of 4. Visits not yet reviewed have no final score.
  // The period filter is not used (the numbering is the teacher's own); Sector and School filters are. 'Same' = within
  // one point. PROVISIONAL: not a governed measure; a raw before/after change, not proof that coaching caused it.
  const VOV_SAME = 1;
  function visitStats(P, opts, form) {
    const { data } = P;
    const one = opts.school !== undefined && opts.school !== null && opts.school !== '';
    const byT = new Map();
    if (form === 'v6') {
      const rows = hmRows(P, { from: 0, to: data.today, sector: opts.sector, school: opts.school });
      if (!rows) return null;
      for (const x of rows) {
        const r = x.r;
        if (r[5] !== '6' || r[6] === null) continue;
        const fin = r[12] || '', sec = {};
        for (const [g, a, b] of [['C', 0, 8], ['D', 8, 13], ['F', 13, 17]]) {
          let sm = 0, k = 0;
          for (const ch of fin.slice(a, b)) if (ch >= '1' && ch <= '4') { sm += +ch; k++; }
          if (k) sec[g] = (100 * sm) / (4 * k);
        }
        if (!byT.has(x.key)) byT.set(x.key, { key: x.key, ti: r[0] >= 0 ? r[0] : null, name: x.teacher, school: x.school, emis: x.emis, sector: x.sector, v: [] });
        byT.get(x.key).v.push({ day: r[1], score: r[6], sec, coach: r[2] });
      }
    } else {
      data.teachers.forEach((T, ti) => {
        const Sx = data.schools[T.s];
        if ((opts.sector && Sx.sector !== opts.sector) || (one && T.s !== +opts.school)) return;
        for (const r of P.obs[ti]) {
          if (r[2] !== 'H') continue;
          const [tS, tM, hS, hM, sS, sM, lS, lM] = r.slice(4);
          const ok = (v, m, list) => v !== null && v !== undefined && list.includes(m);
          if (!ok(hS, hM, MAX_OK.hlp) || !ok(sS, sM, MAX_OK.se)) continue;
          const sec = { hlp: (100 * hS) / hM, se: (100 * sS) / sM };
          if (ok(tS, tM, TSK_V3)) sec.tsk3 = (100 * tS) / tM;
          if (ok(lS, lM, MAX_OK.lpf)) sec.lpf = (100 * lS) / lM;
          if (!byT.has(ti)) byT.set(ti, { key: `p${ti}`, ti, name: T.name, school: Sx.name, emis: String(Sx.emis), sector: Sx.sector, v: [] });
          byT.get(ti).v.push({ day: r[1], score: (100 * (hS + sS)) / (hM + sM), sec, coach: r[14] || '' });
        }
      });
    }
    const teachers = [...byT.values()].map((t) => { t.v.sort((a, b) => a.day - b.day); return t; });
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const two = teachers.filter((t) => t.v.length >= 2), three = teachers.filter((t) => t.v.length >= 3);
    const d12 = two.map((t) => t.v[1].score - t.v[0].score);
    const tally = (ds) => ({ up: ds.filter((d) => d >= VOV_SAME).length, same: ds.filter((d) => Math.abs(d) < VOV_SAME).length, down: ds.filter((d) => d <= -VOV_SAME).length });
    // change from visit 1 to visit 2, in five bands
    const buckets = [['10+ points down', (d) => d <= -10], ['3–10 down', (d) => d > -10 && d <= -3], ['within 3', (d) => d > -3 && d < 3],
      ['3–10 up', (d) => d >= 3 && d < 10], ['10+ points up', (d) => d >= 10]].map(([l, f]) => [l, d12.filter(f).length]);
    const secKeys = form === 'v6' ? ['C', 'D', 'F'] : ['hlp', 'se', 'tsk3', 'lpf'];
    const sections = secKeys.map((k) => {
      const pr = two.filter((t) => t.v[0].sec[k] !== undefined && t.v[1].sec[k] !== undefined);
      const a = avg(pr.map((t) => t.v[0].sec[k])), b = avg(pr.map((t) => t.v[1].sec[k]));
      return { key: k, n: pr.length, v1: a, v2: b, d: a === null ? null : b - a, ...tally(pr.map((t) => t.v[1].sec[k] - t.v[0].sec[k])) };
    });
    const group = (f) => {
      const m = new Map();
      for (const t of two) { const k = f(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
      return [...m.entries()].map(([key, l]) => {
        const ds = l.map((t) => t.v[1].score - t.v[0].score), l3 = l.filter((t) => t.v.length >= 3);
        return { key, n: l.length, v1: avg(l.map((t) => t.v[0].score)), v2: avg(l.map((t) => t.v[1].score)), d: avg(ds), ...tally(ds),
          n3: l3.length, d13: l3.length ? avg(l3.map((t) => t.v[2].score - t.v[0].score)) : null, sector: l[0].sector, school: l[0].school, emis: l[0].emis };
      });
    };
    return {
      form, observed: teachers.length, n2: two.length, n3: three.length,
      pair: { v1: avg(two.map((t) => t.v[0].score)), v2: avg(two.map((t) => t.v[1].score)), d: avg(d12), ...tally(d12) },
      trio: { v1: avg(three.map((t) => t.v[0].score)), v2: avg(three.map((t) => t.v[1].score)), v3: avg(three.map((t) => t.v[2].score)),
        d: three.length ? avg(three.map((t) => t.v[2].score - t.v[0].score)) : null, ...tally(three.map((t) => t.v[2].score - t.v[0].score)) },
      buckets, sections,
      sectors: group((t) => t.sector), schools: group((t) => t.emis), coaches: group((t) => t.v[0].coach),
      teachers: two.map((t) => ({ key: t.key, ti: t.ti, name: t.name, school: t.school, sector: t.sector, n: t.v.length,
        v1: t.v[0].score, v2: t.v[1].score, v3: t.v.length >= 3 ? t.v[2].score : null, d: t.v[1].score - t.v[0].score,
        dl: t.v[t.v.length - 1].score - t.v[0].score, days: [t.v[0].day, t.v[1].day] })),
    };
  }

  // Principals observing: each principal's HITL visits of primary teachers (data.obs) and of middle/high teachers or on
  // grade 6-12 forms (data.hm), with their own school.
  function principalStats(P, opts) {
    const { data } = P;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const pr = new Map((data.coaches || []).filter((c) => c.role === 'principal').map((c) => [c.id, c]));
    const m = new Map();
    const get = (id) => { if (!m.has(id)) m.set(id, { key: id, prim: 0, mh: 0, t: new Set(), s: new Set(), form: {}, C: 0, last: 0 }); return m.get(id); };
    const rows = hmRows(P, opts) || [];
    const pForm = primaryForms(rows);
    for (let ti = 0; ti < data.teachers.length; ti++) {
      const T = data.teachers[ti];
      if (opts.sector && data.schools[T.s].sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      const seen = new Map();
      for (const r of P.obs[ti]) {
        if (r[2] !== 'H' || r[1] < from || r[1] > to || !pr.has(r[14])) continue;
        const k = `${ti}:${r[1]}:${r[14]}`, i = seen.get(k) || 0; seen.set(k, i + 1);
        const f = (pForm.get(k) || [])[i] || 'f';
        const g = get(r[14]); g[isFde(f) ? 'mh' : 'prim']++; g.t.add(`p${ti}`); g.s.add(String(data.schools[T.s].emis)); if (r[3] === 'C') g.C++;
        g.form[f] = (g.form[f] || 0) + 1; g.last = Math.max(g.last, r[1]);
      }
    }
    for (const x of rows) {
      if (x.r[3] !== 'p' || x.r[0] >= 0) continue;
      const g = get(x.r[2]); g[isFde(x.r[5]) ? 'mh' : 'prim']++; g.t.add(x.key); g.s.add(x.emis); if (x.r[4] === 'C') g.C++;
      g.form[x.r[5]] = (g.form[x.r[5]] || 0) + 1; g.last = Math.max(g.last, x.r[1]);
    }
    const primE = new Set(data.schools.map((s) => String(s.emis)));
    const mhE = new Set(((data.mh && data.mh.schools) || []).map((s) => String(s[0])));
    return [...m.values()].map((g) => {
      const c = pr.get(g.key) || {};
      const lev = [primE.has(String(c.emis)) ? 'Primary' : '', mhE.has(String(c.emis)) ? 'Middle/high' : ''].filter(Boolean).join(' + ') || '—';
      return { key: g.key, name: c.name || '(no name)', emis: c.emis || '', school: c.school || '', schoolLevel: lev, prim: g.prim, mh: g.mh, n: g.prim + g.mh,
        teachers: g.t.size, schools: g.s.size, C: g.C, form: g.form, last: g.last };
    }).sort((a, b) => b.n - a.n);
  }

  // /observe2 (fico17): the impact team's coach-scored rubric. Never pooled with /observe (FICO).
  const O2 = [['C1', "The teacher's questions"], ['C2', 'When an answer was wrong'], ['C3', 'Who got to answer'], ['C4', "Children's choices"],
    ['C5', 'Switching activities'], ['C6', 'Safe to be wrong'], ['C7', 'Group work'], ['C8', 'Books and materials'],
    ['D1', "Children's reasoning"], ['D2', 'How many children spoke'], ['D3', 'Children answering each other'], ['D4', 'Trying when unsure'],
    ['D5', "Children's own questions"], ['F1', 'Accuracy of content'], ['F2', 'Subject words'], ['F3', 'Explaining why'], ['F4', 'Links to real life']];
  const O2_GROUP = { C: 'What the teacher does', D: 'What the children do', F: 'Subject knowledge' };
  function observe2Stats(P, opts) {
    const { data } = P;
    if (!data.o2) return null;
    const from = Math.max(opts.from, 0), to = Math.min(opts.to, data.today);
    const ind = O2.map(([id, name]) => ({ id, name, group: id[0], c: { 1: 0, 2: 0, 3: 0, 4: 0, n: 0, i: 0, '-': 0 }, sum: 0, k: 0 }));
    const prio = new Map(), also = new Map(), seen = new Map(), coaches = new Map(), sectors = new Map(), byT = new Map();
    const tset = new Set(), sset = new Set();
    let n = 0, C = 0, pctS = 0, pctN = 0, lpfS = 0, lpfM = 0, withSeen = 0, first = null;
    const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    for (const r of data.o2) {
      const [ti, day] = r;
      if (first === null || day < first) first = day;
      if (day < from || day > to) continue;
      const T = data.teachers[ti], Sx = data.schools[T.s];
      if (opts.sector && Sx.sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && T.s !== +opts.school) continue;
      n++; tset.add(ti); sset.add(T.s); if (r[3] === 'C') C++;
      if (r[8] !== null) { pctS += r[8]; pctN++; }
      if (r[9] !== null && r[10]) { lpfS += r[9]; lpfM += r[10]; }
      for (let i = 0; i < 17; i++) { const v = r[4][i]; ind[i].c[v] = (ind[i].c[v] || 0) + 1; if (v >= '1' && v <= '4') { ind[i].sum += +v; ind[i].k++; } }
      if (r[5]) inc(prio, r[5]);
      r[6].forEach((x) => inc(also, x));
      if (r[7].length) withSeen++;
      r[7].forEach((x) => inc(seen, x));
      if (!coaches.has(r[2])) coaches.set(r[2], { n: 0, t: new Set(), C: 0, pS: 0, pN: 0, na: 0, prio: new Map(), sec: new Map() });
      const c = coaches.get(r[2]);
      c.n++; c.t.add(ti); if (r[3] === 'C') c.C++; if (r[8] !== null) { c.pS += r[8]; c.pN++; }
      c.na += [...r[4]].filter((v) => v === 'n' || v === 'i').length;
      if (r[5]) inc(c.prio, r[5]); inc(c.sec, Sx.sector);
      if (!sectors.has(Sx.sector)) sectors.set(Sx.sector, { key: Sx.sector, n: 0, t: new Set(), co: new Set(), pS: 0, pN: 0 });
      const s = sectors.get(Sx.sector); s.n++; s.t.add(ti); s.co.add(r[2]); if (r[8] !== null) { s.pS += r[8]; s.pN++; }
      if (!byT.has(ti)) byT.set(ti, []);
      byT.get(ti).push(r);
    }
    // weekly progress from the first /observe2 visit
    const weeks = [];
    if (first !== null) {
      const start = Math.max(mondayOf(data.window_start, Math.max(first, from)), 0);
      for (let w = start; w <= to; w += 7) weeks.push({ from: w, n: 0, t: new Set() });
      for (const [ti, list] of byT) for (const r of list) { const wk = weeks[Math.floor((r[1] - start) / 7)]; if (wk) { wk.n++; wk.t.add(ti); } }
    }
    // teachers visited more than once: first vs latest level per indicator
    const repeat = [...byT.values()].filter((l) => l.length > 1).map((l) => l.slice().sort((a, b) => a[1] - b[1]));
    const change = O2.map((_, i) => {
      let d = 0, k = 0;
      for (const l of repeat) {
        const a = l.find((r) => r[4][i] >= '1' && r[4][i] <= '4'), b = [...l].reverse().find((r) => r[4][i] >= '1' && r[4][i] <= '4');
        if (a && b && a !== b) { d += +b[4][i] - +a[4][i]; k++; }
      }
      return k >= 3 ? { d: d / k, k } : null;   // too few repeat visits otherwise
    });
    let od = 0, ok = 0;
    for (const l of repeat) { const a = l.find((r) => r[8] !== null), b = [...l].reverse().find((r) => r[8] !== null); if (a && b && a !== b) { od += b[8] - a[8]; ok++; } }
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      n, teachers: tset.size, schools: sset.size, coachCount: coaches.size, C, pct: pctN ? pctS / pctN : null, lpf: lpfM ? (100 * lpfS) / lpfM : null,
      ind, prio: [...prio.entries()].sort((a, b) => b[1] - a[1]), also: [...also.entries()].sort((a, b) => b[1] - a[1]),
      seen: [...seen.entries()].sort((a, b) => b[1] - a[1]), withSeen, weeks: weeks.map((w) => ({ from: w.from, n: w.n, teachers: w.t.size })),
      repeat: repeat.length, change, overallChange: ok ? { d: od / ok, k: ok } : null,
      coaches: [...coaches.entries()].map(([id, c]) => ({ key: id, n: c.n, teachers: c.t.size, C: c.C, pct: c.pN ? c.pS / c.pN : null,
        na: c.na / (17 * c.n), prio: c.prio.size ? top(c.prio)[0] : '', sector: top(c.sec)[0] })),
      sectors: [...sectors.values()].map((s) => ({ key: s.key, n: s.n, teachers: s.t.size, coaches: s.co.size, pct: s.pN ? s.pS / s.pN : null })),
    };
  }

  // FICO /observe2 pilot, read against the study design of 7 Oct 2026 (6 regions x 2 coaches, 2 schools, ~96 teachers,
  // each seen by both coaches a week apart, 3 joint lessons per school in week 1).
  const PILOT_DC = ['C1', 'C2', 'C4', 'C6', 'D1', 'D4', 'D5'];   // the indicators the DC rates from the recording
  const isLvl = (v) => v >= '1' && v <= '4';
  function agree(pairs) {   // pairs of level characters -> exact / within one / mean difference (a - b)
    const ok = pairs.filter(([a, b]) => isLvl(a) && isLvl(b));
    if (!ok.length) return { n: 0, exact: null, within1: null, diff: null };
    return { n: ok.length, exact: ok.filter(([a, b]) => a === b).length / ok.length, within1: ok.filter(([a, b]) => Math.abs(a - b) <= 1).length / ok.length,
      diff: ok.reduce((s, [a, b]) => s + (+a - +b), 0) / ok.length };
  }
  function pilotStats(P, opts) {
    const { data } = P;
    if (!data.pilot) return null;
    const to = Math.min(opts.to, data.today);
    const all = data.pilot.filter((x) => (x.d === null || (x.d >= opts.from && x.d <= to)) && (!opts.sector || x.sector === opts.sector));
    const fin = all.filter((x) => x.st === 'c');
    const coaches = new Set(all.map((x) => x.c)), teachers = new Set(all.map((x) => x.t)), sectors = new Set(all.map((x) => x.sector));
    // teachers seen by more than one coach; joint lessons = same teacher, same day, two coaches
    const byT = new Map();
    for (const x of fin) { if (!byT.has(x.t)) byT.set(x.t, []); byT.get(x.t).push(x); }
    const joint = [], cross = [], repeat = [];
    for (const list of byT.values()) {
      const byDay = new Map();
      list.forEach((x) => { const k = x.d; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); });
      for (const same of byDay.values()) {
        const cs = [...new Map(same.map((x) => [x.c, x])).values()];
        if (cs.length >= 2) joint.push([cs[0], cs[1]]);
      }
      const firstBy = [...new Map(list.slice().sort((a, b) => a.d - b.d).map((x) => [x.c, x])).values()];
      const days = new Set(firstBy.map((x) => x.d));
      if (firstBy.length >= 2 && days.size >= 2) cross.push([firstBy[0], firstBy[1]]);
      if (list.length >= 2) { const s = list.slice().sort((a, b) => a.d - b.d); repeat.push([s[0], s[s.length - 1]]); }
    }
    const lvlPairs = (pairs, i, a = 'fin', b = 'fin') => pairs.map(([x, y]) => [x[a][i], y[b][i]]);
    const ind = O2.map(([id, name], i) => ({
      id, name, dcRates: PILOT_DC.includes(id),
      dcVsFinal: agree(fin.map((x) => [x.dc[i], x.fin[i]])),
      joint: agree(lvlPairs(joint, i)), cross: agree(lvlPairs(cross, i)), repeat: agree(lvlPairs(repeat, i)),
    }));
    const sum = (k) => fin.reduce((s, x) => s + (x.ev[k] || 0), 0);
    const ev = ['ask', 'explain', 'wrong', 'work'].map((kind, j) => ({ kind, yes: sum(2 * j), no: sum(2 * j + 1) }));
    const fid = [0, 1, 2, 3, 4].map((j) => fin.reduce((s, x) => s + (x.fid[j] || 0), 0));
    const med = (arr) => { const v = arr.filter((x) => x !== null && x >= 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const prioPairs = (pairs) => { const ok = pairs.filter(([a, b]) => a.fp && b.fp); return { n: ok.length, same: ok.filter(([a, b]) => a.fp === b.fp).length }; };
    const bySector = [...sectors].map((s) => {
      const xs = all.filter((x) => x.sector === s), fx = xs.filter((x) => x.st === 'c');
      return { key: s, forms: xs.length, done: fx.length, coaches: new Set(xs.map((x) => x.c)).size, teachers: new Set(xs.map((x) => x.t)).size,
        both: cross.filter(([a]) => a.sector === s).length, joint: joint.filter(([a]) => a.sector === s).length };
    });
    return {
      forms: all.length, done: fin.length, sealedOnly: all.filter((x) => x.st === 's').length, open: all.filter((x) => x.st === 'o').length,
      coaches: coaches.size, teachers: teachers.size, sectors: sectors.size, bySector,
      joint: joint.length, cross: cross.length, repeat: repeat.length, ind, ev, fid, holes: fin.filter((x) => x.holes > 0).length,
      prio: { changed: fin.filter((x) => x.pp && x.fp && x.pp !== x.fp).length, n: fin.filter((x) => x.pp && x.fp).length },
      prioJoint: prioPairs(joint), prioCross: prioPairs(cross),
      linked: all.filter((x) => x.linked).length, minSeal: med(all.map((x) => x.min[0])), minCheck: med(fin.map((x) => x.min[1])),
    };
  }

  // FICO v3 indicators (from 8 Sep): per indicator, DC and HITL never pooled. Week w covers days 37+7w .. 43+7w.
  const FICO_IND = [
    ['B1', 'Instructional clarity & learning objectives'], ['B2', 'Lesson structure & sequence'], ['B3', 'Activities & tasks alignment'],
    ['B4', 'Activation of prior knowledge'], ['B5', 'Meaningful & real-world connections'], ['B6', 'Differentiation / catering to learning levels'],
    ['B7', 'Use of Taleemabad lesson plan'], ['B8', 'Use of prescribed resources'], ['B9', 'Time on task'], ['B10', 'Lesson closure & consolidation'],
    ['C1', "Quality questioning (Bloom's)"], ['C2', 'Responsive re-explanation'], ['C3', 'Effective feedback'], ['C4', 'Equitable participation'],
    ['C5', 'Student agency & voice'], ['C6', 'Classroom management & routines'], ['C7', 'Positive learning environment'],
    ['C8', 'Modelling, scaffolding & problem-solving'], ['C9', 'Collaborative learning'], ['C10', 'Integration of Taleemabad technology'],
    ['C11', 'Self & peer assessment'], ['C12', 'Classroom resources & space for collaboration'],
    ['D1', 'Active participation rate'], ['D2', "Cognitive engagement (Bloom's)"], ['D3', 'Student-to-student interaction'],
    ['D4', 'Student confidence & risk-taking'], ['D5', 'On-task during independent work'], ['D6', 'Student use of learning materials'],
    ['D7', 'Inclusivity of engagement'],
    ['F1', 'Content accuracy'], ['F2', 'Use of academic language'], ['F3', 'Anticipation of misconceptions'], ['F4', 'Depth of explanation'],
    ['F5', 'Subject pedagogy: maths'], ['F6', 'Subject pedagogy: science'], ['F7', 'Subject pedagogy: literacy / language'], ['F8', 'Cross-curricular connections']];
  const FICO_SEC = { B: 'Lesson-plan fidelity', C: 'Teaching practices', D: 'Student engagement', F: 'Subject knowledge' };
  const FI_W0 = 37;
  function ficoIndStats(P, opts) {
    const { data } = P;
    if (!data.fi) return null;
    if (!P.fiParsed) P.fiParsed = data.fi.map(([s, k, w, raw]) => {
      const sm = [], n = [];
      raw.split(',').forEach((x, i) => { if (x) { const [a, b] = x.split('/'); sm[i] = +a; n[i] = +b; } else { sm[i] = 0; n[i] = 0; } });
      return { s, k, w, sm, n };
    });
    const to = Math.min(opts.to, data.today);
    const blank = () => FICO_IND.map(() => [0, 0]);
    const tot = { D: blank(), H: blank() }, sec = { D: new Map(), H: new Map() }, wk = { D: new Map(), H: new Map() };
    let weeks = new Set();
    for (const r of P.fiParsed) {
      const a = FI_W0 + 7 * r.w, b = a + 6;
      if (b < opts.from || a > to) continue;
      const S = data.schools[r.s];
      if (opts.sector && S.sector !== opts.sector) continue;
      if (opts.school !== undefined && opts.school !== null && opts.school !== '' && r.s !== +opts.school) continue;
      weeks.add(r.w);
      if (!sec[r.k].has(S.sector)) sec[r.k].set(S.sector, blank());
      if (!wk[r.k].has(r.w)) wk[r.k].set(r.w, blank());
      for (let i = 0; i < FICO_IND.length; i++) {
        if (!r.n[i]) continue;
        for (const t of [tot[r.k], sec[r.k].get(S.sector), wk[r.k].get(r.w)]) { t[i][0] += r.sm[i]; t[i][1] += r.n[i]; }
      }
    }
    const pct = ([s, n]) => (n ? (100 * s) / (4 * n) : null);
    const ind = FICO_IND.map(([id, name], i) => ({ id, name, sec: id[0], ord: i, dc: pct(tot.D[i]), dcN: tot.D[i][1], hitl: pct(tot.H[i]), hitlN: tot.H[i][1] }));
    const grid = (m) => [...m.entries()].map(([k, arr]) => ({ key: k, v: arr.map(pct), n: arr.map((x) => x[1]) }));
    weeks = [...weeks].sort((a, b) => a - b);
    return { ind, sectors: { D: grid(sec.D).sort((a, b) => String(a.key).localeCompare(String(b.key))), H: grid(sec.H).sort((a, b) => String(a.key).localeCompare(String(b.key))) },
      weeks: { D: grid(wk.D).sort((a, b) => a.key - b.key), H: grid(wk.H).sort((a, b) => a.key - b.key) }, weekStart: (w) => FI_W0 + 7 * w, firstDay: FI_W0 + 1 };
  }

  return { lpDay, sprintWeeks, isSchoolDay, LEAGUE_MEASURES, sectorLeague, TARGET_METRICS, targetSeries, targetForecast, IMPACT_SEC, IMPACT_LABEL, coachImpact, FICO_IND, FICO_SEC, ficoIndStats, PILOT_DC, pilotStats, O2, O2_GROUP, observe2Stats, HM_FORM, HM_FORM_ORDER, visitStats, VOV_SAME, V6_AI, V6_IND, V6_DC, V6_DC_FROM, v6Total, DC_V6_OF, dcForm, dcKey, impactVal, FDE_SEC, FDE_ITEM, hmIsMh, hmRows, hitlAll, v6Stats, mhObsStats, principalStats, addFico, hitlStats, dcStats, examStats, quizGrid, lessonStats, subjectName, dayToDate, dateToDay, mondayOf, monthKey, childBucket, prepare, rollup, series, asGroup, pct, SECTIONS, SECTION_LABEL, MODULES, blankFico };
}));
