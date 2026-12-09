// ICT Dashboard page. Loads /api/data once, then every view is computed in the browser by
// calc.js for the chosen period (preset or custom dates), sector and school.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US');
  const N = (v) => (v === null || v === undefined ? '—' : nf.format(Math.round(v)));
  const P1 = (v) => (v === null || v === undefined || !isFinite(v) ? '—' : `${v.toFixed(1)}%`);
  const ratio = (a, b) => (b ? (100 * a) / b : null);
  // NIETE training levels in niete_primary (order_index 0-3), from the certificates' level_name_snapshot, 2026-10-27.
  const LEVELS = ['Level 0 · Aspiring Teacher', 'Level 1 · Emerging Practitioner', 'Level 2 · Skilled Practitioner', 'Level 3 · Teacher Leader'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const S = { data: null, P: null, tab: 'overview', preset: 'all', from: 0, to: 0, gran: 'week', sector: '', school: '', search: '', missing: '', sort: {}, mview: 'obs' };

  const NAV = [
    ['', [['overview', 'Overview']]],
    ['Teaching', [['lp', 'Lesson plans'], ['quiz', 'Quizzes'], ['exams', 'Exam generator']]],
    ['Observation', [['dc', 'DC observations'], ['hitl', 'HITL observations'], ['hitlmh', 'M&H observations'], ['observe2', '/observe2 pilot'], ['fico', 'FICO scores']]],
    ['Children', [['egra', 'Learning assessment']]],
    ['Growth', [['training', 'Primary training'], ['mhtraining', 'Middle & high training']]],
    ['Directory', [['schools', 'All schools'], ['teachers', 'Teachers'], ['calendar', 'School calendar'], ['dq', 'Data quality']]],
    ['Insights', [['report', 'Monthly report'], ['league', 'Sector league'], ['targets', 'Targets'], ['impact', 'Does coaching work?'], ['spotlight', 'Leading & support'], ['cards', 'Appreciation cards'], ['trends', 'Analytics'], ['glossary', 'How we count']]],
    ['Team', [['kudos', 'Thank-you wall'], ['coachcheck', 'Coach caseload'], ['usage', 'Dashboard usage']]],
  ];
  const TABS = NAV.flatMap(([, items]) => items);

  // ---------- dates ----------
  const iso = (d) => Calc.dayToDate(S.data.window_start, d);
  const nice = (d) => { const x = iso(d); return `${+x.slice(8)} ${MONTHS[+x.slice(5, 7) - 1]}`; };
  const niceY = (d) => `${nice(d)} ${iso(d).slice(0, 4)}`;
  function presets() {
    const T = S.data.today, st = S.data.window_start;
    const mon = Calc.mondayOf(st, T);
    const mStart = (d) => Calc.dateToDay(st, `${iso(d).slice(0, 8)}01`);
    const thisM = mStart(T), lastM = mStart(thisM - 1);
    // Sprint weeks run Thursday to Wednesday, as on the Rumi sprint scoreboard (owner, 2026-11-12). Kept apart from the
    // Monday-Sunday weeks; the 5th element marks them so the Period list shows them in their own group.
    const thu = T - ((new Date(Date.parse(st) + T * 86400000).getUTCDay() + 3) % 7);
    const sprint = [['sweek', 'This sprint week', thu, T, 1], ['lastsweek', 'Last sprint week', thu - 7, thu - 1, 1]];
    for (let f = thu - 14; f + 6 >= 0; f -= 7) sprint.push([`sw${f}`, `${nice(Math.max(f, 0))} – ${nice(f + 6)}`, f, f + 6, 1]);
    return [
      ['today', 'Today', T, T], ['yesterday', 'Yesterday', T - 1, T - 1],
      ['week', 'This week', mon, T], ['lastweek', 'Last week', mon - 7, mon - 1],
      ['month', 'This month', thisM, T], ['lastmonth', 'Last month', Math.max(lastM, 0), thisM - 1],
      ['30', 'Last 30 days', Math.max(T - 29, 0), T], ['all', 'Since 1 Aug', 0, T], ['custom', 'Custom…', null, null], ...sprint,
    ];
  }
  function setPreset(id) {
    S.preset = id;
    const p = presets().find((x) => x[0] === id);
    if (p && p[2] !== null) { S.from = Math.max(p[2], 0); S.to = p[3]; }
    render();
  }
  // The Period list: calendar presets, then the sprint weeks in their own group.
  function presetOptions(customLabel) {
    const ps = presets(), opt = ([k, l]) => `<option value="${k}" ${S.preset === k ? 'selected' : ''}>${esc(k === 'custom' && customLabel ? customLabel : l)}</option>`;
    return ps.filter((p) => !p[4]).map(opt).join('') + `<optgroup label="Sprint weeks (Thursday–Wednesday)">${ps.filter((p) => p[4]).map(opt).join('')}</optgroup>`;
  }
  const periodText = () => (S.from === S.to ? niceY(S.from) : `${nice(S.from)} – ${niceY(S.to)}`);
  const bucketLabel = (g) => (S.gran === 'day' ? nice(g.from) : S.gran === 'week' ? `w/c ${nice(g.from)}` : `${MONTHS[+iso(g.from).slice(5, 7) - 1]} ${iso(g.from).slice(0, 4)}`);

  // ---------- state in the URL ----------
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (TABS.some((t) => t[0] === h.get('tab'))) S.tab = h.get('tab');
    if (['day', 'week', 'month'].includes(h.get('gran'))) S.gran = h.get('gran');
    if (h.get('sector')) S.sector = h.get('sector');
    if (h.get('school')) S.school = h.get('school');
    if (h.get('p')) S.preset = h.get('p');
    if (S.preset === 'custom' && h.get('from') && h.get('to')) {
      S.from = Calc.dateToDay(S.data.window_start, h.get('from')); S.to = Calc.dateToDay(S.data.window_start, h.get('to'));
    }
  }
  function writeHash() {
    const h = new URLSearchParams({ tab: S.tab, p: S.preset, gran: S.gran });
    if (S.preset === 'custom') { h.set('from', iso(S.from)); h.set('to', iso(S.to)); }
    if (S.sector) h.set('sector', S.sector);
    if (S.school !== '') h.set('school', S.school);
    try { history.replaceState(null, '', `#${h}`); } catch { /* ignore */ }
  }

  // ---------- small renderers ----------
  function card(id, title, note, body, extra = '') {
    return `<section class="card" id="${id}"><div class="card-h"><h2>${esc(title)}</h2><button class="dl" data-dl="${id}" title="Save this section as a PNG">Download image</button></div>${note ? `<p class="note">${note}</p>` : ''}${extra}${body}</section>`;
  }
  const kpiP = (k, p, s = '', cls = '') => kpi(k, P1(p), `${s} · <b>${bandName(p) || '—'}</b>`, `${cls} kb ${band(p)}`);
  const kpi = (k, v, s = '', cls = '') => `<div class="kpi ${cls}"><span class="k">${esc(k)}</span><span class="v">${v}</span>${s ? `<span class="s">${s}</span>` : ''}</div>`;
  // Performance bands, the same as the STEPS dashboard's levels, for every percentage on the page.
  const BANDS = [[80, 'b4', 'Exemplary', '80% and above'], [70, 'b3', 'Proficient', '70–79.9%'], [60, 'b2', 'Developing', '60–69.9%'], [-Infinity, 'b1', 'Needs support', 'below 60%']];
  const band = (p) => (p === null || p === undefined || !isFinite(p) ? '' : BANDS.find((b) => p >= b[0])[1]);
  const bandName = (p) => { const c = band(p); const b = BANDS.find((x) => x[1] === c); return b ? b[2] : ''; };
  const GLYPH = { b4: '✓', b3: '●', b2: '▲', b1: '!' };
  const sc = (p, extra = '') => (p === null || p === undefined || !isFinite(p) ? '<span class="dim">—</span>' : `<span class="sc ${band(p)}" title="${bandName(p)}"><i aria-hidden="true">${GLYPH[band(p)]}</i>${P1(p)}</span>${extra}`);
  const legend = () => `<div class="legend bands">${BANDS.map((b) => `<span><i class="${b[1]}">${GLYPH[b[1]]}</i><b>${b[2]}</b> <span class="dim">${b[3]}</span></span>`).join('')}<span><i class="zero"></i>None in this period</span></div>`;
  const cov = (p) => (p === null ? '<span class="dim">—</span>' : `<span class="cov">${sc(p)}<span class="b"><span class="${band(p)}" style="width:${Math.min(100, Math.max(0, p))}%"></span></span></span>`);
  // ---- change vs the previous period of the same length (S.prevR; null when it would start before 1 Aug) ----
  const prevOf = (r) => {
    if (!S.prevR) return null;
    if (r.t) return S.prevT.get(r.t.i) ? Calc.asGroup(S.prevT.get(r.t.i)) : null;
    if (typeof r.key === 'string' && S.prevR.sectors.has(r.key)) return S.prevR.sectors.get(r.key);
    if (r.s !== undefined && S.prevR.schools.has(r.s)) return S.prevR.schools.get(r.s);
    return r === S.curAll ? S.prevR.all : null;
  };
  const dPts = (cur, prev) => {   // percentage-point change
    if (cur === null || cur === undefined || prev === null || prev === undefined) return '';
    const d = cur - prev; if (Math.abs(d) < 0.05) return '<span class="dlt flat" title="Same as the previous period">±0</span>';
    return `<span class="dlt ${d > 0 ? 'up' : 'dn'}" title="${d > 0 ? 'Up' : 'Down'} ${Math.abs(d).toFixed(1)} percentage points vs ${esc(S.prevLabel)}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(1)}</span>`;
  };
  const dPct = (cur, prev) => {   // relative change of a count
    if (!S.prevR || prev === null || prev === undefined || cur === null || cur === undefined) return '';
    if (!prev) return cur ? '<span class="dlt up" title="None in the previous period">new</span>' : '';
    const d = (100 * (cur - prev)) / prev; if (Math.abs(d) < 0.5) return '<span class="dlt flat">±0%</span>';
    return `<span class="dlt ${d > 0 ? 'up' : 'dn'}" title="${d > 0 ? '+' : ''}${d.toFixed(0)}% vs ${esc(S.prevLabel)}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(0)}%</span>`;
  };
  const covD = (r, f) => { const p = prevOf(r); return cov(f(r)) + (p && !r.t ? ` ${dPts(f(r), f(p))}` : ''); };
  const vsLine = (txt) => (S.prevR && txt ? `${txt} <span class="dim">vs ${esc(S.prevLabel)}</span>` : '');
  // A teacher's own count: zero is highlighted, since it is the thing to follow up.
  const cnt = (r, v) => (r.t && !v ? '<span class="zero">0</span>' : N(v));
  const kidsNote = () => (S.data && Calc.childBucket(S.data.window_start, S.data.today, S.from, S.to) ? ''
    : ' <b>Children</b> (distinct) are shown only for a single day, a whole week, a whole month or the full period, because a child who sits quizzes on several days must be counted once — pick one of those to see them. Sittings are shown for any period.');

  // ---------- tables ----------
  // cols: {k, label, src?, num?, val(row) -> sortable value, fmt?(row) -> html, levels?: ['sector','school','teacher']}
  function table(id, cols, rows, opt = {}) {
    const level = opt.level;
    tableCols[id] = cols;
    cols = cols.filter((c) => !c.levels || c.levels.includes(level));
    const sort = S.sort[id] || opt.sort || { k: cols[0].k, dir: 1 };
    const c0 = cols.find((c) => c.k === sort.k) || cols[0];
    const sorted = rows.slice().sort((a, b) => {
      const x = c0.val(a), y = c0.val(b);
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir;
    });
    const head = cols.map((c) => `<th class="${c.num ? 'n' : ''} ${c.src ? `col-${c.src}` : ''}" ${c.title ? `title="${esc(c.title)}"` : ''}><button data-sort="${id}:${c.k}">${esc(c.label)}${sort.k === c.k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}${c.src ? `<span class="src">${c.src === 'dc' ? 'DC' : 'HITL'}</span>` : ''}</button></th>`).join('');
    const body = sorted.map((r) => `<tr class="${opt.onRow ? 'click' : ''}" ${opt.onRow ? `tabindex="0" data-row="${id}:${opt.rowKey(r)}"` : ''}>${cols.map((c) => `<td class="${c.num ? 'n' : ''} ${c.k === 'name' ? 'name' : ''}">${c.fmt ? c.fmt(r) : esc(c.val(r))}</td>`).join('')}</tr>`).join('');
    const foot = opt.foot ? `<tfoot><tr>${cols.map((c, i) => `<td class="${c.num ? 'n' : ''}">${i === 0 ? esc(opt.footLabel || 'Total') : c.fmt ? c.fmt(opt.foot) : esc(c.val(opt.foot))}</td>`).join('')}</tr></tfoot>` : '';
    rowHandlers[id] = opt.onRow;
    tableData[id] = { cols, rows: sorted, foot: opt.foot, footLabel: opt.footLabel };
    return `${opt.noLegend ? '' : legend()}<div class="t-tools"><button class="dl" type="button" data-csv="${id}" title="Download this table as a spreadsheet (CSV)">Download CSV</button></div><div class="scroll"><table class="t" id="tbl-${id}"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="empty">Nothing to show for this selection.</td></tr>`}</tbody>${foot}</table></div>`;
  }
  const rowHandlers = {};
  const tableCols = {};
  const tableData = {};

  // A table as CSV: exactly the columns and rows on screen (current sort and filters), as the cells read.
  function downloadCsv(id) {
    const t = tableData[id];
    if (!t) return;
    const tmp = document.createElement('div');
    const text = (html) => { tmp.innerHTML = String(html); tmp.querySelectorAll('.dlt').forEach((x) => x.remove()); return tmp.textContent.replace(/^[✓●▲!]\s*/, '').replace(/\s+/g, ' ').trim(); };
    const cell = (c, r) => text(c.fmt ? c.fmt(r) : esc(c.val(r)));
    const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const head = t.cols.map((c) => q(c.label + (c.src ? ` (${c.src === 'dc' ? 'DC' : 'HITL'})` : '')));
    const lines = [head.join(','), ...t.rows.map((r) => t.cols.map((c) => q(cell(c, r))).join(','))];
    if (t.foot) lines.push(t.cols.map((c, i) => q(i === 0 ? t.footLabel || 'Total' : cell(c, t.foot))).join(','));
    const card = document.getElementById(`tbl-${id}`)?.closest('section');
    const title = (card && card.querySelector('h2') ? card.querySelector('h2').textContent : id).replace(/[^A-Za-z0-9 –-]+/g, ' ').replace(/\s+/g, '-').slice(0, 70);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `${title}-${isoOf(S.from)}-to-${isoOf(S.to)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // The rows one level below the current selection: sectors, then a sector's schools, then a school's teachers.
  function levelRows(R) {
    if (S.school !== '') return { level: 'teacher', rows: R.teachers.map((t) => Object.assign(Calc.asGroup(t), { t, name: t.name, key: t.i })), what: 'teachers' };
    if (S.sector) return { level: 'school', rows: [...R.schools.values()].map((g) => Object.assign(g, { name: S.data.schools[g.s].name, emis: S.data.schools[g.s].emis, key: g.s })), what: 'schools' };
    return { level: 'sector', rows: [...R.sectors.entries()].map(([n, g]) => Object.assign(g, { name: n, key: n })), what: 'sectors' };
  }
  function drill(level, key) {
    const cols = tableCols[S.lastTable];
    if (level === 'sector') modalOpen({ kind: 'sector', key, cols });
    else if (level === 'school') modalOpen({ kind: 'school', key: +key, cols });
    else modalOpen({ kind: 'teacher', key: +key });
  }
  const nameCol = (level) => ({ k: 'name', label: level === 'sector' ? 'Sector' : level === 'school' ? 'School' : 'Teacher',
    val: (r) => r.name, fmt: (r) => `${esc(r.name)}${r.emis ? ` <span class="dim">EMIS ${esc(r.emis)}</span>` : ''}${r.t && r.t.lv.length > 1 ? ' <span class="dim">(also middle/high)</span>' : ''}` });
  const yn = (b) => (b ? '<span class="yes">Yes</span>' : '<span class="zero">No</span>');
  const fpct = (f) => Calc.pct(f);

  // ---------- column sets ----------
  const COL = {
    schools: { k: 'schools', label: 'Schools', num: true, levels: ['sector'], val: (r) => r.schools, fmt: (r) => N(r.schools) },
    teachers: { k: 'teachers', label: 'Primary teachers', num: true, levels: ['sector', 'school'], val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
    g15: { k: 'g15', label: 'Used a grade 1–5 plan', num: true, title: 'Teachers who used a grade 1–5 lesson plan in the period: generated one with Rumi (WhatsApp or portal) or opened one in the teacher app', val: (r) => r.g15, fmt: (r) => (r.t ? yn(r.g15) : N(r.g15)) },
    lpDay: { k: 'lpDay', label: 'LP engagement % (avg school day)', num: true, levels: ['sector', 'school'], title: 'For each school day (Mon–Fri) in the period, the share of primary teachers who used a grade 1–5 plan (generated or opened in the teacher app); then the average of those days. Same method as the Rumi sprint scoreboard', val: (r) => Calc.lpDay(r), fmt: (r) => covD(r, (g) => Calc.lpDay(g)) },
    usage: { k: 'usage', label: 'Reach %', num: true, levels: ['sector', 'school'], title: 'Reach: teachers who used a grade 1–5 lesson plan (generated or opened in the teacher app) at least once in the period ÷ primary teachers', val: (r) => ratio(r.g15, r.teachers), fmt: (r) => covD(r, (g) => ratio(g.g15, g.teachers)) },
    opened: { k: 'opened', label: 'Plans opened in the app', num: true, title: 'Grade 1–5 lesson plans opened in the teacher app (reading a plan there counts as using lesson plans, but is not generating one)', val: (r) => r.opened, fmt: (r) => N(r.opened) },
    plans: { k: 'plans', label: 'Plans generated', num: true, title: 'Grade 1–5 lesson plans Rumi generated for the teacher (lesson_plans rows; plans opened only in the teacher app between 12 and 13 Oct are not rows)', val: (r) => r.plans, fmt: (r) => N(r.plans) },
    taught: { k: 'taught', label: 'Plans taught', num: true, title: 'Provisional: DC observations in which the teacher attached one of her recent Rumi lesson plans (the plan she generated was taught and recorded)', val: (r) => r.taught, fmt: (r) => cnt(r, r.taught) },
    tTaught: { k: 'tTaught', label: 'Teachers who taught one', num: true, levels: ['sector', 'school'], val: (r) => r.teachersTaught, fmt: (r) => N(r.teachersTaught) },
    dc: { k: 'dc', label: 'Lessons recorded', src: 'dc', num: true, title: 'Digital Coach self-recordings whose scores came back', val: (r) => r.dc, fmt: (r) => cnt(r, r.dc) },
    dcT: { k: 'dcT', label: 'Teachers recorded', src: 'dc', num: true, levels: ['sector', 'school'], val: (r) => r.dcT, fmt: (r) => N(r.dcT) },
    dcPct: { k: 'dcPct', label: '% of teachers', src: 'dc', num: true, levels: ['sector', 'school'], val: (r) => ratio(r.dcT, r.teachers), fmt: (r) => covD(r, (g) => ratio(g.dcT, g.teachers)) },
    hitl: { k: 'hitl', label: 'HITL observations', src: 'hitl', num: true, title: 'HITL coach visits conducted (scored; not cancelled, abandoned, failed or test)', val: (r) => r.hitl, fmt: (r) => cnt(r, r.hitl) },
    hitlT: { k: 'hitlT', label: 'Teachers observed', title: 'Different teachers with at least one HITL observation in the period (each counted once)', src: 'hitl', num: true, levels: ['sector', 'school'], val: (r) => r.hitlT, fmt: (r) => N(r.hitlT) },
    hitlPct: { k: 'hitlPct', label: '% observed', title: 'Teachers with at least one HITL observation ÷ primary teachers', src: 'hitl', num: true, levels: ['sector', 'school'], val: (r) => ratio(r.hitlT, r.teachers), fmt: (r) => covD(r, (g) => ratio(g.hitlT, g.teachers)) },
    hitlC: { k: 'hitlC', label: 'Debriefed', src: 'hitl', num: true, title: 'Complete: the teacher got the debrief', val: (r) => r.hitlC, fmt: (r) => N(r.hitlC) },
    hitlP: { k: 'hitlP', label: 'Debrief pending', src: 'hitl', num: true, title: 'Reviewed by the coach, debrief not yet sent', val: (r) => r.hitlP, fmt: (r) => N(r.hitlP) },
    hitlA: { k: 'hitlA', label: 'Awaiting review', src: 'hitl', num: true, val: (r) => r.hitlA, fmt: (r) => N(r.hitlA) },
    made: { k: 'made', label: 'Quizzes made', num: true, title: "Lesson quizzes the bot wrote from the teacher's recorded lesson or lesson plan and sent when she said yes", val: (r) => r.made, fmt: (r) => cnt(r, r.made) },
    madeT: { k: 'madeT', label: 'Teachers who made one', num: true, levels: ['sector', 'school'], val: (r) => r.madeT, fmt: (r) => N(r.madeT) },
    kidsL: { k: 'kidsL', label: 'Children (lesson quizzes)', num: true, title: 'Distinct children who sat a lesson quiz through the teacher’s share link', val: (r) => r.kidsL, fmt: (r) => N(r.kidsL) },
    sitL: { k: 'sitL', label: 'Quiz attempts', num: true, title: 'Times children opened and sat a lesson quiz through the teacher’s link; one child can attempt several quizzes', val: (r) => r.sitL, fmt: (r) => N(r.sitL) },
    finL: { k: 'finL', label: 'Finished', num: true, val: (r) => r.finL, fmt: (r) => N(r.finL) },
    kidsV: { k: 'kidsV', label: 'Children (video quizzes)', num: true, val: (r) => r.kidsV, fmt: (r) => N(r.kidsV) },
    sitV: { k: 'sitV', label: 'Video quiz attempts', num: true, val: (r) => r.sitV, fmt: (r) => N(r.sitV) },
    exOk: { k: 'exOk', label: 'Exams generated', num: true, title: 'Exam papers the /assessment generator produced for the teacher (root paper ready)', val: (r) => r.exOk, fmt: (r) => cnt(r, r.exOk) },
    fde: { k: 'fde', label: 'FDE board papers', num: true, title: 'Grade 5 exams generated in the FDE board format (provisional: read from the paper layout, no governed rule)', val: (r) => r.fde, fmt: (r) => N(r.fde) },
    fdeT: { k: 'fdeT', label: 'Teachers with an FDE paper', num: true, levels: ['sector', 'school'], val: (r) => r.fdeT, fmt: (r) => N(r.fdeT) },
    exReq: { k: 'exReq', label: 'Papers requested', num: true, val: (r) => r.exReq, fmt: (r) => N(r.exReq) },
    exT: { k: 'exT', label: 'Teachers with a paper', num: true, levels: ['sector', 'school'], val: (r) => r.exT, fmt: (r) => N(r.exT) },
    exPct: { k: 'exPct', label: '% of teachers', num: true, levels: ['sector', 'school'], title: 'Teachers who generated at least one exam paper ÷ primary teachers', val: (r) => ratio(r.exT, r.teachers), fmt: (r) => covD(r, (g) => ratio(g.exT, g.teachers)) },
    exFail: { k: 'exFail', label: 'Failed', num: true, title: 'The generator failed; the teacher was told and can ask again', val: (r) => r.exFail, fmt: (r) => N(r.exFail) },
    exStuck: { k: 'exStuck', label: 'Never finished', num: true, title: 'Still generating more than an hour after the request', val: (r) => r.exStuck, fmt: (r) => N(r.exStuck) },
    exEdit: { k: 'exEdit', label: 'Edited by teacher', num: true, title: 'Papers the teacher edited afterwards (removed questions, changed marks or wording)', val: (r) => r.exEdit, fmt: (r) => N(r.exEdit) },
    qscore: { k: 'qscore', label: 'Average quiz score', num: true, title: "Children's finished lesson quizzes: correct answers ÷ questions answered (provisional)", val: (r) => (r.qA ? (100 * r.qC) / r.qA : null), fmt: (r) => sc(r.qA ? (100 * r.qC) / r.qA : null) },
    qfin: { k: 'qfin', label: 'Quizzes scored', num: true, val: (r) => r.qF, fmt: (r) => N(r.qF) },
    onProg: { k: 'onProg', label: 'On NIETE primary training', num: true, title: 'Has an active assignment to the niete_primary programme (NIETE levels 0–3)', val: (r) => r.onProg, fmt: (r) => (r.t ? yn(r.onProg) : N(r.onProg)) },
    didMod: { k: 'didMod', label: 'Did a module', num: true, levels: ['sector', 'school'], val: (r) => r.didModule, fmt: (r) => N(r.didModule) },
    mods: { k: 'mods', label: 'Modules finished', num: true, title: 'NIETE modules finished, levels 0–3 (171 in all)', val: (r) => (r.t ? r.mods : r.teachers ? r.mods / r.teachers : null), fmt: (r) => (r.t ? `${N(r.mods)} <span class="dim">of 171</span>` : `${r.teachers ? (r.mods / r.teachers).toFixed(1) : '—'} <span class="dim">avg</span>`) },
  };
  for (let l = 1; l <= 4; l++) {
    COL[`cert${l}`] = { k: `cert${l}`, label: `${LEVELS[l - 1]} certified`, num: true, title: `Primary teachers holding the NIETE ${LEVELS[l - 1]} certificate (passed the level's grand quiz) ÷ primary teachers`,
      val: (r) => (r.t ? r.cert[l - 1] : ratio(r.cert[l - 1], r.teachers)), fmt: (r) => (r.t ? yn(r.cert[l - 1]) : `${sc(ratio(r.cert[l - 1], r.teachers))} <span class="dim">${N(r.cert[l - 1])}</span>`) };
  }
  function ficoCols() {
    const out = [];
    for (const s of Calc.SECTIONS) {
      for (const src of ['dc', 'hitl']) {
        if (src === 'hitl' && Calc.V6_DC.includes(s)) continue;   // v6 coach visits are on the HITL tab, not in these sections
        const f = (r) => (src === 'dc' ? r.ficoD : r.ficoH)[s];
        out.push({ k: `${src}-${s}`, label: Calc.SECTION_LABEL[s], src, num: true, title: `${Calc.SECTION_LABEL[s]} — score ÷ maximum, pooled over sessions`,
          val: (r) => fpct(f(r)), fmt: (r) => (f(r)[2] ? sc(fpct(f(r)), ` <span class="dim">n=${N(f(r)[2])}</span>`) : '<span class="dim">—</span>') });
      }
    }
    return out;
  }

  // ---------- trend charts ----------
  // items: [{label, values: [..]}], series: [{name, color}], kind 'bar' | 'line'
  // Charts are placeholders in the HTML, drawn afterwards at their real pixel width so text stays 11px and bars
  // keep a sensible size on any screen; they are redrawn when the window is resized.
  const charts = [];
  function chart(items, series, kind = 'bar', fmt = N) {
    if (!items.length) return '<p class="empty">No data in this period.</p>';
    charts.push({ items, series, kind, fmt });
    const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
    return `${legend}<div class="chart" data-chart="${charts.length - 1}"></div>`;
  }
  // A round axis step (1, 2 or 5 x 10^n) giving about four gridlines.
  function niceMax(v) {
    if (v <= 0) return { max: 4, step: 1 };
    const raw = v / 4, p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= raw);
    return { max: Math.ceil(v / step) * step, step };
  }
  function drawChart(el, c) {
    if (c.kind === 'impact') return drawImpact(el, c);
    const W = Math.max(280, Math.round(el.clientWidth)), H = W < 500 ? 180 : 220;
    const B = 26, T = 8;
    const { items, series, kind, fmt } = c;
    const vals = items.flatMap((i) => i.values).filter((v) => v !== null && v !== undefined);
    let { max, step } = niceMax(Math.max(0, ...vals));
    if (kind === 'line') { max = 100; step = 25; }
    const tick = (v) => (kind === 'line' ? `${v}%` : N(v));
    const L = 10 + 7 * Math.max(...[0, step, max].map((v) => tick(v).length));
    const plotW = W - L - 4, slot = plotW / items.length;
    const y = (v) => T + (H - T - B) * (1 - Math.min(v, max) / max);
    let svg = '';
    for (let v = 0; v <= max + 1e-9; v += step) svg += `<line class="${v ? 'gl' : 'gl0'}" x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`;
    const every = Math.max(1, Math.ceil(items.length / Math.max(2, Math.floor(plotW / 70))));
    items.forEach((it, i) => { if (i % every === 0) svg += `<text x="${L + slot * i + slot / 2}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`; });
    if (kind === 'bar') {
      const group = Math.min(slot * 0.75, 28 * series.length + 4 * (series.length - 1));
      const bw = (group - 4 * (series.length - 1)) / series.length;
      items.forEach((it, i) => it.values.forEach((v, j) => {
        if (!v) return;
        const x = L + slot * i + (slot - group) / 2 + j * (bw + 4);
        svg += `<rect x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${Math.max(1, bw).toFixed(1)}" height="${(H - B - y(v)).toFixed(1)}" rx="3" fill="${series[j].color}" opacity="${it.faded ? 0.4 : 1}" data-tip="${esc(`${it.label} · ${series[j].name}: ${fmt(v)}${it.faded ? ' (in progress)' : ''}`)}"/>`;
      }));
    } else {
      series.forEach((s, j) => {
        const pts = items.map((it, i) => (it.values[j] === null || it.values[j] === undefined ? null : [L + slot * i + slot / 2, y(it.values[j]), it]));
        let d = '';
        pts.forEach((pt, i) => { if (pt) d += `${d && pts[i - 1] ? 'L' : 'M'}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`; });
        svg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round"/>`;
        pts.forEach((pt) => { if (pt) svg += `<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="${items.length > 40 ? 2 : 4}" fill="${s.color}" stroke="#FFF" stroke-width="1.5" opacity="${pt[2].faded ? 0.45 : 1}" data-tip="${esc(`${pt[2].label} · ${s.name}: ${P1(pt[2].values[j])}`)}"/>`; });
      });
    }
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">${svg}</svg>`;
  }
  function drawCharts(root = document) { root.querySelectorAll('.chart[data-chart]').forEach((el) => { const c = charts[+el.dataset.chart]; if (c) drawChart(el, c); }); }
  // Chart colours: green for DC (and the first series), amber for HITL (and the second), as in the overview.
  const C1 = '#1F7A4C', C2 = '#C4741C';
  const GREEN = C1, NAVY = C2, GREY = '#8A929E', SOFT = '#8FD3AE';
  const granSeg = () => `<div class="seg" role="group" aria-label="Group by">${[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([k, l]) => `<button data-gran="${k}" aria-pressed="${S.gran === k}">${l}</button>`).join('')}</div>`;
  function seriesNow() { return Calc.series(S.P, sel(), S.gran); }
  const sel = () => ({ from: S.from, to: S.to, sector: S.sector, school: S.school });

  // ---------- views ----------
  function scopeName() {
    if (S.school !== '') { const s = S.data.schools[+S.school]; return `${s.name} (${s.sector})`; }
    return S.sector || 'All ICT';
  }
  function crumbs() {
    const parts = [S.sector || S.school !== '' ? '<button type="button" data-focus="clear">All ICT</button>' : '<b>All ICT</b>'];
    if (S.sector) parts.push(S.school !== '' ? `<button type="button" data-focus="sector:${esc(S.sector)}">${esc(S.sector)}</button>` : `<b>${esc(S.sector)}</b>`);
    if (S.school !== '') parts.push(`<b>${esc(S.data.schools[+S.school].name)}</b>`);
    return parts.join('<span aria-hidden="true">›</span>');
  }


  // ---------- overview ----------
  const TIER = { b4: ['✓', 'Exemplary'], b3: ['●', 'Proficient'], b2: ['▲', 'Developing'], b1: ['!', 'Needs support'] };
  const tierPill = (p) => { const b = band(p); return b ? `<span class="sc ${b}"><i>${TIER[b][0]}</i>${TIER[b][1]}</span>` : '<span class="pill-t">No data</span>'; };
  const tierBg = (p) => ({ b4: 'var(--t4)', b3: 'var(--t3)', b2: 'var(--t2)', b1: 'var(--t1)' }[band(p)] || 'var(--line)');
  const MET = {
    lp: { label: 'LP reach', f: (g) => ratio(g.g15, g.teachers) },
    lpd: { label: 'LP engagement', f: (g) => Calc.lpDay(g), noTier: true },   // average school day, the sprint-scoreboard way
    dc: { label: 'DC coverage', f: (g) => ratio(g.dcT, g.teachers) },
    hitl: { label: 'HITL coverage', f: (g) => ratio(g.hitlT, g.teachers) },
    ex: { label: 'Exam generator', f: (g) => ratio(g.exT, g.teachers) },
    l0: { label: 'L0', f: (g) => ratio(g.cert[0], g.teachers) },
    l1: { label: 'L1', f: (g) => ratio(g.cert[1], g.teachers) },
    l2: { label: 'L2', f: (g) => ratio(g.cert[2], g.teachers) },
    l3: { label: 'L3', f: (g) => ratio(g.cert[3], g.teachers) },
  };
  const signed = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}%`;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

  function heroCard(key, label, note, g, A, secs, allTime) {
    const f = MET[key].f, v = f(g);
    const vals = secs.map(([, s]) => f(s)).filter((x) => x !== null);
    const lo = Math.max(0, Math.floor((Math.min(v ?? 100, ...vals) - 5) / 10) * 10), hi = 100;
    const pos = (x) => ((x - lo) / (hi - lo)) * 100;
    const scoped = S.sector || S.school !== '';
    const all = f(A);
    const diff = v !== null && all !== null ? v - all : null;
    const pv = S.prevR ? f(S.prevR.all) : null;   // same scope, previous period
    const chg = !allTime && pv !== null && v !== null ? `<span class="cmp">${dPts(v, pv)} vs ${esc(S.prevLabel)}</span>` : '';
    const cmp = scoped && diff !== null
      ? `<span class="cmp ${diff >= 0 ? 'up' : 'dn'}">${diff >= 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)} pts vs All ICT (${P1(all)})</span>`
      : `<span class="cmp">Sectors range ${P1(Math.min(...vals))} – ${P1(Math.max(...vals))}</span>`;
    const dots = secs.map(([n, s]) => {
      const x = f(s); if (x === null) return '';
      const on = n === S.sector, sz = on ? 16 : 11;
      return `<button class="d ${on ? 'on' : ''}" type="button" data-focus="sector:${esc(n)}" title="${esc(n)}: ${P1(x)}" aria-label="${esc(n)} ${P1(x)}" style="top:${14 - sz / 2}px;left:calc(${pos(x).toFixed(2)}% - ${sz / 2}px);width:${sz}px;height:${sz}px;background:${MET[key].noTier ? 'var(--navy)' : tierBg(x)}"></button>`;
    }).join('');
    const tick = all !== null ? `<div class="tk" style="left:calc(${pos(all).toFixed(2)}% - 1px)" title="All ICT ${P1(all)}"></div>` : '';
    return `<article class="hcard"><div class="hcard-h"><span class="hcard-l">${esc(label)}</span>${allTime ? '<span class="pill-t">All-time</span>' : ''}</div>
      <div class="hcard-v"><span class="big">${P1(v)}</span>${MET[key].noTier ? '<span class="pill-t">Average school day</span>' : tierPill(v)}</div><span class="hnote">${note}</span>
      <div class="strip" role="img" aria-label="Sector spread; the grey tick is All ICT"><div class="ln"></div>${tick}${dots}</div>${chg}${cmp}</article>`;
  }

  // The last bucket of a series is faded when it is still in progress.
  function partialOf(ser) {
    const last = ser[ser.length - 1];
    if (!last || last.to !== S.data.today || S.gran === 'day') return -1;
    if (S.gran === 'week') return last.to - last.from < 6 ? ser.length - 1 : -1;
    return ser.length - 1;
  }
  function momentum(ser) {
    const view = S.mview || 'obs';
    const part = partialOf(ser);
    const full = ser.filter((_, i) => i !== part);
    const unit = S.gran === 'day' ? 'day' : S.gran === 'week' ? 'week' : 'month';
    const peakIdx = (k) => { let b = 0; full.forEach((g, i) => { if (g[k] > full[b][k]) b = i; }); return b; };
    const items = (f) => ser.map((g, i) => ({ label: bucketLabel(g), values: f(g), faded: i === part }));
    const stats = (k, name, k2, name2) => {
      if (!full.length) return '';
      const p = peakIdx(k), last = full[full.length - 1], pv = full[p][k];
      const ch = pv ? ((last[k] - pv) / pv) * 100 : 0;
      return `<div class="stat"><span class="sl">Peak ${unit}</span><span class="sv">${N(pv)}</span><span class="ss">${name}, ${bucketLabel(full[p])}</span></div>
        <div class="stat"><span class="sl">Latest full ${unit}</span><span class="sv">${N(last[k])}</span><span class="ss">${name} and ${N(last[k2])} ${name2}, ${bucketLabel(last)}</span></div>
        <div class="stat"><span class="sl">Change from peak</span><span class="sv ${ch < -0.5 ? 'dn' : ''}">${full.length > 1 ? signed(ch) : '—'}</span><span class="ss">${name}</span></div>`;
    };
    const say = (k, name) => {
      if (full.length < 2) return `Pick a longer period to see how ${name} change over time.`;
      const p = peakIdx(k), last = full[full.length - 1], pv = full[p][k];
      if (!pv) return `No ${name} in this period.`;
      const ch = ((last[k] - pv) / pv) * 100;
      if (p === full.length - 1) return `${cap(name)} are at their highest in the latest full ${unit} (${bucketLabel(last)}).`;
      if (ch > -10) return `${cap(name)} are holding close to their peak (${bucketLabel(full[p])}).`;
      return `${cap(name)} peaked in ${bucketLabel(full[p])} and the latest full ${unit} is ${Math.abs(ch).toFixed(0)}% lower.`;
    };
    let body;
    if (view === 'obs') {
      body = { insight: say('dc', 'DC recordings'), chart: chart(items((g) => [g.dc, g.hitl]), [{ name: 'DC observations', color: C1 }, { name: 'HITL observations', color: C2 }]), stats: stats('dc', 'DC recordings', 'hitl', 'HITL') };
    } else if (view === 'plans') {
      body = { insight: say('plans', 'plans generated'), chart: chart(items((g) => [g.plans, g.taught]), [{ name: 'Plans generated', color: C1 }, { name: 'Plans taught, seen in DC', color: C2 }]), stats: stats('plans', 'plans generated', 'taught', 'plans taught') };
    } else {
      const d = full.map((g) => fpct(g.ficoD.hlp)).filter((x) => x !== null), h = full.map((g) => fpct(g.ficoH.hlp)).filter((x) => x !== null);
      const d6 = full.map((g) => fpct(g.ficoD.v6t)).filter((x) => x !== null);   // DC on FICO v6 from 26 Nov: the teacher, a new scale
      const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
      const rng = (a) => (a.length ? `${P1(Math.min(...a))}–${P1(Math.max(...a))}` : '—');
      body = {
        insight: (d.length ? `Teaching practices: DC averages ${P1(avg(d))}${h.length ? ` and HITL ${P1(avg(h))}, ${Math.abs(avg(h) - avg(d)).toFixed(1)} points ${avg(h) >= avg(d) ? 'higher' : 'lower'}` : ''}.` : d6.length ? '' : 'No scored observations in this period.')
          + (d6.length ? `${d.length ? ' ' : ''}DC on FICO v6 (from 26 Nov, a new scale): “the teacher” averages ${P1(avg(d6))}.` : ''),
        chart: chart(items((g) => [fpct(g.ficoD.hlp), fpct(g.ficoH.hlp), fpct(g.ficoD.v6t)]), [{ name: 'DC observations', color: C1 }, { name: 'HITL observations', color: C2 }, { name: 'DC, FICO v6: the teacher', color: '#C2477A' }], 'line'),
        stats: `<div class="stat"><span class="sl">DC, latest full ${unit}</span><span class="sv">${P1(d.length ? d[d.length - 1] : null)}</span><span class="ss">teaching practices score</span></div>
          <div class="stat"><span class="sl">HITL, latest full ${unit}</span><span class="sv">${P1(h.length ? h[h.length - 1] : null)}</span><span class="ss">teaching practices score</span></div>
          <div class="stat"><span class="sl">Range in period</span><span class="sv" style="font-size:22px">${rng(d)}</span><span class="ss">DC · HITL ${rng(h)}</span></div>`,
      };
    }
    const tabs = [['obs', 'Classroom observations'], ['plans', 'Lesson plans'], ['score', 'Teaching practices score']]
      .map(([k, l]) => `<button type="button" data-mview="${k}" aria-pressed="${view === k}">${l}</button>`).join('');
    return `<section class="card" id="c-mom"><div class="card-h"><div><h2>Momentum</h2><p class="note">${esc(scopeName())} · by ${unit} · ${periodText()}${part >= 0 ? `. The last ${unit} is still in progress and shown faded.` : '.'}</p></div>
      <div class="row"><div class="seg" role="group" aria-label="Momentum metric">${tabs}</div><button class="dl" data-dl="c-mom">Download image</button></div></div>
      <p class="insight">${esc(body.insight)}</p>
      <div class="flexrow"><div class="mom">${body.chart}</div><div class="stats">${body.stats}</div></div></section>`;
  }

  function heatRows(rows, A, kind) {
    const keys = ['lp', 'dc', 'hitl', 'ex', 'l0', 'l1', 'l2', 'l3'];
    const cells = (g, dim) => keys.map((k) => {
      const v = g.teachers ? MET[k].f(g) : null;
      if (v === null) return '<span class="hm-c na">—</span>';
      const b = band(v);
      return `<span class="hm-c ${b} ${dim ? 'dim' : ''}" title="${esc(g.name)} · ${MET[k].label}: ${P1(v)} (${TIER[b][1]})"><i>${TIER[b][0]}</i>${v.toFixed(1)}</span>`;
    }).join('');
    const focused = kind === 'sector' ? S.sector : S.school;
    return rows.map((g) => {
      const on = String(g.key) === String(focused);
      const dim = focused !== '' && !on;
      return `<button class="hm-r" type="button" data-focus="${kind}:${esc(g.key)}" aria-pressed="${on}"><span class="hm-n"><b>${esc(g.name)}</b><span>${esc(g.sub)}</span></span>${cells(g, dim)}</button>`;
    }).join('') + (A ? `<button class="hm-r total" type="button" data-focus="${A.focus}"><span class="hm-n"><b>${esc(A.name)}</b><span>${esc(A.sub)}</span></span>${cells(A, false)}</button>` : '');
  }
  function heatmap(title, note, rowsHtml, id) {
    const heads = ['Lesson plans', 'DC coverage', 'HITL coverage', 'Exam generator', 'L0', 'L1', 'L2', 'L3'];
    const leg = ['b4', 'b3', 'b2', 'b1'].map((b) => `<span><i class="${b}">${TIER[b][0]}</i><b>${TIER[b][1]}</b> ${BANDS.find((x) => x[1] === b)[3]}</span>`).join('');
    return `<section class="card" id="${id}" style="flex:3 1 740px"><div class="card-h"><div><h2>${esc(title)}</h2><p class="note">${note}</p></div><button class="dl" data-dl="${id}">Download image</button></div>
      <div class="legend bands">${leg}</div>
      <div class="xscroll"><div class="hm"><div class="hm-g"><span></span><span class="grp">Classroom reach · this period</span><span class="grp">Certification · all-time</span></div>
      <div class="hm-h"><span>Name</span>${heads.map((h) => `<span>${h}</span>`).join('')}</div><div class="hm-list">${rowsHtml}</div></div></div></section>`;
  }

  // Every ICT teacher by level, as of the last refresh (the rest of the dashboard counts primary teachers only).
  // Follows the Sector filter; with a school chosen it shows that school's sector.
  function ictTeachers() {
    const H = S.data.hc;
    if (!H) return '';
    const sector = S.sector || (S.school !== '' ? S.data.schools[+S.school].sector : '');
    const g = sector ? H.sectors[sector] : H.all;
    if (!g) return '';
    const pc = (n) => (g.teachers ? (100 * n) / g.teachers : 0);
    const tiles = [['p', 'teach Primary', g.primaryOnly + g.both], ['mh', 'teach Middle or High', g.mhOnly + g.both],
      ['both', 'teach both, counted once', g.both], ['none', 'no level recorded', g.noLevel]];
    // the four groups below do not overlap, so the bar adds up to the total
    const parts = [['p', 'Primary only', g.primaryOnly], ['both', 'Both', g.both], ['mh', 'Middle/High only', g.mhOnly], ['none', 'No level', g.noLevel]];
    return `<section class="hc2" aria-label="ICT teachers">
      <div class="hc2-total"><span class="hc2-k">ICT teachers · ${esc(sector || 'All ICT')}</span><span class="hc2-v">${N(g.teachers)}</span><span class="hc2-s">all levels, in ${N(g.schools)} schools</span></div>
      <div class="hc2-main">
        <div class="hc2-tiles">${tiles.map(([c, l, n]) => `<div class="hc2-t ${c}"><span class="hc2-n">${N(n)}</span><span class="hc2-l">${esc(l)}</span><span class="hc2-p">${pc(n).toFixed(0)}% of ICT teachers</span></div>`).join('')}</div>
        <div class="hc2-bar" role="img" aria-label="${parts.map(([, l, n]) => `${l} ${N(n)}`).join(', ')}">${parts.map(([c, l, n]) => (n ? `<span class="${c}" style="width:${pc(n).toFixed(2)}%" data-tip="${esc(l)}: ${N(n)} (${pc(n).toFixed(1)}%)"></span>` : '')).join('')}</div>
        <div class="hc2-key">${parts.map(([c, l, n]) => `<span><i class="${c}"></i>${esc(l)} <b>${N(n)}</b></span>`).join('')}</div>
      </div></section>`;
  }
  // ---------- daily champions ----------
  // Which sector did best yesterday on each feature, as the share of its primary teachers who did it that day (so
  // big sectors don't always win). If yesterday was a quiet day (Sunday, holiday), the last school day instead.
  // Streak = the same sector won the days before; record = its best day on that feature since 1 Aug. Owner idea,
  // 2026-11-06. The same figures feed TEMU's once-a-day announcement through window.Dash.champions().
  const CHAMP_CATS = [['lp', 'Lesson plans', 'used a lesson plan', 'a1', 'lp'], ['dc', 'DC recordings', 'recorded a lesson on the Digital Coach', 'a5', 'dc'],
    ['hitl', 'Coach visits', 'were observed by a coach', 'a2', 'hitl'], ['quiz', 'Quizzes', 'made a lesson quiz', 'a4', 'quiz'], ['exam', 'Exam papers', 'made an exam paper', 'a3', 'exams'],
    ['fico', 'FICO score', 'Digital Coach lessons', 'a6', 'fico']];
  // The FICO trophy (owner, 2026-11-06): one combined score per sector and day, from Digital Coach lessons only (DC and
  // coach visits are never pooled), pooling teaching practices, student engagement and subject knowledge (v3): all
  // points scored ÷ all points possible. Lesson-plan fidelity is left out (it only counts lessons with a plan). A sector
  // needs at least 10 scored lessons that day, all its teachers together. Provisional: not a governed measure.
  // From 26 Nov 2026 Digital Coach scores on FICO v6 (teacher + children + subject, out of 44 or 40), a different scale:
  // from that day only v6 lessons count, before it only the old form, and a record is only against days on the same form.
  const FICO_MIN = 10;
  let champCache = null;
  function champData() {
    if (champCache && champCache.key === S.data.as_of) return champCache;
    const T = S.data.today, sectors = [...new Set(S.data.schools.map((x) => x.sector))].sort();
    const v6From = Calc.dateToDay(S.data.window_start, Calc.V6_DC_FROM);
    const secOf = S.data.teachers.map((t) => S.data.schools[t.s].sector);
    const size = Object.fromEntries(sectors.map((x) => [x, 0]));
    secOf.forEach((x) => { size[x]++; });
    const active = {};   // active[category][sector][day] = teachers who did it that day
    for (const [c] of CHAMP_CATS) { active[c] = {}; for (const x of sectors) active[c][x] = new Array(T + 1).fill(0); }
    const pts = {}, pmax = {};   // FICO: points scored and possible per sector and day (active.fico = lessons)
    for (const x of sectors) { pts[x] = new Array(T + 1).fill(0); pmax[x] = new Array(T + 1).fill(0); }
    S.data.teachers.forEach((t, ti) => {
      const sec = secOf[ti];
      const add = (c, dayList) => { for (const d of new Set(dayList)) if (d >= 0 && d <= T) active[c][sec][d]++; };
      add('lp', (S.P.lp[ti] || []).filter((r) => r[2]).map((r) => r[1]));
      add('dc', (S.P.obs[ti] || []).filter((r) => r[2] === 'D').map((r) => r[1]));
      add('hitl', (S.P.obs[ti] || []).filter((r) => r[2] === 'H').map((r) => r[1]));
      add('quiz', (S.P.made[ti] || []).filter((r) => r[2] > 0).map((r) => r[1]));
      add('exam', (S.P.ex[ti] || []).filter((r) => r[3] > 0).map((r) => r[1]));
      // obs: [teacher, day, src, stage, tsk_s, tsk_m, hlp_s, hlp_m, se_s, se_m, ...]; only the known maxima count
      for (const r of S.P.obs[ti] || []) {
        if (r[2] !== 'D' || r[1] < 0 || r[1] > T) continue;
        if (r[1] >= v6From) {
          const v = Calc.v6Total(r);
          if (v) { pts[sec][r[1]] += v[0]; pmax[sec][r[1]] += v[1]; active.fico[sec][r[1]]++; }
          continue;
        }
        let sc = 0, mx = 0;
        if (+r[7] === 48 && r[6] !== null && r[6] !== '') { sc += +r[6]; mx += 48; }
        if (+r[9] === 28 && r[8] !== null && r[8] !== '') { sc += +r[8]; mx += 28; }
        if ([20, 24, 28].includes(+r[5]) && r[4] !== null && r[4] !== '') { sc += +r[4]; mx += +r[5]; }
        if (!mx) continue;
        pts[sec][r[1]] += sc; pmax[sec][r[1]] += mx; active.fico[sec][r[1]]++;
      }
    });
    const total = secOf.length;
    const schoolDay = (d) => total && sectors.reduce((a, x) => a + active.lp[x][d], 0) / total >= 0.03;   // 3%+ of teachers planned
    let d = T - 1;
    while (d > 0 && d > T - 8 && !schoolDay(d)) d--;
    // a share of teachers, or for FICO the pooled score (0 when the sector has too few lessons that day)
    const share = (c, x, day) => (c === 'fico' ? (active.fico[x][day] >= FICO_MIN && pmax[x][day] ? pts[x][day] / pmax[x][day] : 0) : size[x] ? active[c][x][day] / size[x] : 0);
    const rank = (c, day) => sectors.map((x) => ({ x, sh: share(c, x, day), n: active[c][x][day] })).sort((a, b) => b.sh - a.sh || b.n - a.n);
    const cats = CHAMP_CATS.map(([c, label, verb, color, tab]) => {
      const r = rank(c, d), w = r[0];
      if (!w || !w.n) return { c, label, verb, color, tab, winner: null };
      let streak = 1;
      for (let k = d - 1, seen = 0; k >= 0 && seen < 30; k--) { if (!schoolDay(k)) continue; seen++; const rk = rank(c, k); if (rk[0].n && rk[0].sh > 0 && rk[0].x === w.x) streak++; else break; }
      let best = 0, days = 0;
      for (let k = 0; k < d; k++) if (schoolDay(k) && (c !== 'fico' || (k >= v6From) === (d >= v6From))) { days++; best = Math.max(best, share(c, w.x, k)); }
      if (c === 'fico' && !w.sh) return { c, label, verb, color, tab, winner: null };   // no sector had 10+ scored lessons
      const pm = sectors.reduce((a, x) => a + pmax[x][d], 0);
      const ict = c === 'fico' ? (pm ? sectors.reduce((a, x) => a + pts[x][d], 0) / pm : 0) : sectors.reduce((a, x) => a + active[c][x][d], 0) / total;
      return { c, label, verb, color, tab, score: c === 'fico', winner: w.x, sh: w.sh, n: w.n, ict, streak, record: days >= 10 && w.sh > best, ranks: r };
    });
    const [y, m, dd] = iso(d).split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    champCache = { key: S.data.as_of, day: d, label: `${wd} ${dd} ${MONTHS[m - 1]}`, yesterday: d === T - 1, cats };
    return champCache;
  }
  const TROPHY = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#F2B632" d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3Zm10 4v3a2 2 0 0 0 1-1.7V7h-1ZM6 7v1.3A2 2 0 0 0 7 10V7H6Z"/></svg>';
  function champions() {
    const C = champData();
    if (!C.cats.some((x) => x.winner)) return '';
    const pc = (v) => `${(100 * v).toFixed(v < 0.1 ? 1 : 0)}%`;
    const cards = C.cats.map((x) => {
      if (!x.winner) return `<div class="champ quiet" style="--cc:var(--${x.color})"><span class="champ-k">${esc(x.label)}</span><span class="champ-w">${x.c === 'fico' ? 'No winner' : 'No activity'}</span><span class="champ-s">${x.c === 'fico' ? `no sector had ${FICO_MIN}+ scored DC lessons` : 'a quiet day'}</span></div>`;
      const mine = S.sector && S.sector !== x.winner ? x.ranks.findIndex((r) => r.x === S.sector) : -1;
      return `<button type="button" class="champ" style="--cc:var(--${x.color})" data-champ="${x.c}" title="Open ${esc(x.label)} for ${esc(x.winner)} on ${esc(C.label)}">
        <span class="champ-k">${TROPHY}${esc(x.label)}</span><span class="champ-w">${esc(x.winner)}</span>
        <span class="champ-s">${x.score ? `<b>${pc(x.sh)}</b> · ${esc(bandName(100 * x.sh))} · ${N(x.n)} DC lessons · ICT ${pc(x.ict)}` : `<b>${pc(x.sh)}</b> of its teachers ${esc(x.verb)} · ICT ${pc(x.ict)}`}</span>
        ${x.streak > 1 || x.record ? `<span class="champ-b">${x.streak > 1 ? `<i>${x.streak}-day streak</i>` : ''}${x.record ? '<i>Best day since August</i>' : ''}</span>` : ''}
        ${mine >= 0 ? `<span class="champ-m">${esc(S.sector)}: ${x.score && !x.ranks[mine].sh ? `too few scored lessons (${N(x.ranks[mine].n)})` : `${['1st', '2nd', '3rd', '4th', '5th', '6th'][mine] || `#${mine + 1}`} · ${pc(x.ranks[mine].sh)}`}</span>` : ''}</button>`;
    }).join('');
    return `<section class="champs" aria-label="Champions"><div class="champs-h"><span class="champs-t">${TROPHY} Champions of ${esc(C.label)}${C.yesterday ? ' · yesterday' : ' · the last school day'}</span>${cbHiddenDay() === String(C.day) ? '<button type="button" class="cb-show" data-cbshow>Show celebration</button>' : ''}
      <span class="champs-n">The sector that did best on each feature, as a share of its primary teachers; for FICO, the highest combined Digital Coach score (10+ scored lessons; FICO v6 from 26 Nov, a new scale). Click a card to see that day.</span></div><div class="champs-g">${cards}</div></section>`;
  }
  // The champions headline bar across the top of every tab: a moving gradient, a bouncing trophy, all the day's winners
  // scrolling like a news ticker (hover pauses, click opens that day), and the champion(s) of the day (most wins).
  // × hides it for the day; "Show celebration" on the Overview's champions strip brings it back.
  const cbHiddenDay = () => { try { return localStorage.getItem('cbHidden'); } catch (e) { return null; } };
  function champBar() {
    if (!S.data || !S.P) return '';
    const C = champData(), wins = C.cats.filter((x) => x.winner);
    if (!wins.length || cbHiddenDay() === String(C.day)) return '';
    const count = {};
    wins.forEach((x) => { count[x.winner] = (count[x.winner] || 0) + 1; });
    const most = Math.max(...Object.values(count)), kings = Object.keys(count).filter((k) => count[k] === most);
    const pc = (v) => `${(100 * v).toFixed(v < 0.1 ? 1 : 0)}%`;
    const items = wins.map((x) => `<button type="button" class="cbar-i" data-champ="${x.c}" title="Open ${esc(x.label)} for ${esc(x.winner)} on ${esc(C.label)}"><b>${esc(x.winner)}</b> led <span class="cbar-c">${esc(x.label.replace(/^(?![A-Z]{2})\w/, (ch) => ch.toLowerCase()))}</span> · ${x.score ? `${pc(x.sh)} ${esc(bandName(100 * x.sh))} on ${N(x.n)} DC lessons` : `${pc(x.sh)} of its teachers`}${x.streak > 1 ? ` <em>🔥 ${x.streak}-day streak</em>` : ''}${x.record ? ' <em>⭐ best day since August</em>' : ''}</button>`).join('<span class="cbar-sep" aria-hidden="true">✦</span>');
    // the list twice, so the ticker loops without a gap; its speed follows its length
    const secs = Math.max(24, Math.round(wins.length * 9));
    return `<div class="cbar" role="region" aria-label="${esc(C.yesterday ? 'Yesterday’s champions' : `Champions of ${C.label}`)}">
      <span class="cbar-l"><span class="cbar-t" aria-hidden="true">🏆</span><span class="cbar-lt">${C.yesterday ? 'Yesterday’s champions' : `Champions · ${esc(C.label)}`}</span></span>
      <div class="cbar-win"><div class="cbar-track" style="--d:${secs}s">${items}<span class="cbar-sep" aria-hidden="true">✦</span><span class="cbar-dup" aria-hidden="true">${items}<span class="cbar-sep">✦</span></span></div></div>
      <span class="cbar-k" title="Champion${kings.length > 1 ? 's' : ''} of the day: most wins (${most} of ${wins.length})"><span aria-hidden="true">👑</span> ${kings.map(esc).join(' & ')}</span>
      <button type="button" class="cbar-x" data-cbx="${C.day}" aria-label="Hide the champions bar for today">×</button></div>`;
  }
  function openChamp(c) {
    const C = champData(), x = C.cats.find((k) => k.c === c);
    if (!x || !x.winner) return;
    S.sector = x.winner; S.school = ''; S.preset = 'custom'; S.from = C.day; S.to = C.day; S.tab = x.tab; S.search = '';
    render(); window.scrollTo(0, 0);
  }

  function viewOverview(R) {
    const RA = Calc.rollup(S.P, { from: S.from, to: S.to });
    const A = RA.all, g = R.all;
    const secs = [...RA.sectors.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const scoped = S.sector || S.school !== '';
    const lv = [0, 1, 2, 3].map((i) => ratio(g.cert[i], g.teachers));

    const hero = `<section class="hero" aria-label="Headline metrics">
      ${heroCard('lpd', 'LP engagement', `Share of teachers who used a grade 1–5 plan on an average school day (Mon–Fri). Reach: ${N(g.g15)} of ${N(g.teachers)} (${P1(ratio(g.g15, g.teachers))}) used one at least once`, g, A, secs)}
      ${heroCard('dc', 'DC coverage', `${N(g.dcT)} teachers recorded a lesson on the Digital Coach`, g, A, secs)}
      ${heroCard('hitl', 'HITL coverage', `${N(g.hitlT)} teachers observed by a coach`, g, A, secs)}
      ${heroCard('l3', 'Teacher Leader certified', `${N(g.cert[3])} teachers hold Level 3`, g, A, secs, true)}</section>`;

    const vol = [[g.dc, 'DC observations'], [g.hitl, 'HITL observations'], [g.taught, 'Plans taught, seen in DC'], [g.made, 'Lesson quizzes made'],
      [g.kidsL, 'Children quizzed'], [g.exOk, 'Exams generated']];
    const volume = `<section class="volume" aria-label="Activity volume">${vol.map(([v, l]) => `<div><span class="vv">${N(v)}</span><span class="vl">${l}</span></div>`).join('')}</section>`;

    const rungs = [['Used a grade 1–5 lesson plan', g.g15], ['Recorded a lesson (DC)', g.dcT], ['Made a lesson quiz', g.madeT], ['Used the exam generator', g.exT],
      ['Observed by a coach (HITL)', g.hitlT], ['Taught a plan, seen in DC', g.teachersTaught], ['Children took one of their lesson quizzes', g.quizLT]]
      .map(([l, n]) => [l, n, ratio(n, g.teachers)]).sort((a, b) => (b[2] ?? 0) - (a[2] ?? 0));
    const ladder = `<section class="card" id="c-ladder" style="flex:3 1 520px"><div class="card-h"><div><h2>Teacher reach ladder</h2><p class="note">${esc(scopeName())} · share of ${N(g.teachers)} primary teachers reached by each part of the programme · ${periodText()}</p></div><button class="dl" data-dl="c-ladder">Download image</button></div>
      <div class="ladder"><div class="lrow"><div class="ll"><span>In the programme</span><span>${N(g.teachers)} teachers</span></div><div class="lbar"><div style="width:100%;background:var(--muted)"></div></div><span class="lpct">100%</span></div>
      ${rungs.map(([l, n, p]) => `<div class="lrow"><div class="ll"><span>${l}</span><span>${N(n)} teachers</span></div><div class="lbar"><div style="width:${p ?? 0}%;background:${tierBg(p)}"></div></div><span class="lpct">${P1(p)}</span></div>`).join('')}</div>
      <p class="note">Each rung is counted on its own, so this is a ladder of reach rather than a funnel.</p></section>`;

    // Needs attention: generated from this period's figures.
    const att = [];
    const serW = Calc.series(S.P, sel(), 'week');
    const fullW = serW.filter((x, i) => !(i === serW.length - 1 && x.to === S.data.today && x.to - x.from < 6));
    if (fullW.length >= 3) {
      let p = 0; fullW.forEach((x, i) => { if (x.dc > fullW[p].dc) p = i; });
      const last = fullW[fullW.length - 1], drop = fullW[p].dc ? ((fullW[p].dc - last.dc) / fullW[p].dc) * 100 : 0;
      if (p < fullW.length - 1 && drop >= 25) att.push({ v: drop >= 50 ? 40 : 65, focus: 'tab:dc', title: `DC recordings have fallen ${drop.toFixed(0)}% since the week of ${nice(fullW[p].from)}`, body: `From ${N(fullW[p].dc)} in the week of ${nice(fullW[p].from)} to ${N(last.dc)} in the week of ${nice(last.from)}.`, tag: 'Open DC observations →' });
    }
    if (!scoped) {
      for (const k of ['hitl', 'dc', 'ex', 'lp']) {
        const vs = secs.map(([n, s]) => [n, MET[k].f(s)]).filter((x) => x[1] !== null).sort((a, b) => a[1] - b[1]);
        if (!vs.length) continue;
        const [lowN, lowV] = vs[0], [hiN, hiV] = vs[vs.length - 1];
        if (hiV < 60) att.push({ v: lowV, focus: `sector:${lowN}`, title: `${MET[k].label} is under ${Math.ceil(hiV / 5) * 5}% in every sector`, body: `All ICT is at ${P1(MET[k].f(A))}. ${lowN} is lowest at ${P1(lowV)}.`, tag: `Focus ${lowN} →` });
        else if (lowV < 70) att.push({ v: lowV, focus: `sector:${lowN}`, title: `${lowN} trails on ${MET[k].label}`, body: `${P1(lowV)} against ${P1(MET[k].f(A))} across ICT; ${hiN} leads at ${P1(hiV)}.`, tag: `Focus ${lowN} →` });
      }
      const best = secs.map(([n, s]) => [n, ((MET.lp.f(s) || 0) + (MET.dc.f(s) || 0)) / 2, s]).sort((a, b) => b[1] - a[1])[0];
      if (best) att.push({ v: 85, focus: `sector:${best[0]}`, title: `${best[0]} leads on lesson plans and recordings`, body: `LP reach ${P1(MET.lp.f(best[2]))} and DC coverage ${P1(MET.dc.f(best[2]))}.`, tag: `Focus ${best[0]} →` });
    } else {
      for (const k of ['hitl', 'dc', 'ex', 'lp']) {
        const v = MET[k].f(g), a = MET[k].f(A);
        if (v !== null && a !== null && v < a - 3) att.push({ v, focus: `tab:${k === 'ex' ? 'exams' : k}`, title: `${MET[k].label} is below the ICT average`, body: `${P1(v)} here against ${P1(a)} across ICT.`, tag: 'Open details →' });
      }
    }
    let worst = 1; for (let i = 2; i < 4; i++) if ((lv[i - 1] ?? 0) - (lv[i] ?? 0) > (lv[worst - 1] ?? 0) - (lv[worst] ?? 0)) worst = i;
    if (lv[worst] !== null) att.push({ v: lv[worst], focus: 'tab:training', title: `Certification drops ${(lv[worst - 1] - lv[worst]).toFixed(1)} points from Level ${worst - 1} to Level ${worst}`, body: `${P1(lv[worst - 1])} hold ${LEVELS[worst - 1].split(' · ')[1]}, ${P1(lv[worst])} reach ${LEVELS[worst].split(' · ')[1]}.`, tag: 'Open training →' });
    att.sort((a, b) => a.v - b.v);
    const attention = `<section class="card" id="c-att" style="flex:2 1 340px"><div class="card-h"><div><h2>Needs attention</h2><p class="note">Generated from this period's results${scoped ? ` for ${esc(scopeName())}` : ''}. Select one to focus.</p></div></div>
      <div class="atts">${att.slice(0, 5).map((a) => { const b = band(a.v) || 'b2'; return `<button class="att" type="button" data-focus="${esc(a.focus)}"><span class="bd ${b}" aria-hidden="true">${TIER[b][0]}</span><span class="at"><b>${esc(a.title)}</b><span>${esc(a.body)}</span><em>${esc(a.tag)}</em></span></button>`; }).join('') || '<p class="note">Nothing stands out in this period.</p>'}</div></section>`;

    // Heatmaps: the sectors, or a focused sector's schools.
    let heat;
    if (!S.sector) {
      const secRows = secs.map(([n, s]) => Object.assign(s, { name: n, key: n, sub: `${s.schools} schools · ${N(s.teachers)} teachers` }));
      const total = Object.assign({}, A, { name: 'All ICT', sub: `${N(A.schools)} schools · ${N(A.teachers)} teachers`, focus: 'clear' });
      heat = heatmap('Sectors at a glance', `% of each sector's primary teachers · ${periodText()}. Select a sector to focus the page.`, heatRows(secRows, total, 'sector'), 'c-hm');
    } else {
      const RS = S.school !== '' ? Calc.rollup(S.P, { from: S.from, to: S.to, sector: S.sector }) : R;
      const schRows = [...RS.schools.values()].sort((a, b) => S.data.schools[a.s].name.localeCompare(S.data.schools[b.s].name))
        .map((s) => Object.assign(s, { name: S.data.schools[s.s].name, key: s.s, sub: `EMIS ${S.data.schools[s.s].emis} · ${N(s.teachers)} teachers` }));
      const total = Object.assign({}, RS.all, { name: S.sector, sub: `${N(RS.all.schools)} schools · ${N(RS.all.teachers)} teachers`, focus: `sector:${S.sector}` });
      heat = heatmap(`Schools in ${S.sector}`, `% of each school's primary teachers · ${periodText()}. Select a school to focus; its teachers are listed below.`, heatRows(schRows, total, 'school'), 'c-hm');
    }

    const rates = [['LP engagement (average school day)', MET.lpd.f(g)], ['LP reach', MET.lp.f(g)], ['DC coverage', MET.dc.f(g)], ['HITL coverage', MET.hitl.f(g)], ['Exam generator use', MET.ex.f(g)], ['Teacher Leader (L3)', MET.l3.f(g)]];
    const fname = S.school !== '' ? S.data.schools[+S.school].name : S.sector || 'All ICT';
    const focus = `<aside class="focus" aria-label="Focus"><div class="focus-h"><div><span class="fk">${S.school !== '' ? 'School focus' : S.sector ? 'Sector focus' : 'Programme focus'}</span><h2>${esc(fname)}</h2>
      <span class="fs">${scoped ? `${N(g.schools)} school${g.schools === 1 ? '' : 's'} · ${N(g.teachers)} primary teachers` : `${secs.length} sectors · ${N(A.schools)} schools · ${periodText()}`}</span></div>
      ${scoped ? '<button class="clr" type="button" data-focus="clear">Clear</button>' : ''}</div>
      <div class="frs">${rates.map(([l, v]) => `<div class="fr"><div><span>${l}</span><span>${P1(v)}</span></div><div class="fb"><div style="width:${v ?? 0}%;background:${v >= 70 ? 'var(--green)' : tierBg(v)}"></div></div></div>`).join('')}</div>
      <div class="fc"><div><b>${N(g.schools)}</b><span>Schools</span></div><div><b>${N(g.teachers)}</b><span>Primary teachers</span></div><div><b>${N(g.kidsL)}</b><span>Children quizzed</span></div><div><b>${N(g.onProg)}</b><span>On NIETE training</span></div></div>
      <button class="cta" type="button" data-focus="tab:${S.school !== '' ? 'teachers' : 'schools'}">${S.school !== '' ? 'Open its teachers →' : `Open ${esc(S.sector || 'all')} schools →`}</button></aside>`;

    // Certification staircase: bars for the selection, dots for the six sectors.
    const H = 240;
    const steps = [0, 1, 2, 3].map((i) => {
      const v = lv[i], prev = i ? lv[i - 1] : null, drop = prev !== null && v !== null ? prev - v : 0;
      const dots = secs.map(([n, s], j) => {
        const x = ratio(s.cert[i], s.teachers); if (x === null) return '';
        const on = n === S.sector, sz = on ? 16 : 11;
        return `<span class="step-dot ${on ? 'on' : ''}" title="${esc(n)}: ${P1(x)}" style="left:calc(${20 + j * 12}% - ${sz / 2}px);bottom:${(x / 100 * H - sz / 2).toFixed(1)}px;width:${sz}px;height:${sz}px"></span>`;
      }).join('');
      const dropB = drop >= 15 ? 'b1' : drop >= 8 ? 'b2' : 'b4';
      return `<div class="step"><div class="step-plot"><div class="step-bar" style="height:${((v ?? 0) / 100 * H).toFixed(1)}px;background:${tierBg(v)}"></div>
        <span class="step-val" style="bottom:${((S.school !== '' ? (v ?? 0) : Math.max(v ?? 0, ...secs.map(([, s]) => ratio(s.cert[i], s.teachers) ?? 0))) / 100 * H + 12).toFixed(1)}px">${P1(v)}</span>${S.school !== '' ? '' : dots}</div>
        <div class="step-t"><span class="lv">Level ${i}</span><span class="nm">${LEVELS[i].split(' · ')[1]}</span><span class="ct">${N(g.cert[i])} teachers</span>
        ${i ? `<span class="drop ${dropB}">−${drop.toFixed(1)} pts from Level ${i - 1}</span>` : ''}</div></div>`;
    }).join('');
    const stairs = `<section class="card" id="c-stairs"><div class="card-h"><div><h2>Certification staircase</h2><p class="note">${esc(scopeName())} · % of primary teachers holding each NIETE level certificate${S.school !== '' ? '' : '. Dots are the six sectors; the dark one is the focused sector'}.</p></div><div class="row"><span class="pill-t">All-time</span><button class="dl" data-dl="c-stairs">Download image</button></div></div>
      <div class="xscroll"><div class="stairs">${steps}</div></div></section>`;

    const { level, rows } = levelRows(R);
    const drillTable = S.school !== '' ? card('c-over-t', 'Teachers', 'Click a teacher for the scorecard. Contains teacher names — internal use only.',
      table('over', [nameCol(level), COL.g15, COL.taught, COL.dc, COL.hitl, COL.made, COL.exOk, COL.onProg, COL.cert1, COL.cert2, COL.cert3, COL.cert4], rows, { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: R.all })) : '';

    return `${ictTeachers()}${champions()}${hero}${volume}<div class="flexrow">${ladder}${attention}</div>${momentum(Calc.series(S.P, sel(), S.gran))}
      <div class="flexrow">${heat}${focus}</div>${stairs}${drillTable}`;
  }

  // ---------- lesson-plan analytics ----------
  const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const hourName = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
  function lpAnalytics() {
    const L = Calc.lessonStats(S.P, sel());
    if (!L) return card('c-lpa', 'Lesson-plan analytics', 'Not available yet: the dashboard may still be refreshing after an update (this takes about four minutes), or the last refresh could not load it. Reload the page shortly.', '');
    if (!L.genTotal && !L.taughtTotal) return card('c-lpa', 'Lesson-plan analytics', `No lesson plans in ${periodText()}.`, '');
    const per100 = (t, g) => (g ? (100 * t) / g : null);

    // subjects
    const subs = L.subjects.slice().sort((a, b) => b.gen - a.gen);
    const maxS = Math.max(1, ...subs.map((s) => s.gen));
    const top = subs[0];
    const subjects = card('c-lps', 'Plans by subject', `Grade 1–5 plans generated and taught (seen in DC) per subject · ${esc(scopeName())} · ${periodText()}. ${top ? `<b>${esc(top.key)}</b> leads with ${P1(ratio(top.gen, L.genTotal))} of plans.` : ''}`,
      `<div class="ladder">${subs.map((s) => `<div class="lrow"><div class="ll"><span>${esc(s.key)}</span><span>${N(s.teachersGen)} teachers · ${N(s.taught)} taught</span></div>
        <div class="lbar"><div style="width:${(100 * s.gen) / maxS}%;background:${C1}"></div></div><span class="lpct">${N(s.gen)}</span></div>`).join('')}</div>
        <p class="note">Bars are plans generated. Typed topics have no curriculum subject.</p>`);

    // grades
    const grs = L.grades.slice().sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
    const grades = card('c-lpg', 'Plans by grade', `Plans generated and taught (seen in DC) per grade · ${periodText()}.`,
      chart(grs.map((g) => ({ label: g.key.replace('Grade ', 'G'), values: [g.gen, g.taught] })), [{ name: 'Plans generated', color: C1 }, { name: 'Plans taught, seen in DC', color: C2 }]));

    // weekdays: average per day, since a period may hold more Mondays than Saturdays
    const avg = L.wd.map((v, i) => (L.wdDays[i] ? v / L.wdDays[i] : 0));
    const busiest = avg.indexOf(Math.max(...avg)), quietest = avg.indexOf(Math.min(...avg));
    const days = card('c-lpw', 'Day of the week', `Average plans generated per day · ${periodText()}. <b>${WD[busiest]}</b> is the busiest (${N(avg[busiest])} a day); ${WD[quietest]} the quietest (${N(avg[quietest])}).`,
      chart(WD.map((w, i) => ({ label: w.slice(0, 3), values: [avg[i]] })), [{ name: 'Plans per day, on average', color: C1 }]));

    // weekday x hour
    const maxH = Math.max(1, ...L.heat.flat());
    const peakH = L.hrs.indexOf(Math.max(...L.hrs));
    const hours = Array.from({ length: 24 }, (_, h) => h);
    const shade = (v) => (v ? `rgba(31, 122, 76, ${(0.12 + 0.88 * (v / maxH)).toFixed(2)})` : 'var(--line-2)');
    const grid = `<div class="xscroll"><div class="hh"><span></span>${hours.map((h) => `<span class="hh-x">${h % 3 === 0 ? hourName(h) : ''}</span>`).join('')}
      ${WD.map((w, i) => `<span class="hh-y">${w.slice(0, 3)}</span>${hours.map((h) => `<span class="hh-c" style="background:${shade(L.heat[i][h])}" data-tip="${w} ${hourName(h)}: ${N(L.heat[i][h])} plans"></span>`).join('')}`).join('')}</div></div>`;
    const heat = card('c-lph', 'When plans are generated', `Plans generated by weekday and hour (Pakistan time) · ${periodText()}. Most plans are generated around <b>${hourName(peakH)}</b>. Darker = more plans.`, grid);

    // lessons
    const lcols = (id) => [
      { k: 'name', label: 'Lesson', val: (r) => r.lesson.title || r.lesson.id, fmt: (r) => `${esc(r.lesson.title || '(no title)')}<br><span class="dim">${esc(r.lesson.id || 'typed topic')}</span>` },
      { k: 'grade', label: 'Grade', num: true, val: (r) => +r.lesson.grade || null, fmt: (r) => esc(r.lesson.grade || '—') },
      { k: 'subject', label: 'Subject', val: (r) => r.subject },
      { k: 'taught', label: 'Taught in DC', num: true, val: (r) => r.taught, fmt: (r) => N(r.taught) },
      { k: 'tt', label: 'Teachers who taught it', num: true, val: (r) => r.teachersTaught, fmt: (r) => N(r.teachersTaught) },
      { k: 'gen', label: 'Plans generated', num: true, val: (r) => r.gen, fmt: (r) => N(r.gen) },
      { k: 'tg', label: 'Teachers who generated it', num: true, val: (r) => r.teachersGen, fmt: (r) => N(r.teachersGen) },
      { k: 'rate', label: 'Taught per 100 plans', num: true, title: 'Times taught in DC ÷ plans generated × 100', val: (r) => per100(r.taught, r.gen), fmt: (r) => (r.gen ? per100(r.taught, r.gen).toFixed(1) : '—') },
    ];
    const curr = L.lessons.filter((x) => x.lesson.id);
    const mostTaught = curr.filter((x) => x.taught).sort((a, b) => b.taught - a.taught || b.teachersTaught - a.teachersTaught).slice(0, 25);
    const mostGen = curr.slice().sort((a, b) => b.gen - a.gen).slice(0, 25);
    const taughtTotal = curr.reduce((n, x) => n + x.taught, 0);
    const noId = L.taughtTotal - taughtTotal;
    const lt = card('c-lpt', 'Most taught lessons (seen in DC)', `The curriculum lessons teachers most often taught with a Rumi plan attached to their DC recording · ${periodText()} · top 25 of ${N(curr.filter((x) => x.taught).length)} lessons taught. Provisional: read from the lesson the recording's plan points to.${noId > 0 ? ` ${N(noId)} recording${noId === 1 ? '' : 's'} named no lesson.` : ''}`,
      table('lpt', lcols('lpt'), mostTaught, { sort: { k: 'taught', dir: -1 }, noLegend: true }));
    const lg = card('c-lpl', 'Most generated lessons', `The curriculum lessons teachers most often generated a plan for · ${periodText()} · top 25 of ${N(curr.length)} lessons.`,
      table('lpl', lcols('lpl'), mostGen, { sort: { k: 'gen', dir: -1 }, noLegend: true }));

    return `<div class="sec-h"><h2>Lesson-plan analytics</h2><p class="note">${N(L.genTotal)} plans generated by ${N(L.teachers)} teachers and ${N(L.taughtTotal)} taught in DC · ${esc(scopeName())} · ${periodText()}</p></div>
      <div class="cards2">${subjects}${grades}</div><div class="cards2">${days}${heat}</div>${lt}${lg}`;
  }

  function viewLp(R) { return viewLpBase(R) + lpAnalytics(); }
  // Thursday-to-Wednesday weeks, the Rumi sprint scoreboard's weeks and method, so the two can be read side by side.
  function lpSprintCard() {
    const W = Calc.sprintWeeks(S.P, sel()).filter((w) => w.days);
    if (!W.length) return '';
    const dd = (i) => new Date(Date.parse(S.data.window_start) + i * 86400000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const secs = !S.sector && S.school === '' ? Object.keys(W[W.length - 1].sectors).sort() : [];
    const cols = [
      { k: 'wk', label: 'Week (Thu–Wed)', val: (r) => r.from, fmt: (r) => `${esc(dd(r.from))} – ${esc(dd(r.to))}${r.partial ? ' <span class="dim">(so far)</span>' : ''}` },
      { k: 'days', label: 'School days', num: true, val: (r) => r.days, fmt: (r) => N(r.days) },
      { k: 'avg', label: 'LP engagement % (avg school day)', num: true, val: (r) => r.all.avg, fmt: (r) => P1(r.all.avg) },
      { k: 'reach', label: 'Reach %', num: true, title: 'Used a grade 1–5 plan at least once in the week', val: (r) => r.all.reach, fmt: (r) => P1(r.all.reach) },
      ...secs.map((n) => ({ k: `s:${n}`, label: n, num: true, title: `${n}: LP engagement % (average school day)`, val: (r) => (r.sectors[n] ? r.sectors[n].avg : null), fmt: (r) => P1(r.sectors[n] ? r.sectors[n].avg : null) })),
    ];
    return card('c-lp-sw', `Sprint weeks · ${scopeName()}`, 'The same weeks (Thursday to Wednesday) and method as the Rumi sprint scoreboard: for each school day, Monday to Friday, the share of primary teachers who used a grade 1–5 plan (generated or opened in the teacher app) that day, then the average of the week’s school days. <b>Reach</b> = used one at least once in the week. Teachers are this dashboard’s own primary-teacher count. Every week since August; the date filter does not apply, the Sector and School filters do. A weekday holiday still counts as a school day.',
      table('lpsw', cols, W, { sort: { k: 'wk', dir: -1 }, noLegend: true }));
  }
  function viewLpBase(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    return card('c-lp', `Lesson plans · ${scopeName()} · ${periodText()}`,
      'A teacher <b>uses</b> a lesson plan by generating one with Rumi (picking a curriculum lesson or typing a topic, on WhatsApp or the portal) or by <b>opening</b> one in the teacher app. <b>LP engagement %</b> (the Rumi sprint-scoreboard method) = for each school day (Monday to Friday) the share of primary teachers who used a grade 1–5 plan that day, averaged over the school days in the period. <b>Reach %</b> = primary teachers who used at least one plan in the period ÷ all primary teachers. <b>Plans generated</b> counts only plans Rumi generated for the teacher; <b>Plans opened in the app</b> counts plans read there. <b>Plans taught</b> (provisional) = DC observations in which the teacher attached one of her recent Rumi lesson plans: she generated the plan, taught it, recorded the lesson and submitted that plan with it. The system does not store which plan, so this counts lessons, not named plans; 99.6% of them came within 14 days of the teacher generating a Rumi plan.',
      `<div class="kpis">${kpi('LP engagement', P1(Calc.lpDay(a)), `average school day · ${N(a.sd)} school day${a.sd === 1 ? '' : 's'} ${S.prevR ? dPts(Calc.lpDay(a), Calc.lpDay(S.prevR.all)) : ''}`)}${kpiP('Reach', ratio(a.g15, a.teachers), `${N(a.g15)} of ${N(a.teachers)} used one at least once ${S.prevR ? dPts(ratio(a.g15, a.teachers), ratio(S.prevR.all.g15, S.prevR.all.teachers)) : ''}`)}
        ${kpi('Plans generated', N(a.plans), 'grade 1–5')}${kpi('Plans taught', N(a.taught), `${P1(ratio(a.taught, a.dc))} of DC observations`)}
        ${kpi('Teachers who taught one', N(a.teachersTaught))}${kpi('Any plan incl. grade 6–12', N(a.lpAny), 'teachers')}</div>`)
      + card('c-lp-trend', `Lesson plans over time`, '', chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.plans, g.taught] })),
        [{ name: 'Plans generated', color: GREEN }, { name: 'Plans taught, seen in DC', color: NAVY }]), granSeg())
      + lpSprintCard()
      + card('c-lp-t', `By ${level}`, '', table('lp', [nameCol(level), COL.teachers, COL.g15, COL.lpDay, COL.usage, COL.plans, COL.opened, COL.taught, COL.tTaught], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }));
  }

  function viewDc(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    return card('c-dc', `DC observations · ${scopeName()} · ${periodText()}`, 'A teacher records her own lesson and the Digital Coach scores it. Counted when the scores came back. Never added to coach visits.',
      `<div class="kpis">${kpi('Lessons recorded', N(a.dc), vsLine(S.prevR ? dPct(a.dc, S.prevR.all.dc) : ''))}${kpi('Teachers who recorded', N(a.dcT), `${P1(ratio(a.dcT, a.teachers))} of ${N(a.teachers)} ${S.prevR ? dPts(ratio(a.dcT, a.teachers), ratio(S.prevR.all.dcT, S.prevR.all.teachers)) : ''}`)}
        ${kpi('Per recording teacher', a.dcT ? (a.dc / a.dcT).toFixed(1) : '—', 'lessons')}${kpi('Never recorded', N(a.teachers - a.dcT), 'teachers in this period')}</div>`)
      + card('c-dc-trend', 'DC observations over time', '', chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.dc, g.teachersDc] })),
        [{ name: 'Lessons recorded', color: GREEN }, { name: 'Teachers who recorded', color: NAVY }]), granSeg())
      + card('c-dc-t', `By ${level}`, '', table('dc', [nameCol(level), COL.teachers, COL.dc, COL.dcT, COL.dcPct, ...ficoCols().filter((c) => c.src === 'dc')], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }));
  }

  // DC observations by lesson subject and by the teacher's roster grade, with section scores side by side.
  const DC_SECS_OLD = [['hlp', 'Teaching practices'], ['se', 'Student engagement'], ['tsk3', 'Subject knowledge'], ['lpf', 'Lesson-plan fidelity']];
  const DC_SECS_V6 = [['v6t', 'The teacher (FICO v6)'], ['v6c', 'The children (FICO v6)'], ['v6s', 'The subject (FICO v6)'], ['lpf', 'Lesson-plan fidelity']];
  const DC_SECS = DC_SECS_OLD;
  const DC_MIN = 30;   // fewest lessons for a group to be ranked
  function dcAnalytics() {
    const D = Calc.dcStats(S.P, sel());
    if (!D.n) return '';
    if (!D.hasSubj) return card('c-dcx', 'DC analytics by subject and grade', 'Updating now: the dashboard is refreshing after an update. This part appears by itself when it finishes.', '');
    const sp = (o, k) => (o.fico[k][2] ? fpct(o.fico[k]) : null);
    // DC moved to FICO v6 on 26 Nov: the sections of the form with more lessons in this period (one form for every row)
    const v6 = Calc.dcForm(D.fico) === 'v6';
    const DC_SECS = v6 ? DC_SECS_V6 : DC_SECS_OLD;
    const cols = (what, share = true) => [
      { k: 'name', label: what, val: (r) => (r.ord !== undefined ? r.ord : r.key), fmt: (r) => esc(r.key) },
      { k: 'n', label: 'Lessons recorded', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      ...(share ? [{ k: 'share', label: 'Share of lessons', num: true, val: (r) => r.n / D.n, fmt: (r) => P1(ratio(r.n, D.n)) }] : []),
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      ...DC_SECS.map(([k, l]) => ({ k, label: l, num: true, val: (r) => sp(r, k), fmt: (r) => sc(sp(r, k)) })),
    ];
    const note = `Average DC score per FICO section · ${esc(scopeName())} · ${periodText()}. Subject knowledge is the v3 rubric (from 8 Sep) only: the earlier v2 scored every lesson on maths and science items, which makes subjects look unequal by design. Lesson-plan fidelity counts only lessons with a plan attached.${v6 ? ' <b>Digital Coach moved to FICO v6 on 26 Nov 2026</b>, so this period shows its three v6 sections (the teacher, the children, the subject), counting v6 lessons only, plus lesson-plan fidelity, which is graded the same way on both forms.' : ''}`;

    // what stands out: best and weakest subject and grade per section, among groups with enough lessons
    const ranked = (arr, k) => arr.filter((r) => r.fico[k][2] >= DC_MIN && !/not recorded|Other|unknown/.test(r.key)).map((r) => ({ key: r.key, v: sp(r, k), n: r.fico[k][2] })).sort((a, b) => b.v - a.v);
    const line = (arr, k, l, what) => {
      const r = ranked(arr, k);
      if (r.length < 2) return '';
      const hi = r[0], lo = r[r.length - 1];
      return `<li><b>${l}</b>: ${what} <b>${esc(hi.key)}</b> scores highest (${P1(hi.v)}), <b>${esc(lo.key)}</b> lowest (${P1(lo.v)}), a gap of ${(hi.v - lo.v).toFixed(1)} points.</li>`;
    };
    const top = D.subjects.filter((r) => !/not recorded/.test(r.key));
    const busiestG = D.grades.filter((r) => r.key !== 'Grade unknown').sort((a, b) => b.n - a.n)[0];
    const facts = `<ul class="facts">
      ${top[0] ? `<li><b>${esc(top[0].key)}</b> is the most recorded subject: ${P1(ratio(top[0].n, D.n))} of DC lessons${top[1] ? `, then ${esc(top[1].key)} (${P1(ratio(top[1].n, D.n))})` : ''}.</li>` : ''}
      ${busiestG ? `<li>Teachers on <b>${esc(busiestG.key)}</b> record the most lessons (${N(busiestG.n)}).</li>` : ''}
      ${DC_SECS.map(([k, l]) => line(D.subjects, k, l, 'by subject,')).join('')}
      ${DC_SECS.map(([k, l]) => line(D.grades, k, l, 'by grade,')).join('')}
    </ul><p class="note">Ranked only where a subject or grade has at least ${DC_MIN} scored lessons.</p>`;

    // grade x subject heatmap: lessons recorded, or one section's average score
    const view = DC_SECS.some(([k]) => k === S.dview) ? S.dview : 'n';
    const subs = D.subjects.map((r) => r.key);
    const mx = Math.max(1, ...[...D.cells.values()].map((c) => c.n));
    const cell = (o) => {
      if (!o || !o.n) return '<span class="hm-c na">—</span>';
      if (view === 'n') { const a = o.n / mx; return `<span class="hm-c" style="background:rgba(31,122,76,${(0.15 + 0.85 * a).toFixed(2)});color:${a > 0.45 ? '#FFF' : 'var(--fg)'}" title="${N(o.n)} lessons by ${N(o.teachers)} teachers">${N(o.n)}</span>`; }
      const v = sp(o, view);
      if (v === null) return '<span class="hm-c na">—</span>';
      const b = band(v);
      return `<span class="hm-c ${b}${o.fico[view][2] < DC_MIN ? ' thin' : ''}" title="${P1(v)} · ${N(o.fico[view][2])} scored lessons"><span><i>${GLYPH[b]}</i>${P1(v)}<small>${N(o.fico[view][2])} lessons</small></span></span>`;
    };
    const tpl = `grid-template-columns: minmax(130px, 1.1fr) repeat(${subs.length}, minmax(78px, 1fr))`;
    const head = `<div class="qg-r qg-h" style="${tpl}"><span>Grade</span>${subs.map((c) => `<span>${esc(c)}</span>`).join('')}</div>`;
    const body = D.grades.map((g) => `<div class="qg-r" style="${tpl}"><span class="qg-n">${esc(g.key)}</span>${subs.map((c) => cell(D.cells.get(`${g.key}|${c}`))).join('')}</div>`).join('');
    const seg = `<div class="seg" role="group" aria-label="Show">${[['n', 'Lessons recorded'], ...DC_SECS].map(([k, l]) => `<button type="button" data-dview="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>`;

    const G = D.gsrc;
    const gradeNote = `Grade of the lesson, taken in this order: the Rumi lesson plan the teacher attached (${P1(ratio(G.r, D.n))} of lessons); a clear grade typed in an uploaded or pasted plan (${P1(ratio(G.t, D.n))}); otherwise the teacher's classes on the roster (${P1(ratio(G.roster, D.n))}), where a teacher on two grades counts in both, so the rows can add up to more than the total. ${P1(ratio(G.none, D.n))} have no grade either way (Grade unknown). <b>Provisional</b>: the plan grade is not yet a governed rule.${D.hasGrades ? '' : ' Roster grades are not loaded yet: the dashboard may still be refreshing.'}`;
    const gradeBar = splitBar([['Rumi plan', G.r, C1], ['Typed in plan', G.t, '#8FD3AE'], ['Teacher\'s roster', G.roster, C2], ['Unknown', G.none, '#BBB']].filter((x) => x[1]), D.n);
    return `<div class="sec-h"><h2>DC analytics by subject and grade</h2><p class="note">${N(D.n)} DC lessons by ${N(D.teachers)} teachers · ${esc(scopeName())} · ${periodText()}. Subject is the one the Digital Coach heard in the recording.</p></div>`
      + card('c-dcx', 'What stands out', '', facts)
      + card('c-dcs', 'By subject', note, table('dcs', cols('Subject'), D.subjects, { sort: { k: 'n', dir: -1 }, noLegend: true }))
      + card('c-dcg', 'By grade', `${gradeNote} ${note}`, `<span class="lbl">Where the grade comes from</span>${gradeBar}` + table('dcg', cols('Grade', false), D.grades, { noLegend: true }))
      + card('c-dch', 'Grade × subject', `Pick what to show. Grade as in the table above. Scores are coloured by the performance bands; faded cells have fewer than ${DC_MIN} scored lessons, too few to read much into.`,
        `<div class="row">${seg}</div>${view === 'n' ? '' : legend().replace('<span><i class="zero"></i>None in this period</span>', '')}<div class="xscroll"><div class="qg">${head}${body}</div></div>`);
  }

  // HITL analytics: coverage depth, coaches, how coaches treat the AI's pre-filled form, grade, weekday.
  function hitlAnalytics() {
    const H = Calc.hitlStats(S.P, sel());
    if (!H.n) return '';
    if (!H.hasCoach) return card('c-hx', 'HITL analytics', 'Updating now: the dashboard is refreshing after an update. This part appears by itself when it finishes.', '');
    const sp = (o, k) => (o.fico[k][2] ? fpct(o.fico[k]) : null);
    const E = H.edits, edited = E.u + E.n + E.r;
    const mhBy = new Map();
    for (const x of Calc.hmRows(S.P, sel()) || []) if (Calc.hmIsMh(x.r)) mhBy.set(x.r[2], (mhBy.get(x.r[2]) || 0) + 1);
    const named = H.coaches.filter((c) => c.key);
    const top = named[0];
    const avg = H.wd.map((v, i) => (H.wdDays[i] ? v / H.wdDays[i] : 0));
    const busiest = avg.indexOf(Math.max(...avg));
    const again = H.per[2] + H.per[3] + H.per[4];

    const facts = `<ul class="facts">
      <li><b>${N(named.length)} coaches</b>${H.principals.length ? `, ${N(H.principals.length)} principals` : ''}${H.hidden ? ` and ${N(H.hidden)} other observers` : ''} held ${N(H.n)} HITL observations of ${N(H.observed)} teachers (${P1(ratio(H.observed, H.teachers))} of ${N(H.teachers)} primary teachers).</li>
      ${top ? `<li>Most observations: <b>${esc(top.name)}</b> with ${N(top.n)} observations of ${N(top.teachers)} teachers.</li>` : ''}
      <li><b>${N(H.per[0])} teachers</b> have not had a HITL observation in this period; ${N(again)} (${P1(ratio(again, H.observed))} of those observed) have had two or more.</li>
      <li><b>${P1(ratio(H.stage.C || 0, H.n))}</b> of observations are debriefed; ${N(H.stage.P || 0)} wait for the debrief and ${N(H.stage.A || 0)} for the coach's review.</li>
      ${edited ? `<li>Coaches changed the AI's scores on <b>${P1(ratio(E.r, edited))}</b> of observations, rewrote only the written feedback on ${P1(ratio(E.n, edited))}, and submitted ${P1(ratio(E.u, edited))} unchanged.</li>` : ''}
      <li><b>${WD[busiest]}</b> is the busiest day (${avg[busiest].toFixed(1)} observations a day on average).</li>
    </ul>`;

    const per = card('c-hp', 'Observations per teacher', `How many HITL observations each primary teacher had · ${esc(scopeName())} · ${periodText()}.`,
      chart(['None', '1', '2', '3', '4 or more'].map((l, i) => ({ label: l, values: [H.per[i]] })), [{ name: 'Teachers', color: NAVY }]));
    const days = card('c-hw', 'Day of the week', `Average HITL observations per day · ${periodText()}.`,
      chart(WD.map((w, i) => ({ label: w.slice(0, 3), values: [avg[i]] })), [{ name: 'Observations per day, on average', color: NAVY }], 'bar', (v) => v.toFixed(1)));

    const form = card('c-hf', "How coaches use the AI's form",
      "The AI listens to the lesson and fills in the whole HITL form first; the coach then reviews it and submits. <b>Changed scores</b> = the coach rescored at least one FICO indicator; <b>Feedback only</b> = rewrote the written feedback but kept every score; <b>Unchanged</b> = submitted the AI's form as it was. This shows how coaches work, not how good they are.",
      splitBar([['Changed scores', E.r, NAVY], ['Feedback only', E.n, '#F2C89A'], ['Unchanged', E.u, '#BBB']].filter((x) => x[1]), edited || 1));

    const ccols = [
      { k: 'name', label: 'Coach', val: (r) => r.name, fmt: (r) => `${esc(r.name)}${r.role && r.role !== 'coach' ? ` <span class="dim">(${esc(r.role)})</span>` : ''}` },
      { k: 'sector', label: 'Main sector', title: 'The sector where most of this coach’s observations are', val: (r) => r.sector, fmt: (r) => esc(r.sector) },
      { k: 'n', label: 'HITL observations', num: true, title: 'Observations of teachers on the primary teacher list, any form', val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'mh', label: 'Middle & high observations', num: true, title: 'Observations on the middle & high forms (FICO 6–12 and the FDE grade 6–12 forms) — see the M&H observations tab', val: (r) => mhBy.get(r.key) || 0, fmt: (r) => N(mhBy.get(r.key) || 0) },
      { k: 'teachers', label: 'Teachers observed', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'schools', label: 'Schools', num: true, val: (r) => r.schools, fmt: (r) => N(r.schools) },
      { k: 'deb', label: 'Debriefed', num: true, val: (r) => r.C / r.n, fmt: (r) => cov(ratio(r.C, r.n)) },
      { k: 'resc', label: 'Changed scores', num: true, title: "Share of the coach's observations where they rescored the AI", val: (r) => r.r / r.n, fmt: (r) => P1(ratio(r.r, r.n)) },
      { k: 'unch', label: 'Unchanged', num: true, title: "Share submitted exactly as the AI filled it", val: (r) => r.u / r.n, fmt: (r) => P1(ratio(r.u, r.n)) },
      ...DC_SECS.map(([k, l]) => ({ k, label: l, num: true, title: 'Average score this coach gave', val: (r) => sp(r, k), fmt: (r) => sc(sp(r, k)) })),
    ];
    const coaches = card('c-hc', 'By coach',
      `Each coach's HITL observations of primary teachers on any form, with their middle & high observations beside them. Click a coach to see their schools, teachers and debrief reports · ${esc(scopeName())} · ${periodText()}. Contains coach names — internal use only. Sorted by observations: that is activity, not quality.${H.principals.length ? ' Principals have their own table below.' : ''}${H.hidden ? ` ${N(H.hidden)} other accounts with only a handful of visits are not listed; their observations still count in every total.` : ''} Scores are what the coach gave, so they also reflect the teachers each coach observes.${H.hasCoachList ? '' : ' Coach names are not loaded yet: the dashboard may still be refreshing.'}`,
      table('hc', ccols, H.coaches, { sort: { k: 'n', dir: -1 }, onRow: (k) => modalOpen({ kind: 'coach', key: k }), rowKey: (r) => r.key }));

    const principals = principalsCard();

    const D = Calc.dcStats(S.P, sel(), 'H');
    const G = D.gsrc;
    const gcols = [
      { k: 'name', label: 'Grade', val: (r) => r.ord, fmt: (r) => esc(r.key) },
      { k: 'n', label: 'HITL observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      ...DC_SECS.map(([k, l]) => ({ k, label: l, num: true, val: (r) => sp(r, k), fmt: (r) => sc(sp(r, k)) })),
    ];
    const grades = card('c-hg', 'By grade',
      `Grade of the observed lesson, taken in this order: the Rumi lesson plan attached (${P1(ratio(G.r, D.n))}); a clear grade typed in the plan (${P1(ratio(G.t, D.n))}); otherwise the teacher's classes on the roster (${P1(ratio(G.roster, D.n))}), where a teacher on two grades counts in both. ${P1(ratio(G.none, D.n))} have no grade (Grade unknown). <b>Provisional</b>: the plan grade is not yet a governed rule. HITL observations are not split by subject: only about one in ten records the subject.`,
      `<span class="lbl">Where the grade comes from</span>${splitBar([['Rumi plan', G.r, NAVY], ['Typed in plan', G.t, '#F2C89A'], ["Teacher's roster", G.roster, '#5B6B85'], ['Unknown', G.none, '#BBB']].filter((x) => x[1]), D.n)}`
      + table('hg', gcols, D.grades, { noLegend: true }));

    return `<div class="sec-h"><h2>HITL analytics</h2><p class="note">${N(H.n)} HITL observations of ${N(H.observed)} teachers · ${esc(scopeName())} · ${periodText()}. In-person coach observations only — never added to DC observations.</p></div>`
      + card('c-hx', 'What stands out', '', facts)
      + `<div class="cards2">${per}${days}</div>` + form + coaches + principals + grades;
  }

  // ---------- HITL beyond the primary FICO (v3) set: all observations, FICO v6, principals, middle & high ----------
  // Provisional (owner 2026-11-17): FICO v6 and the FDE grade 6-12 forms are not yet described in the data rules.
  // Each form keeps its own scale and is never added to FICO v3, /observe2 or another form (fico-v6-rules.md §2).
  const FORM_C = { 6: '#1F4E8C', s: '#C2477A', f: '#C4741C', e: '#1F7A4C', m: '#6BAF8B', g: '#8A5CC2', h: '#BBB', x: '#999' };
  const SUBJ = { u: 'Urdu', m: 'Mathematics', e: 'English', i: 'Islamiat', s: 'Science', c: 'Social studies', g: 'General knowledge', o: 'Other subjects', '': 'Subject not recorded' };
  const FORM_SCALE = { 6: 'coach’s final levels, 17 indicators (1–4)', f: 'old FICO overall score', s: 'form total, % of its maximum (23 indicators, 1–4)', e: 'form total, % of its maximum', m: 'average level, 0–3 scale, as %', g: 'share of checklist items ticked yes', h: 'overall score', x: 'overall score' };
  const formList = (form) => Calc.HM_FORM_ORDER.filter((f) => form[f]).map((f) => `<span class="dim" title="${esc(Calc.HM_FORM[f])}">${esc(Calc.HM_FORM[f])}</span> ${N(form[f])}`).join(' · ') || '—';

  function hitlAllCard() {
    const A = Calc.hitlAll(S.P, sel());
    const title = `All coach and principal observations · ${scopeName()} · ${periodText()}`;
    if (!A.hasHm) return card('c-hitl-all', title, 'Middle & high and new-form observations are not loaded yet: the dashboard may still be refreshing after an update. This appears by itself when it finishes.', '');
    const forms = Calc.HM_FORM_ORDER.filter((f) => A.form[f]).map((f) => [Calc.HM_FORM[f], A.form[f], FORM_C[f]]);
    const who = [['Coaches', A.obs.c, '#1F4E8C'], ['Principals', A.obs.p, '#C4741C'], ['Other staff accounts', A.obs.o, '#BBB']].filter((x) => x[1]);
    const kpis = `<div class="kpis">${kpi('All HITL observations', N(A.all), 'every teacher level, form and observer')}${kpi('Primary form (FICO)', N(A.prim), `${N(A.primT)} teachers${A.untagged ? ` · ${N(A.untagged)} of teachers whose account level has no Primary` : ''}`)}
      ${kpi('Middle & high forms (FICO 6–12, FDE)', N(A.mh), `${N(A.mhT)} teachers · <a href="#tab=hitlmh">see M&amp;H observations</a>`)}${kpi('Held by principals', N(A.obs.p), `${P1(ratio(A.obs.p, A.all))} of all`)}</div>`;
    const body = kpis + (A.all ? `<span class="lbl">Which form was used</span>${splitBar(forms, A.all)}<span class="lbl">Who observed</span>${splitBar(who, A.all)}` : '')
      + (A.weeks.length > 1 ? chart(A.weeks.map((w) => ({ label: `w/c ${nice(w.from)}`, values: [w.p, w.m] })), [{ name: 'Primary form (FICO)', color: '#C4741C' }, { name: 'Middle & high form (FDE)', color: '#1F4E8C' }]) : '');
    return card('c-hitl-all', title,
      'Every HITL observation in the filters, whoever observed (coach or principal). <b>The form decides primary or middle &amp; high</b>: FICO — the old form (v3, to 13 Nov) and <b>FICO v6</b> (from 13 Nov; everyone from 16 Nov) — is the primary form; <b>FICO 6–12</b> (from 19 Nov) and the <b>FDE grade 6–12 forms</b> are the middle &amp; high forms. Some primary-form visits are of teachers whose account level has no Primary (often a wrong level tag); they count here but not in the primary coverage figures below, which use the primary teacher list. Each form has its own scale, so scores are never added across forms: see <a href="#c-v6">FICO v6</a> below and the <a href="#tab=hitlmh">M&amp;H observations</a> tab.',
      body);
  }

  // Visit over visit (owner 2026-12-04): how each teacher's HITL score moved from their 1st to 2nd and 3rd coach visit,
  // old FICO form and FICO v6 kept apart (Calc.visitStats). Provisional; a raw change, not a proven effect.
  const VOV_FORMS = [['old', 'Old FICO form (Aug – mid-Nov)'], ['v6', 'FICO v6 (from 13 Nov)']];
  const VOV_SEC = { hlp: 'Teaching practices', se: 'Student engagement', tsk3: 'Subject knowledge (v3)', lpf: 'Lesson-plan fidelity', C: 'C · What the teacher does', D: 'D · What the children do', F: 'F · Subject knowledge' };
  function visitSection() {
    const form = S.vovForm === 'v6' ? 'v6' : 'old';
    const V = Calc.visitStats(S.P, sel(), form);
    const seg = `<div class="seg" role="group" aria-label="Form">${VOV_FORMS.map(([k, l]) => `<button type="button" data-vovf="${k}" aria-pressed="${k === form}">${esc(l)}</button>`).join('')}</div>`;
    const scoreWord = form === 'v6' ? 'the coach’s final FICO v6 score (17 indicators)' : 'teaching practices + student engagement on the old FICO form';
    const head = `<div class="sec-h"><h2>Visit over visit — 1st, 2nd and 3rd coach visit</h2><p class="note">How each primary teacher’s HITL score moved between their own 1st, 2nd and 3rd coach visit (since 1 Aug, whatever period is chosen; the Sector and School filters apply). Score = ${scoreWord}. The two forms are on different scales, so they are shown apart and never compared. <b>Read with care:</b> this is a raw before/after change — teachers who start low tend to score higher next time anyway, so it is not proof that coaching caused it (the <a href="#tab=impact">Does coaching work?</a> page compares against similar teachers). Provisional.</p>${seg}</div>`;
    if (!V) return head + card('c-vov', 'Visit over visit', 'FICO v6 visits could not be loaded in the last refresh.', '');
    if (!V.n2) return head + card('c-vov', 'Visit over visit', `No teacher has had two scored ${form === 'v6' ? 'FICO v6' : 'old-form'} visits yet in this selection.`, '');
    const sg = (d) => (d === null || d === undefined ? '—' : `<span class="${d >= Calc.VOV_SAME ? 'up' : d <= -Calc.VOV_SAME ? 'down' : 'dim'}">${pts(d)}</span>`);
    const ud = (o) => `<span class="up">↑ ${N(o.up)}</span> · <span class="dim">= ${N(o.same)}</span> · <span class="down">↓ ${N(o.down)}</span>`;
    const kpis = `<div class="kpis">${kpi('Teachers observed', N(V.observed), form === 'v6' ? 'with a reviewed FICO v6 visit' : 'with a scored old-form visit')}
      ${kpi('Observed twice or more', N(V.n2), `${P1(ratio(V.n2, V.observed))} of them`)}${kpi('Observed 3 times or more', N(V.n3), `${P1(ratio(V.n3, V.observed))} of them`)}
      ${kpi('Change, visit 1 → 2', `${pts(V.pair.d)} pts`, `${P1(V.pair.v1)} → ${P1(V.pair.v2)} · ${N(V.n2)} teachers`)}
      ${kpi('Improved at visit 2', P1(ratio(V.pair.up, V.n2)), `${N(V.pair.up)} up · ${N(V.pair.same)} about the same · ${N(V.pair.down)} down`)}</div>`;
    const ladder = `<div class="scroll"><table class="t"><thead><tr><th scope="col" class="vov-th">Teachers</th><th scope="col" class="n vov-th">Visit 1</th><th scope="col" class="n vov-th">Visit 2</th><th scope="col" class="n vov-th">Visit 3</th><th scope="col" class="n vov-th">Change</th><th scope="col" class="vov-th">Up · same · down</th></tr></thead><tbody>
      <tr><td class="name">Observed twice or more <span class="dim">(${N(V.n2)})</span></td><td class="n">${P1(V.pair.v1)}</td><td class="n">${P1(V.pair.v2)}</td><td class="n dim">—</td><td class="n">${sg(V.pair.d)} <span class="dim">1 → 2</span></td><td>${ud(V.pair)}</td></tr>
      ${V.n3 ? `<tr><td class="name">Observed 3 times or more <span class="dim">(${N(V.n3)})</span></td><td class="n">${P1(V.trio.v1)}</td><td class="n">${P1(V.trio.v2)}</td><td class="n">${P1(V.trio.v3)}</td><td class="n">${sg(V.trio.d)} <span class="dim">1 → 3</span></td><td>${ud(V.trio)}</td></tr>` : ''}
    </tbody></table></div>`;
    const BC = ['#B4432E', '#EE9A86', '#C9CED6', '#6BAF8B', '#1F7A4C'];
    const dist = `<span class="lbl">Change from visit 1 to visit 2, ${N(V.n2)} teachers</span>${splitBar(V.buckets.map(([l, v], i) => [l, v, BC[i]]), V.n2)}`;
    const secT = table(`vovs-${form}`, [
      { k: 'name', label: 'Section', val: (r) => r.key, fmt: (r) => esc(VOV_SEC[r.key] || r.key) },
      { k: 'n', label: 'Teachers', num: true, title: 'Teachers whose 1st and 2nd visits both scored this section', val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'v1', label: 'Visit 1', num: true, val: (r) => r.v1, fmt: (r) => P1(r.v1) }, { k: 'v2', label: 'Visit 2', num: true, val: (r) => r.v2, fmt: (r) => P1(r.v2) },
      { k: 'd', label: 'Change', num: true, val: (r) => r.d, fmt: (r) => sg(r.d) }, { k: 'ud', label: 'Up · same · down', val: (r) => r.up / (r.n || 1), fmt: (r) => ud(r) },
    ], V.sections.filter((r) => r.n), { noLegend: true, sort: { k: 'n', dir: -1 } });
    const gcols = (what, nameOf) => [
      { k: 'name', label: what, val: (r) => nameOf(r), fmt: (r) => esc(nameOf(r)) },
      ...(what === 'School' ? [{ k: 'sector', label: 'Sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) }] : []),
      { k: 'n', label: 'Teachers seen twice+', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'v1', label: 'Visit 1', num: true, val: (r) => r.v1, fmt: (r) => P1(r.v1) }, { k: 'v2', label: 'Visit 2', num: true, val: (r) => r.v2, fmt: (r) => P1(r.v2) },
      { k: 'd', label: 'Change 1 → 2', num: true, val: (r) => r.d, fmt: (r) => sg(r.d) },
      { k: 'up', label: 'Improved', num: true, title: 'Share of these teachers whose visit-2 score was at least 1 point higher', val: (r) => ratio(r.up, r.n), fmt: (r) => `${P1(ratio(r.up, r.n))} <span class="dim">${N(r.up)}</span>` },
      { k: 'd13', label: 'Change 1 → 3', num: true, title: 'Teachers seen three times or more', val: (r) => r.d13, fmt: (r) => (r.n3 ? `${sg(r.d13)} <span class="dim">${N(r.n3)}</span>` : '<span class="dim">—</span>') },
    ];
    const coachName = (r) => { const c = coachInfo(r.key); return c && !c.hide && c.name ? c.name : c && c.role === 'principal' ? 'Principals (not named)' : 'Other observers'; };
    const coachRows = (() => {   // hidden coaches and principals fold into one row each
      const m = new Map();
      for (const r of V.coaches) {
        const k = coachName(r);
        if (!m.has(k)) { m.set(k, { ...r, key: k, _w: [] }); }
        m.get(k)._w.push(r);
      }
      return [...m.values()].map((g) => {
        if (g._w.length === 1) return g;
        const n = g._w.reduce((a, r) => a + r.n, 0), n3 = g._w.reduce((a, r) => a + r.n3, 0), w = (f) => g._w.reduce((a, r) => a + f(r) * r.n, 0) / n;
        return { key: g.key, n, v1: w((r) => r.v1), v2: w((r) => r.v2), d: w((r) => r.d), up: g._w.reduce((a, r) => a + r.up, 0), same: 0, down: 0,
          n3, d13: n3 ? g._w.reduce((a, r) => a + (r.d13 || 0) * r.n3, 0) / n3 : null };
      });
    })();
    const tcols = [
      { k: 'name', label: 'Teacher', val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'school', label: 'School', val: (r) => r.school, fmt: (r) => esc(r.school) },
      { k: 'sector', label: 'Sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) },
      { k: 'n', label: 'Visits', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'v1', label: 'Visit 1', num: true, val: (r) => r.v1, fmt: (r) => `${P1(r.v1)} <span class="dim">${esc(nice(r.days[0]))}</span>` },
      { k: 'v2', label: 'Visit 2', num: true, val: (r) => r.v2, fmt: (r) => `${P1(r.v2)} <span class="dim">${esc(nice(r.days[1]))}</span>` },
      { k: 'v3', label: 'Visit 3', num: true, val: (r) => r.v3, fmt: (r) => (r.v3 === null ? '<span class="dim">—</span>' : P1(r.v3)) },
      { k: 'd', label: 'Change 1 → 2', num: true, val: (r) => r.d, fmt: (r) => sg(r.d) },
      { k: 'dl', label: 'First → latest', num: true, val: (r) => r.dl, fmt: (r) => sg(r.dl) },
    ];
    const body = kpis + ladder + dist;
    return head
      + card('c-vov', `${form === 'v6' ? 'FICO v6' : 'Old FICO form'} · visit over visit · ${esc(scopeName())}`, `Average score at each teacher’s own 1st, 2nd and 3rd scored visit. “About the same” = within 1 point.`, body)
      + `${card('c-vov-s', 'By section, visit 1 → 2', form === 'v6' ? 'The coach’s final levels for each indicator group, as % of the top level (4).' : 'Each section where both visits scored it. Subject knowledge counts only v3-scale visits (from 8 Sep); lesson-plan fidelity only visits with a plan.', secT)}
        ${card('c-vov-g', 'By sector', '', table(`vovg-${form}`, gcols('Sector', (r) => r.key), V.sectors, { noLegend: true, sort: { k: 'd', dir: -1 } }))}`
      + card('c-vov-c', 'By coach (who made the 1st visit)', 'Teachers grouped by the coach or principal who observed them first. Coaches not shown by name elsewhere on the dashboard are folded into one row.',
        table(`vovc-${form}`, gcols('Coach', (r) => r.key), coachRows, { noLegend: true, sort: { k: 'n', dir: -1 } }))
      + card('c-vov-sc', 'By school', 'Schools with at least one teacher observed twice.',
        table(`vovsc-${form}`, gcols('School', (r) => r.school), V.schools, { noLegend: true, sort: { k: 'n', dir: -1 } }))
      + card('c-vov-t', 'Teachers observed twice or more', `${N(V.n2)} teachers. Names are for internal use only.`,
        table(`vovt-${form}`, tcols, V.teachers, { noLegend: true, sort: { k: 'd', dir: -1 }, onRow: (k) => { if (k !== '') modalOpen({ kind: 'teacher', key: +k }); }, rowKey: (r) => (r.ti === null ? '' : r.ti) }));
  }

  function v6Section() {
    const V = Calc.v6Stats(S.P, sel());
    if (!V) return '';
    const head = `<div class="sec-h"><h2>FICO v6 — the new primary coach form</h2><p class="note">From 13 Nov 2026 coaches score lessons on <b>FICO v6</b>: 17 indicators — C1–C8 what the teacher does, D1–D5 what the children do, F1–F4 subject knowledge — each at level 1–4. Rumi scores 11 of them first (C1, C2, C4, C6, C8, D1, D5, F1–F4); the coach reviews those and scores the other 6 alone. Scores here are the <b>coach’s final levels</b> (Rumi’s, until the coach has reviewed). Every FICO v6 visit counts, including teachers whose account level has no Primary. <b>Provisional</b>: the data rules expect v6 but do not yet say how it is stored, and indicator names are the ones the v6 form stores. Never compared with or added to the old FICO (v3) scores on the FICO scores tab, or to /observe2.</p></div>`;
    if (!V.n) return head + card('c-v6', 'FICO v6', `No FICO v6 observations of primary teachers in ${periodText()}.`, '');
    const kpis = `<div class="kpis">${kpi('FICO v6 observations', N(V.n), `${N(V.teachers)} teachers · ${N(V.schools)} schools`)}${kpi('Reviewed by the coach', N(V.reviewed), `${P1(ratio(V.reviewed, V.n))} of observations`)}
      ${kpi('Coach changed a level', P1(ratio(V.changed, V.reviewed)), `${N(V.changed)} of ${N(V.reviewed)} reviewed`)}${kpiP('Average final score', V.pct, 'coach’s 17 levels')}${kpiP('Rumi’s score before review', V.ai, 'its 11 indicators')}</div>
      <div class="kpis">${['C', 'D', 'F'].map((g) => kpiP(Calc.O2_GROUP[g], V.grp[g], `${g} indicators, average level as %`)).join('')}</div>`;
    const avg = (x) => (x.k ? x.sum / x.k : null);
    const groups = ['C', 'D', 'F'].map((g) => `<div class="o2g"><span class="lbl">${g} · ${esc(Calc.O2_GROUP[g])}</span>${V.ind.filter((x) => x.group === g).map((x) => {
      const tot = Object.values(x.c).reduce((s, v) => s + v, 0) || 1, a = avg(x);
      const agree = x.cmp ? ` <span class="dim" title="Where the coach reviewed Rumi’s level: kept it ${N(x.same)}, raised it ${N(x.up)}, lowered it ${N(x.down)}">kept ${P0(ratio(x.same, x.cmp))} · ↑${N(x.up)} ↓${N(x.down)}</span>` : '';
      return `<div class="o2r"><div class="o2n"><b>${x.id}</b> ${esc(x.name)} <span class="dim">${x.ai ? 'Rumi + coach' : 'coach only'}</span></div>
        <div class="mbar">${LVL.map(([k, l, c]) => (x.c[k] ? `<span style="width:${(100 * x.c[k]) / tot}%;background:${c}" title="${l}: ${N(x.c[k])} (${P1(ratio(x.c[k], tot))})"></span>` : '')).join('')}</div>
        <div class="o2v">${a === null ? '—' : `<span class="sc ${band((100 * a) / 4)}">${a.toFixed(1)} / 4</span>`}${agree}</div></div>`;
    }).join('')}</div>`).join('');
    const lvlLegend = `<div class="legend">${LVL.map(([, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
    const gcols = ['C', 'D', 'F'].map((g) => ({ k: `g${g}`, label: Calc.O2_GROUP[g], num: true, val: (r) => r.grp[g], fmt: (r) => sc(r.grp[g]) }));
    const base = [
      { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'deb', label: 'Debriefed', num: true, val: (r) => ratio(r.C, r.n), fmt: (r) => cov(ratio(r.C, r.n)) },
      { k: 'ch', label: 'Coach changed a level', num: true, title: 'Share of reviewed observations where the coach changed at least one of Rumi’s levels', val: (r) => ratio(r.changed, r.reviewed), fmt: (r) => P1(ratio(r.changed, r.reviewed)) },
      { k: 'pct', label: 'Final score', num: true, val: (r) => r.pct, fmt: (r) => sc(r.pct) },
      { k: 'ai', label: 'Rumi before review', num: true, val: (r) => r.ai, fmt: (r) => sc(r.ai) },
      ...gcols,
    ];
    const scols = [{ k: 'name', label: 'Sector', val: (r) => r.key, fmt: (r) => esc(r.key) }, ...base];
    const ccols = [{ k: 'name', label: 'Observer', val: (r) => coachLabel(r.key), fmt: (r) => { const c = coachInfo(r.key); return `${esc(coachLabel(r.key))}${c && c.role && c.role !== 'coach' ? ` <span class="dim">(${esc(c.role)})</span>` : ''}`; } }, ...base];
    return head + card('c-v6', `FICO v6 · ${scopeName()} · ${periodText()}`, '', kpis)
      + card('c-v6i', 'The 17 indicators', `Coach’s final level on each indicator across ${N(V.n)} observations; the number is the average level out of 4 (leaving out not applicable and couldn’t tell). For the 11 indicators Rumi scores first, “kept” is how often the coach kept Rumi’s level, with how many times they raised (↑) or lowered (↓) it.`, `${lvlLegend}<div class="o2">${groups}</div>`)
      + `<div class="cards2">${card('c-v6s', 'By sector', '', table('v6s', scols, V.sectors, { sort: { k: 'n', dir: -1 }, noLegend: true }))}${card('c-v6c', 'By observer', 'Contains names — internal use only. Counts are activity, not quality.', table('v6c', ccols, V.coaches, { sort: { k: 'n', dir: -1 }, noLegend: true }))}</div>`;
  }

  function principalsCard() {
    const R = Calc.principalStats(S.P, sel());
    const title = 'Principals doing HITL';
    if (!R.length) return card('c-hpr', title, `No principal held a HITL observation in ${periodText()}.`, '');
    const n = R.reduce((a, r) => a + r.n, 0), mh = R.reduce((a, r) => a + r.mh, 0);
    const cols = [
      { k: 'name', label: 'Principal', val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'school', label: 'Own school', val: (r) => r.school, fmt: (r) => `${esc(r.school || '—')}${r.emis ? ` <span class="dim">${esc(r.emis)}</span>` : ''}` },
      { k: 'lev', label: 'School has', title: 'Whether the principal’s school has primary and/or middle & high teachers on the programme', val: (r) => r.schoolLevel, fmt: (r) => esc(r.schoolLevel) },
      { k: 'n', label: 'All observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'prim', label: 'Primary form (FICO)', num: true, val: (r) => r.prim, fmt: (r) => N(r.prim) },
      { k: 'mh', label: 'Middle & high form (FDE)', num: true, val: (r) => r.mh, fmt: (r) => N(r.mh) },
      { k: 'teachers', label: 'Teachers observed', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'deb', label: 'Debriefed', num: true, val: (r) => ratio(r.C, r.n), fmt: (r) => cov(ratio(r.C, r.n)) },
      { k: 'forms', label: 'Forms used', val: (r) => Object.keys(r.form).join(''), fmt: (r) => formList(r.form) },
      { k: 'last', label: 'Last observation', num: true, val: (r) => r.last, fmt: (r) => nice(r.last) },
    ];
    return card('c-hpr', title,
      `School principals who observed their teachers on the primary form (FICO) or a middle & high form (FICO 6–12, FDE grade 6–12) · ${esc(scopeName())} · ${periodText()}. ${N(R.length)} principals held ${N(n)} observations (${N(mh)} on the middle & high form). They count in every HITL total, but not in the coach table. Click a principal for their primary observations. Contains names — internal use only.`,
      table('hpr', cols, R, { sort: { k: 'n', dir: -1 }, onRow: (k) => modalOpen({ kind: 'coach', key: k }), rowKey: (r) => r.key }));
  }

  function viewHitlMh() {
    const M = Calc.mhObsStats(S.P, sel());
    const title = `Middle & high observations · ${scopeName()} · ${periodText()}`;
    const about = 'HITL observations on the <b>middle &amp; high forms</b>: <b>FICO 6–12</b>, the middle &amp; high FICO in use from 19 Nov 2026 (23 indicators, five sections), and the <b>FDE grade 6–12 forms</b> — English &amp; Urdu, Maths &amp; Science and the General form, from the FDE “Guidelines for the new academic session” (Annexure G). The form decides: visits on the primary FICO form are on the HITL observations tab, whatever level the teacher’s account carries. Coaches and principals both count. Each form has its own scale, so scores are shown form by form and never added together, nor to primary FICO. <b>Provisional</b>: the data rules do not yet cover these forms. The Sector filter applies; the School filter only matches schools that also have primary teachers.';
    if (!M) return card('c-hmh', title, `${about}<br><br>Not loaded yet: the dashboard may still be refreshing after an update. This appears by itself when it finishes.`, '');
    if (!M.n) return card('c-hmh', title, `${about}<br><br>No middle & high observations in this period.`, '');
    const T = M.tot;
    const kpis = `<div class="kpis">${kpi('Observations', N(M.n), 'held and scored')}${kpi('Teachers observed', N(T.teachers), `${N(T.schools)} schools`)}${kpi('Observers', N(T.observers), `${N(T.p)} observations by principals`)}
      ${kpi('Debriefed', P1(ratio(T.C, T.n)), `${N(T.C)} of ${N(T.n)}`)}${kpi('Schools', N(T.schools), 'with a middle & high observation')}</div>`;
    const fcols = [
      { k: 'name', label: 'Form', val: (r) => Calc.HM_FORM_ORDER.indexOf(r.key), fmt: (r) => `<i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${FORM_C[r.key]}"></i> ${esc(Calc.HM_FORM[r.key])}` },
      { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'pct', label: 'Average score', num: true, val: (r) => r.pct, fmt: (r) => (r.pct === null ? '—' : P1(r.pct)) },
      { k: 'scale', label: 'What the score is', val: (r) => FORM_SCALE[r.key], fmt: (r) => `<span class="dim">${esc(FORM_SCALE[r.key])}</span>` },
    ];
    const frows = Object.entries(M.forms).map(([key, F]) => ({ key, n: F.n, pct: F.pN ? F.pS / F.pN : null }));
    const wkf = Calc.HM_FORM_ORDER.filter((f) => M.forms[f]);
    const weeks = M.weeks.length > 1 ? chart(M.weeks.map((w) => ({ label: `w/c ${nice(w.from)}`, values: wkf.map((f) => w.c[f] || 0) })), wkf.map((f) => ({ name: Calc.HM_FORM[f], color: FORM_C[f] }))) : '';
    const secBars = (form, F, scale) => {
      const keys = Object.keys(Calc.FDE_SEC[form]).filter((k) => F.sec[k]);
      return `<div class="ladder">${keys.map((k) => { const [s, m, n] = F.sec[k], p = (100 * s) / m;
        return `<div class="lrow"><div class="ll"><span>${esc(Calc.FDE_SEC[form][k])}</span><span>${scale(s, m, n)}</span></div><div class="lbar"><div style="width:${Math.min(100, p)}%;background:${FORM_C[form]}"></div></div><span class="lpct">${P0(p)}</span></div>`; }).join('')}</div>`;
    };
    let forms = '';
    if (M.forms.s) {
      const F = M.forms.s, bands = Object.entries(F.bands).sort((a, b) => b[1] - a[1]);
      const BAND_C = { Exemplary: '#1F7A4C', Proficient: '#6BAF8B', Developing: '#F5D49A', 'Needs support': '#EE9A86', Emerging: '#EE9A86' };
      forms += card('c-hmh-s', `FICO 6–12 (middle & high) · ${N(F.n)} observations`, 'The middle & high FICO, in use from 19 Nov 2026: the coach rates 23 indicators 1–4 in five sections. Points scored as a share of each section’s maximum. The band is the one the form gives (its own ranges, not the dashboard’s FICO bands).',
        `${bands.length ? `<span class="lbl">Band on the form</span>${splitBar(bands.map(([b, v], i) => [b, v, BAND_C[b] || ['#1F7A4C', '#6BAF8B', '#F5D49A', '#EE9A86', '#BBB'][i] || '#BBB']), F.n)}` : ''}
        <span class="lbl">By section</span>${secBars('s', F, (s, m, n) => `${N(n)} scored`)}`);
    }
    if (M.forms.e) {
      const F = M.forms.e, bands = Object.entries(F.bands).sort((a, b) => b[1] - a[1]);
      const items = Object.entries(F.item).map(([k, [s, m, n]]) => ({ key: k, name: Calc.FDE_ITEM[k] || k, p: (100 * s) / m, n })).sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
      forms += card('c-hmh-e', `FDE English & Urdu form · ${N(F.n)} observations`, 'Points scored as a share of each section’s maximum. The band is the one printed on the form (its own ranges, not the dashboard’s FICO bands).',
        `${bands.length ? `<span class="lbl">Band on the form</span>${splitBar(bands.map(([b, v], i) => [b, v, ['#1F7A4C', '#6BAF8B', '#F5D49A', '#EE9A86', '#BBB'][i] || '#BBB']), F.n)}` : ''}
        <span class="lbl">By section</span>${secBars('e', F, (s, m, n) => `${N(n)} scored`)}
        ${table('hmhe', [{ k: 'name', label: 'Item', val: (r) => r.key, fmt: (r) => esc(r.name) }, { k: 'p', label: 'Score, % of maximum', num: true, val: (r) => r.p, fmt: (r) => P1(r.p) }, { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) }], items, { noLegend: true })}`);
    }
    if (M.forms.m) {
      const F = M.forms.m;
      const items = Object.entries(F.item).map(([k, [s, m, n]]) => ({ key: k, a: (3 * s) / m, n })).sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
      forms += card('c-hmh-m', `FDE Maths & Science form · ${N(F.n)} observations`, 'Eleven indicators, each rated 0–3: one before the lesson, eight during it, two after it. Average level per indicator.',
        `${secBars('m', F, (s, m) => `average ${((3 * s) / m).toFixed(1)} / 3`)}
        ${table('hmhm', [{ k: 'name', label: 'Indicator', val: (r) => +r.key.slice(1), fmt: (r) => `Indicator ${esc(r.key.slice(1))}` }, { k: 'a', label: 'Average level (0–3)', num: true, val: (r) => r.a, fmt: (r) => r.a.toFixed(1) }, { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) }], items, { noLegend: true })}`);
    }
    if (M.forms.g) {
      const F = M.forms.g;
      forms += card('c-hmh-g', `FDE General form · ${N(F.n)} observations`, 'A yes/no checklist in six parts. Share of the checklist items ticked yes in each part.', secBars('g', F, (s, m) => `${N(s)} of ${N(m)} ticked yes`));
    }
    const formCols = Calc.HM_FORM_ORDER.filter((f) => M.forms[f]).map((f) => ({ k: `f${f}`, label: Calc.HM_FORM[f], num: true, title: `Observations on the ${Calc.HM_FORM[f]}; average score in brackets (${FORM_SCALE[f]})`,
      val: (r) => r.form[f] || 0, fmt: (r) => (r.form[f] ? `${N(r.form[f])}${r.pct[f] !== undefined ? ` <span class="dim">(${P0(r.pct[f])})</span>` : ''}` : '<span class="dim">—</span>') }));
    const common = [
      { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'deb', label: 'Debriefed', num: true, val: (r) => ratio(r.C, r.n), fmt: (r) => cov(ratio(r.C, r.n)) },
      ...formCols,
    ];
    const tb = (id, first, rows, extra = [], drop = []) => table(id, [first, ...extra, ...common.filter((c) => !drop.includes(c.k))], rows, { sort: { k: 'n', dir: -1 } });
    const secT = tb('hmhs', { k: 'name', label: 'Sector', val: (r) => r.key, fmt: (r) => esc(r.key) }, M.by.sector, [{ k: 'schools', label: 'Schools', num: true, val: (r) => r.schools, fmt: (r) => N(r.schools) }]);
    const schT = tb('hmhsc', { k: 'name', label: 'School', val: (r) => r.name, fmt: (r) => `${esc(r.name)} <span class="dim">${esc(r.key)}</span>` }, M.by.school, [{ k: 'sector', label: 'Sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) }]);
    const grT = tb('hmhg', { k: 'name', label: 'Grade', val: (r) => (/\d+/.test(r.key) ? +r.key.match(/\d+/)[0] : 99), fmt: (r) => esc(r.key) }, M.by.grade);
    const sjT = tb('hmhj', { k: 'name', label: 'Subject', val: (r) => SUBJ[r.key] || r.key, fmt: (r) => esc(SUBJ[r.key] || r.key) }, M.by.subj);
    const lvT = tb('hmhl', { k: 'name', label: 'Teacher’s level', val: (r) => r.key, fmt: (r) => esc(r.key) }, M.by.lv);
    const obT = tb('hmho', { k: 'name', label: 'Observer', val: (r) => coachLabel(r.key), fmt: (r) => { const c = coachInfo(r.key); return `${esc(coachLabel(r.key))}${c && c.role ? ` <span class="dim">(${esc(c.role)})</span>` : ''}`; } }, M.by.observer,
      [{ k: 'schools', label: 'Schools', num: true, val: (r) => r.schools, fmt: (r) => N(r.schools) }]);
    const lvName = (lv) => [lv.includes('P') ? 'Primary' : '', lv.includes('M') ? 'Middle' : '', lv.includes('H') ? 'High' : ''].filter(Boolean).join(' + ') || 'No level';
    const teT = tb('hmht', { k: 'name', label: 'Teacher', val: (r) => r.name, fmt: (r) => esc(r.name) }, M.by.teacher,
      [{ k: 'school', label: 'School', val: (r) => r.school, fmt: (r) => `${esc(r.school)} <span class="dim">${esc(r.emis)}</span>` }, { k: 'lv', label: 'Level', val: (r) => r.lv, fmt: (r) => esc(lvName(r.lv)) },
        { k: 'last', label: 'Last observed', num: true, val: (r) => r.last, fmt: (r) => nice(r.last) }], ['teachers']);
    return card('c-hmh', title, about, kpis)
      + `<div class="cards2">${card('c-hmh-fm', 'Which form', 'Each form’s average is on its own scale — compare within a form, not across.', table('hmhf', fcols, frows, { sort: { k: 'name', dir: 1 }, noLegend: true }))}${card('c-hmh-w', 'By week', 'Observations each week, by form.', weeks || '<p class="note">Too few weeks yet.</p>')}</div>`
      + forms
      + card('c-hmh-s', 'By sector', '', secT)
      + card('c-hmh-sc', 'By school', 'Includes schools with no primary teachers.', schT)
      + `<div class="cards2">${card('c-hmh-g2', 'By grade', 'Grade as recorded on the middle & high forms (FICO 6–12, FDE); other forms do not record it.', grT)}${card('c-hmh-j', 'By subject', 'Subject as recorded on the form.', sjT)}</div>`
      + card('c-hmh-lv', 'By teacher’s level', 'From the level on the teacher’s account. “Primary (on a grade 6–12 form)” = the account says primary only — usually a level tag to fix.', lvT)
      + card('c-hmh-o', 'By observer', 'Coaches and principals. Contains names — internal use only. Counts are activity, not quality.', obT)
      + card('c-hmh-t', 'Teachers observed', 'Contains teacher names — internal use only.', teT);
  }

  // ---------- /observe2 pilot (fico17) ----------
  const SEEN = { recall: 'Repeated or copied it', new: 'Solved a new problem', why: 'Explained why', apply: 'Applied it', ownq: 'Asked their own question' };
  const LVL = [['1', 'Level 1', 'var(--t1)'], ['2', 'Level 2', 'var(--t2)'], ['3', 'Level 3', 'var(--t3)'], ['4', 'Level 4', 'var(--t4)'], ['n', 'Not applicable', '#CFCFCF'], ['i', 'Couldn’t tell', '#9AA0A6']];
  const o2Name = (id) => (id === 'plan' ? 'The lesson plan' : (Calc.O2.find((x) => x[0] === id) || [id, id])[1]);
  function viewObserve2() {
    const O = Calc.observe2Stats(S.P, sel());
    const about = "<code>/observe2</code> is the impact team's experiment, running beside the main HITL flow (<code>/observe</code>) since 9 Oct 2026. The coach scores <b>17 indicators</b> themselves on the impact team's workbook, each at level 1–4 (or not applicable / couldn't tell), and Rumi only proposes evidence. The coach then picks one thing for the teacher to <b>work on first</b>. Its indicators share letters with FICO but measure different things, so nothing here is added to HITL or FICO figures.";
    if (!O) return card('c-o2', `/observe2 pilot · ${esc(scopeName())}`, 'Not available yet: the dashboard may still be refreshing after an update. This appears by itself when it finishes.', '');
    if (!O.n) return card('c-o2', `/observe2 pilot · ${esc(scopeName())} · ${periodText()}`, `${about}<br><br>No /observe2 observations in this period.`, '');
    const avg = (x) => (x.k ? x.sum / x.k : null);
    const scored = O.ind.filter((x) => x.k >= 10).map((x) => ({ ...x, a: avg(x) })).sort((a, b) => a.a - b.a);
    const low = scored.slice(0, 3), high = scored.slice(-3).reverse();
    const naAll = O.ind.reduce((s, x) => s + x.c.n + x.c.i, 0);
    const p0 = O.prio[0];
    const recall = (O.seen.find((x) => x[0] === 'recall') || [0, 0])[1];
    const facts = `<ul class="facts">
      <li><b>${N(O.n)} /observe2 observations</b> of ${N(O.teachers)} teachers in ${N(O.schools)} schools by ${N(O.coachCount)} coaches; ${P1(ratio(O.C, O.n))} are debriefed.</li>
      ${low.length ? `<li><b>Weakest areas</b> (lowest average level): ${low.map((x) => `${esc(x.name)} (${x.a.toFixed(1)})`).join(', ')}.</li>` : ''}
      ${high.length ? `<li><b>Strongest areas</b>: ${high.map((x) => `${esc(x.name)} (${x.a.toFixed(1)})`).join(', ')}.</li>` : ''}
      ${p0 ? `<li>Coaches most often ask teachers to <b>work on ${esc(o2Name(p0[0]).toLowerCase())}</b> first (${P1(ratio(p0[1], O.n))} of observations)${O.prio[1] ? `, then ${esc(o2Name(O.prio[1][0]).toLowerCase())} (${P1(ratio(O.prio[1][1], O.n))})` : ''}.</li>` : ''}
      ${O.withSeen ? `<li>Where the coach noted the children's thinking (${N(O.withSeen)} observations), children mostly <b>repeated or copied</b> (${P1(ratio(recall, O.withSeen))}); explaining why, applying it or asking their own questions were seen far less.</li>` : ''}
      <li>${P1(ratio(naAll, O.n * 17))} of indicator ratings were "not applicable" or "couldn't tell".</li>
      ${O.overallChange && O.overallChange.k >= 3 ? `<li><b>${N(O.repeat)} teachers</b> have had more than one /observe2 observation; their overall score moved ${O.overallChange.d >= 0 ? 'up' : 'down'} ${Math.abs(O.overallChange.d).toFixed(1)} points from first to latest observation on average${O.overallChange.k < 20 ? ' (few repeat observations so far)' : ''}.</li>` : `<li>${O.repeat ? `Only ${N(O.repeat)} teacher${O.repeat === 1 ? ' has' : 's have'} had a second /observe2 observation so far, too few to measure change.` : 'No teacher has had a second /observe2 observation yet, so there is no change to measure.'}</li>`}
    </ul>`;

    const kpis = `<div class="kpis">${kpi('/observe2 observations', N(O.n), 'conducted and scored')}${kpi('Teachers observed', N(O.teachers), `different teachers · ${N(O.schools)} schools`)}${kpi('Coaches using it', N(O.coachCount))}
      ${kpi('Debriefed', P1(ratio(O.C, O.n)), `${N(O.C)} of ${N(O.n)}`)}${kpi('Average overall score', O.pct === null ? '—' : P1(O.pct), 'on the fico17 scale')}${kpi('Observed more than once', N(O.repeat), 'teachers')}</div>`;

    const trend = O.weeks.length ? chart(O.weeks.map((w) => ({ label: `w/c ${nice(w.from)}`, values: [w.n, w.teachers] })), [{ name: '/observe2 observations', color: NAVY }, { name: 'Teachers observed', color: GREY }]) : '';

    const groups = ['C', 'D', 'F'].map((g) => {
      const rows = O.ind.filter((x) => x.group === g).map((x) => {
        const tot = Object.values(x.c).reduce((s, v) => s + v, 0) || 1;
        const a = avg(x);
        const ch = O.change[Calc.O2.findIndex((y) => y[0] === x.id)];
        return `<div class="o2r"><div class="o2n"><b>${x.id}</b> ${esc(x.name)}</div>
          <div class="mbar">${LVL.map(([k, l, c]) => (x.c[k] ? `<span style="width:${(100 * x.c[k]) / tot}%;background:${c}" title="${l}: ${N(x.c[k])} (${P1(ratio(x.c[k], tot))})"></span>` : '')).join('')}</div>
          <div class="o2v">${a === null ? '—' : `<span class="sc ${band((100 * a) / 4)}">${a.toFixed(1)} / 4</span>`}${ch ? `<span class="${ch.d >= 0 ? 'up' : 'down'}" title="Average change from first to latest observation, ${N(ch.k)} teachers">${ch.d >= 0 ? '▲' : '▼'}${Math.abs(ch.d).toFixed(1)}</span>` : ''}</div></div>`;
      }).join('');
      return `<div class="o2g"><span class="lbl">${g} · ${esc(Calc.O2_GROUP[g])}</span>${rows}</div>`;
    }).join('');
    const lvlLegend = `<div class="legend">${LVL.map(([, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;

    const maxP = Math.max(1, ...O.prio.map((x) => x[1]));
    const prio = `<div class="ladder">${O.prio.map(([id, k]) => `<div class="lrow"><div class="ll"><span>${esc(o2Name(id))}</span><span>${id === 'plan' ? '' : `${id} · `}also picked ${N((O.also.find((x) => x[0] === id) || [0, 0])[1])} times</span></div>
      <div class="lbar"><div style="width:${(100 * k) / maxP}%;background:${NAVY}"></div></div><span class="lpct">${N(k)}</span></div>`).join('')}</div>`;
    const seen = O.withSeen ? `<div class="ladder">${O.seen.map(([k, v]) => `<div class="lrow"><div class="ll"><span>${esc(SEEN[k] || k)}</span><span>${P1(ratio(v, O.withSeen))} of observations</span></div>
      <div class="lbar"><div style="width:${(100 * v) / O.withSeen}%;background:${C1}"></div></div><span class="lpct">${N(v)}</span></div>`).join('')}</div>` : '<p class="note">Not recorded yet.</p>';

    const ccols = [
      { k: 'name', label: 'Coach', val: (r) => coachLabel(r.key), fmt: (r) => esc(coachLabel(r.key)) },
      { k: 'sector', label: 'Main sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) },
      { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'deb', label: 'Debriefed', num: true, val: (r) => r.C / r.n, fmt: (r) => cov(ratio(r.C, r.n)) },
      { k: 'pct', label: 'Average overall score', num: true, val: (r) => r.pct, fmt: (r) => sc(r.pct) },
      { k: 'na', label: 'Not applicable / couldn’t tell', num: true, title: 'Share of indicator ratings left out', val: (r) => r.na, fmt: (r) => P1(r.na) },
      { k: 'prio', label: 'Most chosen focus', val: (r) => r.prio, fmt: (r) => esc(r.prio ? o2Name(r.prio) : '—') },
    ];
    const scols = [
      { k: 'name', label: 'Sector', val: (r) => r.key, fmt: (r) => esc(r.key) },
      { k: 'n', label: 'Observations', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'coaches', label: 'Coaches', num: true, val: (r) => r.coaches, fmt: (r) => N(r.coaches) },
      { k: 'pct', label: 'Average overall score', num: true, val: (r) => r.pct, fmt: (r) => sc(r.pct) },
    ];
    return card('c-o2', `/observe2 pilot · ${esc(scopeName())} · ${periodText()}`, about, kpis)
      + card('c-o2l', 'What we are learning', 'Read from the observations so far. The pilot is young, so treat these as early signals.', facts)
      + `<div class="cards2">${card('c-o2t', 'Progress by week', 'Observations and teachers observed each week since the pilot began.', trend)}${card('c-o2s', 'By sector', '', table('o2s', scols, O.sectors, { sort: { k: 'n', dir: -1 }, noLegend: true }))}</div>`
      + card('c-o2i', 'The 17 indicators', `How coaches rated each indicator across ${N(O.n)} observations. Bars show the share at each level; the number is the average level (out of 4, leaving out "not applicable" and "couldn't tell"). Arrows show the average change from a teacher’s first to latest observation, where they had more than one.`, `${lvlLegend}<div class="o2">${groups}</div>`)
      + `<div class="cards2">${card('c-o2p', 'What to work on first', 'The one thing the coach asked the teacher to work on first, by how often it was chosen.', prio)}${card('c-o2c', "Children's thinking the coach saw", `Share of the ${N(O.withSeen)} observations where the coach noted it. One can show more than one.`, seen)}</div>`
      + card('c-o2co', 'By coach', 'Contains coach names — internal use only. Observation counts are activity, not quality; scores also reflect which teachers each coach observes.', table('o2co', ccols, O.coaches, { sort: { k: 'n', dir: -1 } }))
      + pilotStudy();
  }

  // The pilot read against its study design (7 Oct 2026): progress, then the four questions it asks.
  function pilotStudy() {
    const Q = Calc.pilotStats(S.P, sel());
    const head = `<div class="sec-h"><h2>Pilot study: does a FICO score mean the same whoever produces it?</h2><p class="note">Read against the field team's study design of 7 Oct 2026: 6 regions, 2 coaches each (12), 2 schools per region, about 96 teachers, every teacher observed by both coaches a week apart, and 3 joint lessons per school in week 1 where both coaches watch the same lesson. Built from the pilot's field forms, which record the coach's provisional ratings (sealed before the DC check), the DC's own ratings (never shown to the coach), the coach's marks on the DC's evidence, and the final ratings. <b>Provisional</b>: these forms are not yet covered by the data rules. This tests the tool, not coaches or teachers.</p></div>`;
    if (!Q) return head + card('c-ps0', 'Pilot study', 'Not available yet: the dashboard may still be refreshing after an update.', '');
    if (!Q.forms) return head + card('c-ps0', 'Pilot study', `No pilot field forms in ${periodText()}.`, '');
    const pctOr = (v) => (v === null ? '<span class="dim">—</span>' : P1(100 * v));   // v is a 0-1 share
    const agreeCell = (a) => (a.n ? `${sc(100 * a.exact)} <span class="dim">n=${N(a.n)}</span>` : '<span class="dim">—</span>');

    const progress = card('c-ps1', 'Progress against the design', `Field forms ${periodText()}. Targets are the design's; "both coaches" = a teacher with final ratings from two different coaches on different days; "joint lessons" = two coaches' final ratings for the same teacher on the same day.`,
      `<div class="kpis">${kpi('Coaches', `${N(Q.coaches)} <span class="dim">/ 12</span>`)}${kpi('Regions', `${N(Q.sectors)} <span class="dim">/ 6</span>`)}${kpi('Teachers', `${N(Q.teachers)} <span class="dim">/ ~96</span>`)}
        ${kpi('Visits with final ratings', N(Q.done), `${N(Q.sealedOnly)} sealed, waiting for the DC check · ${N(Q.open)} still open`)}
        ${kpi('Teachers seen by both coaches', `${N(Q.cross)} <span class="dim">/ ~96</span>`)}${kpi('Joint lessons', `${N(Q.joint)} <span class="dim">/ 36</span>`)}</div>`
      + table('ps1', [
        { k: 'name', label: 'Region', val: (r) => r.key, fmt: (r) => esc(r.key === '(no sector)' ? 'No school recorded (practice or test forms?)' : r.key) },
        { k: 'coaches', label: 'Coaches', num: true, val: (r) => r.coaches, fmt: (r) => `${N(r.coaches)} <span class="dim">/ 2</span>` },
        { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => `${N(r.teachers)} <span class="dim">/ ~16</span>` },
        { k: 'forms', label: 'Field forms', num: true, val: (r) => r.forms, fmt: (r) => N(r.forms) },
        { k: 'done', label: 'With final ratings', num: true, val: (r) => r.done, fmt: (r) => N(r.done) },
        { k: 'both', label: 'Seen by both coaches', num: true, val: (r) => r.both, fmt: (r) => N(r.both) },
        { k: 'joint', label: 'Joint lessons', num: true, val: (r) => r.joint, fmt: (r) => `${N(r.joint)} <span class="dim">/ 6</span>` },
      ], Q.bySector, { sort: { k: 'forms', dir: -1 }, noLegend: true }));

    const dcInd = Q.ind.filter((x) => x.dcRates), roomInd = Q.ind.filter((x) => !x.dcRates);
    const q1 = card('c-ps2', '1 · Which indicators can the DC score well?',
      `The DC rates only what it can hear. Its rating (never shown to the coach) is compared with the coach's <b>final</b> rating. "Same level" = exact match; "within one" = at most one level apart; a positive lean means the DC rates higher than the coach. The coach's final rating comes after seeing the DC's evidence, so this may flatter the DC a little. The cleaner test, against the coach's rating before the check, is not possible yet: the form keeps the coach's provisional answers and priority but not provisional levels.`,
      table('ps2', [
        { k: 'name', label: 'Indicator', val: (r) => r.id, fmt: (r) => `<b>${r.id}</b> ${esc(r.name)}` },
        { k: 'ex', label: 'Same level as the coach', num: true, val: (r) => r.dcVsFinal.exact, fmt: (r) => agreeCell(r.dcVsFinal) },
        { k: 'w1', label: 'Within one level', num: true, val: (r) => r.dcVsFinal.within1, fmt: (r) => pctOr(r.dcVsFinal.within1) },
        { k: 'lean', label: 'DC lean', num: true, title: 'Average DC level minus coach level', val: (r) => r.dcVsFinal.diff, fmt: (r) => (r.dcVsFinal.diff === null ? '—' : `${r.dcVsFinal.diff >= 0 ? '+' : ''}${r.dcVsFinal.diff.toFixed(2)}`) },
      ], dcInd, { sort: { k: 'ex', dir: -1 }, noLegend: true })
      + `<p class="note"><b>Needs a coach in the room</b> — the DC does not rate these from the recording: ${roomInd.map((x) => `${x.id} ${esc(x.name)}`).join(' · ')}.</p>`);

    const evAll = Q.ev.reduce((s, e) => s + e.yes + e.no, 0), evNo = Q.ev.reduce((s, e) => s + e.no, 0);
    const KIND = { ask: 'Questions asked', explain: 'Children explaining', wrong: 'Wrong answers handled', work: 'Children working' };
    const q2 = card('c-ps3', '2 · Does the DC evidence check help, and is its evidence right?',
      `After sealing, the coach sees the evidence the DC found (never its ratings) and marks each item. "Rejected" = the coach said the item was wrong. Whether accepted items were truly right is checked later by the expert panels from the recordings, which are not in this data yet.`,
      `<div class="kpis">${kpi('Evidence items per visit', Q.done ? (evAll / Q.done).toFixed(1) : '—', `${N(evAll)} items on ${N(Q.done)} visits`)}${kpi('Rejected by coaches', P1(ratio(evNo, evAll)), `${N(evNo)} items`)}
        ${kpi('Visits where the DC filled a gap', P1(ratio(Q.holes, Q.done)), 'evidence the coach had not recorded')}
        ${kpi('Priority changed after the check', P1(ratio(Q.prio.changed, Q.prio.n)), `${N(Q.prio.changed)} of ${N(Q.prio.n)} · sealed → final`)}</div>
      <span class="lbl">Coaches' marks by kind of evidence</span>${table('ps3a', [
        { k: 'name', label: 'Evidence', val: (r) => r.kind, fmt: (r) => esc(KIND[r.kind]) },
        { k: 'n', label: 'Items', num: true, val: (r) => r.yes + r.no, fmt: (r) => N(r.yes + r.no) },
        { k: 'no', label: 'Rejected', num: true, val: (r) => r.no / ((r.yes + r.no) || 1), fmt: (r) => P1(ratio(r.no, r.yes + r.no)) },
      ], Q.ev, { noLegend: true })}
      <p class="note">How much ratings move because of the check cannot be measured yet: the form does not keep the coach's provisional levels, only the provisional answers and priority.</p>`);

    const pj = Q.prioJoint, pc = Q.prioCross;
    const q3 = card('c-ps4', '3 · Does a teacher get the same priority whoever observes them?',
      `<b>Joint lessons</b>: two coaches in the same lesson, rating alone. Any disagreement there is between coaches, not lessons. <b>Both coaches</b>: the same teacher seen by each coach in different weeks, so lessons differ too. The gap between the two columns is roughly how much comes from the lesson rather than the coach.`,
      `<div class="kpis">${kpi('Same priority — joint lessons', pj.n ? P1(ratio(pj.same, pj.n)) : '—', `${N(pj.n)} lessons`)}${kpi('Same priority — different weeks', pc.n ? P1(ratio(pc.same, pc.n)) : '—', `${N(pc.n)} teachers`)}</div>`
      + table('ps4', [
        { k: 'name', label: 'Indicator', val: (r) => r.id, fmt: (r) => `<b>${r.id}</b> ${esc(r.name)}` },
        { k: 'j', label: 'Same level — joint lessons', num: true, val: (r) => r.joint.exact, fmt: (r) => agreeCell(r.joint) },
        { k: 'c', label: 'Same level — different weeks', num: true, val: (r) => r.cross.exact, fmt: (r) => agreeCell(r.cross) },
      ], Q.ind, { noLegend: true }));

    const rp = Q.ind.filter((x) => x.repeat.n);
    const avgRep = rp.length ? rp.reduce((s, x) => s + x.repeat.exact, 0) / rp.length : null;
    const q4 = card('c-ps5', '4 · How many observations does a fair picture take?',
      `First and latest final ratings for teachers observed more than once (${N(Q.repeat)} teachers), whoever observed. The less a teacher's level repeats from one visit to the next, the more visits a fair picture needs. The full answer needs the week-3 remote scoring and re-scoring, which are not in this data yet.`,
      `<div class="kpis">${kpi('Same level on both visits', pctOr(avgRep), 'average across indicators')}</div>`
      + table('ps5', [
        { k: 'name', label: 'Indicator', val: (r) => r.id, fmt: (r) => `<b>${r.id}</b> ${esc(r.name)}` },
        { k: 'ex', label: 'Same level on both visits', num: true, val: (r) => r.repeat.exact, fmt: (r) => agreeCell(r.repeat) },
        { k: 'w1', label: 'Within one level', num: true, val: (r) => r.repeat.within1, fmt: (r) => pctOr(r.repeat.within1) },
      ], Q.ind, { sort: { k: 'ex', dir: 1 }, noLegend: true }));

    const fidAll = Q.fid.reduce((s, v) => s + v, 0);
    const flow = card('c-ps6', 'How the visit steps are going',
      'Timings are medians. Lesson-plan steps are the DC\'s verdicts on each planned step, as reviewed by the coach.',
      `<div class="kpis">${kpi('Open → sealed', Q.minSeal === null ? '—' : `${N(Q.minSeal)} min`, 'lesson and provisional ratings')}${kpi('Sealed → final', Q.minCheck === null ? '—' : `${N(Q.minCheck)} min`, 'DC evidence check')}
        ${kpi('Linked to a recording', P1(ratio(Q.linked, Q.forms)), `${N(Q.linked)} of ${N(Q.forms)} forms`)}</div>
      ${fidAll ? `<span class="lbl">Lesson-plan steps</span>${splitBar([['Done', Q.fid[0], 'var(--t4)'], ['Partly', Q.fid[1], 'var(--t2)'], ['Not done', Q.fid[2], 'var(--t1)'], ['Done differently', Q.fid[3], '#8FB8DE'], ['Could not judge', Q.fid[4], '#BBB']].filter((x) => x[1]), fidAll)}` : ''}
      <p class="note">Not in this data yet: remote scoring by coaches from other regions, re-scoring from recordings, the expert panels and the coordinator's list of core teachers.</p>`);

    return head + progress + q1 + q2 + q3 + q4 + flow;
  }

  // ---------- learning assessment (EGRA / EGMA child test) ----------
  // The server keeps the per-test records and sends masked aggregates only; groups under three children show "fewer than 3".
  function viewEgra() {
    const o = sel();
    const q = new URLSearchParams({ from: String(o.from), to: String(o.to), sector: o.sector || '', school: o.school === undefined || o.school === null ? '' : String(o.school) }).toString();
    setTimeout(() => loadEgra(q), 0);
    return card('c-eg0', `Learning assessment · ${esc(scopeName())} · ${periodText()}`,
      'Coaches visit a school, the app draws children at random from a class, and each child takes a short reading and maths test on the coach\'s phone: <b>Urdu reading (EGRA), English reading (EGRA) and maths (EGMA)</b>. Running in the portal since 22 Oct 2026 as a small pilot. Counts and shares only — no child is ever listed, and any group of fewer than 3 children shows "fewer than 3" with no figures. <b>The benchmarks are the results page\'s proposed ones, not ratified, and every score is the AI\'s or the phone\'s — no coach has checked a mark yet.</b>',
      `<div id="egra-root" data-q="${esc(q)}"><p class="note">Loading…</p></div>`);
  }

  async function loadEgra(q) {
    const box = $('#egra-root');
    if (!box || box.dataset.q !== q) return;
    let E;
    try { E = await (await fetch(`/api/egra?${q}`)).json(); } catch (e) { E = null; }
    if (!box.isConnected || box.dataset.q !== q) return;
    if (!E || !E.ready) { box.innerHTML = '<p class="note">Not available yet: the dashboard may still be refreshing after an update. Try again shortly.</p>'; return; }
    const A = E.all;
    const leftOut = E.excluded ? ` ${N(E.excluded)} test${E.excluded === 1 ? ' was' : 's were'} run from test accounts or at the practice school in this period and ${E.excluded === 1 ? 'is' : 'are'} left out.` : '';
    if (!A.children) { box.innerHTML = `<p class="note">0 children counted in ${periodText()}.${leftOut || ' Testing started on 22 Oct 2026.'}</p>`; return; }
    if (A.masked) { box.innerHTML = `<p class="note">Fewer than 3 children were tested in this selection, so no figures are shown. Widen the period, sector or school.${leftOut}</p>`; return; }
    const pc = (a, b) => (b ? P1(ratio(a, b)) : '—');
    const BAND = [['Non-reader (0)', 'var(--t1)'], ['Beginning (under 20)', 'var(--t2)'], ['Developing (20–39)', 'var(--t3)'], ['Fluent (40+)', 'var(--t4)']];
    const reading = (L, name) => `<div><span class="lbl">${name}</span>
      ${L.scored ? splitBar(BAND.map(([l, c], i) => [l, L.bands[i], c]).filter((x) => x[1]), L.scored) : '<p class="note">No passage scored yet.</p>'}
      <div class="kpis">${kpi('Median words a minute', L.median === null ? '—' : L.median.toFixed(0), `${N(L.scored)} passages scored`)}${kpi('Read with understanding', pc(L.compMet, L.compScored), `80%+ of questions right · ${N(L.compScored)} scored${L.compPeriod === 'r28-only' ? ' · tap test from 19 Nov only (the earlier spoken test is not comparable)' : L.compPeriod === 'r28' ? ' · tap test (from 19 Nov)' : ''}`)}${kpi('Could not read a word', pc(L.bands[0], L.scored), 'of passages scored')}</div></div>`;
    const sample = Object.entries(E.sample || {}).sort((a, b) => b[0].localeCompare(a[0]))[0];
    const sm = sample ? sample[1] : null, drawn = sm ? Object.values(sm).reduce((s, v) => s + v, 0) : 0;
    const head = `<div class="kpis">${kpi('Children tested', N(A.children), `${N(A.completed)} finished every part`)}${kpi('Schools', N(E.schools))}
      ${sm ? kpi(`Sample for ${esc(sample[0])}`, N(drawn), `drawn at random · ${N(sm.tested || 0)} tested · ${N(sm.absent || 0)} absent · ${N(sm.refused || 0)} refused`) : ''}
      ${kpi('Another voice heard', N(A.voice), 'tests where someone else spoke during a reading; that score may include help')}</div>
      ${leftOut ? `<p class="note">${leftOut.trim()}</p>` : ''}`;

    const days = E.days.length ? chart(E.days.map((x) => ({ label: nice(x.d), values: [typeof x.children === 'number' ? x.children : null] })), [{ name: 'Children tested', color: NAVY }])
      + (E.days.some((x) => typeof x.children !== 'number') ? '<p class="note">Days with fewer than 3 children are left blank.</p>' : '') : '';

    const taskRows = A.tasks.filter((t) => t.scored);
    const tcols = [
      { k: 'area', label: 'Subject', val: (r) => r.area, fmt: (r) => esc(r.area) },
      { k: 'name', label: 'Skill', val: (r) => r.label, fmt: (r) => esc(r.label) },
      { k: 'v', label: 'Result', num: true, val: (r) => (r.rate ? r.median : r.pct), fmt: (r) => (r.rate ? `${r.median === null ? '—' : r.median.toFixed(0)} <span class="dim">median a minute</span>` : sc(r.pct)) },
      { k: 'n', label: 'Children scored', num: true, val: (r) => r.scored, fmt: (r) => N(r.scored) },
    ];
    const gcols = (what) => [
      { k: 'name', label: what, val: (r) => r.key, fmt: (r) => esc(r.key) },
      { k: 'children', label: 'Children', num: true, val: (r) => (r.masked ? -1 : r.children), fmt: (r) => (r.masked ? '<span class="dim">fewer than 3</span>' : N(r.children)) },
      { k: 'urf', label: 'Urdu: fluent', num: true, title: '40+ correct words a minute', val: (r) => (r.masked || !r.ur.scored ? null : r.ur.bands[3] / r.ur.scored), fmt: (r) => (r.masked ? '' : pc(r.ur.bands[3], r.ur.scored)) },
      { k: 'urc', label: 'Urdu: reads with understanding', num: true, val: (r) => (r.masked || !r.ur.compScored ? null : r.ur.compMet / r.ur.compScored), fmt: (r) => (r.masked ? '' : pc(r.ur.compMet, r.ur.compScored)) },
      { k: 'enf', label: 'English: fluent', num: true, val: (r) => (r.masked || !r.en.scored ? null : r.en.bands[3] / r.en.scored), fmt: (r) => (r.masked ? '' : pc(r.en.bands[3], r.en.scored)) },
      { k: 'enc', label: 'English: reads with understanding', num: true, val: (r) => (r.masked || !r.en.compScored ? null : r.en.compMet / r.en.compScored), fmt: (r) => (r.masked ? '' : pc(r.en.compMet, r.en.compScored)) },
      { k: 'ma', label: 'Maths: met every benchmark', num: true, val: (r) => (r.masked || !r.maths.scored ? null : r.maths.met / r.maths.scored), fmt: (r) => (r.masked ? '' : pc(r.maths.met, r.maths.scored)) },
    ];
    box.innerHTML = head
      + `<section class="card" id="c-eg1"><div class="card-h"><h2>Reading</h2><button class="dl" data-dl="c-eg1">Download image</button></div>
        <p class="note">Passage reading is judged by correct words a minute: non-reader 0, beginning under 20, developing 20 to under 40, fluent 40 or more. "Read with understanding" = at least 80% of the questions about the passage right. A recording still waiting for the AI scorer is left out, never counted as 0.</p>
        <div class="grid">${reading(A.ur, 'Urdu')}${reading(A.en, 'English')}</div></section>`
      + `<section class="card" id="c-eg2"><div class="card-h"><h2>Maths</h2></div>
        <div class="kpis">${kpi('Met the benchmark on every maths task', pc(A.maths.met, A.maths.scored), `75% right on each task scored · ${N(A.maths.scored)} children`)}${kpi('Number fluency', A.maths.fluencyMedian === null ? '—' : `${A.maths.fluencyMedian.toFixed(0)} a minute`, `median · ${N(A.maths.fluencyScored)} children`)}</div></section>`
      + `<section class="card" id="c-eg3"><div class="card-h"><h2>Skills</h2></div><p class="note">Average share of answers right on each part of the test (words a minute for the timed parts). Sort by any column.</p>
        ${legend().replace('<span><i class="zero"></i>None in this period</span>', '')}${table('eg3', tcols, taskRows, { noLegend: true })}</section>`
      + `<section class="card" id="c-eg4"><div class="card-h"><h2>By grade</h2></div>${table('eg4', gcols('Grade'), E.grades, { noLegend: true })}</section>
        <section class="card" id="c-eg5"><div class="card-h"><h2>By sector</h2></div>${table('eg5', gcols('Sector'), E.sectors, { noLegend: true })}</section>`
      + `<section class="card" id="c-eg6"><div class="card-h"><h2>Children tested each day</h2></div>${days}</section>`
      + learningVsTeaching(E);
    drawCharts(box);
  }

  // ---------- leading the way / where support is most needed ----------
  // Two measures, never blended: using the tools (activity) and classroom practice (FICO, DC or HITL kept apart).
  const SPOT_N = { school: 10, teacher: 15 };
  const SPOT_MIN = { school: 3, schoolObs: 5, teacherObs: 2 };
  function viewSpotlight(R) {
    const lens = S.slens || 'tools';
    const share = (a, b) => (b ? (100 * a) / b : 0);
    // DC from 26 Nov is FICO v6: the view uses the form with more scored lessons in it, the same for every row
    const v6 = lens === 'dc' && Calc.dcForm(R.all.ficoD) === 'v6', [pk1, pk2] = v6 ? ['v6t', 'v6c'] : ['hlp', 'se'];
    const practice = (f, min) => (f[pk1][2] >= min && f[pk2][2] >= min ? (fpct(f[pk1]) + fpct(f[pk2])) / 2 : null);
    const LENS = {
      tools: { label: 'Using the tools', short: 'using the tools', note: `<b>Schools</b>: the average of four shares of primary teachers — used a grade 1–5 lesson plan, recorded a DC lesson, had children take a lesson quiz, generated an exam paper (schools with at least ${SPOT_MIN.school} primary teachers). <b>Teachers</b>: how many of those four tools they used, then how much (plans + DC lessons + quiz sittings + exams).` },
      dc: { label: 'Classroom practice (Digital Coach)', short: 'classroom practice (Digital Coach)', note: `${v6 ? 'Average of the FICO v6 <b>The teacher</b> and <b>The children</b> scores from Digital Coach lessons (Digital Coach moved to FICO v6 on 26 Nov 2026; earlier lessons in this period are on the old form and left out).' : 'Average of the Teaching practices and Student engagement FICO scores from Digital Coach lessons.'} Schools need at least ${SPOT_MIN.schoolObs} scored lessons, teachers at least ${SPOT_MIN.teacherObs}.` },
      hitl: { label: 'Classroom practice (HITL)', short: 'classroom practice (HITL)', note: `Average of the Teaching practices and Student engagement FICO scores from coaches' HITL observations. Schools need at least ${SPOT_MIN.schoolObs} scored observations, teachers at least ${SPOT_MIN.teacherObs}. Never mixed with Digital Coach scores.` },
    };
    const schools = [...R.schools.values()].map((g) => {
      const Sx = S.data.schools[g.s];
      const parts = [share(g.g15, g.teachers), share(g.dcT, g.teachers), share(g.quizLT, g.teachers), share(g.exT, g.teachers)];
      const score = lens === 'tools' ? (g.teachers >= SPOT_MIN.school ? parts.reduce((a, b) => a + b, 0) / 4 : null)
        : practice(lens === 'dc' ? g.ficoD : g.ficoH, SPOT_MIN.schoolObs);
      return { key: g.s, name: Sx.name, sector: Sx.sector, teachers: g.teachers, score, parts, n: lens === 'dc' ? g.ficoD[pk1][2] : lens === 'hitl' ? g.ficoH.hlp[2] : g.teachers };
    }).filter((x) => x.score !== null);
    const teachers = R.teachers.map((t) => {
      const tools = (t.g15 ? 1 : 0) + (t.dc ? 1 : 0) + (t.sitL ? 1 : 0) + (t.exOk ? 1 : 0);
      const volume = t.plans + t.dc + t.sitL + t.exOk;
      const score = lens === 'tools' ? tools + Math.min(volume, 9999) / 10000 : practice(lens === 'dc' ? t.ficoD : t.ficoH, SPOT_MIN.teacherObs);
      return { key: t.i, name: t.name, school: S.data.schools[t.s].name, sector: S.data.schools[t.s].sector, tools, volume, score, t,
        n: lens === 'dc' ? t.ficoD[pk1][2] : lens === 'hitl' ? t.ficoH.hlp[2] : volume };
    }).filter((x) => x.score !== null);
    const top = (arr, k) => arr.slice().sort((a, b) => b.score - a.score || b.n - a.n).slice(0, k);
    const low = (arr, k) => arr.slice().sort((a, b) => a.score - b.score || b.n - a.n).slice(0, k);

    const scoreCell = (r) => (lens === 'tools' ? sc(r.score) : sc(r.score));
    const schoolCols = [
      { k: 'rank', label: '#', num: true, val: (r) => r.rank, fmt: (r) => N(r.rank) },
      { k: 'name', label: 'School', val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'sector', label: 'Sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) },
      { k: 'teachers', label: 'Primary teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'score', label: lens === 'tools' ? 'Tool use score' : 'Practice score', num: true, val: (r) => r.score, fmt: scoreCell },
      ...(lens === 'tools' ? [['Lesson plans', 0], ['DC', 1], ['Quizzes', 2], ['Exams', 3]].map(([l, i]) => ({ k: `p${i}`, label: l, num: true, title: '% of primary teachers', val: (r) => r.parts[i], fmt: (r) => P1(r.parts[i]) }))
        : [{ k: 'n', label: lens === 'dc' ? 'DC lessons scored' : 'HITL observations scored', num: true, val: (r) => r.n, fmt: (r) => N(r.n) }]),
    ];
    const teacherCols = [
      { k: 'rank', label: '#', num: true, val: (r) => r.rank, fmt: (r) => N(r.rank) },
      { k: 'name', label: 'Teacher', val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'school', label: 'School', val: (r) => r.school, fmt: (r) => esc(r.school) },
      { k: 'sector', label: 'Sector', val: (r) => r.sector, fmt: (r) => esc(r.sector) },
      ...(lens === 'tools' ? [
        { k: 'tools', label: 'Tools used (of 4)', num: true, val: (r) => r.tools, fmt: (r) => `${N(r.tools)} / 4` },
        { k: 'plans', label: 'Plans', num: true, val: (r) => r.t.plans, fmt: (r) => N(r.t.plans) },
        { k: 'dc', label: 'DC lessons', num: true, val: (r) => r.t.dc, fmt: (r) => N(r.t.dc) },
        { k: 'quiz', label: 'Quiz sittings', num: true, val: (r) => r.t.sitL, fmt: (r) => N(r.t.sitL) },
        { k: 'ex', label: 'Exams', num: true, val: (r) => r.t.exOk, fmt: (r) => N(r.t.exOk) },
      ] : [
        { k: 'score', label: 'Practice score', num: true, val: (r) => r.score, fmt: scoreCell },
        { k: 'n', label: lens === 'dc' ? 'DC lessons scored' : 'HITL observations scored', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
      ]),
    ];
    const ranked = (arr) => arr.map((x, i) => Object.assign(x, { rank: i + 1 }));
    const tbl = (id, cols, rows, level) => table(id, cols, ranked(rows), { noLegend: true, onRow: level === 'school' ? (k) => modalOpen({ kind: 'school', key: +k }) : (k) => openTeacher(+k), rowKey: (r) => r.key });
    const zero = lens === 'tools' ? teachers.filter((x) => x.tools === 0).length : 0;
    const seg = `<div class="seg" role="group" aria-label="Measure">${Object.entries(LENS).map(([k, v]) => `<button type="button" data-slens="${k}" aria-pressed="${lens === k}">${v.label}</button>`).join('')}</div>`;
    const caveat = 'Rankings show where to celebrate and where to send support first — they are not a judgement of any teacher or school. Click a row for the full picture. Contains names — internal use only.';
    return card('c-sp0', `Leading the way and where support is most needed · ${esc(scopeName())} · ${periodText()}`, `${LENS[lens].note} ${caveat}`,
      `<div class="row">${seg}</div><p class="note">${N(schools.length)} schools and ${N(teachers.length)} teachers have enough data to be ranked on this measure.</p>`)
      + `${card('c-sp1', 'Schools leading the way', `Top ${SPOT_N.school} on ${esc(LENS[lens].short)}.`, tbl('sp1', schoolCols, top(schools, SPOT_N.school), 'school'))}`
      + `${card('c-sp2', 'Schools where support is most needed', `The ${SPOT_N.school} lowest on ${esc(LENS[lens].short)}.`, tbl('sp2', schoolCols, low(schools, SPOT_N.school), 'school'))}`
      + card('c-sp3', 'Teachers leading the way', `Top ${SPOT_N.teacher} on ${esc(LENS[lens].short)}.`, tbl('sp3', teacherCols, top(teachers, SPOT_N.teacher), 'teacher'))
      + card('c-sp4', 'Teachers who would benefit most from support', lens === 'tools' && zero > SPOT_N.teacher
        ? `${N(zero)} teachers used none of the four tools in this period; ${SPOT_N.teacher} of them are shown, those in the largest schools first. Filter the Teachers tab to see them all.`
        : `The ${SPOT_N.teacher} lowest on ${esc(LENS[lens].short)}.`,
        tbl('sp4', teacherCols, lens === 'tools' && zero > SPOT_N.teacher
          ? teachers.filter((x) => x.tools === 0).sort((a, b) => (R.schools.get(b.t.s).teachers - R.schools.get(a.t.s).teachers) || a.school.localeCompare(b.school)).slice(0, SPOT_N.teacher)
          : low(teachers, SPOT_N.teacher), 'teacher'));
  }

  // ---------- school calendar ----------
  // Coaches record exams, sports weeks, holidays, events and closures; managers read engagement against them.
  const CAL_COLOR = { national: '#C2477A', assessment: '#5B6B85', sports: '#1F7A4C', winter: '#3E7CB1', summer: '#E0A43A', event: '#8E5BB5', closed: '#B4432E', other: '#8A8F98' };
  S.events = null; S.eventTypes = {};
  async function loadEvents() {
    try { const j = await (await fetch('/api/events', { cache: 'no-store' })).json(); S.events = j.items || []; S.eventTypes = j.types || {}; S.eventsWritable = !!j.writable; }
    catch (e) { S.events = S.events || []; }
  }
  const isoOf = (d) => Calc.dayToDate(S.data.window_start, d);
  const evLabel = (e) => ((e.type === 'other' || e.type === 'national') ? e.reason || S.eventTypes[e.type] || 'Other' : S.eventTypes[e.type] || e.type);
  const evHits = (e, si) => { const sc = S.data.schools[si]; return e.scope === 'all' || (e.scope === 'sector' && e.sector === sc.sector) || (e.scope === 'schools' && e.schools.includes(String(sc.emis))); };
  const evInScope = (e) => {
    if (S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all') return evHits(e, +S.school);
    if (S.sector) return e.scope === 'all' || (e.scope === 'sector' && e.sector === S.sector) || (e.scope === 'schools' && S.data.schools.some((sc) => sc.sector === S.sector && e.schools.includes(String(sc.emis))));
    return true;
  };
  const evWho = (e) => (e.optional ? 'Christians only — schools open' : e.scope === 'all' ? (e.official ? 'Public holiday, all schools' : 'All ICT schools') : e.scope === 'sector' ? `All ${e.sector} schools`
    : e.schools.length === 1 ? (S.data.schools.find((sc) => String(sc.emis) === e.schools[0]) || { name: `EMIS ${e.schools[0]}` }).name : `${N(e.schools.length)} schools`);
  const evSchools = (e) => S.data.schools.reduce((n, sc, si) => n + (evHits(e, si) ? 1 : 0), 0);
  const niceIso = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  const evDates = (e) => (e.from === e.to ? niceIso(e.from) : `${niceIso(e.from)} – ${niceIso(e.to)}`);
  // Grades an entry covers (owner 2026-12-02): null = not recorded (older entries), [1..5] = all of grade 1 to 5.
  const gradeText = (gs) => {
    if (!gs || !gs.length) return '';
    if (gs.length === 5) return 'Grades 1–5';
    if (gs.length === 1) return `Grade ${gs[0]}`;
    const run = gs.every((g, i) => !i || g === gs[i - 1] + 1);
    return run ? `Grades ${gs[0]}–${gs[gs.length - 1]}` : `Grades ${gs.slice(0, -1).join(', ')} and ${gs[gs.length - 1]}`;
  };
  const evGrades = (e) => gradeText(e.grades);

  function evRow(e) {
    return `<div class="ev" style="--c:${CAL_COLOR[e.type] || '#888'}"><div class="ev-h"><span class="ev-dot"></span><b>${esc(evLabel(e))}</b><span class="dim">${esc(evDates(e))}</span></div>
      <div class="ev-b">${esc(evWho(e))}${evGrades(e) ? ` · <b>${esc(evGrades(e))}</b>` : ''} · ${e.official ? 'official' : `added by ${esc(e.coach)}`}${e.note ? ` · ${esc(e.note)}` : ''}</div>
      ${S.eventsWritable && !e.official ? `<button class="ev-x" type="button" data-caldel="${e.id}" title="Remove this entry">Remove</button>` : ''}</div>`;
  }

  // Short names for the month grid; the full type name is in the legend, the day panel and the screen-reader label.
  const CAL_SHORT = { assessment: 'Exams', sports: 'Sports week', winter: 'Winter break', summer: 'Summer break', event: 'Event', closed: 'Closed', other: 'Other' };
  // One day: the public holiday's name (when all schools are off), and the other entries grouped by type with the number
  // of distinct schools in scope they touch (0 for an optional holiday that closes no school).
  function calDay(evs, iso) {
    const on = evs.filter((e) => e.from <= iso && e.to >= iso);
    const hol = on.filter((e) => e.official && e.scope === 'all');
    const byType = new Map();
    const opt = on.filter((e) => e.official && e.scope !== 'all');   // e.g. a Christians-only holiday: schools stay open
    for (const e of on) { if (e.official) continue; if (!byType.has(e.type)) byType.set(e.type, []); byType.get(e.type).push(e); }
    const one = S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all';
    const scopeS = [];
    S.data.schools.forEach((sc, si) => { if ((S.sector && sc.sector !== S.sector) || (one && si !== +S.school)) return; scopeS.push(si); });
    const groups = [...byType.entries()].map(([type, list]) => ({ type, list, n: scopeS.filter((si) => list.some((e) => e.scope !== 'none' && evHits(e, si))).length }))
      .sort((a, b) => b.n - a.n);
    return { on, holiday: hol.map((e) => evLabel(e)).join(' · '), optional: opt.map((e) => evLabel(e)).join(' · '), groups, any: on.length > 0 };
  }
  // The panel under the grid: everything on the chosen day, by type, each school by name.
  function calDayPanel(evs, iso) {
    if (!iso) return '';
    const g = calDay(evs, iso);
    const dt = new Date(`${iso}T00:00:00Z`);
    const head = `<div class="cal-day-h"><h4>${dt.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${dt.getUTCDate()} ${MONTHS_LONG[dt.getUTCMonth()]}</h4>${S.eventsWritable ? '<button class="btn" type="button" data-caladd>+ Add an entry</button>' : ''}</div>`;
    if (!g.any) return `${head}<p class="note">Nothing recorded for this day. If schools were busy or closed, add it so a dip in engagement has its reason beside it.</p>`;
    const hol = (g.holiday ? `<p class="cal-day-hol"><b>${esc(g.holiday)}</b> · public holiday, all schools closed</p>` : '')
      + (g.optional ? `<p class="note"><b>${esc(g.optional)}</b> · optional holiday for Christian staff; schools stay open.</p>` : '');
    const groups = g.groups.map((x) => {
      const rows = x.list.slice().sort((a, b) => evWho(a).localeCompare(evWho(b))).map((e) => {
        const where = e.scope === 'schools' && e.schools.length > 1
          ? e.schools.map((em) => (S.data.schools.find((sc) => String(sc.emis) === em) || { name: `EMIS ${em}` }).name).sort().join(', ') : evWho(e);
        return `<li><span class="cal-who">${esc(where)}${evGrades(e) ? `<span class="cal-gr">${esc(evGrades(e))}</span>` : ''}</span><span class="dim">${esc(evDates(e))}${e.official ? '' : ` · added by ${esc(e.coach)}`}${e.note ? ` · ${esc(e.note)}` : ''}</span>${S.eventsWritable && !e.official ? `<button class="ev-x" type="button" data-caldel="${e.id}" aria-label="Remove this entry">Remove</button>` : ''}</li>`;
      }).join('');
      return `<section class="cal-g" style="--c:${CAL_COLOR[x.type] || '#8A8F98'}"><h5><i></i>${esc(S.eventTypes[x.type] || x.type)}${x.n ? `<span class="dim">${N(x.n)} school${x.n === 1 ? '' : 's'}</span>` : ''}</h5><ul>${rows}</ul></section>`;
    }).join('');
    return head + hol + groups;
  }

  // By sector for the month on view (owner 2026-12-02): how many of each sector's schools had a coach entry, which
  // ones, the share of the sector's schools and primary teachers, school days touched, entry types and grades. Built-in
  // public holidays are left out (they close every school, so every sector would read 100%). Each sector opens to its
  // schools and their entries.
  function calSectorStats(evs, isos) {
    const lo = isos[0], hi = isos[isos.length - 1];
    const own = evs.filter((e) => !e.official && e.from <= hi && e.to >= lo);
    const wk = isos.filter((iso) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d >= 1 && d <= 5; });
    const one = S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all';
    const bySec = new Map();
    S.data.schools.forEach((sc, si) => {
      if ((S.sector && sc.sector !== S.sector) || (one && si !== +S.school)) return;
      if (!bySec.has(sc.sector)) bySec.set(sc.sector, { sector: sc.sector, schools: 0, teachers: 0, hit: [], hitT: 0, days: 0, types: new Map(), grades: [0, 0, 0, 0, 0], noGrade: 0 });
      const g = bySec.get(sc.sector); g.schools++; g.teachers += sc.n || 0;
      const list = own.filter((e) => evHits(e, si));
      if (!list.length) return;
      const days = wk.filter((iso) => list.some((e) => e.from <= iso && e.to >= iso)).length;
      g.hit.push({ si, sc, list, days }); g.hitT += sc.n || 0; g.days += days;
      for (const t of new Set(list.map((e) => e.type))) g.types.set(t, (g.types.get(t) || 0) + 1);
      const gs = new Set(list.flatMap((e) => e.grades || []));
      gs.forEach((x) => g.grades[x - 1]++);
      if (list.some((e) => !e.grades)) g.noGrade++;
    });
    const rows = [...bySec.values()].sort((a, b) => b.hit.length / b.schools - a.hit.length / a.schools || a.sector.localeCompare(b.sector));
    // All ICT: every sector added up (a school sits in one sector only, so nothing is counted twice)
    const all = { schools: 0, teachers: 0, hit: [], hitT: 0, days: 0, types: new Map(), grades: [0, 0, 0, 0, 0], noGrade: 0 };
    for (const r of rows) {
      all.schools += r.schools; all.teachers += r.teachers; all.hit.push(...r.hit); all.hitT += r.hitT; all.days += r.days; all.noGrade += r.noGrade;
      r.types.forEach((n, t) => all.types.set(t, (all.types.get(t) || 0) + n)); r.grades.forEach((n, i) => { all.grades[i] += n; });
    }
    return { rows, all, own, lo, hi };
  }
  const calPc = (a, b) => (b ? `${((100 * a) / b).toFixed((100 * a) / b < 10 && a ? 1 : 0)}%` : '—');
  // Headline tiles for the month on view (owner 2026-12-02), from the same numbers as the By sector card.
  function calTiles(evs, isos, m, y) {
    const { rows, all, lo, hi } = calSectorStats(evs, isos);
    if (!rows.length) return '';
    const pc = calPc;
    const top = rows.filter((r) => r.hit.length)[0];
    const reason = [...all.types.entries()].sort((a, b) => b[1] - a[1])[0];
    const hols = evs.filter((e) => e.official && e.scope === 'all' && e.from <= hi && e.to >= lo);
    const one = rows.length === 1;
    return `<div class="cal-tiles"><p class="cal-tiles-h"><b>${MONTHS_LONG[m - 1]} ${y} at a glance</b> <span class="dim">· entries coaches added · ${hols.length ? `public holiday${hols.length === 1 ? '' : 's'} (all schools closed): ${esc(hols.map((e) => `${new Date(`${e.from}T00:00:00Z`).getUTCDate()} ${MONTHS[+e.from.slice(5, 7) - 1]} ${evLabel(e)}`).join(', '))}` : 'no public holidays'}</span></p><div class="kpis">
      ${kpi('Schools with an entry', N(all.hit.length), `${pc(all.hit.length, all.schools)} of ${N(all.schools)} ${one ? esc(rows[0].sector) : 'ICT'} schools`)}
      ${kpi('Primary teachers in them', pc(all.hitT, all.teachers), `${N(all.hitT)} of ${N(all.teachers)} teachers`)}
      ${kpi('Busy school days', N(all.days), all.hit.length ? `≈ ${(all.days / all.hit.length).toFixed(1)} days per school with an entry` : 'no entries yet')}
      ${one ? '' : kpi('Most affected sector', top ? esc(top.sector) : '—', top ? `${pc(top.hit.length, top.schools)} of its schools (${N(top.hit.length)} of ${N(top.schools)})` : 'no entries yet')}
      ${kpi('Main reason', reason ? esc(CAL_SHORT[reason[0]] || S.eventTypes[reason[0]] || reason[0]) : '—', reason ? `${N(reason[1])} school${reason[1] === 1 ? '' : 's'}` : 'no entries yet')}
    </div></div>`;
  }
  function calSectorCard(evs, isos, m, y) {
    const { rows, all } = calSectorStats(evs, isos);
    if (!rows.length) return '';
    const pc = (a, b) => (b ? `${((100 * a) / b).toFixed((100 * a) / b < 10 && a ? 1 : 0)}%` : '—');
    const typeChips = (r) => [...r.types.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `<span class="cal-chip" style="--c:${CAL_COLOR[t] || '#8A8F98'}"><i></i>${esc(CAL_SHORT[t] || S.eventTypes[t] || t)} <b>${N(n)}</b></span>`).join('') || '<span class="dim">—</span>';
    const gradeCells = (r) => (r.hit.length ? `<span class="cal-gb" role="img" aria-label="${esc(r.grades.map((n, i) => `grade ${i + 1}: ${n} school${n === 1 ? '' : 's'}`).join(', ') + (r.noGrade ? `; grades not recorded for ${r.noGrade}` : ''))}">${r.grades.map((n, i) => `<span class="${n ? 'on' : ''}" title="Grade ${i + 1}: ${n} school${n === 1 ? '' : 's'}"><small>G${i + 1}</small><b>${n || '·'}</b></span>`).join('')}</span>${r.noGrade ? `<span class="dim cal-ng">${N(r.noGrade)} not recorded</span>` : ''}` : '<span class="dim">—</span>');
    const cells = (r, label) => `<span class="cal-sx-n"><b>${esc(label)}</b><span class="dim">${N(r.schools)} schools</span></span>
        <span class="cal-sx-p"><span class="cal-bar" aria-hidden="true"><i style="width:${r.schools ? (100 * r.hit.length) / r.schools : 0}%"></i></span><b>${pc(r.hit.length, r.schools)}</b><span class="dim">${N(r.hit.length)} of ${N(r.schools)}</span></span>
        <span class="cal-sx-v"><b>${pc(r.hitT, r.teachers)}</b><span class="dim">${N(r.hitT)} of ${N(r.teachers)}</span></span>
        <span class="cal-sx-v"><b>${N(r.days)}</b><span class="dim">${r.hit.length ? `≈ ${(r.days / r.hit.length).toFixed(1)} days per school` : ''}</span></span>
        <span class="cal-sx-t">${typeChips(r)}</span>
        <span class="cal-sx-g">${gradeCells(r)}</span>`;
    // A sector's schools as a table (owner 2026-12-02: "arrange it in columns"): one row per entry; a school with
    // several entries spans its school cells over them.
    const detail = (r) => {
      if (!r.hit.length) return '<p class="note">No entries for this sector’s schools this month.</p>';
      const rows = r.hit.sort((a, b) => b.days - a.days || a.sc.name.localeCompare(b.sc.name)).map((h) => {
        const k = h.list.length, span = k > 1 ? ` rowspan="${k}"` : '';
        return h.list.map((e, i) => `<tr${i === k - 1 ? ' class="cal-st-end"' : ''}>${i ? '' : `<td class="name"${span}>${esc(h.sc.name)}</td><td${span}>${esc(String(h.sc.emis))}</td><td class="n"${span}>${N(h.sc.n || 0)}</td><td class="n"${span}>${N(h.days)}</td>`}
          <td><span class="cal-st-ty" style="--c:${CAL_COLOR[e.type] || '#8A8F98'}" title="${esc(evLabel(e))}"><i></i>${esc(e.type === 'other' ? evLabel(e) : CAL_SHORT[e.type] || evLabel(e))}</span></td>
          <td>${evGrades(e) ? esc(evGrades(e).replace(/^Grades? /, '')) : '<span class="dim">not recorded</span>'}</td>
          <td>${esc(evDates(e))}</td><td class="cal-st-note">${e.note ? esc(e.note) : '<span class="dim">—</span>'}</td><td>${esc(e.coach)}</td></tr>`).join('');
      }).join('');
      return `<div class="cal-st xscroll"><table class="t"><thead><tr><th scope="col">School</th><th scope="col">EMIS</th><th class="n" scope="col">Primary teachers</th><th class="n" scope="col">Busy days</th><th scope="col">What</th><th scope="col">Grades</th><th scope="col">Dates</th><th scope="col">Note</th><th scope="col">Added by</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    };
    const body = `<div class="cal-sx" role="list">
      <div class="cal-sx-h" aria-hidden="true"><span>Sector</span><span>Schools with an entry</span><span>Primary teachers in them</span><span>Busy school days</span><span>What</span><span>Grades (schools)</span></div>
      ${rows.map((r) => `<details class="cal-sx-r${r.hit.length ? '' : ' none'}" role="listitem"${rows.length === 1 && r.hit.length ? ' open' : ''}><summary>${cells(r, r.sector)}</summary>${detail(r)}</details>`).join('')}
      ${rows.length > 1 ? `<div class="cal-sx-r cal-sx-tot" role="listitem"><div class="cal-sx-sum">${cells(all, 'All ICT')}</div></div>` : ''}
    </div>`;
    const note = `Entries coaches added for ${MONTHS_LONG[m - 1]} ${y}, by sector, with the whole of ICT at the bottom. Busy school days = the weekdays (Mon–Fri) a school has an entry, added up over its schools; “days per school” divides that by the schools with an entry. Public holidays are left out (every school is closed). Open a sector to see its schools and entries.`;
    return card('c-cal6', `By sector · ${MONTHS_LONG[m - 1]} ${y}`, note, body);
  }

  function viewCalendar() {
    if (!S.events) { loadEvents().then(render); return card('c-cal0', 'School calendar', '', '<p class="note">Loading the calendar…</p>'); }
    const todayIso = isoOf(S.data.today);
    const month = S.calMonth || todayIso.slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = (first.getUTCDay() + 6) % 7;
    const mk = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}`;
    const prev = m === 1 ? mk(y - 1, 12) : mk(y, m - 1), next = m === 12 ? mk(y + 1, 1) : mk(y, m + 1);
    const evs = S.events.filter(evInScope);
    // Month grid (owner 2026-12-02: the old one stacked a chip per entry, so one exam week across five schools filled a
    // day with five identical chips). Now one line per TYPE with the number of schools, public holidays tint the whole
    // day, and clicking a day lists every school by name in the panel under the grid.
    const isos = Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    const inMonth = (e) => e.from <= isos[days - 1] && e.to >= isos[0];
    const busy = isos.filter((iso) => evs.some((e) => e.from <= iso && e.to >= iso && !e.official));
    if (!S.calSel || S.calSel.slice(0, 7) !== month) S.calSel = todayIso.slice(0, 7) === month ? todayIso : busy[0] || isos[0];
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<div class="cal-d out" aria-hidden="true"></div>');
    isos.forEach((iso, i) => {
      const d = i + 1, dow = (lead + i) % 7, g = calDay(evs, iso);
      const hol = (g.holiday ? `<span class="cal-hol">${esc(g.holiday)}</span>` : '') + (g.optional ? `<span class="cal-opt">${esc(g.optional)}</span>` : '');
      const lines = g.groups.map((x) => `<span class="cal-t" style="--c:${CAL_COLOR[x.type] || '#8A8F98'}"><i></i><span class="cal-tl">${esc(CAL_SHORT[x.type] || evLabel(x.list[0]))}</span>${x.n ? `<b>${N(x.n)}</b>` : ''}</span>`).join('');
      const say = [g.holiday, g.optional && `${g.optional} (optional, schools open)`, ...g.groups.map((x) => `${S.eventTypes[x.type] || x.type}${x.n ? `, ${x.n} school${x.n === 1 ? '' : 's'}` : ''}`)].filter(Boolean).join('; ');
      cells.push(`<button type="button" class="cal-d${iso === todayIso ? ' today' : ''}${dow >= 5 ? ' wkend' : ''}${g.holiday ? ' hol' : ''}${g.any ? '' : ' empty'}" data-calday="${iso}" aria-pressed="${iso === S.calSel}" aria-label="${esc(`${d} ${MONTHS[m - 1]}${say ? `: ${say}` : ': nothing recorded'}`)}"><span class="cal-n">${d}</span>${hol}${lines}</button>`);
    });
    const monthEntries = evs.filter((e) => inMonth(e) && !e.official);
    const monthSchools = S.data.schools.reduce((n, sc, si) => n + (monthEntries.some((e) => evHits(e, si)) ? 1 : 0), 0);
    const types = [...new Set(evs.filter(inMonth).map((e) => e.type))];
    const grid = `<div class="cal-nav"><button class="btn" type="button" data-calm="${prev}" aria-label="Previous month, ${MONTHS[(m + 10) % 12]}">‹ ${MONTHS[(m + 10) % 12]}</button>
        <div class="cal-title"><h3>${MONTHS_LONG[m - 1]} ${y}</h3><span class="dim">${monthEntries.length ? `${N(monthEntries.length)} entr${monthEntries.length === 1 ? 'y' : 'ies'} · ${N(monthSchools)} school${monthSchools === 1 ? '' : 's'}` : 'Nothing recorded yet'}</span></div>
        <div class="cal-nr">${todayIso.slice(0, 7) !== month ? `<button class="btn" type="button" data-calm="${todayIso.slice(0, 7)}">Today</button>` : ''}<button class="btn" type="button" data-calm="${next}" aria-label="Next month, ${MONTHS[m % 12]}">${MONTHS[m % 12]} ›</button></div></div>
      <div class="cal" role="group" aria-label="${MONTHS_LONG[m - 1]} ${y}">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<div class="cal-w" aria-hidden="true">${w}</div>`).join('')}${cells.join('')}</div>
      ${types.length ? `<div class="legend cal-leg">${types.map((k) => `<span><i style="background:${CAL_COLOR[k] || '#8A8F98'}"></i>${esc(S.eventTypes[k] || k)}</span>`).join('')}</div>` : ''}
      <div id="cal-day" class="cal-day" aria-live="polite">${calDayPanel(evs, S.calSel)}</div>`;

    // engagement vs calendar for the month's days that have data
    const dayIdx = [];
    for (let d = 1; d <= days; d++) { const di = Calc.dateToDay(S.data.window_start, `${month}-${String(d).padStart(2, '0')}`); if (di >= 0 && di <= S.data.today) dayIdx.push(di); }
    let chartHtml = '<p class="note">No dashboard data for this month.</p>';
    if (dayIdx.length) {
      const scopeT = [], scopeS = [];
      S.data.teachers.forEach((T, ti) => { const sc = S.data.schools[T.s]; if (S.sector && sc.sector !== S.sector) return; if (S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all' && T.s !== +S.school) return; scopeT.push(ti); });
      S.data.schools.forEach((sc, si) => { if (S.sector && sc.sector !== S.sector) return; if (S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all' && si !== +S.school) return; scopeS.push(si); });
      const active = new Map(dayIdx.map((d) => [d, new Set()]));
      for (const ti of scopeT) {
        for (const r of S.P.lp[ti]) if (active.has(r[1]) && (r[2] || r[3])) active.get(r[1]).add(ti);
        for (const r of S.P.obs[ti]) if (active.has(r[1])) active.get(r[1]).add(ti);
      }
      const affected = (di) => { const iso = isoOf(di); const on = evs.filter((e) => e.from <= iso && e.to >= iso); return scopeS.filter((si) => on.some((e) => evHits(e, si))).length; };
      chartHtml = chart(dayIdx.map((d) => ({ label: nice(d), values: [ratio(active.get(d).size, scopeT.length), ratio(affected(d), scopeS.length)] })),
        [{ name: '% of teachers active (used a lesson plan or had a lesson observed)', color: C1 }, { name: '% of schools with a calendar entry', color: '#B4432E' }], 'line');
    }

    const own = evs.filter((e) => !e.official);   // national holidays stay on the month view and chart, not in these lists
    const now = own.filter((e) => e.from <= todayIso && e.to >= todayIso);
    const soon = own.filter((e) => e.from > todayIso).slice(0, 12);
    const past = own.filter((e) => e.to < todayIso).slice(-12).reverse();
    const add = S.eventsWritable ? '<button class="btn dark" type="button" data-caladd>+ Add to calendar</button>' : '';
    return card('c-cal0', `School calendar · ${esc(scopeName())}`, 'Coaches record when schools are busy or closed — student assessments, sports week, winter or summer holidays, events, unusual closures — so a dip in engagement has its reason beside it. Anyone with this link can add or remove an entry, so please only record what you know.', `<div class="row">${add}</div>${calTiles(evs, isos, m, y)}`)
      + card('c-cal1', 'Month view', '', grid)
      + calSectorCard(evs, isos, m, y)
      + card('c-cal2', 'Engagement against the calendar', `Each day of ${MONTHS[m - 1]} ${y}: the share of primary teachers who were active, beside the share of schools with a calendar entry. Weekends and holidays are expected to dip.`, chartHtml)
      + `<div class="cards2">${card('c-cal3', 'Happening now', `${N(now.length)} entr${now.length === 1 ? 'y' : 'ies'} today`, now.length ? now.map(evRow).join('') : '<p class="note">Nothing recorded for today.</p>')}
        ${card('c-cal4', 'Coming up', '', soon.length ? soon.map(evRow).join('') : '<p class="note">Nothing coming up.</p>')}</div>`
      + card('c-cal5', 'Recent', 'The latest entries that have ended.', past.length ? past.map(evRow).join('') : '<p class="note">None yet.</p>');
  }

  function schoolCalendarCard(si) {
    // Only what coaches entered for this school or its sector: national holidays and all-ICT entries would
    // repeat on every school card, so they stay on the calendar tab. No entries, no section.
    if (!S.events) return '';
    const list = S.events.filter((e) => !e.official && e.scope !== 'all' && evHits(e, si)).sort((a, b) => b.from.localeCompare(a.from)).slice(0, 15);
    if (!list.length) return '';
    return `<section class="card" id="m-cal"><div class="card-h"><h2>School calendar</h2></div><p class="note">Entered by coaches for this school or its sector.</p>${list.map(evRow).join('')}</section>`;
  }

  try { localStorage.removeItem('calToken'); } catch (e) { /* storage blocked; the old passcode is no longer used */ }
  async function calendarRemove(id) {
    const e = (S.events || []).find((x) => x.id === id);
    if (!e || !confirm(`Remove "${evLabel(e)}" (${evDates(e)}, ${evWho(e)})?`)) return;
    const r = await fetch(`/api/events/${id}/delete`, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { alert(j.error || 'Could not remove.'); return; }
    await loadEvents(); render();
  }

  function calendarForm() {
    let dlg = $('#cal-dlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'modal fb'; dlg.id = 'cal-dlg'; document.body.appendChild(dlg); }
    const todayIso = S.tab === 'calendar' && S.calSel ? S.calSel : isoOf(S.data.today);   // the day picked in the month view, else today
    const sectors = [...new Set(S.data.schools.map((s) => s.sector))].sort();
    const coaches = [...new Set((S.data.coaches || []).filter((c) => !c.hide && c.name).map((c) => c.name))].sort();
    const schoolList = S.data.schools.map((s, si) => ({ si, emis: String(s.emis), name: s.name, sector: s.sector })).sort((a, b) => a.name.localeCompare(b.name));
    dlg.innerHTML = `<form class="m-panel" id="cal-form">
      <div class="m-head"><div class="m-tt"><h3>Add to the school calendar</h3><p>Record why schools are busy or closed, so leaders can read engagement in context.</p></div><button class="x" type="button" id="cal-x" aria-label="Close">×</button></div>
      <div class="m-body fb-body">
        <div><label class="fb-l" for="cal-coach">Your name</label><input class="inp" id="cal-coach" list="cal-coaches" maxlength="80" required autocomplete="name"><datalist id="cal-coaches">${coaches.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <fieldset class="fb-types"><legend>Reason</legend>${Object.entries(S.eventTypes).filter(([k]) => k !== 'national').map(([k, l], i) => `<label><input type="radio" name="type" value="${k}" ${i === 0 ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
        <div id="cal-other" hidden><label class="fb-l" for="cal-reason">What is the reason?</label><input class="inp" id="cal-reason" maxlength="160"></div>
        <div class="fb-two"><div><label class="fb-l" for="cal-from">From</label><input class="inp" type="date" id="cal-from" value="${todayIso}" required></div>
          <div><label class="fb-l" for="cal-to">To</label><input class="inp" type="date" id="cal-to" value="${todayIso}" required></div></div>
        <fieldset class="fb-types"><legend>Which schools?</legend>
          <label><input type="radio" name="scope" value="schools" checked> One or more schools</label>
          <label><input type="radio" name="scope" value="sector"> A whole sector</label>
          <label><input type="radio" name="scope" value="all"> All ICT schools</label></fieldset>
        <div id="cal-sch"><div class="fb-two"><select class="sel" id="cal-ssec"><option value="">All sectors</option>${sectors.map((s) => `<option ${S.sector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <input class="inp" id="cal-find" placeholder="Search school or EMIS"></div>
          <div class="cal-pick" id="cal-pick"></div><p class="note" id="cal-count">0 schools chosen</p></div>
        <div id="cal-sec" hidden><select class="sel" id="cal-sector">${sectors.map((s) => `<option ${S.sector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
        <fieldset class="fb-types"><legend>Which grades?</legend>
          <label><input type="radio" name="gscope" value="all" checked> All grades (1 to 5)</label>
          <label><input type="radio" name="gscope" value="some"> Particular grades</label></fieldset>
        <fieldset class="fb-types cal-grades" id="cal-grades" hidden><legend class="sr-only">Grades</legend>${[1, 2, 3, 4, 5].map((g) => `<label><input type="checkbox" name="grade" value="${g}"> Grade ${g}</label>`).join('')}</fieldset>
        <label class="fb-l" for="cal-note">Note <span class="dim">(optional)</span></label><textarea class="inp" id="cal-note" rows="2" maxlength="600" placeholder="e.g. first-term exams for grades 3–5"></textarea>
        <p class="note" id="cal-out" role="status"></p>
        <div class="fb-actions"><button class="btn" type="button" id="cal-cancel">Cancel</button><button class="btn dark" type="submit" id="cal-save">Add to calendar</button></div>
      </div></form>`;
    const chosen = new Set(S.school !== '' && S.school !== null && S.school !== undefined && S.school !== 'all' ? [String(S.data.schools[+S.school].emis)] : []);
    const pick = () => {
      const sec = $('#cal-ssec').value, q = $('#cal-find').value.toLowerCase();
      const rows = schoolList.filter((s) => (!sec || s.sector === sec) && (!q || s.name.toLowerCase().includes(q) || s.emis.includes(q))).slice(0, 200);
      $('#cal-pick').innerHTML = rows.map((s) => `<label><input type="checkbox" value="${esc(s.emis)}" ${chosen.has(s.emis) ? 'checked' : ''}> ${esc(s.name)} <span class="dim">${esc(s.sector)}</span></label>`).join('') || '<p class="note">No school matches.</p>';
      $('#cal-count').textContent = `${chosen.size} school${chosen.size === 1 ? '' : 's'} chosen`;
    };
    pick();
    $('#cal-ssec').onchange = pick; $('#cal-find').oninput = pick;
    $('#cal-pick').onchange = (e) => { if (e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value); $('#cal-count').textContent = `${chosen.size} school${chosen.size === 1 ? '' : 's'} chosen`; };
    dlg.querySelectorAll('input[name=type]').forEach((r) => (r.onchange = () => { $('#cal-other').hidden = dlg.querySelector('input[name=type]:checked').value !== 'other'; }));
    dlg.querySelectorAll('input[name=scope]').forEach((r) => (r.onchange = () => { const v = dlg.querySelector('input[name=scope]:checked').value; $('#cal-sch').hidden = v !== 'schools'; $('#cal-sec').hidden = v !== 'sector'; }));
    dlg.querySelectorAll('input[name=gscope]').forEach((r) => (r.onchange = () => { $('#cal-grades').hidden = dlg.querySelector('input[name=gscope]:checked').value !== 'some'; }));
    const close = () => dlg.close();
    $('#cal-x').onclick = close; $('#cal-cancel').onclick = close;
    $('#cal-form').onsubmit = async (e) => {
      e.preventDefault();
      const scope = dlg.querySelector('input[name=scope]:checked').value;
      const some = dlg.querySelector('input[name=gscope]:checked').value === 'some';
      const grades = some ? [...dlg.querySelectorAll('input[name=grade]:checked')].map((x) => +x.value) : 'all';
      const out = $('#cal-out');
      if (some && !grades.length) { out.className = 'note warn'; out.textContent = 'Please tick at least one grade, or choose all grades.'; return; }
      const body = { coach: $('#cal-coach').value, type: dlg.querySelector('input[name=type]:checked').value, reason: $('#cal-reason').value,
        from: $('#cal-from').value, to: $('#cal-to').value, scope, sector: $('#cal-sector').value, schools: [...chosen], grades, note: $('#cal-note').value }; out.className = 'note'; out.textContent = 'Saving…'; $('#cal-save').disabled = true;
      try {
        const r = await fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not save.');
        out.textContent = 'Added — thank you.';
        await loadEvents(); render(); setTimeout(close, 900);
      } catch (err) { out.className = 'note warn'; out.textContent = err.message; $('#cal-save').disabled = false; }
    };
    dlg.showModal();
  }

  // ---------- appreciation cards ----------
  // Coaches make a card for a teacher or a school and save it as a picture to send. Cards leave the team, so a card
  // shows only the recipient's own figures, and FICO only as a band (Proficient or Exemplary), never the score
  // (owner decisions 2026-11-02: band only, English, three designs, nothing stored).
  const CARD_DESIGNS = {
    star: { label: 'Star', title: { teacher: 'Star Teacher', school: 'Star School' },
      msg: { teacher: 'Your hard work in the classroom shines. Thank you for everything you do for your students!', school: 'Your school shines! Thank you to every teacher for the care and effort you bring to your students.' } },
    thanks: { label: 'Thank you', title: { teacher: 'Thank You', school: 'Thank You' },
      msg: { teacher: 'Thank you for your dedication and the care you bring to every lesson. It makes a real difference.', school: 'Thank you for your dedication and teamwork. Your students are lucky to have you.' } },
    progress: { label: 'Great progress', title: { teacher: 'Great Progress', school: 'Great Progress' },
      msg: { teacher: 'Your progress has been wonderful to see. Keep going — your students are lucky to have you!', school: 'Your school’s progress has been wonderful to see. Keep up the great work together!' } },
  };
  const CARD_FICO = { hlp: 'teaching practices', se: 'student engagement', tsk3: 'subject knowledge', lpf: 'lesson-plan fidelity', v6t: 'the teacher (FICO v6)', v6c: 'the children (FICO v6)', v6s: 'the subject (FICO v6)' };
  const CARD_MAX = 6;
  let temuImg = null;
  const cardState = () => (S.card = S.card || { mode: 'card', kind: 'teacher', si: '', ti: '', design: 'star', temu: true, picks: null, pickFor: '', msg: '', from: '', title: '',
    pInd: new Set(['plans', 'dc', 'lpf', 'tsk3', 'hlp', 'se']), pSrc: 'dc', pRank: 'overall', pN: 3, pMinPlans: 1, pMinDc: 1, pGood: false, pWhole: true, pHead: '', pMsg: '', pFoot: '', pArt: 'art' });
  // A card has its own period (not the dashboard filter): a day or a week is usually too short to celebrate.
  // Cards and posters use the dashboard's own period, so the Period filter at the top and the time-frame box on this
  // tab are one setting: changing either changes the card. (A separate card period, tried first, made the top filter
  // look broken on this tab.) Opening the tab on Today or Yesterday moves it to Last 30 days: a day is too short.
  function cardRange() { return { from: S.from, to: S.to, text: periodText() }; }
  function cardPeriodField(label) {
    return `<div class="fld"><label for="cm-per">${label} <span class="dim">(same as the Period filter above)</span></label><select class="sel" id="cm-per">${presetOptions('Choose dates…')}</select>
      ${S.preset === 'custom' ? `<div class="row"><input class="inp" type="date" id="cm-cfrom" value="${iso(S.from)}" min="${iso(0)}" max="${iso(S.data.today)}" aria-label="From"><span class="dim">to</span><input class="inp" type="date" id="cm-cto" value="${iso(S.to)}" min="${iso(0)}" max="${iso(S.data.today)}" aria-label="To"></div>` : `<span class="dim">${esc(periodText())}</span>`}</div>`;
  }
  const cardModeSeg = () => `<div class="row cm-mode"><div class="seg" role="group" aria-label="What to make"><button type="button" data-cmmode="card" aria-pressed="${cardState().mode === 'card'}">One card</button><button type="button" data-cmmode="poster" aria-pressed="${cardState().mode === 'poster'}">School stars poster</button></div></div>`;
  function openCard(kind, key) {
    const c = cardState();
    c.kind = kind;
    if (kind === 'teacher') { c.ti = String(key); c.si = String(S.data.teachers[key].s); } else { c.si = String(key); c.ti = ''; }
    c.picks = null;
    if (S.sector && S.data.schools[+c.si].sector !== S.sector) { S.sector = ''; S.school = ''; }
    if ($('#modal').open) $('#modal').close();
    S.tab = 'cards'; S.search = ''; render(); window.scrollTo(0, 0);
  }
  // Everything worth celebrating for the recipient in the chosen period, best first.
  function cardFacts() {
    const c = cardState(), si = +c.si, sc = S.data.schools[si], rg = cardRange();
    const R = Calc.rollup(S.P, { from: rg.from, to: rg.to, school: si });
    const len = rg.to - rg.from + 1, pf = rg.from - len;
    const PR = pf >= 0 ? Calc.rollup(S.P, { from: pf, to: rg.from - 1, school: si }) : null;
    let g, p, name, sub;
    if (c.kind === 'teacher') {
      const t = R.teachers.find((x) => x.i === +c.ti);
      if (!t) return null;
      g = Calc.asGroup(t); g.lpDays = t.lpDays;
      const pt = PR && PR.teachers.find((x) => x.i === +c.ti);
      p = pt ? Calc.asGroup(pt) : null;
      name = t.name; sub = sc.name;
    } else {
      g = R.all; p = PR ? PR.all : null;
      name = sc.name; sub = `${sc.sector} · ${N(g.teachers)} primary teachers`;
    }
    const items = [];
    const add = (k, big, text) => items.push({ k, big, text });
    for (const [src, f, who] of [['dc', g.ficoD, 'Digital Coach'], ['hitl', g.ficoH, 'coach observations']]) {
      for (const sec of Object.keys(CARD_FICO)) {
        const v = f[sec];
        if (!v || !v[2]) continue;
        const pc = fpct(v);
        if (pc === null || pc < 70) continue;   // only bands worth celebrating
        add(`${src}-${sec}`, pc >= 80 ? '★★★' : '★★', `${bandName(pc)} in ${CARD_FICO[sec]} (${who})`);
      }
    }
    if (c.kind === 'teacher') {
      const top = [1, 2, 3, 4].filter((l) => g.cert[l - 1]).pop();
      if (top) { const [lv, nm] = LEVELS[top - 1].split(' · '); add('cert', lv, `${nm} certificate (all time)`); }
      const earned = g.cert.filter(Boolean).length;
      if (earned > 1) add('certs', `${earned} of 4`, 'NIETE certificates earned (all time)');
    } else {
      const share = [['usage', ratio(g.g15, g.teachers), 'of teachers used lesson plans'], ['dcPct', ratio(g.dcT, g.teachers), 'of teachers recorded a lesson on the Digital Coach'],
        ['hitlPct', ratio(g.hitlT, g.teachers), 'of teachers welcomed a coach to their classroom']];
      for (const [k, v, text] of share) if (v !== null && v >= 50) add(k, `${Math.round(v)}%`, text);
      const leaders = g.cert[3] || 0;
      if (leaders) add('cert', N(leaders), `Teacher Leader${leaders === 1 ? '' : 's'} (Level 3, all time)`);
    }
    const nouns = { plans: 'lesson plans generated', dc: 'lessons recorded', made: 'quizzes made' };
    if (p) for (const k of Object.keys(nouns)) if ((g[k] || 0) > (p[k] || 0) && p[k] > 0) add(`up-${k}`, `+${N(g[k] - p[k])}`, `more ${g[k] - p[k] === 1 ? nouns[k].replace(/^(lesson plans|lessons|quizzes)/, (w) => ({ 'lesson plans': 'lesson plan', lessons: 'lesson', quizzes: 'quiz' }[w])) : nouns[k]} than the ${len} days before`);
    const counts = c.kind === 'teacher'
      ? [['plans', 'lesson plans generated with Rumi'], ['lpDays', 'days a lesson plan was used'], ['opened', 'lesson plans read in the teacher app'], ['taught', 'planned lessons taught and recorded'],
        ['dc', 'lessons recorded on the Digital Coach'], ['hitl', 'classroom observations with a coach'], ['hitlC', 'debriefs with a coach'], ['made', 'lesson quizzes made'],
        ['kidsL', 'children took their quizzes'], ['kidsV', 'children took their video quizzes'], ['exOk', 'exam papers prepared'], ['fde', 'FDE board papers prepared (grade 5)'],
        ['mods', 'NIETE training modules finished (all time)']]
      : [['plans', 'lesson plans generated'], ['opened', 'lesson plans read in the teacher app'], ['dc', 'lessons recorded on the Digital Coach'], ['hitl', 'classroom observations with a coach'],
        ['hitlC', 'coach debriefs'], ['made', 'lesson quizzes made'], ['kidsL', 'children took the quizzes'], ['exOk', 'exam papers prepared'], ['fde', 'FDE board papers prepared (grade 5)'],
        ['mods', 'training modules finished (all time)']];
    // "1 lesson recorded", not "1 lessons recorded"
    const ONE = [['lesson plans', 'lesson plan'], ['planned lessons', 'planned lesson'], ['lessons', 'lesson'], ['classroom observations', 'classroom observation'], ['lesson quizzes', 'lesson quiz'],
      ['exam papers', 'exam paper'], ['FDE board papers', 'FDE board paper'], ['NIETE training modules', 'NIETE training module'], ['training modules', 'training module'], ['children', 'child'],
      ['days a', 'day a'], ['debriefs', 'debrief'], ['coach debriefs', 'coach debrief']];
    const one = (text) => { for (const [a, b] of ONE) if (text.startsWith(`${a} `)) return b + text.slice(a.length); return text; };
    for (const [k, text] of counts) if (g[k] > 0) add(k, N(g[k]), g[k] === 1 ? one(text) : text);
    // The programme so far, for when the chosen period has little to show (skipped when the period is already all of it).
    if (!(rg.from === 0 && rg.to === S.data.today)) {
      const RA = Calc.rollup(S.P, { from: 0, to: S.data.today, school: si });
      let ga = null;
      if (c.kind === 'teacher') { const ta = RA.teachers.find((x) => x.i === +c.ti); if (ta) { ga = Calc.asGroup(ta); ga.lpDays = ta.lpDays; } } else ga = RA.all;
      if (ga) {
        for (const [src, fx, who] of [['dc', ga.ficoD, 'Digital Coach'], ['hitl', ga.ficoH, 'coach observations']]) {
          for (const sec of Object.keys(CARD_FICO)) {
            const v = fx[sec];
            if (!v || !v[2] || items.some((i) => i.k === `${src}-${sec}`)) continue;
            const pc = fpct(v);
            if (pc === null || pc < 70) continue;
            add(`all-${src}-${sec}`, pc >= 80 ? '★★★' : '★★', `${bandName(pc)} in ${CARD_FICO[sec]} (${who}, since 1 Aug)`);
          }
        }
        const since = c.kind === 'teacher'
          ? [['plans', 'lesson plans generated'], ['lpDays', 'days a lesson plan was used'], ['dc', 'lessons recorded on the Digital Coach'], ['hitl', 'classroom observations with a coach'],
            ['made', 'lesson quizzes made'], ['kidsL', 'children took their quizzes'], ['exOk', 'exam papers prepared']]
          : [['plans', 'lesson plans generated'], ['dc', 'lessons recorded on the Digital Coach'], ['made', 'lesson quizzes made'], ['kidsL', 'children took the quizzes'], ['exOk', 'exam papers prepared']];
        for (const [k, text] of since) if (ga[k] > 0) add(`all-${k}`, N(ga[k]), `${ga[k] === 1 ? one(text) : text} since 1 Aug`);
      }
    }
    // activity in the card's period, as opposed to training (all time) and the since-1-Aug totals
    const active = items.some((i) => !['cert', 'certs', 'mods'].includes(i.k) && !i.k.startsWith('all-'));
    return { name, sub, items, active };
  }
  function cardHtml(f) {
    const c = cardState(), d = CARD_DESIGNS[c.design];
    const picked = f.items.filter((i) => c.picks.has(i.k)).slice(0, CARD_MAX);
    return `<div class="acard ac-${c.design}" id="acard">
      <div class="ac-top"><span class="ac-logo"><img src="/assets/niete-logo.png" alt="NIETE"></span><span>ICT Dashboard · Teacher programme</span></div>
      <div class="ac-title">${esc(c.title || d.title[c.kind])}</div>
      <div class="ac-to">${c.kind === 'teacher' ? 'presented to' : 'presented to the whole team at'}</div>
      <div class="ac-name">${esc(f.name)}</div><div class="ac-sub">${esc(f.sub)}</div>
      ${picked.length ? `<div class="ac-grid">${picked.map((i) => `<div class="ac-item"><b>${esc(i.big)}</b><span>${esc(i.text)}</span></div>`).join('')}</div>` : ''}
      <p class="ac-msg">“${esc(c.msg || d.msg[c.kind])}”</p>
      <div class="ac-foot"><span>${c.from ? `— ${esc(c.from)}` : ''}</span><span>${esc(cardRange().text)}</span></div>
      ${c.temu && temuImg ? `<img class="ac-temu" src="${temuImg}" alt="">` : ''}
    </div>`;
  }
  function viewCards() {
    const c = cardState();
    if (c.mode === 'poster') return viewPoster();
    const schools = S.data.schools.map((sc, i) => [i, sc]).filter(([, sc]) => !S.sector || sc.sector === S.sector).sort((a, b) => a[1].name.localeCompare(b[1].name));
    if (c.si === '' || !S.data.schools[+c.si] || (S.sector && S.data.schools[+c.si].sector !== S.sector)) c.si = S.school !== '' ? String(S.school) : String((schools[0] || [0])[0]);
    const rg = cardRange();
    const R = Calc.rollup(S.P, { from: rg.from, to: rg.to, school: +c.si });
    const teachers = R.teachers.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (c.kind === 'teacher' && !teachers.some((t) => String(t.i) === c.ti)) c.ti = teachers.length ? String(teachers[0].i) : '';
    if (c.kind === 'teacher' && c.ti === '') c.kind = 'school';
    if (!temuImg && window.temuSnapshot) { try { temuImg = window.temuSnapshot(); } catch (e) { temuImg = null; } }
    const f = cardFacts();
    const key = `${c.kind}:${c.si}:${c.ti}:${rg.from}:${rg.to}`;
    if (c.picks === null || c.pickFor !== key) { c.picks = new Set(f.items.slice(0, 4).map((i) => i.k)); c.pickFor = key; }
    const full = c.picks.size >= CARD_MAX;
    const d = CARD_DESIGNS[c.design];
    const form = `<div class="cm-form">
      <div class="fld"><span class="lbl">Card for</span><div class="seg" role="group" aria-label="Card for">
        <button type="button" data-cmkind="teacher" aria-pressed="${c.kind === 'teacher'}" ${teachers.length ? '' : 'disabled'}>A teacher</button><button type="button" data-cmkind="school" aria-pressed="${c.kind === 'school'}">A school</button></div></div>
      <div class="fld"><label for="cm-school">School</label><select class="sel" id="cm-school">${schools.map(([i, sc]) => `<option value="${i}" ${String(i) === c.si ? 'selected' : ''}>${esc(sc.name)} (${esc(sc.sector)})</option>`).join('')}</select></div>
      ${c.kind === 'teacher' ? `<div class="fld"><label for="cm-teacher">Teacher</label><select class="sel" id="cm-teacher">${teachers.map((t) => `<option value="${t.i}" ${String(t.i) === c.ti ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
      <div class="fld"><span class="lbl">Design</span><div class="seg" role="group" aria-label="Design">${Object.entries(CARD_DESIGNS).map(([k, x]) => `<button type="button" data-cmdesign="${k}" aria-pressed="${c.design === k}">${x.label}</button>`).join('')}</div></div>
      ${cardPeriodField('Period on the card')}
      <div class="fld"><span class="lbl">What to celebrate <span class="dim">(up to ${CARD_MAX})</span></span>
        ${f.items.length && !f.active ? '<p class="note">Nothing from this period yet (no lesson plans, recordings or quizzes), so you can celebrate their training or what they have done since 1 Aug, or choose a longer period.</p>' : ''}
        <div class="cm-picks">${f.items.length ? f.items.map((i) => `<label><input type="checkbox" data-cmpick="${i.k}" ${c.picks.has(i.k) ? 'checked' : full ? 'disabled' : ''}> <b>${esc(i.big)}</b> ${esc(i.text)}</label>`).join('')
          : '<p class="note">Nothing to count in this period yet. Try a longer period, like “Since 1 Aug”, or send a card with just your message.</p>'}</div></div>
      <div class="fld"><label for="cm-title">Title</label><input class="inp" id="cm-title" maxlength="40" placeholder="${esc(d.title[c.kind])}" value="${esc(c.title)}"></div>
      <div class="fld"><label for="cm-msg">Your message</label><textarea class="inp" id="cm-msg" rows="3" maxlength="240" placeholder="${esc(d.msg[c.kind])}">${esc(c.msg)}</textarea></div>
      <div class="fld"><label for="cm-from">From</label><input class="inp" id="cm-from" maxlength="60" placeholder="e.g. Ayesha Khan, Coach Urban-I" value="${esc(c.from)}"></div>
      <label class="cm-temu"><input type="checkbox" id="cm-temu" ${c.temu && temuImg ? 'checked' : ''} ${temuImg ? '' : 'disabled'}> Add TEMU to the card${temuImg ? '' : ' <span class="dim">(TEMU is still waking up, or hidden)</span>'}</label>
      <p class="note">A card shows only this ${c.kind === 'teacher' ? 'teacher’s' : 'school’s'} own figures. FICO appears only as a band (Proficient or Exemplary), never as a score. Nothing is saved.</p>
    </div>`;
    const prev = `<div class="cm-prev"><div class="acard-wrap" id="acard-wrap">${f ? cardHtml(f) : ''}</div>
      <div class="row"><button class="btn dark" type="button" data-cmsave>Download card</button>${navigator.canShare ? '<button class="btn" type="button" data-cmshare>Share…</button>' : ''}</div></div>`;
    return card('c-cards', 'Appreciation cards', 'Make a thank-you card for a teacher or a school, pick what to celebrate, and download it to send on WhatsApp.', `<div class="cm">${form}${prev}</div>`, cardModeSeg());
  }

  // ---------- school stars poster ----------
  // One school's top teachers for a period, ranked on indicators the coach picks, with whole-school figures, in the
  // style of the programme's "Our ICT stars shine" poster. The owner asked for named top teachers here (2026-11-02);
  // FICO still shows only as a band, and anything below Developing shows as a dash.
  const POSTER_IND = [['plans', 'Lesson plans generated', 'lesson plans'], ['opened', 'Plans opened in the app', 'plans opened'], ['taught', 'Plans taught', 'plans taught'],
    ['dc', 'Digital Coach recordings', 'Digital Coach observations'], ['hitl', 'Coach observations (HITL)', 'coach observations'], ['made', 'Quizzes made', 'quizzes made'],
    ['kidsL', 'Children who took quizzes', 'children quizzed'], ['exOk', 'Exam papers', 'exam papers'], ['mods', 'Training modules (all time)', 'training modules'],
    ['lpDays', 'Days a plan was used', 'days with a plan'], ['hitlC', 'Coach debriefs', 'debriefs'], ['fde', 'FDE board papers (grade 5)', 'FDE papers']];
  const POSTER_FICO = [['lpf', 'Lesson plan fidelity'], ['tsk3', 'Subject knowledge'], ['hlp', 'Teaching practices'], ['se', 'Student engagement'], ['v6t', 'The teacher (FICO v6)'], ['v6c', 'The children (FICO v6)'], ['v6s', 'The subject (FICO v6)']];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function longRange(from, to) {
    const [ya, ma, da] = iso(from).split('-').map(Number), [yb, mb, db] = iso(to).split('-').map(Number);
    if (from === to) return `${da} ${MONTHS_LONG[ma - 1]} ${ya}`;
    if (ya === yb && ma === mb) return `${da} – ${db} ${MONTHS_LONG[mb - 1]} ${yb}`;
    if (ya === yb) return `${da} ${MONTHS_LONG[ma - 1]} – ${db} ${MONTHS_LONG[mb - 1]} ${yb}`;
    return `${da} ${MONTHS_LONG[ma - 1]} ${ya} – ${db} ${MONTHS_LONG[mb - 1]} ${yb}`;
  }
  function pBand(pc) {
    if (pc === null || pc === undefined || pc < 60) return ['pb-none', '—'];
    return pc >= 80 ? ['pb-ex', '★ Exemplary'] : pc >= 70 ? ['pb-pr', 'Proficient'] : ['pb-dv', 'Developing'];
  }
  const P0 = (v) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
  function posterFacts() {
    const c = cardState(), si = +c.si, sc = S.data.schools[si], rg = cardRange();
    const R = Calc.rollup(S.P, { from: rg.from, to: rg.to, school: si });
    const acts = POSTER_IND.filter(([k]) => c.pInd.has(k)), ficos = POSTER_FICO.filter(([k]) => c.pInd.has(k));
    const fv = (g, k) => { const f = (c.pSrc === 'dc' ? g.ficoD : g.ficoH)[k]; return f && f[2] ? fpct(f) : null; };
    const val = (g, k) => (k.startsWith('f-') ? fv(g, k.slice(2)) : g[k] || 0);
    const keys = [...acts.map(([k]) => k), ...ficos.map(([k]) => `f-${k}`)];
    const rows = R.teachers.map((t) => ({ t, g: Object.assign(Calc.asGroup(t), { lpDays: t.lpDays }) }))
      // owner rule 2026-11-02: a teacher appears only with 60%+ (Developing or better) in every chosen FICO section;
      // a section with no score does not count as 60%+. The stricter option asks for 70%+ (Proficient).
      .filter(({ g }) => (g.plans || 0) >= c.pMinPlans && (g.dc || 0) >= c.pMinDc && ficos.every(([k]) => (fv(g, k) ?? -1) >= (c.pGood ? 70 : 60)));
    // Overall: each indicator scaled to the best in the school, averaged; or one indicator on its own.
    const max = Object.fromEntries(keys.map((k) => [k, Math.max(0, ...rows.map((r) => val(r.g, k) ?? 0))]));
    for (const r of rows) {
      r.score = c.pRank === 'overall' || !keys.includes(c.pRank)
        ? (keys.length ? keys.reduce((a, k) => a + (max[k] ? (val(r.g, k) ?? 0) / max[k] : 0), 0) / keys.length : 0)
        : (val(r.g, c.pRank) ?? -1);
    }
    const ranked = rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score || (b.g.plans || 0) - (a.g.plans || 0) || a.t.name.localeCompare(b.t.name));
    const noScore = ficos.filter(([k]) => R.teachers.every((t) => fv(Calc.asGroup(t), k) === null)).map(([, l]) => l);
    return { sc, rg, R, acts, ficos, fv, top: ranked.slice(0, c.pN), eligible: ranked.length, noScore };
  }
  const SVG_RIBBON = '<svg viewBox="0 0 48 60" width="46" aria-hidden="true"><path d="M13 33 7 56l8-4 4 6 7-20z" fill="#2F3441"/><path d="m35 33 6 23-8-4-4 6-7-20z" fill="#7FD3A3"/><circle cx="24" cy="22" r="20" fill="#45B97C"/><circle cx="24" cy="22" r="15" fill="none" stroke="#fff" stroke-width="2.5"/><path d="m24 11.5 3.2 6.6 7.2.9-5.3 5 1.4 7.1-6.5-3.5-6.5 3.5 1.4-7.1-5.3-5 7.2-.9z" fill="#fff"/></svg>';
  const SVG_CAL = '<svg viewBox="0 0 40 40" width="40" aria-hidden="true"><rect x="3" y="7" width="34" height="30" rx="6" fill="#2F3441"/><rect x="7" y="16" width="26" height="17" rx="2" fill="#fff"/><rect x="10" y="2" width="4" height="9" rx="2" fill="#2F3441"/><rect x="26" y="2" width="4" height="9" rx="2" fill="#2F3441"/><rect x="10" y="19" width="6" height="4" rx="1" fill="#45B97C"/><rect x="18" y="19" width="6" height="4" rx="1" fill="#45B97C"/><rect x="26" y="19" width="4" height="4" rx="1" fill="#45B97C"/><rect x="10" y="26" width="6" height="4" rx="1" fill="#45B97C"/></svg>';
  const SVG_DIAMONDS = '<svg viewBox="0 0 120 64" width="96" aria-hidden="true"><rect x="8" y="12" width="40" height="40" transform="rotate(45 28 32)" fill="#2F3441"/><rect x="62" y="12" width="40" height="40" transform="rotate(45 82 32)" fill="#fff"/></svg>';
  const SVG_SPARK = (x, y, r, c) => `<path d="M${x} ${y - r}C${x + r * 0.15} ${y - r * 0.15} ${x + r * 0.15} ${y - r * 0.15} ${x + r} ${y}C${x + r * 0.15} ${y + r * 0.15} ${x + r * 0.15} ${y + r * 0.15} ${x} ${y + r}C${x - r * 0.15} ${y + r * 0.15} ${x - r * 0.15} ${y + r * 0.15} ${x - r} ${y}C${x - r * 0.15} ${y - r * 0.15} ${x - r * 0.15} ${y - r * 0.15} ${x} ${y - r}Z" fill="${c}"/>`;
  const SVG_ART = `<svg viewBox="0 0 280 250" width="250" aria-hidden="true">
    <circle cx="150" cy="128" r="104" fill="#3A404D" stroke="#45B97C" stroke-width="3.5" stroke-dasharray="1 10" stroke-linecap="round"/>
    <g transform="rotate(9 238 70)"><rect x="205" y="18" width="70" height="92" rx="9" fill="#fff"/><path d="M205 27a9 9 0 0 1 9-9h52a9 9 0 0 1 9 9v10h-70z" fill="#45B97C"/><rect x="216" y="52" width="46" height="6" rx="3" fill="#D4D8E0"/><rect x="216" y="66" width="36" height="6" rx="3" fill="#D4D8E0"/></g>
    <rect x="76" y="62" width="160" height="114" rx="12" fill="#262A33"/><rect x="86" y="72" width="140" height="94" rx="5" fill="#fff"/><path d="M86 77a5 5 0 0 1 5-5h130a5 5 0 0 1 5 5v13H86z" fill="#45B97C"/>
    <circle cx="96" cy="81" r="3" fill="#fff"/><circle cx="106" cy="81" r="3" fill="#E8F5EE"/><circle cx="116" cy="81" r="3" fill="#BFE8D0"/>
    ${[104, 126, 148].map((y) => `<circle cx="101" cy="${y}" r="7" fill="#45B97C"/><path d="m97.5 ${y} 2.5 2.5 4.5-5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/><rect x="114" y="${y - 5}" width="${y === 126 ? 70 : 88}" height="5" rx="2.5" fill="#3A404D"/><rect x="114" y="${y + 3}" width="58" height="4" rx="2" fill="#D4D8E0"/>`).join('')}
    <path d="M60 176h196l-14 17H74z" fill="#C8CDD6"/><rect x="138" y="179" width="40" height="5" rx="2.5" fill="#9AA1AE"/>
    <rect x="196" y="196" width="70" height="14" rx="4" fill="#45B97C"/><rect x="203" y="211" width="68" height="14" rx="4" fill="#fff"/><rect x="194" y="226" width="72" height="14" rx="4" fill="#8FD3AE"/>
    <path d="M58 168 50 205l13-7 6 11 10-36z" fill="#fff"/><circle cx="72" cy="150" r="30" fill="#45B97C"/><circle cx="72" cy="150" r="23" fill="none" stroke="#fff" stroke-width="3"/><path d="m72 134 4.6 9.4 10.4 1.3-7.6 7.2 2 10.2-9.4-5.1-9.4 5.1 2-10.2-7.6-7.2 10.4-1.3z" fill="#fff"/>
    ${SVG_SPARK(40, 48, 9, '#fff')}${SVG_SPARK(268, 150, 7, '#45B97C')}${SVG_SPARK(198, 236, 6, '#45B97C')}${SVG_SPARK(118, 30, 7, '#fff')}
    <rect x="20" y="34" width="14" height="14" transform="rotate(45 27 41)" fill="#fff"/><rect x="38" y="34" width="14" height="14" transform="rotate(45 45 41)" fill="#45B97C"/><circle cx="52" cy="98" r="4" fill="#45B97C"/>
  </svg>`;
  function posterHtml(f) {
    const c = cardState(), g = f.R.all;
    const head = esc(c.pHead || 'Our ICT stars shine').replace(/\b(stars?)\b/i, '<em>$1</em>');
    const when = { today: 'today', yesterday: 'yesterday', week: 'this week', lastweek: 'last week', sweek: 'this sprint week', lastsweek: 'last sprint week', month: 'this month', lastmonth: 'last month' }[S.preset] || 'in this period';
    const rankName = c.pRank === 'overall' ? 'all chosen indicators' : (POSTER_IND.find(([k]) => k === c.pRank) || POSTER_FICO.map(([k, l]) => [`f-${k}`, l]).find(([k]) => k === c.pRank) || [0, 'all chosen indicators'])[1].toLowerCase();
    const chips = [];
    if (c.pMinPlans > 0) chips.push([`${c.pMinPlans}+`, `lesson plans ${when}`]);
    if (c.pMinDc > 0) chips.push([`${c.pMinDc}+`, 'Digital Coach observations']);
    if (f.ficos.length) chips.push(['✓', `${c.pGood ? 'Proficient' : 'Developing'} or better on ${f.ficos.length === 4 ? 'all four' : f.ficos.length === 1 ? 'the chosen' : 'every chosen'} FICO section${f.ficos.length === 1 ? '' : 's'}`]);
    else chips.push(['★', `Top ${f.top.length || c.pN} on ${rankName}`]);
    const tiles = [];
    for (const [k, label] of f.acts) {
      if (k === 'lpDays') continue;   // a per-teacher measure, no school total
      const sub = k === 'plans' ? `${P0(ratio(g.g15, g.teachers))} of teachers used a plan` : k === 'dc' ? `${P0(ratio(g.dcT, g.teachers))} of teachers recorded` : k === 'hitl' ? `${P0(ratio(g.hitlT, g.teachers))} of teachers observed` : '';
      tiles.push(`<div class="pt-tile"><b>${N(g[k] || 0)}</b><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`);
    }
    for (const [k, label] of f.ficos) { const [cls, txt] = pBand(f.fv(g, k)); tiles.push(`<div class="pt-tile ${cls}"><b>${esc(txt)}</b><span>${esc(label)}</span></div>`); }
    const whole = c.pWhole && tiles.length ? `<div class="pt-whole"><div class="pt-whole-h">Whole school · ${N(g.teachers)} primary teachers</div><div class="pt-tiles" style="--t:${tiles.length <= 4 ? tiles.length : 3}">${tiles.join('')}</div></div>` : '';
    const nums = f.acts.slice(0, 3);
    const rows = f.top.map(({ t, g: tg }) => `<div class="pt-row ${f.ficos.length ? '' : 'nofico'}"><div class="pt-rib">${SVG_RIBBON}</div>
      <div class="pt-who"><b>${esc(t.name)}</b><span>${esc(f.sc.name)}</span></div>
      <div class="pt-nums">${nums.map(([k, , short]) => `<div><b>${N(tg[k] || 0)}</b><span>${esc(short)}</span></div>`).join('')}</div>
      ${f.ficos.length ? `<div class="pt-fico">${f.ficos.map(([k, label]) => { const [cls, txt] = pBand(f.fv(tg, k)); return `<div class="pb ${cls}"><small>${esc(label)}</small><b>${esc(txt)}</b></div>`; }).join('')}</div>` : ''}</div>`).join('');
    const art = c.pArt === 'temu' && temuImg ? `<img src="${temuImg}" alt="">` : SVG_ART;
    return `<div class="poster" id="poster">
      <div class="pt-head"><img class="pt-logo" src="/assets/niete-logo.png" alt="NIETE"><div class="pt-date">${SVG_CAL}<div><small>Data from</small><b>${esc(longRange(f.rg.from, f.rg.to))}</b></div></div></div>
      <div class="pt-hero"><div class="pt-hero-txt"><h1>${head}</h1><span class="pt-school">${esc(f.sc.name)}</span><p>${esc(c.pMsg || 'Because of you, excellence in teaching is no longer a goal. It is happening in our classrooms. Thank you.')}</p></div><div class="pt-art">${art}</div></div>
      <div class="pt-chips" style="--n:${chips.length}">${chips.map(([b, l]) => `<div class="pt-chip"><i>${esc(b)}</i><span>${esc(l)}</span></div>`).join('')}</div>
      ${whole}
      ${rows ? `<div class="pt-rows">${rows}</div>` : '<div class="pt-empty">No teacher meets these criteria in this period yet.</div>'}
      ${f.ficos.length && rows ? `<div class="pt-legend"><span>Rating</span><span><i class="pb-dv"></i>Developing</span><span><i class="pb-pr"></i>Proficient</span><span><i class="pb-ex"></i>★ Exemplary</span></div>` : ''}
      <div class="pt-foot">${SVG_DIAMONDS}<div><h2>${esc(c.pFoot || 'Thank you for your continuous dedication and efforts.')}</h2><p>Our students’ learning is our main goal.</p><small>National Institute of Excellence in Teacher Education</small></div></div>
    </div>`;
  }
  function posterCount(f) {
    if (f.eligible) return `${N(f.eligible)} teacher${f.eligible === 1 ? '' : 's'} at this school qualif${f.eligible === 1 ? 'ies' : 'y'}; the poster shows the top ${Math.min(cardState().pN, f.eligible)}.`;
    const why = f.noScore.length ? ` No teacher has a ${f.noScore.join(' or ').toLowerCase()} score in this time frame, so untick ${f.noScore.length === 1 ? 'it' : 'them'} or choose a longer period.` : ' Lower the minimums, untick a FICO section, or choose a longer period.';
    return `No teacher qualifies yet: each needs 60%+ in every chosen FICO section.${why}`;
  }
  function viewPoster() {
    const c = cardState();
    const schools = S.data.schools.map((sc, i) => [i, sc]).filter(([, sc]) => !S.sector || sc.sector === S.sector).sort((a, b) => a[1].name.localeCompare(b[1].name));
    if (c.si === '' || !S.data.schools[+c.si] || (S.sector && S.data.schools[+c.si].sector !== S.sector)) c.si = S.school !== '' ? String(S.school) : String((schools[0] || [0])[0]);
    if (!temuImg && window.temuSnapshot) { try { temuImg = window.temuSnapshot(); } catch (e) { temuImg = null; } }
    const f = posterFacts();
    const nAct = f.acts.length, nFico = f.ficos.length;
    const box = (k, label, full) => `<label><input type="checkbox" data-ppick="${k}" ${c.pInd.has(k) ? 'checked' : full ? 'disabled' : ''}> ${esc(label)}</label>`;
    const rankOpts = [['overall', 'All chosen indicators together'], ...f.acts.map(([k, l]) => [k, l]), ...f.ficos.map(([k, l]) => [`f-${k}`, `${l} (FICO)`])];
    if (!rankOpts.some(([k]) => k === c.pRank)) c.pRank = 'overall';
    const form = `<div class="cm-form">
      <div class="fld"><label for="cm-school">School</label><select class="sel" id="cm-school">${schools.map(([i, sc]) => `<option value="${i}" ${String(i) === c.si ? 'selected' : ''}>${esc(sc.name)} (${esc(sc.sector)})</option>`).join('')}</select></div>
      ${cardPeriodField('Time frame')}
      <div class="fld"><span class="lbl">Activity to show <span class="dim">(up to 3)</span></span><div class="cm-picks cm-grid2">${POSTER_IND.map(([k, l]) => box(k, l, nAct >= 3)).join('')}</div></div>
      <div class="fld"><span class="lbl">FICO sections <span class="dim">(up to 4, shown as a band)</span></span>
        <div class="seg" role="group" aria-label="FICO from"><button type="button" data-psrc="dc" aria-pressed="${c.pSrc === 'dc'}">Digital Coach</button><button type="button" data-psrc="hitl" aria-pressed="${c.pSrc === 'hitl'}">Coach observations</button></div>
        <div class="cm-picks cm-grid2">${POSTER_FICO.map(([k, l]) => box(k, l, nFico >= 4)).join('')}</div></div>
      <div class="cm-two"><div class="fld"><label for="p-rank">Rank teachers by</label><select class="sel" id="p-rank">${rankOpts.map(([k, l]) => `<option value="${k}" ${c.pRank === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="fld"><label for="p-n">Teachers on the poster</label><select class="sel" id="p-n">${[1, 2, 3, 4, 5].map((n) => `<option ${c.pN === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
      <div class="cm-two"><div class="fld"><label for="p-minplans">At least … lesson plans</label><input class="inp" type="number" id="p-minplans" min="0" max="999" value="${c.pMinPlans}"></div>
        <div class="fld"><label for="p-mindc">At least … DC recordings</label><input class="inp" type="number" id="p-mindc" min="0" max="999" value="${c.pMinDc}"></div></div>
      <label class="cm-temu"><input type="checkbox" id="p-good" ${c.pGood ? 'checked' : ''} ${nFico ? '' : 'disabled'}> Stricter: Proficient (70%+) on every chosen FICO section</label>
      <label class="cm-temu"><input type="checkbox" id="p-whole" ${c.pWhole ? 'checked' : ''}> Show whole-school figures</label>
      <div class="fld"><label for="p-head">Headline</label><input class="inp" id="p-head" maxlength="40" placeholder="Our ICT stars shine" value="${esc(c.pHead)}"></div>
      <div class="fld"><label for="p-msg">Message</label><textarea class="inp" id="p-msg" rows="3" maxlength="200" placeholder="Because of you, excellence in teaching is no longer a goal. It is happening in our classrooms. Thank you.">${esc(c.pMsg)}</textarea></div>
      <div class="fld"><label for="p-foot">Closing line</label><input class="inp" id="p-foot" maxlength="80" placeholder="Thank you for your continuous dedication and efforts." value="${esc(c.pFoot)}"></div>
      <div class="fld"><span class="lbl">Picture</span><div class="seg" role="group" aria-label="Picture"><button type="button" data-part="art" aria-pressed="${c.pArt === 'art'}">Illustration</button><button type="button" data-part="temu" aria-pressed="${c.pArt === 'temu'}" ${temuImg ? '' : 'disabled'}>TEMU</button></div></div>
      <p class="note">A teacher appears only with 60% or more (Developing or better) in every chosen FICO section; a section with no score in the time frame does not count. The poster names this school’s top teachers, shows FICO only as a band, never as a score, and saves nothing.</p>
    </div>`;
    const prev = `<div class="cm-prev"><div class="poster-wrap" id="poster-wrap">${posterHtml(f)}</div><p class="note" id="p-count">${esc(posterCount(f))}</p>
      <div class="row"><button class="btn dark" type="button" data-psave>Download poster</button>${navigator.canShare ? '<button class="btn" type="button" data-pshare>Share…</button>' : ''}</div></div>`;
    return card('c-cards', 'Appreciation cards', 'A school stars poster: pick a school, a time frame and the indicators, and the school’s top teachers appear with the whole school’s figures.', `<div class="cm">${form}${prev}</div>`, cardModeSeg());
  }
  function refreshPoster() { const f = posterFacts(); if ($('#poster-wrap')) { $('#poster-wrap').innerHTML = posterHtml(f); $('#p-count').textContent = posterCount(f); } }
  async function posterSave(share) {
    const el = $('#poster'), wrap = $('#poster-wrap');
    if (!el || !window.htmlToImage) return;
    const name = `School stars - ${S.data.schools[+cardState().si].name}.png`.replace(/[\\/:*?"<>|]/g, '');
    const z = wrap.style.zoom; wrap.style.zoom = '1';
    let blob;
    try { blob = await window.htmlToImage.toBlob(el, { pixelRatio: 3, cacheBust: true }); } finally { wrap.style.zoom = z; }
    if (share) {
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'School stars' }); } catch (e) { /* cancelled */ } return; }
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function refreshCard() { const f = cardFacts(); if (f && $('#acard-wrap')) $('#acard-wrap').innerHTML = cardHtml(f); }
  async function cardImage() {
    const el = $('#acard'), wrap = $('#acard-wrap');
    const z = wrap.style.zoom; wrap.style.zoom = '1';
    try { return await window.htmlToImage.toBlob(el, { pixelRatio: 2, cacheBust: true }); } finally { wrap.style.zoom = z; }
  }
  async function cardSave(share) {
    const f = cardFacts();
    if (!f || !window.htmlToImage) return;
    const name = `Appreciation card - ${f.name}.png`.replace(/[\\/:*?"<>|]/g, '');
    const blob = await cardImage();
    if (share) {
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Appreciation card' }); } catch (e) { /* cancelled */ } return; }
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------- middle & high training ----------
  // Every ICT teacher whose level includes MIDDLE or HIGH, in any combination (primary too), from their own roster
  // (data.mh, the main roster is primary only), all time. Each partner on its own, never one blended completion
  // figure; I-SAPS apart from the "all levels" figure (training-query-rules.md §4, §4b). Certified = holds that level's
  // certificate. Sector and school filters apply; the period does not (training is all time).
  // the programme names teachers see on the portal's Training programmes tab (owner, 2026-11-05)
  const MH_VENDOR = { TALEEMABAD: 'NIETE Trainings', OXBRIDGE: 'Game-Based Teaching (GBTLA)', BEACONHOUSE: 'AI-Powered Subject Pedagogy', ISAPS: 'Teacher Development Programme' };
  const MH_COMBOS = [['M', 'Middle'], ['H', 'High'], ['MH', 'Middle + High'], ['PM', 'Primary + Middle'], ['PH', 'Primary + High'], ['PMH', 'Primary + Middle + High']];
  const mhComboName = (c) => (MH_COMBOS.find((x) => x[0] === c) || [c, c])[1];
  // Level tags chosen in the tick-box dropdown; none ticked = all of them.
  const mhTags = () => (S.mhTags = S.mhTags || []);
  const mhTagText = () => { const t = mhTags(); return !t.length || t.length === MH_COMBOS.length ? 'All level tags' : t.length <= 2 ? MH_COMBOS.filter(([k]) => t.includes(k)).map(([, l]) => l).join(', ') : `${t.length} level tags`; };
  // Trainings chosen in the second dropdown (vendor keys); none ticked = all of them.
  const mhTrain = () => (S.mhTrain = S.mhTrain || []);
  const mhTrainText = () => { const t = mhTrain(); return !t.length ? 'All trainings' : t.length <= 2 ? MH_ORDER.filter((v) => t.includes(v)).map((v) => MH_VENDOR[v] || v).join(', ') : `${t.length} trainings`; };
  // A tick-box dropdown (none ticked = all), kept open while ticking. key is the S.* array it edits; opts [[value, label, count?]].
  function msel(id, key, text, opts) {
    const cur = S[key] || [];
    return `<details class="msel" id="${id}" ${S.mselOpen === id ? 'open' : ''}><summary class="sel">${esc(text)}</summary>
      <div class="msel-p" role="group" aria-label="${esc(text)}">${opts.map(([v, l, n]) => `<label><input type="checkbox" data-msel="${key}" value="${esc(v)}" ${cur.includes(v) ? 'checked' : ''}> ${esc(l)}${n === undefined ? '' : ` <span class="dim">${N(n)}</span>`}</label>`).join('')}
        <div class="row msel-a"><button class="dl" type="button" data-mselall="${key}" ${cur.length ? '' : 'disabled'}>Show all</button></div></div></details>`;
  }
  function mhLevelName(l) {
    if (l.vendor === 'TALEEMABAD') return `NIETE ${LEVELS[l.order] || `level ${l.order}`}`;
    if (l.vendor === 'OXBRIDGE') return MH_VENDOR.OXBRIDGE;
    if (l.vendor === 'BEACONHOUSE') return `${MH_VENDOR.BEACONHOUSE} Level ${l.order}`;
    if (l.vendor === 'ISAPS') return `${MH_VENDOR.ISAPS} Level ${l.order + 1}`;
    return `${l.vendor} level ${l.order}`;
  }
  // A training is done when every level is certified, except AI-Powered Subject Pedagogy (Beaconhouse), whose four
  // levels are alternatives: a certificate in any one completes it (owner, 2026-11-05).
  const MH_ANY_LEVEL = ['BEACONHOUSE'];
  function mhDone(v, L, certs) {
    const lv = L.filter((l) => l.vendor === v);
    return lv.length > 0 && (MH_ANY_LEVEL.includes(v) ? lv.some((l) => certs.includes(l.id)) : lv.every((l) => certs.includes(l.id)));
  }
  function mhGroup(list, L) {
    const core = L.filter((l) => l.vendor !== 'ISAPS'), isaps = L.filter((l) => l.vendor === 'ISAPS');
    const vendors = [...new Set(core.map((l) => l.vendor))];
    const g = { teachers: list.length, schools: new Set(list.map((t) => t[0])).size, onProg: 0, didMod: 0, certAny: 0, allCore: 0, isapsMod: 0, isapsCert: 0, lv: {}, vend: {} };
    for (const l of L) g.lv[l.id] = { mod: 0, full: 0, cert: 0 };
    for (const v of vendors) g.vend[v] = 0;
    for (const [, , , on, mods, certs] of list) {
      if (on) g.onProg++;
      if (core.some((l) => mods[l.id])) g.didMod++;
      if (core.some((l) => certs.includes(l.id))) g.certAny++;
      if (vendors.length && vendors.every((v) => mhDone(v, core, certs))) g.allCore++;
      if (isaps.some((l) => mods[l.id])) g.isapsMod++;
      if (isaps.some((l) => certs.includes(l.id))) g.isapsCert++;
      for (const v of vendors) if (mhDone(v, core, certs)) g.vend[v]++;
      for (const l of L) { const x = g.lv[l.id]; if (mods[l.id]) x.mod++; if (l.modules && mods[l.id] >= l.modules) x.full++; if (certs.includes(l.id)) x.cert++; }
    }
    return g;
  }
  const mhLevels = (M) => M.levels.filter((l) => !mhTrain().length || mhTrain().includes(l.vendor)).sort((a, b) => MH_ORDER.indexOf(a.vendor) - MH_ORDER.indexOf(b.vendor) || a.order - b.order);
  const MH_ORDER = ['TALEEMABAD', 'OXBRIDGE', 'BEACONHOUSE', 'ISAPS'];
  // The teachers in the filters, as [index, teacher]: sector, school (matched by EMIS) and the level tag.
  // The school chosen with this page's own search (S.mhSch = index in M.schools; owner request 2026-11-12: the top School
  // filter lists only schools with primary teachers, so a middle/high-only school such as EMIS 251 could not be picked).
  const mhPicked = () => (S.mhSch !== undefined && S.mhSch !== null && S.mhSch !== '' && S.data.mh.schools[+S.mhSch] ? +S.mhSch : null);
  const mhSelEmis = () => (mhPicked() !== null ? String(S.data.mh.schools[mhPicked()][0]) : S.school !== '' ? String(S.data.schools[+S.school].emis) : null);
  function mhSearchResults() {
    const M = S.data.mh, q = String(S.mhQ || '').trim().toLowerCase();
    if (!q) return '';
    const n = new Map(); for (const t of M.teachers) n.set(t[0], (n.get(t[0]) || 0) + 1);
    const hits = M.schools.map((s, i) => [i, s]).filter(([, s]) => String(s[0]).toLowerCase().includes(q) || String(s[2]).toLowerCase().includes(q))
      .sort((a, b) => (String(a[1][0]) === q ? -1 : 0) - (String(b[1][0]) === q ? -1 : 0) || String(a[1][2]).localeCompare(String(b[1][2])));
    if (!hits.length) return `<p class="note">No middle or high school matches “${esc(S.mhQ)}”.</p>`;
    return `<div class="mh-hits">${hits.slice(0, 12).map(([i, s]) => `<button type="button" class="mh-hit" data-mhsch="${i}"><b>${esc(s[2])}</b> <span class="dim">EMIS ${esc(s[0])} · ${esc(s[1])} · ${N(n.get(i) || 0)} middle &amp; high teachers</span></button>`).join('')}</div>${hits.length > 12 ? `<p class="note">${N(hits.length - 12)} more — type more of the name or the EMIS.</p>` : ''}`;
  }
  function mhSearchBox() {
    const p = mhPicked(), sc = p !== null ? S.data.mh.schools[p] : null;
    return `<div class="mh-s"><label class="fb-l" for="mhq">Find a school</label><input class="inp" id="mhq" type="search" autocomplete="off" placeholder="School name or EMIS, e.g. 251 or G-9/4" value="${esc(S.mhQ || '')}">
      ${sc ? `<span class="mh-pick">Showing <b>${esc(sc[2])}</b> <span class="dim">EMIS ${esc(sc[0])} · ${esc(sc[1])}</span> <button type="button" class="x" data-mhsch="" aria-label="Show all schools again" title="Show all schools again">×</button></span>` : ''}
      <div id="mhq-res">${mhSearchResults()}</div></div>`;
  }
  function mhScope(extra) {
    const M = S.data.mh, selEmis = mhSelEmis();
    return M.teachers.map((t, i) => [i, t]).filter(([, t]) => {
      const sc = M.schools[t[0]];
      return (!S.sector || sc[1] === S.sector) && (!selEmis || sc[0] === selEmis) && (!mhTags().length || mhTags().includes(t[2])) && (!extra || extra(t, sc));
    });
  }
  function mhKpis(g, L) {
    const core = L.filter((l) => l.vendor !== 'ISAPS'), vendors = [...new Set(core.map((l) => l.vendor))], isaps = L.some((l) => l.vendor === 'ISAPS');
    const of = (n) => `${N(n)} of ${N(g.teachers)}`;
    return `<div class="kpis">${kpi('Middle & high teachers', N(g.teachers), `in ${N(g.schools)} school${g.schools === 1 ? '' : 's'}`)}
      ${kpi('On the programme', P0(ratio(g.onProg, g.teachers)), of(g.onProg))}
      ${core.length ? kpiP('Finished a module', ratio(g.didMod, g.teachers), of(g.didMod)) + kpiP('Hold a certificate', ratio(g.certAny, g.teachers), of(g.certAny)) : ''}
      ${vendors.map((v) => kpiP(`${MH_VENDOR[v]} done`, ratio(g.vend[v], g.teachers), of(g.vend[v]))).join('')}
      ${isaps ? kpiP(`${MH_VENDOR.ISAPS} certified`, ratio(g.isapsCert, g.teachers), of(g.isapsCert)) : ''}</div>`;
  }
  // Columns for sector / school rows ({g}) or teacher rows ({t}), in the dashboard's coverage-bar style.
  function mhCols(level, L) {
    const core = L.filter((l) => l.vendor !== 'ISAPS'), vendors = [...new Set(core.map((l) => l.vendor))], isaps = L.some((l) => l.vendor === 'ISAPS');
    const share = (k, label, f, title) => ({ k, label, num: true, title, val: (r) => ratio(f(r.g), r.g.teachers), fmt: (r) => `${cov(ratio(f(r.g), r.g.teachers))} <span class="dim">${N(f(r.g))}</span>` });
    if (level !== 'teacher') {
      return [
        { k: 'name', label: level === 'sector' ? 'Sector' : 'School', val: (r) => r.name, fmt: (r) => `${esc(r.name)}${r.emis ? ` <span class="dim">EMIS ${esc(r.emis)}</span>` : ''}` },
        { k: 'teachers', label: 'Middle & high teachers', num: true, val: (r) => r.g.teachers, fmt: (r) => N(r.g.teachers) },
        { k: 'on', label: 'On the programme', num: true, title: 'Enrolled: the middle/high training is assigned to the teacher (whole-number %, no band: enrolment is not performance)', val: (r) => ratio(r.g.onProg, r.g.teachers), fmt: (r) => `${P0(ratio(r.g.onProg, r.g.teachers))} <span class="dim">${N(r.g.onProg)}</span>` },
        ...(core.length ? [share('mod', 'Finished a module', (g) => g.didMod, `At least one module of ${core.map((l) => mhLevelName(l)).join(', ')}`),
          share('cert', 'Hold a certificate', (g) => g.certAny, 'At least one of those levels certified')] : []),
        ...vendors.map((v) => share(`v-${v}`, `${MH_VENDOR[v]} done`, (g) => g.vend[v], MH_ANY_LEVEL.includes(v) ? `Certified on any one ${MH_VENDOR[v]} level` : `Certified on every ${MH_VENDOR[v]} level`)),
        ...(vendors.length > 1 ? [share('all', `All ${vendors.length} trainings done`, (g) => g.allCore, `Done on every chosen training (the ${MH_VENDOR.ISAPS} is apart)`)] : []),
        ...(isaps ? [share('isaps', `${MH_VENDOR.ISAPS} certified`, (g) => g.isapsCert, 'At least one level certified; shown on its own (different pass marks, composite certificate)')] : []),
      ];
    }
    // one column for a training whose levels are alternatives: certified on any level, else the furthest level reached
    const anyCell = (v) => {
      const lv = L.filter((l) => l.vendor === v);
      const best = (t) => lv.map((l) => [l, t[4][l.id] || 0]).sort((a, b) => b[1] / b[0].modules - a[1] / a[0].modules)[0];
      return { k: `v-${v}`, label: MH_VENDOR[v], num: true, title: `${MH_VENDOR[v]}: certified on any level, or the furthest level reached`,
        val: (r) => (lv.some((l) => r.t[5].includes(l.id)) ? 1e6 : best(r.t)[1] / best(r.t)[0].modules),
        fmt: (r) => {
          const c = lv.filter((l) => r.t[5].includes(l.id));
          if (c.length) return `<span class="yes">✓ Certified</span> <span class="dim">Level ${c.map((l) => l.order).join(', ')}</span>`;
          const [l, m] = best(r.t);
          return m ? `${N(m)}<span class="dim">/${N(l.modules)} · L${l.order}</span>` : '<span class="zero">—</span>';
        } };
    };
    const lvCell = (l) => ({ k: `l${l.id}`, label: mhLevelName(l), num: true, title: `${mhLevelName(l)}: certified, or modules finished of ${l.modules}`,
      val: (r) => (r.t[5].includes(l.id) ? 1e6 : r.t[4][l.id] || 0),
      fmt: (r) => (r.t[5].includes(l.id) ? '<span class="yes">✓ Certified</span>' : r.t[4][l.id] ? `${N(r.t[4][l.id])}<span class="dim">/${N(l.modules)}</span>` : '<span class="zero">—</span>') });
    return [
      { k: 'name', label: 'Teacher', val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'tag', label: 'Level tag', val: (r) => mhComboName(r.t[2]), fmt: (r) => esc(mhComboName(r.t[2])) },
      { k: 'on', label: 'On the programme', num: true, val: (r) => r.t[3], fmt: (r) => yn(r.t[3]) },
      ...(vendors.length ? [{ k: 'done', label: `Trainings done (of ${vendors.length})`, num: true, val: (r) => vendors.filter((v) => mhDone(v, core, r.t[5])).length, fmt: (r) => N(vendors.filter((v) => mhDone(v, core, r.t[5])).length) }] : []),
      ...MH_ORDER.flatMap((v) => (MH_ANY_LEVEL.includes(v) ? (L.some((l) => l.vendor === v) ? [anyCell(v)] : []) : L.filter((l) => l.vendor === v).map(lvCell))),
    ];
  }
  const mhTeacherRows = (list) => list.map(([i, t]) => ({ key: i, t, name: t[1] }));
  function mhGroupRows(list, by, L) {
    const M = S.data.mh, m = new Map();
    for (const x of list) { const k = by(x[1]); if (!m.has(k)) m.set(k, []); m.get(k).push(x[1]); }
    return [...m.entries()].map(([k, ts]) => (typeof k === 'number'
      ? { key: k, name: M.schools[k][2], emis: M.schools[k][0], g: mhGroup(ts, L) }
      : { key: k, name: k, g: mhGroup(ts, L) }));
  }
  function viewMh() {
    const M = S.data.mh;
    if (!M) return card('c-mh', 'Middle & high training', '', '<p class="note">Middle & high training could not be loaded in the last refresh. It will appear after the next one.</p>');
    const L = mhLevels(M), core = L.filter((l) => l.vendor !== 'ISAPS');
    const list = mhScope(), g = mhGroup(list.map((x) => x[1]), L);
    const level = mhSelEmis() !== null ? 'teacher' : S.sector ? 'school' : 'sector';
    const rows = level === 'teacher' ? mhTeacherRows(list) : mhGroupRows(list, level === 'school' ? (t) => t[0] : (t) => M.schools[t[0]][1], L);
    const onRow = (k) => modalOpen(level === 'sector' ? { kind: 'mhsector', key: k } : level === 'school' ? { kind: 'mhschool', key: +k } : { kind: 'mhteacher', key: +k });
    // counts per tag inside the sector / school filters, whatever is ticked
    const selEmis = mhSelEmis();
    const tagN = (k) => M.teachers.filter((t) => t[2] === k && (!S.sector || M.schools[t[0]][1] === S.sector) && (!selEmis || M.schools[t[0]][0] === selEmis)).length;
    const filters = `<div class="row mh-f">${msel('mhtags', 'mhTags', mhTagText(), MH_COMBOS.map(([k, l]) => [k, l, tagN(k)]))}${msel('mhtrain', 'mhTrain', mhTrainText(), MH_ORDER.filter((v) => M.levels.some((l) => l.vendor === v)).map((v) => [v, MH_VENDOR[v] || v]))}</div>${mhSearchBox()}`;
    const head = card('c-mh', `Middle & high training · ${mhPicked() !== null ? esc(M.schools[mhPicked()][2]) : scopeName()}${mhTagText() !== 'All level tags' ? ` · ${mhTagText()}` : ''}${mhTrain().length ? ` · ${mhTrainText()}` : ''} · all time`,
      `Every teacher whose level includes <b>Middle</b> or <b>High</b>, in any combination (Primary too). Levels shown: ${L.map((l) => esc(mhLevelName(l))).join(', ')}. The <b>${MH_VENDOR.ISAPS}</b> is always shown on its own: its pass marks and composite certificate are not comparable. <b>Done</b> = certified on every level of that training; for <b>${MH_VENDOR.BEACONHOUSE}</b>, any one of its levels. Use the two filters to pick level tags and trainings. Training is all time, so the period filter does not apply.`,
      mhKpis(g, L), filters);
    const byLevel = card('c-mh-t', `By ${level}`, level === 'teacher' ? 'Each level shows ✓ Certified, or modules finished of the level’s total. Click a teacher for their progress. Contains teacher names — internal use only.' : `Click a ${level} to see its ${level === 'sector' ? 'schools' : 'teachers'}.`,
      rows.length ? table('mht', mhCols(level, L), rows, { level, onRow, rowKey: (r) => r.key, foot: level === 'teacher' ? null : { g, name: 'Total' } })
        : '<p class="note">No middle or high teachers here. The School filter at the top lists schools with primary teachers; use <b>Find a school</b> above to pick any middle or high school.</p>');

    // analytics: per training level, per level tag
    const lrows = L.map((l) => ({ key: l.id, l, x: g.lv[l.id] }));
    const pct = (k, label, f, title) => ({ k, label, num: true, title, val: (r) => ratio(f(r), g.teachers), fmt: (r) => `${cov(ratio(f(r), g.teachers))} <span class="dim">${N(f(r))}</span>` });
    const levels = card('c-mh-l', 'By training level', `Share of the ${N(g.teachers)} middle & high teachers in view. A teacher can finish every module and not be certified yet (NIETE needs the grand quiz).`,
      table('mhl', [
        { k: 'name', label: 'Level', val: (r) => L.indexOf(r.l), fmt: (r) => `${esc(mhLevelName(r.l))}${r.l.vendor === 'ISAPS' ? ' <span class="dim">(on its own)</span>' : ''}` },
        { k: 'mods', label: 'Modules', num: true, val: (r) => r.l.modules, fmt: (r) => N(r.l.modules) },
        { k: 'pass', label: 'Pass mark', num: true, title: 'The partner’s pass mark for the level', val: (r) => r.l.pass, fmt: (r) => `${r.l.pass}%` },
        pct('mod', 'Finished a module', (r) => r.x.mod), pct('full', 'Finished every module', (r) => r.x.full), pct('cert', 'Certified', (r) => r.x.cert),
      ], lrows, { noLegend: true }));
    const tagRows = MH_COMBOS.map(([k, l]) => ({ key: k, name: l, g: mhGroup(list.map((x) => x[1]).filter((t) => t[2] === k), L) })).filter((r) => r.g.teachers);
    const tags = tagRows.length < 2 ? '' : card('c-mh-c', 'By level tag', 'The level tags on each teacher’s account. Teachers tagged Primary as well also count in primary training.',
      table('mhc', mhCols('sector', L).map((c, i) => (i === 0 ? { ...c, label: 'Level tag' } : c)), tagRows, { level: 'sector', foot: { g, name: 'Total' } }));
    return head + byLevel + levels + tags;
  }
  // Popups, as on the other tabs: a sector's schools, a school's teachers, one teacher's levels.
  function mhModal(v) {
    const M = S.data.mh, L = mhLevels(M), core = L.filter((l) => l.vendor !== 'ISAPS');
    if (v.kind === 'mhsector') {
      const list = mhScope((t, sc) => sc[1] === v.key), g = mhGroup(list.map((x) => x[1]), L);
      return { title: v.key, sub: `Sector · ${N(g.schools)} schools · ${N(g.teachers)} middle & high teachers · all time`,
        html: `<section class="card" id="m-mh1"><div class="card-h"><h2>Schools in ${esc(v.key)}</h2><button class="dl" data-dl="m-mh1">Download image</button></div>${mhKpis(g, L)}
          <p class="note">Click a school to see its teachers.</p>${table('m-mhs', mhCols('school', L), mhGroupRows(list, (t) => t[0], L), { level: 'school', onRow: (k) => modalOpen({ kind: 'mhschool', key: +k }), rowKey: (r) => r.key, foot: { g, name: 'Total' } })}</section>` };
    }
    if (v.kind === 'mhschool') {
      const sc = M.schools[v.key], list = mhScope((t) => t[0] === v.key), g = mhGroup(list.map((x) => x[1]), L);
      return { title: sc[2], sub: `EMIS ${sc[0]}${MS.length > 1 ? '' : ` · ${sc[1]}`} · ${N(g.teachers)} middle & high teachers · all time`,
        html: `<section class="card" id="m-mh2"><div class="card-h"><h2>Teachers</h2><button class="dl" data-dl="m-mh2">Download image</button></div>${mhKpis(g, L)}
          <p class="note">Each level shows ✓ Certified, or modules finished of the level’s total. Click a teacher for their progress. Contains teacher names — internal use only.</p>
          ${table('m-mht', mhCols('teacher', L), mhTeacherRows(list), { level: 'teacher', onRow: (k) => modalOpen({ kind: 'mhteacher', key: +k }), rowKey: (r) => r.key })}</section>` };
    }
    const t = M.teachers[v.key], sc = M.schools[t[0]];
    const vendors = [...new Set(core.map((l) => l.vendor))], done = vendors.filter((vv) => mhDone(vv, core, t[5])).length, mods = L.reduce((a, l) => a + (t[4][l.id] || 0), 0);
    const rows = L.map((l) => ({ key: l.id, l, m: t[4][l.id] || 0, c: t[5].includes(l.id) }));
    return { title: t[1], sub: `${MS.length > 1 ? '' : `${sc[2]} · ${sc[1]} · `}${mhComboName(t[2])} · all time`,
      html: `<section class="card" id="m-mh3"><div class="card-h"><h2>Training progress</h2><button class="dl" data-dl="m-mh3">Download image</button></div>
        <div class="kpis">${kpi('On the middle/high programme', t[3] ? 'Yes' : 'No', '')}${vendors.length ? kpi('Trainings done', `${N(done)} of ${N(vendors.length)}`, L.some((l) => l.vendor === 'ISAPS') ? `${MH_VENDOR.ISAPS} apart` : '') : ''}${kpi('Modules finished', N(mods), mhTrain().length ? 'chosen trainings' : 'all levels')}
          ${L.some((l) => l.vendor === 'ISAPS') ? kpi(`${MH_VENDOR.ISAPS}`, `${N(L.filter((l) => l.vendor === 'ISAPS' && t[5].includes(l.id)).length)} certified`, `of ${N(L.filter((l) => l.vendor === 'ISAPS').length)} levels`) : ''}</div>
        ${table('m-mhl', [
          { k: 'name', label: 'Level', val: (r) => L.indexOf(r.l), fmt: (r) => `${esc(mhLevelName(r.l))}${r.l.vendor === 'ISAPS' ? ' <span class="dim">(on its own)</span>' : ''}` },
          { k: 'm', label: 'Modules finished', num: true, val: (r) => r.m, fmt: (r) => `${cov(ratio(r.m, r.l.modules))} <span class="dim">${N(r.m)} of ${N(r.l.modules)}</span>` },
          { k: 'c', label: 'Certified', num: true, val: (r) => (r.c ? 1 : 0), fmt: (r) => yn(r.c) },
        ], rows, { noLegend: true })}</section>` };
  }

  // ---------- sector league ----------
  // Calc.sectorLeague: each full week, sectors ranked on five measures (6 points for 1st ... 1 for 6th). The table is
  // animated: rows slide to their new places (transform), numbers count up, arrows bounce or shake, and "Play season"
  // replays every week since August. The week controls repaint the rows in place (lgPaint), without a full render, so
  // the movement shows. Reduced motion: no movement (CSS and lgMotion()). Owner request 2026-11-10.
  const LG_M = { lp: ['LP reach', 'var(--a1)'], dc: ['DC coverage', 'var(--a3)'], hitl: ['HITL coverage', 'var(--a2)'], dcfico: ['DC classroom practice', 'var(--a4)'], ex: ['Exam generator', 'var(--a5)'] };
  const lgMotion = () => !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let lgTimer = null;
  function lgStop(pause) { S.lgPaused = !!pause && !!lgTimer; if (lgTimer) { clearInterval(lgTimer); lgTimer = null; } const b = document.querySelector('[data-lgw="play"]'); if (b) b.textContent = '▶ Play season'; }
  const lgData = () => { if (!S.lgCache || S.lgCache.P !== S.P) S.lgCache = { P: S.P, L: Calc.sectorLeague(S.P) }; return S.lgCache.L; };
  const lgWeekText = (w) => `Week of ${nice(w.mon)} – ${niceY(w.end)}`;
  const lgOrder = (w) => (S.lgView === 'season' ? w.rows.slice().sort((a, b) => a.seasonPos - b.seasonPos) : w.rows);
  function lgPrevSeasonPos(L, i, sector) { const p = L.weeks[i - 1]; return p ? p.rows.find((r) => r.sector === sector).seasonPos : null; }
  // the cells of one row for week i
  function lgCells(L, i, r) {
    const season = S.lgView === 'season';
    const pos = season ? r.seasonPos : r.pos;
    const prev = season ? lgPrevSeasonPos(L, i, r.sector) : r.prevPos;
    const mv = prev === null ? 0 : prev - pos;
    const arrow = mv > 0 ? `<span class="lg-mv up" title="Up ${mv} from ${prev}">▲${mv}</span>` : mv < 0 ? `<span class="lg-mv dn" title="Down ${-mv} from ${prev}">▼${-mv}</span>` : '<span class="lg-mv eq" title="Same place">–</span>';
    const w = L.weeks[i];
    const top = Math.max(0, ...w.rows.map((x) => (season ? (lgPrevSeasonPos(L, i, x.sector) ?? x.seasonPos) - x.seasonPos : x.move)));
    const climber = top >= 2 && mv === top;   // the week's biggest climb, if 2 places or more
    const bar = Object.keys(LG_M).map((m) => `<i style="width:${((100 * r.parts[m].pts) / L.max).toFixed(2)}%;background:${LG_M[m][1]}" title="${esc(`${LG_M[m][0]}: ${r.parts[m].v === null ? 'no figure' : P1(r.parts[m].v)} · ${r.parts[m].rank ? `${r.parts[m].rank}${['st', 'nd', 'rd'][r.parts[m].rank - 1] || 'th'}` : '—'} · ${r.parts[m].pts} pts`)}"></i>`).join('');
    const form = r.form.map((p, k) => `<i class="${p <= 2 ? 'g' : p >= L.sectors.length - 1 ? 'r' : 'y'}" title="${esc(`${k === r.form.length - 1 ? 'This week' : `${r.form.length - 1 - k} week${r.form.length - 1 - k === 1 ? '' : 's'} before`}: ${p}${['st', 'nd', 'rd'][p - 1] || 'th'}`)}">${p}</i>`).join('');
    return { pos, mv, html: `<span class="lg-pos">${pos}</span>${arrow}
      <span class="lg-name"><b>${esc(r.sector)}</b>${pos === 1 ? '<span class="lg-crown" title="Top of the table">👑</span>' : ''}${climber ? '<span class="lg-climb" title="Biggest climber">🔥 Climber</span>' : ''}</span>
      <span class="lg-bar" aria-hidden="true">${bar}</span>
      <span class="lg-n lg-pts" data-to="${season ? r.season : r.pts}">${season ? r.season : r.pts}</span>
      <span class="lg-n lg-sea">${season ? r.pts : r.season}</span>
      <span class="lg-n">${r.wins}</span>
      <span class="lg-form">${form}</span>
      <span class="lg-n lg-best">${r.best}</span>` };
  }
  function viewLeague() {
    if (!S.data.obs || !S.data.lp) return card('c-lg', 'Sector league', '', '<p class="note">Lesson plans or observations could not be loaded in the last refresh. The league will appear after the next one.</p>');
    const L = lgData();
    if (!L.weeks.length) return card('c-lg', 'Sector league', '', '<p class="note">No full week yet.</p>');
    if (S.lgWeek === undefined || S.lgWeek >= L.weeks.length) S.lgWeek = L.weeks.length - 1;
    const i = S.lgWeek, w = L.weeks[i], season = S.lgView === 'season';
    const head = `<div class="lg-row lg-head"><span>#</span><span></span><span>Sector</span><span>Points by measure</span><span class="lg-n">${season ? 'Season' : 'Pts'}</span><span class="lg-n">${season ? 'Week' : 'Season'}</span><span class="lg-n" title="Weeks at the top">Wins</span><span>Form</span><span class="lg-n" title="Best position so far">Best</span></div>`;
    const rows = lgOrder(w).map((r) => { const c = lgCells(L, i, r); return `<button type="button" class="lg-row${S.lgSel === r.sector ? ' sel' : ''}${c.pos === 1 ? ' top' : ''}" data-lgsec="${esc(r.sector)}" style="--y:${c.pos - 1}">${c.html}</button>`; }).join('');
    const legend = `<div class="lg-legend">${Object.entries(LG_M).map(([, [l, c]]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join('')}</div>`;
    const ctl = `<div class="lg-ctl">
        <div class="seg" role="group" aria-label="Table">${[['week', 'This week'], ['season', 'Season table']].map(([k, l]) => `<button type="button" data-lgv="${k}" aria-pressed="${(S.lgView || 'week') === k}">${l}</button>`).join('')}</div>
        <div class="lg-wk"><button type="button" class="btn" data-lgw="prev" aria-label="Previous week">◀</button>
          <input type="range" id="lg-range" min="0" max="${L.weeks.length - 1}" value="${i}" aria-label="Week">
          <button type="button" class="btn" data-lgw="next" aria-label="Next week">▶</button>
          <button type="button" class="btn dark" data-lgw="play">${lgTimer ? '❚❚ Pause' : '▶ Play season'}</button></div></div>`;
    const tableCard = card('c-lg', 'Sector league',
      `Every full week (Monday–Sunday) each sector is ranked on five measures — the share of its primary teachers who used a lesson plan, recorded a DC lesson, were observed by a coach and got an exam paper, and its average DC classroom-practice score. 1st on a measure earns ${L.sectors.length} points, last earns 1 (ties share the higher points), so a week is out of ${L.max}. Arrows compare with the week before; form = the last 5 weeks (green top 2, red bottom 2). Holiday weeks with no activity are skipped. Press ▶ Play season to replay every week since August. Click a sector for its points.`,
      `<div class="lg-week" id="lg-wtxt">${esc(lgWeekText(w))}${i === L.weeks.length - 1 ? ' <span class="lg-latest">latest</span>' : ''}</div>
       <div class="lg-tbl">${head}<div class="lg-rows" id="lg-rows" style="--n:${L.sectors.length}">${rows}</div></div>${legend}`, ctl);
    return tableCard + `<div id="lg-detail">${lgDetail(L, i)}</div>` + lgBump(L, i);
  }
  // one sector's points for the week
  function lgDetail(L, i) {
    const w = L.weeks[i];
    const sel = w.rows.find((r) => r.sector === S.lgSel) || w.rows[0];
    const rows = Object.entries(LG_M).map(([m, [l, c]]) => {
      const x = sel.parts[m];
      const best = w.rows.slice().sort((a, b) => (b.parts[m].v ?? -1) - (a.parts[m].v ?? -1))[0];
      return `<div class="lg-d"><span class="lg-dk" style="--c:${c}">${esc(l)}</span><b>${x.v === null ? '—' : P1(x.v)}</b><span class="lg-dr">${x.rank ? `${x.rank}${['st', 'nd', 'rd'][x.rank - 1] || 'th'} of ${L.sectors.length}` : 'no figure'}</span><span class="lg-dp">${x.pts} pts</span><span class="dim">${best.sector === sel.sector ? 'best this week' : `best: ${esc(best.sector)} ${P1(best.parts[m].v)}`}</span></div>`;
    }).join('');
    return card('c-lg-d', `${sel.sector} · ${lgWeekText(w).replace(/^Week/, 'week')}`, `${sel.pos}${['st', 'nd', 'rd'][sel.pos - 1] || 'th'} with ${sel.pts} of ${L.max} points · season ${N(sel.season)} points (${sel.seasonPos}${['st', 'nd', 'rd'][sel.seasonPos - 1] || 'th'}) · ${sel.wins} week${sel.wins === 1 ? '' : 's'} at the top.`,
      `<div class="lg-ds">${rows}</div><div class="row"><button type="button" class="btn" data-lgopen="${esc(sel.sector)}">Open ${esc(sel.sector)} on the Overview →</button></div>`);
  }
  // positions week by week (a 'bump' chart), with a marker on the chosen week
  function lgBump(L, i) {
    const W = 1000, H = 260, n = L.sectors.length, k = L.weeks.length;
    const X = (j) => (k === 1 ? W / 2 : 20 + ((W - 40) * j) / (k - 1)), Y = (p) => 18 + ((H - 36) * (p - 1)) / Math.max(1, n - 1);
    const col = (si) => `var(--a${(si % 6) + 1})`;
    const sel = S.lgSel;
    let svg = '', dots = '', labels = '';
    L.sectors.forEach((sec, si) => {
      const pts = L.weeks.map((w, j) => [X(j), Y(w.rows.find((r) => r.sector === sec).pos)]);
      svg += `<polyline points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}" style="stroke:${col(si)}" class="lg-bl${sel && sel !== sec ? ' dim' : ''}"/>`;
      const last = L.weeks[k - 1].rows.find((r) => r.sector === sec).pos;
      labels += `<span class="lg-bn${sel && sel !== sec ? ' dim' : ''}" style="top:${((100 * Y(last)) / H).toFixed(2)}%;color:${col(si)}">${esc(sec)}</span>`;
      L.weeks.forEach((w, j) => { const r = w.rows.find((x) => x.sector === sec); dots += `<i class="${sel && sel !== sec ? 'dim' : ''}" style="left:${((100 * X(j)) / W).toFixed(2)}%;top:${((100 * Y(r.pos)) / H).toFixed(2)}%;background:${col(si)}" data-tip="${esc(`${sec} · ${lgWeekText(w)}: ${r.pos}${['st', 'nd', 'rd'][r.pos - 1] || 'th'}, ${r.pts} pts`)}"></i>`; });
    });
    const ticks = L.weeks.map((w, j) => (j % Math.max(1, Math.ceil(k / 8)) === 0 || j === k - 1 ? `<span style="left:${((100 * X(j)) / W).toFixed(2)}%">${nice(w.mon)}</span>` : '')).join('');
    return card('c-lg-b', 'The season so far', 'Each sector’s place week by week (1st at the top). Click a sector in the table to pick out its line.',
      `<div class="lg-bump"><div class="lg-bp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>${dots}<span class="lg-mark" id="lg-mark" style="left:${((100 * X(i)) / W).toFixed(2)}%"></span></div><div class="lg-bl-names">${labels}</div></div><div class="lg-bx">${ticks}</div>`);
  }
  function lgCount(el, from, to) {
    if (!lgMotion() || from === to) { el.textContent = to; return; }
    const t0 = performance.now(), d = 650;
    const step = (t) => { const f = Math.min(1, (t - t0) / d); el.textContent = Math.round(from + (to - from) * (1 - (1 - f) ** 3)); if (f < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  // repaint the rows for week i in place: new cells, then slide each row to its place
  function lgPaint(i) {
    const L = lgData(); const box = document.getElementById('lg-rows');
    if (!box || !L.weeks[i]) return;
    S.lgWeek = i;
    const w = L.weeks[i];
    for (const r of w.rows) {
      const el = box.querySelector(`[data-lgsec="${CSS.escape(r.sector)}"]`); if (!el) continue;
      const old = el.querySelector('.lg-pts'); const from = old ? +old.textContent || 0 : 0;
      const c = lgCells(L, i, r);
      el.innerHTML = c.html; el.style.setProperty('--y', c.pos - 1); el.classList.toggle('top', c.pos === 1);
      lgCount(el.querySelector('.lg-pts'), from, +el.querySelector('.lg-pts').dataset.to);
    }
    const t = document.getElementById('lg-wtxt'); if (t) t.innerHTML = `${esc(lgWeekText(w))}${i === L.weeks.length - 1 ? ' <span class="lg-latest">latest</span>' : ''}`;
    const rg = document.getElementById('lg-range'); if (rg) rg.value = i;
    const mk = document.getElementById('lg-mark'); if (mk) { const k = L.weeks.length; mk.style.left = `${((100 * (k === 1 ? 500 : 20 + (960 * i) / (k - 1))) / 1000).toFixed(2)}%`; }
    const d = document.getElementById('lg-detail'); if (d) d.innerHTML = lgDetail(L, i);
  }
  // after a render: the first time the tab opens, rows start in last week's order and slide to this week's
  function lgAfter() {
    const L = lgData(); const box = document.getElementById('lg-rows');
    const rg = document.getElementById('lg-range');
    if (rg) rg.oninput = () => { lgStop(); lgPaint(+rg.value); };
    if (!box || S.lgOpen) return;
    S.lgOpen = true;
    if (!lgMotion()) return;
    const i = S.lgWeek, w = L.weeks[i];
    box.classList.add('still');
    for (const r of w.rows) {
      const el = box.querySelector(`[data-lgsec="${CSS.escape(r.sector)}"]`); if (!el) continue;
      const prev = S.lgView === 'season' ? lgPrevSeasonPos(L, i, r.sector) : r.prevPos;
      el.style.setProperty('--y', (prev ?? r.pos) - 1);
      const pts = el.querySelector('.lg-pts'); if (pts) pts.textContent = '0';
    }
    void box.offsetHeight;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      box.classList.remove('still');
      for (const r of w.rows) {
        const el = box.querySelector(`[data-lgsec="${CSS.escape(r.sector)}"]`); if (!el) continue;
        const pos = S.lgView === 'season' ? r.seasonPos : r.pos;
        el.style.setProperty('--y', pos - 1);
        const pts = el.querySelector('.lg-pts'); if (pts) lgCount(pts, 0, +pts.dataset.to);
      }
    }));
  }
  function lgPlay() {
    const L = lgData();
    if (lgTimer) { lgStop(true); return; }
    // a new replay starts in August; after a pause it carries on from where it stopped
    let i = S.lgPaused && S.lgWeek < L.weeks.length - 1 ? S.lgWeek : 0;
    S.lgPaused = false;
    lgPaint(i);
    const b = document.querySelector('[data-lgw="play"]'); if (b) b.textContent = '❚❚ Pause';
    lgTimer = setInterval(() => {
      if (S.tab !== 'league' || !document.getElementById('lg-rows')) { lgStop(); return; }
      i++;
      if (i >= L.weeks.length) { lgStop(); return; }
      lgPaint(i);
    }, lgMotion() ? 1100 : 600);
  }

  // ---------- targets ----------
  // Goals set by the team ("80% LP engagement by 31 Dec"), stored on the server (targets.js, like the school calendar:
  // anyone with the link can add and remove). Progress and a straight-line forecast come from Calc.targetSeries /
  // Calc.targetForecast over the data already on the page. Owner request 2026-11-09.
  const TG_STATUS = {
    achieved: ['Achieved', 'The latest figure is at or above the goal.'],
    ontrack: ['On track', 'If the trend of the last 6 weeks continues, the goal is reached by the date.'],
    close: ['Close', 'The trend reaches within 5 points of the goal by the date: a small push needed.'],
    off: ['Off track', 'At the trend of the last 6 weeks, the goal is not reached by the date.'],
    nodata: ['Not enough data', 'Fewer than 3 full weeks with figures, so no forecast yet.'],
    upcoming: ['Not started', 'The target period has not started yet.'],
    met: ['Met', 'The date has passed and the goal was reached.'],
    missed: ['Missed', 'The date has passed and the goal was not reached.'],
  };
  async function loadTargets() {
    try { const r = await fetch('/api/targets', { cache: 'no-store' }); const j = await r.json(); S.targets = j.items || []; S.targetsErr = r.ok ? '' : j.error || 'Could not load targets.'; }
    catch (e) { S.targets = S.targets || []; S.targetsErr = 'Could not load targets.'; }
  }
  const tgScope = (t) => {
    if (t.scope === 'sector') return { opts: { sector: t.sector }, name: t.sector, ok: S.data.schools.some((x) => x.sector === t.sector) };
    if (t.scope === 'school') { const si = S.data.schools.findIndex((x) => String(x.emis) === String(t.school)); return { opts: { school: si }, name: si >= 0 ? S.data.schools[si].name : `EMIS ${t.school}`, sub: si >= 0 ? S.data.schools[si].sector : '', ok: si >= 0, si }; }
    return { opts: {}, name: 'All ICT', ok: true };
  };
  // One target's weekly figures and forecast. mode 'week' = each week's figure; 'period' = captured from the start date.
  function tgRun(metric, opts, mode, from, target, dl) {
    const period = mode === 'period';
    const ser = Calc.targetSeries(S.P, metric, opts, { mode, from, to: dl });
    const F = Calc.targetForecast(ser.weeks, target, dl, S.data.today, { cumulative: period && metric !== 'dcfico', live: period, from });
    if (from > S.data.today) F.status = 'upcoming';
    return { ser, F };
  }
  function tgEval(t) {
    const M = Calc.TARGET_METRICS[t.metric], sc = tgScope(t);
    if (!M || !sc.ok) return { t, M, sc, bad: true };
    const dl = Calc.dateToDay(S.data.window_start, t.deadline);
    const from = Calc.dateToDay(S.data.window_start, t.start || String(t.created_at || '').slice(0, 10) || iso(S.data.today));
    const mode = t.mode === 'period' ? 'period' : 'week';
    const { ser, F } = tgRun(t.metric, sc.opts, mode, from, t.target, dl);
    // 'at start' (each-week targets): the last full week before the start date, once the start is past
    const startW = mode === 'week' && from < S.data.today ? ser.weeks.filter((w) => w.p !== null && !w.partial && w.end < from).slice(-1)[0] : null;
    return { t, M, sc, dl, from, mode, ser, F, start: startW ? startW.p : null };
  }
  // weekly values (from 4 weeks before the target was set, at most 16) + forecast line + goal line, as an SVG
  function tgSpark(E) {
    const W = 600, H = 120, P0 = 6;
    // each week: full weeks from 4 weeks before the start (the week in progress would read low; not the 1-2 Aug stub);
    // over the period: the running figure from the start, this week so far included
    const wk = E.mode === 'period' ? E.ser.weeks.filter((w) => w.p !== null)
      : E.ser.weeks.filter((w) => w.p !== null && w.mon >= Math.max(0, E.from - 28) && !w.partial).slice(-16);
    if (wk.length < 2) return '';
    const x0 = wk[0].mon, x1 = Math.max(E.F.dlMon, wk[wk.length - 1].mon);
    const vals = [...wk.map((w) => w.p), E.t.target, ...(E.F.projected !== null ? [E.F.projected] : [])];
    const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10), hi = Math.min(100, Math.ceil((Math.max(...vals) + 5) / 10) * 10);
    const X = (d) => P0 + ((W - 2 * P0) * (d - x0)) / Math.max(1, x1 - x0), Y = (v) => P0 + ((H - 2 * P0) * (hi - v)) / Math.max(1, hi - lo);
    const today = X(Math.min(S.data.today, x1));
    let svg = `<rect x="${today.toFixed(1)}" y="0" width="${Math.max(0, W - today).toFixed(1)}" height="${H}" class="tg-fut"/>`;
    svg += `<line class="tg-goal" x1="0" x2="${W}" y1="${Y(E.t.target).toFixed(1)}" y2="${Y(E.t.target).toFixed(1)}"/>`;
    if (E.F.line.length && E.F.status !== 'met' && E.F.status !== 'missed') svg += `<polyline class="tg-fc ${E.F.status}" fill="none" points="${E.F.line.map(([m, v]) => `${X(m).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`;
    svg += `<polyline class="tg-ln" points="${wk.map((w) => `${X(w.mon).toFixed(1)},${Y(w.p).toFixed(1)}`).join(' ')}"/>`;
    const dots = wk.map((w) => `<i class="${w.partial ? 'p' : ''}" style="left:${((100 * X(w.mon)) / W).toFixed(2)}%;top:${((100 * Y(w.p)) / H).toFixed(2)}%" data-tip="${esc(`Week of ${nice(Math.max(w.mon, 0))}: ${P1(w.p)}${w.partial ? ' (this week, so far)' : ''}`)}"></i>`).join('');
    const end = E.F.projected !== null && E.dl >= S.data.today ? `<i class="fc ${E.F.status}" style="left:${((100 * X(E.F.dlMon)) / W).toFixed(2)}%;top:${((100 * Y(E.F.projected)) / H).toFixed(2)}%" data-tip="${esc(`Forecast for ${niceIso(E.t.deadline)}: ${P1(E.F.projected)}`)}"></i>` : '';
    return `<div class="tg-sp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>${dots}${end}
      <span class="tg-gl" style="top:${((100 * Y(E.t.target)) / H).toFixed(2)}%">goal ${E.t.target}%</span></div>
      <div class="tg-ax"><span>${nice(Math.max(x0, 0))}</span>${today / W > 0.18 && today / W < 0.8 ? `<span class="tg-td" style="left:${((100 * today) / W).toFixed(2)}%">today</span>` : ''}<span>${niceIso(E.t.deadline)}</span></div>`;
  }
  function tgCard(E) {
    const { t, M, sc } = E;
    const who = `<span class="tg-who">${esc(sc.name)}${sc.sub ? ` <span class="dim">${esc(sc.sub)}</span>` : ''}</span>`;
    const rm = `<button type="button" class="tg-rm" data-tgdel="${t.id}" title="Remove this target">Remove</button>`;
    if (E.bad) return `<article class="tg-c"><div class="tg-h"><div><b class="tg-goalv">${t.target}%</b> ${esc(M ? M.label : t.metric)} · ${who}</div>${rm}</div><p class="note">This ${sc.ok ? 'measure' : 'school or sector'} is not in the data any more.</p></article>`;
    const F = E.F, st = TG_STATUS[F.status];
    const cur = F.current, past = E.dl < S.data.today;
    const pc = (v) => Math.max(0, Math.min(100, v));
    const bar = `<div class="tg-bar ${F.status}" role="img" aria-label="${esc(`Now ${P1(cur)}, goal ${t.target}%`)}">
        <span class="tg-fill" style="width:${pc(cur ?? 0)}%"></span>
        ${F.projected !== null && !past && F.status !== 'achieved' && F.status !== 'upcoming' ? `<span class="tg-proj" style="left:${pc(Math.min(cur ?? 0, F.projected))}%;width:${Math.abs(pc(F.projected) - pc(cur ?? 0))}%" title="Forecast ${P1(F.projected)}"></span>` : ''}
        ${E.start !== null ? `<span class="tg-start" style="left:${pc(E.start)}%" title="At the start: ${P1(E.start)}"></span>` : ''}
        <span class="tg-mark" style="left:${pc(t.target)}%" title="Goal ${t.target}%"></span></div>`;
    const wl = Math.ceil(F.weeksLeft);
    const trend = F.status === 'upcoming' ? `Starts on ${niceIso(t.start)}.`
      : past ? `Ended on ${niceIso(t.deadline)} at <b>${P1(F.current)}</b> against a goal of ${t.target}%.`
      : F.rate !== null && F.rate !== undefined ? `Lately <b>${Math.round(100 * F.rate)}% of the teachers not yet reached</b> come in each week`
      : F.slope === null ? (E.mode === 'period' ? (E.dl - E.from < 14 ? 'Too short for a forecast — watch “So far” rise each day.' : 'A forecast appears after 2 full weeks of the period.') : 'Not enough full weeks yet for a trend.')
      : `Trend: <b>${F.slope >= 0 ? '+' : '−'}${Math.abs(F.slope).toFixed(1)} points a week</b> over the last ${F.fitWeeks} weeks`;
    const trendEnd = past || F.status === 'upcoming' || (F.slope === null && (F.rate === null || F.rate === undefined)) ? ' ' : F.projected !== null && !past && F.status !== 'achieved' ? ' ' : '. ';
    const fc = past ? ''
      : F.status === 'upcoming' ? ''
      : F.status === 'achieved' ? (E.mode === 'period' && !E.M.score ? `Goal reached — and it can only go up until ${niceIso(t.deadline)}.` : `Goal reached — keep it there until ${niceIso(t.deadline)}.`)
      : F.projected === null ? '' : `→ about <b>${P1(F.projected)}</b> by ${niceIso(t.deadline)}.${F.need !== null && F.need > 0 ? ` To reach ${t.target}% it needs <b>+${F.need.toFixed(1)} points a week</b>.` : ''}`;
    // each-week targets are judged on the Monday-Sunday week holding the end date; when that is this week, say so
    const dWeek = E.ser.weeks.find((w) => w.mon <= E.dl && E.dl <= w.end);
    const decide = E.mode === 'week' && !past && F.status !== 'upcoming' && dWeek && dWeek.mon <= S.data.today
      ? `<p class="tg-wk">Judged on the week of <b>${nice(Math.max(dWeek.mon, 0))} – ${niceY(dWeek.end)}</b> (Monday–Sunday), which holds the end date. This week so far: <b>${P1(dWeek.p)}</b>${dWeek.partial ? ' — it grows as the week goes on' : ''}.</p>` : '';
    return `<article class="tg-c ${F.status}">
      <div class="tg-h"><div class="tg-tt"><b class="tg-goalv">${t.target}%</b><div><b>${esc(M.label)}</b> · ${who}<div class="dim tg-u">${esc(M[E.mode])} · <b>${esc(niceIso(t.start || String(t.created_at).slice(0, 10)))} – ${esc(niceIso(t.deadline))}</b></div></div></div>
        <span class="tg-st ${F.status}" title="${esc(st[1])}">${esc(st[0])}</span></div>
      <div class="tg-nums"><span><small>${past ? 'Final' : F.status === 'upcoming' ? 'Each week now' : E.mode === 'period' ? 'So far' : 'Now'}</small><b>${P1(cur)}</b></span>${E.start !== null ? `<span><small>At start</small><b>${P1(E.start)}</b></span>` : ''}<span><small>Goal</small><b>${t.target}%</b></span><span><small>${past ? 'Ended' : F.status === 'upcoming' ? 'Starts' : 'Time left'}</small><b>${past ? niceIso(t.deadline) : F.status === 'upcoming' ? niceIso(t.start) : `${wl} week${wl === 1 ? '' : 's'}`}</b></span></div>
      ${bar}
      <p class="tg-say">${trend}${trendEnd}${fc}</p>${decide}
      ${tgSpark(E)}
      <div class="tg-f"><span class="dim">Set by ${esc(t.owner)}${t.created_at ? ` on ${niceIso(String(t.created_at).slice(0, 10))}` : ''}${t.note ? ` · ${esc(t.note)}` : ''}</span>${rm}</div>
    </article>`;
  }
  function viewTargets() {
    if (!S.targets) { loadTargets().then(() => { if (S.tab === 'targets') render(); }); return card('c-tg', 'Targets', '', '<p class="note">Loading targets…</p>'); }
    const inF = (t) => {
      if (S.school !== '') return t.scope === 'all' || (t.scope === 'sector' && t.sector === S.data.schools[+S.school].sector) || (t.scope === 'school' && String(t.school) === String(S.data.schools[+S.school].emis));
      if (S.sector) return t.scope === 'all' || (t.scope === 'sector' && t.sector === S.sector) || (t.scope === 'school' && S.data.schools.some((x) => x.sector === S.sector && String(x.emis) === String(t.school)));
      return true;
    };
    const all = S.targets.filter(inF).map(tgEval);
    const order = ['off', 'close', 'ontrack', 'nodata', 'achieved', 'upcoming', 'missed', 'met'];
    all.sort((a, b) => (a.bad - b.bad) || order.indexOf(a.F && a.F.status) - order.indexOf(b.F && b.F.status) || a.t.deadline.localeCompare(b.t.deadline));
    const cnt = (k) => all.filter((e) => e.F && e.F.status === k).length;
    const chips = all.length ? `<div class="tg-sum">${['achieved', 'ontrack', 'close', 'off', 'upcoming', 'met', 'missed', 'nodata'].filter((k) => cnt(k)).map((k) => `<span class="tg-st ${k}">${N(cnt(k))} ${esc(TG_STATUS[k][0].toLowerCase())}</span>`).join('')}</div>` : '';
    const head = card('c-tg', `Targets · ${scopeName()}`,
      'Goals the team has set, each with a start and an end date, progress and a forecast. A target is counted <b>each week</b> (the share of teachers active that week, Monday–Sunday) or <b>over the target period</b> (the share active at least once since the start date). The forecast draws a straight line through the full weeks since the start (or the last 6) and carries it to the end date: a guide, not a promise — holidays and exams bend it. Anyone with the link can add or remove a target. The period filter does not apply; the sector and school filters show the targets that cover them.',
      `${S.targetsErr ? `<p class="note warn">${esc(S.targetsErr)}</p>` : ''}${chips}${all.length ? '' : '<p class="tg-empty">No targets yet. Set the first one — for example <b>80% LP engagement for All ICT by 31 Dec</b>.</p>'}`,
      `<div class="row"><button type="button" class="btn dark" data-tgadd="1">+ Set a target</button></div>`);
    const grid = all.length ? `<section class="tg-grid">${all.map(tgCard).join('')}</section>` : '';
    // what each measure is now, to help pick a sensible goal
    const nowRows = Object.entries(Calc.TARGET_METRICS).map(([k, M]) => {
      const opts = S.school !== '' ? { school: +S.school } : S.sector ? { sector: S.sector } : {};
      const ser = Calc.targetSeries(S.P, k, opts, { mode: 'week' }), F = Calc.targetForecast(ser.weeks, 100, S.data.today + 60, S.data.today);
      const done = ser.weeks.filter((w) => !w.partial && w.p !== null);
      const best = done.length ? Math.max(...done.map((w) => w.p)) : null;
      return { key: k, name: M.label, unit: M.week, cur: F.current, best, slope: F.slope };
    });
    const ref = card('c-tg-n', `Where each measure is now · ${scopeName()}`, 'Each week’s figure: the latest full week, the best week since 1 Aug and the trend, to help pick a goal that stretches but is reachable.',
      table('tgn', [
        { k: 'name', label: 'Measure', val: (r) => r.name, fmt: (r) => `${esc(r.name)} <span class="dim">${esc(r.unit)}</span>` },
        { k: 'cur', label: 'Now', num: true, val: (r) => r.cur, fmt: (r) => P1(r.cur) },
        { k: 'best', label: 'Best week', num: true, val: (r) => r.best, fmt: (r) => P1(r.best) },
        { k: 'slope', label: 'Trend a week', num: true, val: (r) => r.slope, fmt: (r) => (r.slope === null ? '—' : `${r.slope >= 0 ? '+' : '−'}${Math.abs(r.slope).toFixed(1)}`) },
      ], nowRows, { noLegend: true, sort: { k: 'name', dir: 1 } }));
    return head + grid + ref;
  }
  async function targetRemove(id) {
    const t = (S.targets || []).find((x) => x.id === id);
    if (!t) return;
    const M = Calc.TARGET_METRICS[t.metric];
    if (!confirm(`Remove the target "${t.target}% ${M ? M.label : t.metric} for ${tgScope(t).name}, ${niceIso(t.start || String(t.created_at).slice(0, 10))} – ${niceIso(t.deadline)}"?`)) return;
    const r = await fetch(`/api/targets/${id}/delete`, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { alert(j.error || 'Could not remove.'); return; }
    await loadTargets(); render();
  }
  function targetForm() {
    let dlg = $('#tg-dlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'modal fb'; dlg.id = 'tg-dlg'; document.body.appendChild(dlg); }
    const sectors = [...new Set(S.data.schools.map((x) => x.sector))].sort();
    const schools = S.data.schools.map((x) => ({ emis: String(x.emis), name: x.name, sector: x.sector })).sort((a, b) => a.name.localeCompare(b.name));
    const dflt = isoOf(Math.min(S.data.today + 60, Calc.dateToDay(S.data.window_start, `${iso(S.data.today).slice(0, 4)}-12-31`) > S.data.today + 14 ? Calc.dateToDay(S.data.window_start, `${iso(S.data.today).slice(0, 4)}-12-31`) : S.data.today + 60));
    let me = ''; try { me = localStorage.getItem('tgOwner') || ''; } catch (e) { /* storage blocked */ }
    const curScope = S.school !== '' ? 'school' : S.sector ? 'sector' : 'all';
    const curSchool = S.school !== '' ? String(S.data.schools[+S.school].emis) : '';
    dlg.innerHTML = `<form class="m-panel" id="tg-form">
      <div class="m-head"><div class="m-tt"><h3>Set a target</h3><p>A goal for one measure, for All ICT, a sector or a school, between two dates.</p></div><button class="x" type="button" id="tg-x" aria-label="Close">×</button></div>
      <div class="m-body fb-body">
        <div><label class="fb-l" for="tg-metric">Measure</label><select class="sel" id="tg-metric">${Object.entries(Calc.TARGET_METRICS).map(([k, M]) => `<option value="${k}">${esc(M.label)} — ${esc(M.short)}</option>`).join('')}</select></div>
        <fieldset class="fb-types"><legend>For</legend>
          <label><input type="radio" name="tgscope" value="all" ${curScope === 'all' ? 'checked' : ''}> All ICT</label>
          <label><input type="radio" name="tgscope" value="sector" ${curScope === 'sector' ? 'checked' : ''}> A sector</label>
          <label><input type="radio" name="tgscope" value="school" ${curScope === 'school' ? 'checked' : ''}> One school</label></fieldset>
        <div id="tg-sec" ${curScope === 'sector' ? '' : 'hidden'}><select class="sel" id="tg-sector">${sectors.map((x) => `<option ${S.sector === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
        <div id="tg-sch" ${curScope === 'school' ? '' : 'hidden'}><select class="sel" id="tg-school">${schools.map((x) => `<option value="${esc(x.emis)}" ${x.emis === curSchool ? 'selected' : ''}>${esc(x.name)} (${esc(x.sector)})</option>`).join('')}</select></div>
        <div class="fb-two"><div><label class="fb-l" for="tg-start">Start date</label><input class="inp" type="date" id="tg-start" value="${isoOf(S.data.today)}" min="${isoOf(0)}" required></div>
          <div><label class="fb-l" for="tg-date">End date</label><input class="inp" type="date" id="tg-date" value="${dflt}" min="${isoOf(1)}" required></div></div>
        <fieldset class="fb-types"><legend>Count it</legend>
          <label title="The share of teachers active in each Monday–Sunday week: the goal is to be there week after week"><input type="radio" name="tgmode" value="week" checked> Each week</label>
          <label title="The share of teachers active at least once between the start and the end date"><input type="radio" name="tgmode" value="period"> Over the whole period</label></fieldset>
        <div><label class="fb-l" for="tg-target">Goal (%)</label><input class="inp" type="number" id="tg-target" min="1" max="100" step="0.5" value="80" required></div>
        <p class="note" id="tg-now"></p>
        <div><label class="fb-l" for="tg-owner">Your name</label><input class="inp" id="tg-owner" maxlength="80" required autocomplete="name" value="${esc(me)}"></div>
        <label class="fb-l" for="tg-note">Note <span class="dim">(optional)</span></label><input class="inp" id="tg-note" maxlength="300" placeholder="e.g. agreed in the November review">
        <p class="note" id="tg-out" role="status"></p>
        <div class="fb-actions"><button class="btn" type="button" id="tg-cancel">Cancel</button><button class="btn dark" type="submit" id="tg-save">Save target</button></div>
      </div></form>`;
    const scopeVal = () => dlg.querySelector('input[name=tgscope]:checked').value;
    const modeVal = () => dlg.querySelector('input[name=tgmode]:checked').value;
    const hint = () => {
      const v = scopeVal(), k = $('#tg-metric').value, M = Calc.TARGET_METRICS[k], mode = modeVal();
      const opts = v === 'sector' ? { sector: $('#tg-sector').value } : v === 'school' ? { school: S.data.schools.findIndex((x) => String(x.emis) === $('#tg-school').value) } : {};
      const from = Calc.dateToDay(S.data.window_start, $('#tg-start').value || isoOf(S.data.today));
      const dl = Calc.dateToDay(S.data.window_start, $('#tg-date').value || dflt);
      const { F } = tgRun(k, opts, mode, from, +$('#tg-target').value || 0, dl);
      const what = `<span class="dim">${esc(M[mode])}.</span> `;
      const short = mode === 'week' && dl - from < 14
        ? `<span class="tg-warn">Each-week targets are judged on whole Monday–Sunday weeks, so dates inside the same week give the same result. For a few days, choose <b>Over the whole period</b>.</span>` : '';
      if (F.status === 'upcoming') {
        const { F: W } = tgRun(k, opts, 'week', 0, 0, S.data.today + 1);
        $('#tg-now').innerHTML = `${what}Starts in the future. Each week’s figure now: <b>${P1(W.current)}</b>.${short}`; return;
      }
      $('#tg-now').innerHTML = F.current === null ? `${what}No figures yet for this choice.` : `${what}${mode === 'period' ? 'So far' : 'Latest full week'}: <b>${P1(F.current)}</b>${F.projected !== null ? ` · at the trend about <b>${P1(F.projected)}</b> by the end date` : ''} · <span class="tg-st ${F.status}">${esc(TG_STATUS[F.status][0])}</span>${short}`;
    };
    dlg.querySelectorAll('input[name=tgscope]').forEach((r) => (r.onchange = () => { const v = scopeVal(); $('#tg-sec').hidden = v !== 'sector'; $('#tg-sch').hidden = v !== 'school'; hint(); }));
    ['#tg-metric', '#tg-sector', '#tg-school', '#tg-target', '#tg-date', '#tg-start'].forEach((id) => { $(id).oninput = hint; $(id).onchange = hint; });
    dlg.querySelectorAll('input[name=tgmode]').forEach((r) => (r.onchange = hint));
    hint();
    const close = () => dlg.close();
    $('#tg-x').onclick = close; $('#tg-cancel').onclick = close;
    $('#tg-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = { metric: $('#tg-metric').value, scope: scopeVal(), sector: $('#tg-sector').value, school: $('#tg-school').value, target: +$('#tg-target').value, start: $('#tg-start').value, deadline: $('#tg-date').value, mode: modeVal(), owner: $('#tg-owner').value, note: $('#tg-note').value };
      const out = $('#tg-out'); out.className = 'note'; out.textContent = 'Saving…'; $('#tg-save').disabled = true;
      try {
        const r = await fetch('/api/targets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not save.');
        try { localStorage.setItem('tgOwner', body.owner); } catch (err) { /* storage blocked */ }
        out.textContent = 'Saved.';
        await loadTargets(); render(); setTimeout(close, 700);
      } catch (err) { out.className = 'note warn'; out.textContent = err.message; $('#tg-save').disabled = false; }
    };
    dlg.showModal();
  }

  // ---------- does coaching work? ----------
  // Calc.coachImpact: each HITL visit vs the teacher's own DC scores in the w days before and after, compared with
  // teachers in the same sector and starting band who had no visit then. Provisional (owner request 2026-11-09).
  const IM_W = [[7, '1 week'], [14, '2 weeks'], [21, '3 weeks']];
  const IM_SEC = [['cp', 'Classroom practice'], ['hlp', 'Teaching practices'], ['se', 'Student engagement'], ['tsk3', 'Subject knowledge'], ['lpf', 'Lesson-plan fidelity']];
  const pts = (v, d = 1) => (v === null || v === undefined || !isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(d)}`);
  const imVerdict = (g) => {
    if (!g || g.nNet < 30 || g.ci === null) return ['few', 'Too few visits to tell'];
    if (g.net - g.ci > 0) return ['up', 'Clear gain'];
    if (g.net + g.ci < 0) return ['dn', 'Clear drop'];
    return ['flat', 'Not clear yet'];
  };
  // net change with its 95% range as a bar around zero (axis -3 .. +3 points)
  const imFx = (g) => {
    if (!g || g.net === null) return '<span class="dim">no comparison</span>';
    if (g.nNet < 10) return `<span class="dim" title="Fewer than 10 visits with a comparison group">few visits</span>`;
    const X = (v) => Math.max(0, Math.min(100, 50 + (v * 50) / 3));
    const lo = g.ci === null ? g.net : g.net - g.ci, hi = g.ci === null ? g.net : g.net + g.ci;
    const v = imVerdict(g)[0];
    return `<span class="im-fx ${v}" title="${esc(`Net change ${pts(g.net, 2)} points; 95% range ${pts(lo, 2)} to ${pts(hi, 2)} (${N(g.nNet)} visits)`)}"><span class="im-ax"><i class="im-0"></i><i class="im-ci" style="left:${X(lo).toFixed(1)}%;width:${Math.max(1, X(hi) - X(lo)).toFixed(1)}%"></i><i class="im-pt" style="left:${X(g.net).toFixed(1)}%"></i></span><b>${pts(g.net, 2)}</b></span>`;
  };
  function drawImpact(el, c) {
    const W = Math.max(280, Math.round(el.clientWidth)), H = W < 500 ? 200 : 240, B = 30, T = 14, L = 44, R = 10;
    const pts0 = c.weeks.filter((x) => x.p !== null && x.n >= 20);
    if (pts0.length < 3) { el.innerHTML = '<p class="empty">Too few teachers to draw this yet.</p>'; return; }
    const vs = pts0.map((x) => x.p), lo = Math.floor(Math.min(...vs) - 1), hi = Math.ceil(Math.max(...vs) + 1);
    const ks = c.weeks.map((x) => x.k), k0 = ks[0], k1 = ks[ks.length - 1];
    const x = (k) => L + ((W - L - R) * (k - k0 + 0.5)) / (k1 - k0 + 1), y = (v) => T + ((H - T - B) * (hi - v)) / (hi - lo);
    const step = hi - lo > 8 ? 2 : 1;
    let svg = `<rect x="${x(-0.5).toFixed(1)}" y="${T}" width="${(W - R - x(-0.5)).toFixed(1)}" height="${H - T - B}" class="im-after"/>`;
    for (let v = lo; v <= hi; v += step) svg += `<line class="${v === lo ? 'gl0' : 'gl'}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`;
    const every = W < 500 ? 2 : 1;
    for (const k of ks) if ((k - k0) % every === 0 || k === 0) svg += `<text x="${x(k)}" y="${H - 10}" text-anchor="middle">${k < 0 ? `${k}` : k === 0 ? 'wk 1' : `+${k}`}</text>`;
    svg += `<line class="im-v" x1="${x(-0.5)}" x2="${x(-0.5)}" y1="${T - 6}" y2="${H - B}"/><text class="im-vt" x="${x(-0.5) + 6}" y="${T + 6}">first coach visit</text>`;
    const before = pts0.filter((p) => p.k < 0), after = pts0.filter((p) => p.k >= 0);
    const avg = (a) => a.reduce((s2, p) => s2 + p.p, 0) / a.length;
    if (before.length) svg += `<line class="im-m" x1="${x(before[0].k)}" x2="${x(-0.5)}" y1="${y(avg(before))}" y2="${y(avg(before))}" data-tip="Average before: ${P1(avg(before))}"/>`;
    if (after.length) svg += `<line class="im-m a" x1="${x(-0.5)}" x2="${x(after[after.length - 1].k)}" y1="${y(avg(after))}" y2="${y(avg(after))}" data-tip="Average after: ${P1(avg(after))}"/>`;
    let d = '';
    pts0.forEach((p, i) => { d += `${i ? 'L' : 'M'}${x(p.k).toFixed(1)},${y(p.p).toFixed(1)}`; });
    svg += `<path d="${d}" fill="none" class="im-line"/>`;
    for (const p of pts0) svg += `<circle cx="${x(p.k).toFixed(1)}" cy="${y(p.p).toFixed(1)}" r="5" class="im-dot ${p.k < 0 ? 'b' : 'a'}" data-tip="${esc(`${p.k < 0 ? `${-p.k} week${p.k === -1 ? '' : 's'} before` : `Week ${p.k + 1} after`}: ${P1(p.p)} · ${N(p.n)} teachers`)}"/>`;
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="DC score by week around the first coach visit">${svg}</svg>`;
  }
  function viewImpact() {
    if (!S.data.obs) return card('c-im', 'Does coaching work?', '', '<p class="note">Observations could not be loaded in the last refresh. This page will appear after the next one.</p>');
    const w = S.imW || 14, sec = S.imSec || 'cp';
    const base = { from: S.from, to: S.to, sector: S.sector, school: S.school, w, sec };
    const I = Calc.coachImpact(S.P, base), A = I.all;
    const [vk, vl] = imVerdict(A);
    const lo = A.ci === null ? null : A.net - A.ci, hi = A.ci === null ? null : A.net + A.ci;
    const wt = IM_W.find((x) => x[0] === w)[1], st = IM_SEC.find((x) => x[0] === sec)[1];
    const seg = (key, list, cur) => `<div class="seg" role="group">${list.map(([k, l]) => `<button type="button" data-${key}="${k}" aria-pressed="${k === cur}">${esc(l)}</button>`).join('')}</div>`;
    const controls = `<div class="im-ctl"><label><span>Compare</span>${seg('imw', IM_W, w)}<span class="dim">before and after each visit</span></label><label><span>Score</span>${seg('imsec', IM_SEC, sec)}</label></div>`;
    const say = A.nNet ? (vk === 'up'
      ? `In the <b>${wt}</b> after a coach visit, teachers’ own Digital Coach lessons scored <b>${pts(A.gain)} points</b> on ${esc(st.toLowerCase())} (${P1(A.before)} → ${P1(A.after)}). Similar teachers in the same sector who were not visited at the same time changed by <b>${pts(A.ctrl)}</b>. So a visit is followed by about <b>${pts(A.net, 2)} points</b> more than no visit — and this is very unlikely to be chance.`
      : vk === 'dn' ? `After a coach visit, ${esc(st.toLowerCase())} fell by ${pts(-A.net, 2)} points more than for similar teachers who were not visited.`
      : vk === 'flat' ? `After a coach visit, ${esc(st.toLowerCase())} changed by ${pts(A.gain)} points, and similar teachers who were not visited changed by ${pts(A.ctrl)}. The difference (${pts(A.net, 2)}) is within chance, so there is no clear effect on this score yet.`
      : 'Not enough visits with recordings before and after to tell yet. Try a longer period or All ICT.')
      : I.visitsIn && I.tooRecent === I.visitsIn ? `All ${N(I.visitsIn)} coach visits in this period are from the last ${w} days, so their ${esc(wt)} “after” has not happened yet. Pick a longer period.`
      : !I.visitsIn ? 'No coach visits in this period. Pick a longer period.'
      : I.crossForm && I.crossForm + I.tooRecent + I.noDc === I.visitsIn ? `Digital Coach moved to FICO v6 on 26 Nov 2026, a new scale, so a visit whose ${esc(wt)} before and after fall on different forms cannot be compared. Visits from ${w} days after 26 Nov will count. Pick an earlier period for the old form.`
      : 'No coach visits in this selection have Digital Coach recordings both before and after. Try a longer period or All ICT.';
    const widen = !A.nNet && S.preset !== 'all' ? ` <button type="button" class="im-wide" data-preset-all="1">Show since 1 Aug</button>` : '';
    const hero = `<div class="im-hero ${vk}">
      <div class="im-ba">
        <div class="im-b"><span>Before visit</span><b>${P1(A.before)}</b><small>${esc(wt)} before</small></div>
        <div class="im-arrow" aria-hidden="true">→</div>
        <div class="im-b a"><span>After visit</span><b>${P1(A.after)}</b><small>${esc(wt)} after</small></div>
        <div class="im-b g"><span>Change</span><b>${pts(A.gain)}</b><small>points</small></div>
        <div class="im-b c"><span>Not visited</span><b>${pts(A.ctrl)}</b><small>same days, similar teachers</small></div>
      </div>
      <div class="im-res"><span class="im-badge ${vk}">${esc(vl)}</span><div class="im-net">${pts(A.net, 2)}<small> points</small></div><div class="im-rng">coaching effect${lo === null ? '' : ` · 95% range ${pts(lo, 2)} to ${pts(hi, 2)}`}</div></div>
    </div>
    <p class="im-say">${say}${widen}</p>
    <div class="im-cnt"><span><b>${N(A.nNet)}</b> visits compared</span><span><b>${N(A.teachers)}</b> teachers</span><span><b>${N(I.visitsIn)}</b> coach visits in this period</span><span title="Visits in the last ${w} days have no ‘after’ yet"><b>${N(I.tooRecent)}</b> too recent</span><span title="The teacher made no Digital Coach recording on one side of the visit (or the visit was in the first ${w} days)"><b>${N(I.noDc)}</b> without recordings both sides</span>${I.crossForm ? `<span title="Digital Coach moved to FICO v6 on 26 Nov 2026, a new scale: a visit whose before and after fall on different forms cannot be compared"><b>${N(I.crossForm)}</b> across the 26 Nov form change</span>` : ''}</div>`;
    const head = card('c-im', `Does coaching work? · ${scopeName()}`,
      `Each coach (HITL) visit compared with the teacher’s <b>own Digital Coach lessons</b> — scored by the AI, not by the coach — in the ${esc(wt)} before and after the visit, against similar teachers who had no visit at that time. ${esc(I.label)}. Provisional: owner-defined method, see “How this is worked out” below. The period picks the visits; the sector and school filters apply.`,
      hero, controls);

    // weekly chart around the first visit
    charts.push({ kind: 'impact', weeks: I.weeks, items: [], series: [] });
    const wcard = card('c-im-w', 'Score week by week around a teacher’s first coach visit',
      `Average Digital Coach score (${esc(st.toLowerCase())}) of teachers whose first coach visit since 1 Aug falls in this period, for the 4 weeks before and the 9 weeks after it (teachers with recordings both before and after; weeks with fewer than 20 teachers are left out). Dashed lines = average before and after. No comparison group here, so read it with the figures above.`,
      `<div class="chart" data-chart="${charts.length - 1}"></div>`);

    // where it works
    const gcols = (lab) => [
      { k: 'name', label: lab, val: (r) => r.ord, fmt: (r) => `${esc(r.name)}${r.sub ? ` <span class="dim">${esc(r.sub)}</span>` : ''}` },
      { k: 'n', label: 'Visits compared', num: true, val: (r) => r.nNet, fmt: (r) => (r.nNet || !r.n ? N(r.nNet) : `0 <span class="dim" title="${N(r.n)} visits, but no similar teachers without a visit to compare with">of ${N(r.n)}</span>`) },
      { k: 'b', label: 'Before → after', num: true, val: (r) => r.after, fmt: (r) => (r.nNet ? `${P1(r.before)} → ${P1(r.after)}` : '<span class="dim">—</span>') },
      { k: 'g', label: 'Change', num: true, val: (r) => r.gain, fmt: (r) => pts(r.gain) },
      { k: 'c', label: 'Not visited', num: true, val: (r) => r.ctrl, fmt: (r) => pts(r.ctrl) },
      { k: 'net', label: 'Coaching effect (95% range)', num: true, val: (r) => r.net, fmt: (r) => imFx(r) },
    ];
    const NTH = { 1: ['1st visit', 'first since 1 Aug'], 2: ['2nd visit', ''], 3: ['3rd visit or later', ''] };
    const ST = { low: ['Started below 60%', 'Needs support'], mid: ['Started 60–69.9%', 'Developing'], high: ['Started 70% or more', 'Proficient or better'] };
    const DB = { C: ['Debrief done', 'coach talked it through with the teacher'], N: ['Debrief not done yet', ''] };
    const rowsOf = (list, M, ord) => list.map((g) => Object.assign({}, g, { name: M[g.key][0], sub: M[g.key][1], ord: ord.indexOf(String(g.key)) })).sort((a, b) => a.ord - b.ord);
    const gcard = card('c-im-g', 'Where coaching makes the most difference',
      'The coaching effect for different kinds of visit. A bar right of the centre line is a gain; the thin band is the 95% range — when it crosses the line, the effect is not clear for that group. Groups with fewer than 10 visits are not shown as a bar.',
      `<h3 class="im-h">By visit number</h3>${table('imn', gcols('Visit'), rowsOf(I.nth, NTH, ['1', '2', '3']), { noLegend: true })}
       <h3 class="im-h">By where the teacher started</h3>${table('imst', gcols('Starting score'), rowsOf(I.start, ST, ['low', 'mid', 'high']), { noLegend: true })}
       <h3 class="im-h">By debrief</h3>${table('imd', gcols('Debrief'), rowsOf(I.debrief, DB, ['C', 'N']), { noLegend: true })}`);

    // by sector / school
    let scard = '';
    if (S.school === '') {
      const bySec = !S.sector;
      const rows = (bySec ? I.sectors.map((g) => Object.assign({}, g, { name: g.key, ord: g.key }))
        : I.schools.map((g) => Object.assign({}, g, { name: S.data.schools[g.key].name, ord: S.data.schools[g.key].name })));
      scard = card('c-im-s', bySec ? 'By sector' : `Schools in ${S.sector}`, bySec ? 'Click a sector to see its schools.' : 'Schools with at least one visit compared. Small schools have few visits, so their bars are wide or missing — read them with care. Click a school to open its card.',
        table('ims', gcols(bySec ? 'Sector' : 'School').map((c) => (c.k === 'name' ? Object.assign({}, c, { val: (r) => r.name }) : c)), rows,
          { noLegend: true, sort: { k: bySec ? 'name' : 'n', dir: bySec ? 1 : -1 }, onRow: (k) => (bySec ? (S.sector = k, S.school = '', render()) : modalOpen({ kind: 'school', key: +k })), rowKey: (r) => r.key }));
    }

    // by score (all five measures)
    const mrows = IM_SEC.map(([k, l], i) => Object.assign({}, Calc.coachImpact(S.P, { ...base, sec: k }).all, { key: k, name: l, ord: i, sub: k === 'cp' ? 'teaching practices + student engagement' : k === 'tsk3' ? 'FICO v3, from 8 Sep' : k === 'lpf' ? 'only lessons with a plan attached' : '' }));
    const mcard = card('c-im-m', 'Which part of teaching moves',
      'The same comparison for each FICO score of the Digital Coach recordings. Click a row to show that score across the page.',
      table('imm', gcols('Score'), mrows, { noLegend: true, onRow: (k) => { S.imSec = k; render(); }, rowKey: (r) => r.key }));

    // by coach
    const info = new Map((S.data.coaches || []).map((c) => [c.id, c]));
    const crows = I.coaches.filter((g) => !(info.get(g.key) || {}).hide).map((g) => {
      const m = info.get(g.key);
      return Object.assign({}, g, { name: m ? m.name || '(no name)' : g.key ? 'Unknown observer' : 'No observer recorded', sub: m && m.role && m.role !== 'coach' ? m.role : '', ord: 0 });
    });
    const ccols = gcols('Coach').map((c) => (c.k === 'name' ? Object.assign({}, c, { val: (r) => r.name }) : c));
    ccols.splice(2, 0, { k: 't', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) });
    const ccard = card('c-im-c', 'By coach',
      'Coaches and principals who did the visits (names: internal use only). Each coach visits different teachers and schools, and most have few visits compared, so the ranges are wide. <b>Use this to find practice worth sharing, not to judge a coach on its own.</b> Click a coach to see their visits.',
      table('imc', ccols, crows, { noLegend: true, sort: { k: 'n', dir: -1 }, onRow: (k) => modalOpen({ kind: 'coach', key: k }), rowKey: (r) => r.key }));

    const how = card('c-im-h', 'How this is worked out', '',
      `<ul class="im-how">
        <li><b>The event</b> is a coach (HITL) visit in the chosen period, sector and school.</li>
        <li><b>The measure</b> is the teacher’s own Digital Coach (DC) recordings, scored by the AI with the FICO rubric — not the coach’s score of the visit, so the coach is not marking their own work. DC and HITL scores are never mixed.</li>
        <li><b>Before and after</b>: the teacher’s average DC score in the ${esc(wt)} before the visit and the ${esc(wt)} after it (the visit day itself left out). A visit counts only if the teacher recorded at least one DC lesson on each side and both windows have ended.</li>
        <li><b>The comparison</b>: teachers in the same sector who started in the same band (below 60%, 60–69.9%, 70% and above) and had <b>no</b> coach visit in that whole stretch, and recorded DC lessons on both sides of the same day (at least 5 of them). Their average change is what happens anyway — the season, the app, the term, and low scores drifting up / high scores drifting down.</li>
        <li><b>Coaching effect</b> = the visited teacher’s change minus the comparison’s change, averaged over visits. The 95% range is ±1.96 standard errors; when it stays above zero the gain is very unlikely to be chance.</li>
        <li><b>Limits</b>: coaches do not pick teachers at random, and teachers who keep recording may differ from those who stop; a teacher visited often counts once per visit. This shows what follows a visit, not proof that the visit alone caused it. Provisional, owner-defined method (no governed rule yet).</li>
      </ul>`);
    return head + wcard + mcard + gcard + scard + ccard + how;
  }

  // ---------- data quality ----------
  // Gaps in the source data that make figures on this dashboard less accurate, with who can fix them. Account checks
  // come from data.dq (every programme school, all teacher levels, as of the last refresh); the score check reads the
  // observations already on the page. The period filter does not apply; the sector and school filters do.
  const DQ_FLAGS = [
    ['L', 'No level recorded', 'Left out of every primary figure on this dashboard and of middle & high training, because the level decides who is counted.', 'Set the teacher’s level (Primary / Middle / High) on their account in the Rumi portal.'],
    ['N', 'Blank name', 'Shows as a blank row in tables and cannot be found by name, so follow-up is hard.', 'Add the teacher’s name on their account.'],
    ['D', 'Same name twice at the school', 'May be one teacher with two accounts: they count twice in the denominator and their activity is split, which lowers every share for that school.', 'Check whether it is one person; if so, merge the accounts (keep the one they use).'],
  ];
  const DQ_SCHOOL = [
    ['nocoach', 'No coach assigned', 'No coach visits are expected there, and the school is missing from every per-coach figure.', 'Assign a coach to the school.'],
    ['empty', 'No teacher accounts', 'On the programme list but nobody to count: the school shows zero everywhere.', 'Register the school’s teachers.'],
    ['few', '1–2 teacher accounts', 'Probably most teachers are not registered yet, so the school’s shares describe only one or two people.', 'Check the staff list and register the missing teachers.'],
  ];
  const dqScope = () => {
    const D = S.data.dq, selEmis = S.school !== '' ? String(S.data.schools[+S.school].emis) : null;
    const inScope = (sc) => (!S.sector || sc[1] === S.sector) && (!selEmis || sc[0] === selEmis);
    const schools = D.schools.map((sc, i) => [i, sc]).filter(([, sc]) => inScope(sc));
    const keep = new Set(schools.map(([i]) => i));
    return { D, schools, teachers: D.teachers.map((t, i) => [i, t]).filter(([, t]) => keep.has(t[0])) };
  };
  const dqSchoolIssues = (sc) => [sc[5] === 0 ? 'nocoach' : '', sc[3] === 0 ? 'empty' : '', sc[3] > 0 && sc[3] <= 2 ? 'few' : ''].filter(Boolean);
  // Observation scores outside 0..max (an impossible score), in the sector / school filters, since 1 Aug.
  function dqScores() {
    const out = [], selS = S.school !== '' ? +S.school : null;
    const SECT = [[4, 5, 'Teaching practices'], [6, 7, 'Subject knowledge'], [8, 9, 'Student engagement'], [10, 11, 'Lesson-plan fidelity']];
    (S.P.obs || []).forEach((rows, ti) => {
      const t = S.data.teachers[ti];
      if (!rows || !t) return;
      const sc = S.data.schools[t.s];
      if ((S.sector && sc.sector !== S.sector) || (selS !== null && t.s !== selS)) return;
      for (const r of rows) for (const [a, b, label] of SECT) {
        if (r[a] === null || r[a] === undefined || r[a] === '' || r[b] === null || r[b] === undefined || r[b] === '') continue;
        if (+r[a] < 0 || +r[a] > +r[b]) out.push({ key: out.length, ti, t, sc, day: r[1], src: r[2], label, v: +r[a], max: +r[b] });
      }
    });
    return out;
  }
  function viewDq() {
    if (!S.data.dq) return card('c-dq', 'Data quality', '', '<p class="note">The data-quality checks could not be loaded in the last refresh. They will appear after the next one.</p>');
    const { D, schools, teachers } = dqScope();
    const has = (f) => teachers.filter(([, t]) => t[2].includes(f)).length;
    const issueSchools = schools.filter(([, sc]) => dqSchoolIssues(sc).length);
    const nSch = (k) => schools.filter(([, sc]) => dqSchoolIssues(sc).includes(k)).length;
    const scores = dqScores(), allIct = !S.sector && S.school === '';
    const nTeach = schools.reduce((a, [, sc]) => a + sc[3], 0);
    const clean = Math.max(0, nTeach - teachers.length), pClean = nTeach ? (100 * clean) / nTeach : 100;
    const why = (k) => (DQ_FLAGS.find((x) => x[0] === k) || DQ_SCHOOL.find((x) => x[0] === k));
    // [key, label, count, unit, reason, fix, section to jump to, issue filter]
    const item = ([k, label, n, unit, reason, fix, go, f]) => `<button type="button" class="dq-i ${n ? 'bad' : 'ok'}" ${go ? `data-dqgo="${go}"` : 'disabled'} ${f ? `data-dqf="${f}"` : ''} title="${esc(`${(why(k) || [])[2] || reason} Fix: ${fix}`)}">
        <span class="dq-ic" aria-hidden="true">${n ? '!' : '✓'}</span>
        <span class="dq-m"><b>${esc(label)}</b><span>${esc(n ? reason : 'Nothing to fix.')}</span></span>
        <span class="dq-n">${N(n)}<small>${esc(unit)}</small></span>${go && n ? '<span class="dq-go" aria-hidden="true">›</span>' : ''}</button>`;
    const grp1 = [['L', 'No level recorded', has('L'), 'teachers', 'Left out of every primary and middle & high figure.', why('L')[3], 'c-dq-t', 'L'],
      ['D', 'Possible duplicate accounts', has('D'), 'accounts', 'May be one teacher counted twice, activity split.', why('D')[3], 'c-dq-t', 'D'],
      ['N', 'Blank names', has('N'), 'accounts', 'Blank in tables; can’t be found by name.', why('N')[3], 'c-dq-t', 'N']];
    const sGo = S.school !== '' ? '' : 'c-dq-s';
    const grp2 = [['nocoach', 'No coach assigned', nSch('nocoach'), 'schools', 'No visits expected; missing from coach figures.', why('nocoach')[3], sGo],
      ['empty', 'No teacher accounts', nSch('empty'), 'schools', 'On the programme list, but zero everywhere.', why('empty')[3], sGo],
      ['few', 'Only 1–2 teacher accounts', nSch('few'), 'schools', 'Most of its teachers are probably not registered.', why('few')[3], sGo],
      ...(allIct ? [['coach', 'Coach accounts with no school', D.coaches.length, 'accounts', 'Not counted as a coach anywhere.', 'Assign schools, or close the account.', 'c-dq-c']] : [])];
    const grp3 = [['score', 'Impossible scores', scores.length, 'sections', 'A section scored below 0 or above its maximum.', 'Report them to the data team.', 'c-dq-o']];
    const open = [...grp1, ...grp2, ...grp3].filter((x) => x[2]).length;
    const ring = `<div class="dq-score" style="--p:${pClean.toFixed(1)}">
        <div class="dq-ring"><span>${pClean >= 99.95 ? '100' : pClean.toFixed(1)}<small>%</small></span></div>
        <div class="dq-st"><b>${N(clean)}</b> of ${N(nTeach)} teacher accounts have no problem</div>
        <div class="dq-st2">${open ? `${N(open)} kind${open === 1 ? '' : 's'} of problem to fix · ${N(issueSchools.length)} school${issueSchools.length === 1 ? '' : 's'} to check` : 'Nothing to fix here'}</div></div>`;
    const group = (title, list) => `<div class="dq-g"><h3>${esc(title)}</h3>${list.map(item).join('')}</div>`;
    const head = card('c-dq', `Data quality · ${scopeName()}`,
      'Gaps in the data that make figures on this dashboard less accurate, as of the last refresh, for teachers at every level. Each is fixed at the source (the Rumi portal or app) and disappears here at the next refresh. Click a row to see the list. The period filter does not apply. Contains teacher and coach names — internal use only.',
      `<div class="dq-top">${ring}<div class="dq-gs"><div class="dq-col">${group('Teacher accounts', grp1)}${group('Odd numbers', grp3)}</div><div class="dq-col">${group('Schools & coaches', grp2)}</div></div></div>`);

    // by sector (All ICT) or by school (a sector)
    const grp = (list) => {
      const ids = new Set(list.map(([i]) => i));
      const ts = teachers.filter(([, t]) => ids.has(t[0]));
      const f = (x) => ts.filter(([, t]) => t[2].includes(x)).length;
      const n = (k) => list.filter(([, sc]) => dqSchoolIssues(sc).includes(k)).length;
      return { schools: list.length, teachers: list.reduce((a, [, sc]) => a + sc[3], 0), L: f('L'), D: f('D'), N: f('N'), nocoach: n('nocoach'), empty: n('empty'), few: n('few') };
    };
    const z = (v) => (v ? `<span class="dq-h" style="--h:${Math.min(1, 0.25 + v / 30).toFixed(2)}">${N(v)}</span>` : '<span class="dq-0">0</span>');
    const gcols = (lab) => [
      { k: 'name', label: lab, val: (r) => r.name, fmt: (r) => `${esc(r.name)}${r.emis ? ` <span class="dim">EMIS ${esc(r.emis)}</span>` : ''}` },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.g.teachers, fmt: (r) => N(r.g.teachers) },
      { k: 'L', label: 'No level', num: true, val: (r) => r.g.L, fmt: (r) => z(r.g.L) },
      { k: 'D', label: 'Possible duplicates', num: true, val: (r) => r.g.D, fmt: (r) => z(r.g.D) },
      { k: 'N', label: 'Blank names', num: true, val: (r) => r.g.N, fmt: (r) => z(r.g.N) },
      ...(lab === 'Sector' ? [{ k: 'schools', label: 'Schools', num: true, val: (r) => r.g.schools, fmt: (r) => N(r.g.schools) }] : [{ k: 'coach', label: 'Coach(es)', val: (r) => r.coaches, fmt: (r) => (r.coaches ? esc(r.coaches) : '<span class="zero">None</span>') }]),
      { k: 'nocoach', label: lab === 'Sector' ? 'No coach' : 'Issues', num: lab === 'Sector', val: (r) => (lab === 'Sector' ? r.g.nocoach : r.issues.length), fmt: (r) => (lab === 'Sector' ? z(r.g.nocoach) : r.issues.map((k) => `<span class="dq-tag ${k}" title="Fix: ${esc(DQ_SCHOOL.find((x) => x[0] === k)[3])}">${esc(DQ_SCHOOL.find((x) => x[0] === k)[1])}</span>`).join(' ') || '<span class="dim">—</span>') },
      ...(lab === 'Sector' ? [{ k: 'empty', label: 'No teachers', num: true, val: (r) => r.g.empty, fmt: (r) => z(r.g.empty) }, { k: 'few', label: '1–2 teachers', num: true, val: (r) => r.g.few, fmt: (r) => z(r.g.few) }] : []),
    ];
    let byTable;
    if (S.school !== '') byTable = '';
    else if (!S.sector) {
      const secs = [...new Set(schools.map(([, sc]) => sc[1]))].sort();
      const rows = secs.map((x) => ({ key: x, name: x, g: grp(schools.filter(([, sc]) => sc[1] === x)) }));
      byTable = card('c-dq-s', 'By sector', 'Click a sector to see its schools with something to fix.', table('dqs', gcols('Sector'), rows, { level: 'sector', noLegend: true, onRow: (k) => { S.sector = k; S.school = ''; render(); }, rowKey: (r) => r.key, foot: { name: 'Total', g: grp(schools) } }));
    } else {
      const rows = schools.map(([i, sc]) => ({ key: i, name: sc[2], emis: sc[0], coaches: sc[4], issues: dqSchoolIssues(sc), g: grp([[i, sc]]) }))
        .filter((r) => r.issues.length || r.g.L || r.g.D || r.g.N);
      const pIdx = (emis) => S.data.schools.findIndex((x) => String(x.emis) === String(emis));
      byTable = card('c-dq-s', `Schools in ${S.sector} with something to fix`, `${N(rows.length)} of ${N(schools.length)} programme schools. Click a school to open its card (schools with primary teachers).`,
        rows.length ? table('dqs', gcols('School'), rows, { level: 'school', noLegend: true, onRow: (k) => { const j = pIdx(D.schools[+k][0]); if (j >= 0) modalOpen({ kind: 'school', key: j }); }, rowKey: (r) => r.key }) : '<p class="note">Nothing to fix in this sector.</p>');
    }

    // teacher accounts to fix, filtered by issue
    const pickF = (S.dqFlags = S.dqFlags || []);
    const tl = teachers.filter(([, t]) => !pickF.length || pickF.some((f) => t[2].includes(f)));
    const ftext = !pickF.length || pickF.length === DQ_FLAGS.length ? 'All issues' : DQ_FLAGS.filter(([k]) => pickF.includes(k)).map(([, l]) => l).join(', ');
    const trows = tl.map(([i, t]) => ({ key: i, name: t[1], sc: D.schools[t[0]], f: t[2] }));
    const tcard = card('c-dq-t', `Teacher accounts to fix · ${N(trows.length)}`, 'One row per account. “Same name twice” lists every account with that name, so a pair shows as two rows.',
      table('dqt', [
        { k: 'name', label: 'Teacher', val: (r) => r.name, fmt: (r) => (r.name ? esc(r.name) : '<span class="zero">(no name)</span>') },
        { k: 'school', label: 'School', val: (r) => r.sc[2], fmt: (r) => `${esc(r.sc[2])} <span class="dim">EMIS ${esc(r.sc[0])}</span>` },
        { k: 'sector', label: 'Sector', val: (r) => r.sc[1] },
        { k: 'issue', label: 'Issue', val: (r) => r.f, fmt: (r) => DQ_FLAGS.filter(([k]) => r.f.includes(k)).map(([k, l]) => `<span class="dq-tag ${k}">${esc(l)}</span>`).join(' ') },
        { k: 'fix', label: 'How to fix', val: (r) => r.f, fmt: (r) => `<span class="dq-fix">${esc(DQ_FLAGS.filter(([k]) => r.f.includes(k)).map(([, , , f]) => f).join(' '))}</span>` },
      ], trows, { noLegend: true, sort: { k: 'school', dir: 1 } }),
      `<div class="row">${msel('dqflags', 'dqFlags', ftext, DQ_FLAGS.map(([k, l]) => [k, l, has(k)]))}</div>`);

    // impossible scores
    const ocard = card('c-dq-o', `Impossible scores · ${N(scores.length)}`, 'Observation sections whose score is below zero or above the section’s maximum, since 1 Aug. They come from the scoring itself, not from teachers; they are kept in the figures, so a section can read over 100%. Report them to the data team.',
      scores.length ? table('dqo', [
        { k: 'name', label: 'Teacher', val: (r) => r.t.name, fmt: (r) => esc(r.t.name) },
        { k: 'school', label: 'School', val: (r) => r.sc.name, fmt: (r) => `${esc(r.sc.name)} <span class="dim">${esc(r.sc.sector)}</span>` },
        { k: 'day', label: 'Date', val: (r) => r.day, fmt: (r) => niceY(r.day) },
        { k: 'src', label: 'Type', val: (r) => r.src, fmt: (r) => (r.src === 'D' ? 'DC' : 'HITL') },
        { k: 'sec', label: 'Section', val: (r) => r.label },
        { k: 'v', label: 'Score', num: true, val: (r) => r.v, fmt: (r) => `<span class="zero">${N(r.v)}</span> <span class="dim">of ${N(r.max)}</span>` },
      ], scores, { noLegend: true, onRow: (k) => modalOpen({ kind: 'teacher', key: scores[+k].ti }), rowKey: (r) => r.key }) : '<p class="note">None: every observation score is within its section’s range.</p>');

    const ccard = !allIct ? '' : card('c-dq-c', `Coach accounts with no school · ${N(D.coaches.length)}`, 'Accounts with the coach role but no school assigned. Such an account is not counted as a coach anywhere (a coach is a coach account with at least one school). It may be a new coach waiting for schools, someone who left, or a test account: an open question, not always an error.',
      D.coaches.length ? `<div class="dq-chips">${D.coaches.map((n) => `<span class="${n ? '' : 'none'}">${n ? esc(n) : '(no name)'}</span>`).join('')}</div>` : '<p class="note">None.</p>');
    return head + byTable + tcard + ocard + ccard;
  }

  // ---------- how we count (glossary) ----------
  // G = governed by the Taleemabad data rules; P = provisional (owner-defined or ungoverned, may change).
  const GLOSSARY = [
    ['Who is counted', [
      ['Primary teacher', 'G', 'A verified teacher account (not deleted, not a test account) at an ICT programme school, whose teaching level includes primary. Teachers with no level recorded are left out. Durbeen schools are not part of ICT here.', 'users, schools, school_programme · teacher-headcount §1e, teacher-levels §1b'],
      ['ICT teachers (all levels)', 'G', 'The Overview’s top strip: every verified teacher at an ICT programme school, whatever level they teach, counted once, as of the last refresh. Teach Primary / teach Middle or High overlap: a teacher tagged both is in both, so they never add up to the total. The rest of the dashboard counts primary teachers only.', 'users.teacher_level · teacher-headcount §1e, teacher-levels §1b'],
      ['Coach caseload', '', 'Team tab, password for the owner and coaches. Each coach’s schools as assigned in the app (leader_schools, role coach, test rows out), read at every refresh, so schools a coach adds or removes in the HITL flow show after the next refresh. Teachers per school: total = all teacher accounts at the programme school; primary = level includes primary; middle & high = level includes middle or high (a teacher of both is in both). A coach’s totals add up their schools, so a school shared by two coaches counts for both.', 'leader_schools, users.teacher_level · coaches-rules §3, teacher-levels §1b · owner request (2026-11-12)'],
      ['Dashboard usage', '', 'How many people open this dashboard (Team tab, admin password). A person = one browser on one device, kept as a random id (only its hash is stored; no name, no IP address). Opens = times the page was opened; a tab counts when someone switches to it. Days are Pakistan days, weeks Monday–Sunday. Bots and link previews are left out. Counting began on 11 Nov 2026.', 'owner request (2026-11-11)'],
      ['Thank-you wall', '', 'Sticky notes team members write to thank each other (Team tab). Anyone with the dashboard link can use it. A note may name the person’s email, and that person gets the note by email. Notes, reactions and comments are saved; the email address is never shown on the wall. Not built from the dashboard’s data.', 'owner request (2026-11-10)'],
      ['Sector league', 'P', 'Every full Monday–Sunday week since 1 Aug (holiday weeks with no activity skipped), each sector is ranked on five weekly measures: the share of its primary teachers who used a grade 1–5 lesson plan, recorded a DC lesson, were observed by a coach, got an exam paper, and its average DC classroom-practice score (teaching practices + student engagement). 1st earns 6 points, 6th earns 1; tied sectors share the higher points; no figure = 0. Week position by points, then LP reach. Season = points summed since August; wins = weeks at 1st; form = the last 5 positions.', 'the same data as the rest of the page · owner-defined (2026-11-10)'],
      ['Targets', 'P', 'Goals set by the team on the Targets tab, each with a start and an end date, for the primary teachers in the target’s scope. Counted each week (Monday–Sunday: share of teachers who used a grade 1–5 plan / recorded a DC lesson / were observed by a coach / got an exam paper that week; DC classroom practice = that week’s average teaching practices + student engagement score) or over the whole period (share active at least once from the start date; DC classroom practice = the average since the start). Forecast = a least-squares straight line through the full weeks since the start (each week: the last 6 when fewer than 3), carried to the end date: on track if it reaches the goal, close if within 5 points, off track otherwise; achieved when the latest figure is at or above the goal; not started before the start date; met or missed after the end.', 'the same data as the rest of the page · owner-defined (2026-11-09)'],
      ['Coaching effect (Does coaching work?)', 'P', 'For each coach (HITL) visit: the teacher’s own Digital Coach score (AI-scored FICO) in the 1, 2 or 3 weeks after the visit minus the weeks before (visit day left out; recordings needed on both sides, both windows ended), minus the average change over the same days of teachers in the same sector and starting band (below 60 / 60–69.9 / 70%+) who had no visit then (at least 5). Averaged over visits, with a 95% range of ±1.96 standard errors. Classroom practice = teaching practices + student engagement; subject knowledge uses FICO v3 only. Shows what follows a visit, not proof it caused it.', 'coaching_sessions · coaching-query-rules §1, fico-scores-rules §2 (owner-defined method, 2026-11-09)'],
      ['Data quality checks', 'G', 'The Data quality tab, as of the last refresh, over every programme school and every teacher level: teachers with no level recorded, a blank name, or the same name as another account at their school (a possible duplicate); schools with no coach assigned (a coach account with the school in its assigned schools), no teacher accounts, or only 1–2; coach accounts with no school; and observation section scores outside 0 to the maximum.', 'users, schools, school_programme, leader_schools · teacher-headcount §1e, teacher-levels §1b, coaches-rules §3'],
      ['Sector', 'G', 'The school’s region in the Rumi data: B.K, Nilore, Sihala, Tarnol, Urban-I, Urban-II.', 'schools.region'],
      ['Merged accounts', 'G', 'When a teacher’s phone number was moved to a new account, activity on the old account is credited to the new one.', 'leader_roster_audit'],
      ['Period', '', 'Days are Pakistan days. Data starts on 1 Aug 2026. Weekly views run Monday to Sunday.', ''],
      ['Change vs previous period', '', 'Small green ▲ / red ▼ marks compare the selected period with the period of the same length just before it — percentage points for shares, per cent for counts. Not shown for “Since 1 Aug” (there is no earlier period).', ''],
    ]],
    ['Lesson plans', [
      ['LP engagement % (average school day)', 'P', 'The Rumi sprint scoreboard’s method (owner, 2026-11-12): for each school day (Monday to Friday) in the period, the share of primary teachers who used a grade 1–5 plan that day (generated with Rumi or opened in the teacher app); then the average of those days. Weekends are left out; a weekday holiday still counts. Sprint weeks run Thursday to Wednesday. The teacher count is this dashboard’s own, so it reads about 3 points above the scoreboard. Example: 10 teachers, 3 on Monday, 1 on Tuesday, 2 on Wednesday, 1 on Thursday, none on Friday = (30+10+20+10+0) ÷ 5 = 14%.', 'lesson_plans, niete_lp_opens (viewer) · lp-query-rules §0, §6; daily average: owner-defined, to match the Rumi RDF'],
      ['Used a grade 1–5 plan / LP reach %', 'G', 'A teacher used a lesson plan if they generated one with Rumi (WhatsApp or portal) or opened one in the teacher app. LP reach % = teachers who used at least one grade 1–5 plan in the period ÷ primary teachers (in the example above, 4 different teachers = 40%). Sector league, Targets, Compare and the champions use reach.', 'lesson_plans, niete_lp_opens (viewer) · lp-query-rules §0, §6'],
      ['Plans generated', 'G', 'Grade 1–5 plans Rumi generated for the teacher.', 'lesson_plans · lp-query-rules §1'],
      ['Plans opened in the app', 'G', 'Grade 1–5 plans read in the teacher app. Using a plan this way counts as engagement but not as generating one.', 'niete_lp_opens (source viewer, k5/fln)'],
      ['Plans taught', 'P', 'Digital Coach recordings where the teacher attached one of their recently generated Rumi plans — they generated the plan, taught it and recorded the lesson. The system does not say which plan, so this counts lessons.', 'coaching_sessions (lesson_plan_link_method = selected_recent) · owner definition'],
    ]],
    ['Observations', [
      ['DC observation', 'G', 'A Digital Coach self-recording whose scores came back. Never added to coach visits.', 'coaching_sessions (observation_type empty) · coaching-query-rules §1'],
      ['HITL observation', 'G', 'A coach’s in-person observation (/observe) that was held: scored, not cancelled, abandoned, failed or a test, and not the coach observing themselves. /observe2 visits are counted separately.', 'coaching_sessions (leader_observation) · coaching-query-rules §1'],
      ['Teachers observed', 'G', 'Different teachers with at least one observation in the period, each counted once.', ''],
      ['Debriefed / debrief pending / awaiting review', 'G', 'Stages of a HITL observation: debriefed = the debrief was done; pending = reviewed, debrief not done; awaiting review = the coach has not finished reviewing.', 'debrief_status, status'],
      ['Changed scores / feedback only / unchanged', 'G', 'How the coach treated the AI’s pre-filled HITL form: rescored at least one indicator, rewrote only the written feedback, or submitted it as it was.', 'observer_edit_summary · coaching-query-rules §2d'],
      ['Lesson subject (DC)', 'G', 'The subject the Digital Coach heard in the recording, grouped into the primary subjects. HITL observations are not split by subject (only ~1 in 10 records one).', 'analysis_data.subject'],
      ['Lesson grade', 'P', 'Taken from the Rumi plan the teacher attached, else a clear grade typed in an attached plan, else the grades the teacher teaches on the class roster (a teacher on two grades counts in both).', 'lesson_plan_structured, class_teachers · coaching-query-rules §1g + owner choice'],
      ['All HITL observations', 'G', 'Every held HITL observation of a programme-school teacher, by a coach or a principal, split by form: FICO (old v3 and v6) is the primary form; FICO 6–12 (from 19 Nov) and the FDE grade 6–12 forms are the middle & high forms. The primary coverage figures use the primary teacher list.', 'coaching_sessions (leader_observation) · hitl_conducted · coaches-rules §3b'],
      ['FICO v6', 'P', 'The coach form from 13 Nov 2026 (everyone from 16 Nov): 17 indicators at level 1–4 — C1–C8 what the teacher does, D1–D5 what the children do, F1–F4 subject knowledge. Rumi scores 11 first, the coach reviews them and scores the other 6. The dashboard uses the coach’s final levels (Rumi’s until reviewed). Never compared with or added to the old FICO scores; how v6 is stored is not yet in the data rules.', 'analysis_data.framework = fico17_v6 · levels, fico17_v6_review · fico-v6-rules §1–§2'],
      ['Middle & high observations', 'P', 'HITL observations on the middle & high forms: FICO 6–12 (the middle & high FICO, from 19 Nov 2026: 23 indicators rated 1–4 in five sections, coach-scored) and the FDE grade 6–12 forms (English & Urdu, Maths & Science, General; FDE guidelines, Annexure G). The form decides, not the level on the teacher’s account (owner, 17 Nov 2026). Each form has its own scale and is never added to another.', 'analysis_data.framework = obs612-*'],
      ['Principals doing HITL', 'G', 'School principals who observed teachers with the HITL flow. They count in every HITL total but have their own table, apart from coaches.', 'observer users.role = principal · coaches-rules §3b'],
      ['/observe2 pilot', 'P', 'The impact team’s experiment: coaches score 17 indicators themselves (fico17). Never added to HITL or FICO figures. The pilot-study section reads the pilot’s field forms, which are not yet in the data rules.', 'observe2 in analysis_data, observation_field_forms'],
    ]],
    ['FICO scores', [
      ['Section score', 'G', 'Score ÷ maximum for a FICO section (lesson-plan fidelity, subject knowledge, teaching practices, student engagement), pooled over sessions. DC and HITL are never pooled.', 'analysis_data.domains · fico-scores-rules §2c'],
      ['FICO v2 / v3 subject knowledge', 'G', 'From 8 Sep 2026 subject items count only when they apply (v3), so subject knowledge before and after that date is shown separately and must not be compared.', 'fico-scores-rules (v3)'],
      ['Lesson-plan fidelity', 'G', 'Counted only for lessons with a plan attached — lessons without a plan are scored higher by the system, which would inflate it.', 'has_lesson_plan'],
      ['Indicator score', 'G', 'The average 1–4 score of one indicator ÷ 4, FICO v3 only (from 8 Sep). Subject pedagogy (F5–F7) only where the subject applied, and Digital Coach only.', 'domains.*.indicators · fico-scores-rules §2c'],
      ['Champions: FICO score', 'P', 'The day’s FICO trophy: each sector’s Digital Coach lessons that day, pooling teaching practices, student engagement and subject knowledge (v3) — all points scored ÷ all points possible. Lesson-plan fidelity is left out, coach visits are never pooled with DC, and a sector needs at least 10 scored lessons that day (all its teachers together). From 26 Nov 2026 Digital Coach scores on FICO v6, so from that day the trophy pools the three v6 sections (the teacher, the children, the subject; out of 44, or 40 when an item does not apply) and records compare only days on the same form. Our own combined score, not a governed measure.', 'analysis_data.domains · owner rule, 6 Nov 2026; v6 from 2 Dec 2026'],
      ['Performance bands', '', 'Exemplary 80% and above, Proficient 70–79.9%, Developing 60–69.9%, Needs support below 60%.', ''],
    ]],
    ['Children', [
      ['Children (quizzes)', 'G', 'Distinct children who sat a quiz through the teacher’s share link. Exact only for a day, a Monday-to-Sunday week, a month or the whole period. Counts only — no child is ever listed.', 'quiz-query-rules'],
      ['Quiz score', 'P', 'Correct answers ÷ questions answered on finished lesson quizzes, with mastery bands. Awaiting a governed rule.', 'ticket TKT-20261027-c75041'],
      ['Learning assessment (EGRA / EGMA)', 'G', 'Children drawn at random take a reading and maths test on the coach’s phone. A child counts once a part is on record. Tests from test accounts or the practice school are left out. Groups of fewer than 3 children show “fewer than 3”.', 'child_test_sessions, child_test_blocks · learning-assessment-rules'],
      ['Reading bands and comprehension', 'G', 'Correct words a minute: non-reader 0, beginning under 20, developing 20–39, fluent 40+. Reads with understanding = 80%+ of passage questions right. Maths benchmark = 75% right on every maths task. Benchmarks are proposed, not ratified; scores are AI-scored, no coach check yet.', 'learning-assessment-rules §4'],
      ['Another voice heard', 'G', 'The scorer heard someone else during a reading, so that score may include help.', 'ai_marks.detail.second_voice'],
    ]],
    ['Exams and training', [
      ['Exams generated', 'G', 'Exam requests whose paper came out (WhatsApp: stored and sent; portal: ready to download). Requested = generated + failed + never finished.', 'assessment_requests, assessment_papers · exam-paper-rules §2–§3e'],
      ['FDE board papers', 'P', 'Exams made in the grade 5 FDE board format, read from the paper’s own layout.', 'assessment_papers.exam_json._layout'],
      ['Middle & high training', 'G', 'Every ICT teacher whose level includes Middle or High, in any combination (Primary too), at a programme school, all time. The niete_middle_high programme: NIETE Trainings (Skilled Practitioner and Teacher Leader), Game-Based Teaching (GBTLA, by Oxbridge) and AI-Powered Subject Pedagogy Levels 1–4 (by Beaconhouse); the Teacher Development Programme (by I-SAPS) is shown on its own (different pass marks and a composite certificate). Finished a module = at least one module at those levels; certified = holds that level’s certificate. A training is done when every level is certified, except AI-Powered Subject Pedagogy, whose levels are alternatives: any one level completes it (owner rule, 5 Nov 2026). There is no “training status” column: these steps are the status. Each partner is reported separately, never blended.', 'users.teacher_level, teacher_training_assignments, teacher_training_progress, training_certificates · training-query-rules §3–§5, teacher-levels §1b'],
      ['NIETE primary training', 'G', 'The niete_primary programme, all time: on the programme, modules finished, and Level 0–3 certificates (Aspiring Teacher, Emerging Practitioner, Skilled Practitioner, Teacher Leader).', 'training rules'],
    ]],
    ['Other features', [
      ['Leading & support', '', 'Rankings on “using the tools” (share of teachers using lesson plans, DC, quizzes, exams) or classroom practice (DC or HITL FICO teaching practices + student engagement), with minimum samples. Where to celebrate and where to send support — not a judgement.', ''],
      ['School calendar', '', 'Exams, sports weeks, holidays, events and closures entered by coaches, plus federal public holidays from the Cabinet Division notifications.', ''],
      ['Feedback', '', 'Messages sent with the Feedback button go to the dashboard owner, who decides what to work on.', ''],
      ['Appreciation cards', '', 'A picture a coach makes for one teacher or school, showing only that teacher’s or school’s own figures for the chosen period. FICO appears only as a band, and only when it is Proficient or Exemplary; never a score. Counts are the same as the tables. Nothing is saved.', ''],
    ]],
  ];
  function viewGlossary() {
    const q = (S.gq || '').toLowerCase();
    const tag = (t) => (t === 'G' ? '<span class="g-tag gov" title="Governed by the Taleemabad data rules">Governed</span>' : t === 'P' ? '<span class="g-tag prov" title="Owner-defined or not yet in the data rules; may change">Provisional</span>' : '');
    const sections = GLOSSARY.map(([title, items]) => {
      const shown = items.filter(([n, , d, src]) => !q || `${n} ${d} ${src}`.toLowerCase().includes(q));
      if (!shown.length) return '';
      return card(`c-g-${title.replace(/\W+/g, '')}`, title, '', `<dl class="gl">${shown.map(([n, t, d, src]) => `<div class="gl-i"><dt>${esc(n)} ${tag(t)}</dt><dd>${esc(d)}${src ? `<span class="gl-src">Source: ${esc(src)}</span>` : ''}</dd></div>`).join('')}</dl>`);
    }).join('');
    return card('c-g0', 'How we count', `What every number on this dashboard means and where it comes from. <b>Governed</b> = defined by the Taleemabad data rules (currently ${esc(S.data.rule_version || '')}). <b>Provisional</b> = set by the programme or not yet in the rules, so it may change.`,
      `<div class="row"><input class="inp" type="search" id="gsearch" placeholder="Search a word, e.g. engagement, FICO, quiz" value="${esc(S.gq || '')}"></div>`)
      + (sections || card('c-g-none', 'No match', `Nothing matches “${esc(S.gq)}”.`, ''));
  }

  // Children's learning beside the teaching in the same sectors / schools. Teaching measures use all data since 1 Aug
  // (the assessment is recent and small); schools appear only with at least three tested children.
  function learningVsTeaching(E) {
    const T = Calc.rollup(S.P, { ...sel(), from: 0, to: S.data.today });
    const sp = (g, k, f) => (g && g[f][k][2] ? fpct(g[f][k]) : null);
    const dcf = Calc.dcForm(T.all.ficoD), dk = (k) => Calc.dcKey(dcf, k);   // DC on the form with more lessons (FICO v6 from 26 Nov)
    const share = (a, b) => (b ? (100 * a) / b : null);
    const pc = (v) => (v === null || v === undefined ? '<span class="dim">—</span>' : P1(v));
    const rowOf = (key, name, eg, g) => ({ key, name, children: eg.children,
      urF: share(eg.ur.bands[3], eg.ur.scored), urC: share(eg.ur.compMet, eg.ur.compScored), ma: share(eg.maths.met, eg.maths.scored),
      lp: g ? share(g.g15, g.teachers) : null, dcP: sp(g, dk('hlp'), 'ficoD'), hitlP: sp(g, 'hlp', 'ficoH'), dcE: sp(g, dk('se'), 'ficoD') });
    const sectors = E.sectors.filter((x) => !x.masked).map((x) => rowOf(x.key, x.key, x, T.sectors.get(x.key)));
    const schools = (E.schoolRows || []).map((x) => rowOf(x.key, S.data.schools[x.key].name, x, T.schools.get(x.key)));
    const cols = (what) => [
      { k: 'name', label: what, val: (r) => r.name, fmt: (r) => esc(r.name) },
      { k: 'children', label: 'Children tested', num: true, val: (r) => r.children, fmt: (r) => N(r.children) },
      { k: 'urF', label: 'Urdu: fluent', num: true, title: '40+ correct words a minute', val: (r) => r.urF, fmt: (r) => pc(r.urF) },
      { k: 'urC', label: 'Urdu: reads with understanding', num: true, val: (r) => r.urC, fmt: (r) => pc(r.urC) },
      { k: 'ma', label: 'Maths: every benchmark', num: true, val: (r) => r.ma, fmt: (r) => pc(r.ma) },
      { k: 'lp', label: 'LP reach', num: true, title: 'Since 1 Aug', val: (r) => r.lp, fmt: (r) => cov(r.lp) },
      { k: 'dcP', label: dcf === 'v6' ? 'The teacher (DC, FICO v6)' : 'Teaching practices (DC)', num: true, val: (r) => r.dcP, fmt: (r) => sc(r.dcP) },
      { k: 'hitlP', label: 'Teaching practices (HITL)', num: true, val: (r) => r.hitlP, fmt: (r) => sc(r.hitlP) },
      { k: 'dcE', label: dcf === 'v6' ? 'The children (DC, FICO v6)' : 'Student engagement (DC)', num: true, val: (r) => r.dcE, fmt: (r) => sc(r.dcE) },
    ];
    // Pearson correlation across schools, only when there are enough of them to say anything
    const corr = (xs, ys) => {
      const p = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => x !== null && y !== null);
      if (p.length < 8) return null;
      const mx = p.reduce((s2, [x]) => s2 + x, 0) / p.length, my = p.reduce((s2, [, y]) => s2 + y, 0) / p.length;
      let sxy = 0, sxx = 0, syy = 0; for (const [x, y] of p) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
      return sxx && syy ? { r: sxy / Math.sqrt(sxx * syy), n: p.length } : null;
    };
    const words = (c) => (Math.abs(c.r) < 0.2 ? 'no clear link' : `${Math.abs(c.r) < 0.4 ? 'a weak' : Math.abs(c.r) < 0.6 ? 'a moderate' : 'a strong'} ${c.r > 0 ? 'positive' : 'negative'} link`);
    const pairs = [['HITL teaching practices', 'hitlP'], [dcf === 'v6' ? 'DC “the teacher” (FICO v6)' : 'DC teaching practices', 'dcP'], ['LP reach', 'lp']]
      .map(([l, k]) => [l, corr(schools.map((x) => x.urF), schools.map((x) => x[k]))]).filter(([, c]) => c);
    const corrText = pairs.length ? `<ul class="facts">${pairs.map(([l, c]) => `<li>Urdu fluency and ${esc(l)}: ${words(c)} across ${N(c.n)} schools (r = ${c.r.toFixed(2)}).</li>`).join('')}</ul>`
      : `<p class="note">${schools.length < 8 ? `Only ${N(schools.length)} school${schools.length === 1 ? ' has' : 's have'} 3 or more tested children so far — too few to say whether better teaching goes with better reading. This fills in as testing continues.` : 'Not enough scored results yet to compare.'}</p>`;
    return `<div class="sec-h"><h2>Children's learning beside teaching</h2><p class="note">Reading and maths results next to the same sectors' and schools' lesson-plan use and FICO practice scores (teaching measures since 1 Aug). This shows whether they move together, not that one causes the other. Schools appear only once at least 5 of their children are tested.</p></div>`
      + card('c-eg7', 'By sector', '', table('eg7', cols('Sector'), sectors, { noLegend: true }))
      + card('c-eg8', 'By school (3+ children tested)', `${N(schools.length)} schools so far.`, corrText + (schools.length ? table('eg8', cols('School'), schools, { noLegend: true, sort: { k: 'children', dir: -1 }, onRow: (k) => modalOpen({ kind: 'school', key: +k }), rowKey: (r) => r.key }) : ''));
  }

  // ---------- monthly report ----------
  // One printable page per month for leadership meetings: the month's headline figures with the change on the
  // previous month, sectors, FICO, leading / support schools, calendar entries and the learning assessment.
  function viewReport() {
    const st = S.data.window_start, today = S.data.today;
    const months = [];
    for (let d = 0; d <= today; d++) { const k = isoOf(d).slice(0, 7); if (!months.includes(k)) months.push(k); }
    const cur = isoOf(today).slice(0, 7);
    const month = S.repMonth && months.includes(S.repMonth) ? S.repMonth : (months.length > 1 ? months[months.length - 2] : cur);
    const [y, m] = month.split('-').map(Number);
    const from = Math.max(0, Calc.dateToDay(st, `${month}-01`));
    const to = Math.min(today, Calc.dateToDay(st, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)));
    const pm = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const pFrom = Calc.dateToDay(st, `${pm}-01`), pTo = from - 1;
    const scope = { sector: S.sector || undefined, school: S.school === '' ? undefined : S.school };
    const R = Calc.rollup(S.P, { ...scope, from, to });
    const P = pFrom >= 0 && pTo >= pFrom ? Calc.rollup(S.P, { ...scope, from: pFrom, to: pTo }) : null;
    const a = R.all, b = P ? P.all : null;
    const share = (x, n) => (n ? (100 * x) / n : null);
    const partial = month === cur ? ` (to ${nice(today)}, month not finished)` : '';
    const mName = `${MONTHS[m - 1]} ${y}`, pName = P ? `${MONTHS[(m + 10) % 12]} ${m === 1 ? y - 1 : y}` : '';
    const chgP = (cv, pv) => (b ? `${dPts(cv, pv).replace('vs ' + esc(S.prevLabel), '')} <span class="dim">vs ${esc(pName)}</span>` : '');
    const chgN = (cv, pv) => {
      if (!b) return '';
      if (!pv) return cv ? '<span class="dlt up">new</span>' : '';
      const d = (100 * (cv - pv)) / pv;
      return `<span class="dlt ${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '▲' : '▼'}${Math.abs(d).toFixed(0)}%</span> <span class="dim">vs ${esc(pName)}</span>`;
    };
    const kp = (k, cv, pv, sub) => kpi(k, P1(cv), `${sub} ${chgP(cv, pv)}`);
    const kn = (k, cv, pv, sub) => kpi(k, N(cv), `${sub} ${chgN(cv, pv)}`);
    const head = `<div class="kpis">
      ${kp('LP reach', share(a.g15, a.teachers), b ? share(b.g15, b.teachers) : null, `${N(a.g15)} of ${N(a.teachers)} teachers`)}
      ${kp('DC coverage', share(a.dcT, a.teachers), b ? share(b.dcT, b.teachers) : null, `${N(a.dcT)} teachers`)}
      ${kp('HITL coverage', share(a.hitlT, a.teachers), b ? share(b.hitlT, b.teachers) : null, `${N(a.hitlT)} teachers`)}
      ${kp('Exam generator', share(a.exT, a.teachers), b ? share(b.exT, b.teachers) : null, `${N(a.exT)} teachers`)}
      ${kn('Plans generated', a.plans, b ? b.plans : null, 'grade 1–5')}${kn('DC lessons', a.dc, b ? b.dc : null, 'recorded')}
      ${kn('HITL observations', a.hitl, b ? b.hitl : null, `${N(a.hitlC)} debriefed`)}${kn('Exams generated', a.exOk, b ? b.exOk : null, '')}</div>`;

    const prevSec = (k) => (P ? P.sectors.get(k) : null);
    const secRows = [...R.sectors.entries()].map(([k, g]) => ({ key: k, g, p: prevSec(k) }));
    const sp = (g, s, f) => (g && g[f][s][2] ? fpct(g[f][s]) : null);
    const rdk = Calc.dcKey(Calc.dcForm(a.ficoD), 'hlp');   // DC on the form with more lessons in the month (FICO v6 from 26 Nov)
    const cell = (cv, pv) => `${cov(cv)}${pv !== null && pv !== undefined && cv !== null ? ` ${dPts(cv, pv)}` : ''}`;
    const secCols = [
      { k: 'name', label: 'Sector', val: (r) => r.key, fmt: (r) => esc(r.key) },
      { k: 't', label: 'Primary teachers', num: true, val: (r) => r.g.teachers, fmt: (r) => N(r.g.teachers) },
      { k: 'lp', label: 'LP reach', num: true, val: (r) => share(r.g.g15, r.g.teachers), fmt: (r) => cell(share(r.g.g15, r.g.teachers), r.p ? share(r.p.g15, r.p.teachers) : null) },
      { k: 'dc', label: 'DC coverage', num: true, val: (r) => share(r.g.dcT, r.g.teachers), fmt: (r) => cell(share(r.g.dcT, r.g.teachers), r.p ? share(r.p.dcT, r.p.teachers) : null) },
      { k: 'hitl', label: 'HITL coverage', num: true, val: (r) => share(r.g.hitlT, r.g.teachers), fmt: (r) => cell(share(r.g.hitlT, r.g.teachers), r.p ? share(r.p.hitlT, r.p.teachers) : null) },
      { k: 'dcp', label: rdk === 'v6t' ? 'The teacher (DC, FICO v6)' : 'Teaching practices (DC)', num: true, val: (r) => sp(r.g, rdk, 'ficoD'), fmt: (r) => sc(sp(r.g, rdk, 'ficoD')) },
      { k: 'hp', label: 'Teaching practices (HITL)', num: true, val: (r) => sp(r.g, 'hlp', 'ficoH'), fmt: (r) => sc(sp(r.g, 'hlp', 'ficoH')) },
    ];
    const fico = ficoBlock(a);

    const schools = [...R.schools.values()].filter((g) => g.teachers >= 3).map((g) => ({ key: g.s, name: S.data.schools[g.s].name, sector: S.data.schools[g.s].sector,
      score: (share(g.g15, g.teachers) + share(g.dcT, g.teachers) + share(g.quizLT, g.teachers) + share(g.exT, g.teachers)) / 4 }));
    const lst = (arr) => `<ol class="rep-l">${arr.map((x) => `<li>${esc(x.name)} <span class="dim">${esc(x.sector)}</span> ${sc(x.score)}</li>`).join('')}</ol>`;
    const lead = schools.slice().sort((p1, p2) => p2.score - p1.score).slice(0, 5), need = schools.slice().sort((p1, p2) => p1.score - p2.score).slice(0, 5);

    const mFrom = isoOf(from), mTo = isoOf(to);
    const evs = (S.events || []).filter((e) => !e.optional && e.from <= mTo && e.to >= mFrom && evInScope(e));
    const cal = evs.length ? `<ul class="facts">${evs.map((e) => `<li><b>${esc(evLabel(e))}</b> · ${esc(evDates(e))} · ${esc(evWho(e))}${e.note && !e.official ? ` — ${esc(e.note)}` : ''}</li>`).join('')}</ul>` : '<p class="note">No calendar entries this month.</p>';
    if (!S.events) loadEvents().then(() => { if (S.tab === 'report') render(); });

    const q = new URLSearchParams({ from: String(from), to: String(to), sector: S.sector || '', school: S.school === '' ? '' : String(S.school) }).toString();
    setTimeout(async () => {
      const box = $('#rep-egra');
      if (!box || box.dataset.q !== q) return;
      try {
        const E = await (await fetch(`/api/egra?${q}`)).json();
        if (!box.isConnected || box.dataset.q !== q) return;
        const A2 = E.all;
        box.innerHTML = !E.ready || !A2 || !A2.children ? '<p class="note">No children tested in this month.</p>'
          : A2.masked ? '<p class="note">Fewer than 3 children tested in this selection.</p>'
            : `<div class="kpis">${kpi('Children tested', N(A2.children), `${N(E.schools)} schools`)}${kpi('Urdu: fluent', P1(share(A2.ur.bands[3], A2.ur.scored)), `${N(A2.ur.scored)} scored`)}${kpi('Urdu: reads with understanding', P1(share(A2.ur.compMet, A2.ur.compScored)))}${kpi('English: reads with understanding', P1(share(A2.en.compMet, A2.en.compScored)))}${kpi('Maths: every benchmark', P1(share(A2.maths.met, A2.maths.scored)))}</div><p class="note">Proposed benchmarks, AI-scored, no coach check yet.</p>`;
      } catch (e) { box.innerHTML = '<p class="note">Could not load the learning assessment.</p>'; }
    }, 0);

    const pick = `<label class="row">Month <select class="sel" id="repMonth">${months.slice().reverse().map((k) => { const [yy, mm] = k.split('-').map(Number); return `<option value="${k}" ${k === month ? 'selected' : ''}>${MONTHS[mm - 1]} ${yy}${k === cur ? ' (so far)' : ''}</option>`; }).join('')}</select></label>`;
    return `<div class="report">
      ${card('c-rep0', `Monthly report · ${esc(mName)} · ${esc(scopeName())}`, `ICT primary teachers, ${esc(mName)}${partial}. Changes are against ${P ? esc(pName) : 'nothing (first month of data)'}. Generated ${esc(S.data.as_of)}. <b>Internal — do not share outside NIETE and Taleemabad.</b>`,
        `<div class="row rep-tools">${pick}<button class="btn dark" type="button" data-print>Print / Save as PDF</button></div>${head}`)}
      ${card('c-rep1', 'Sectors', 'Coverage this month with the change on the previous month; teaching-practice scores from FICO (DC and HITL kept apart).', table('rep1', secCols, secRows, { noLegend: true }))}
      ${card('c-rep2', 'FICO section scores', 'This month, Digital Coach and HITL side by side.', fico)}
      <div class="cards2">${card('c-rep3', 'Schools leading the way', 'Highest “using the tools” score this month (schools with 3+ primary teachers).', lst(lead))}
      ${card('c-rep4', 'Schools where support is most needed', 'Lowest “using the tools” score this month.', lst(need))}</div>
      ${card('c-rep5', 'School calendar', 'Holidays, exams, events and closures this month — context for any dips above.', cal)}
      ${card('c-rep6', 'Children’s learning assessment', `Children tested in ${esc(mName)}.`, `<div id="rep-egra" data-q="${esc(q)}"><p class="note">Loading…</p></div>`)}
    </div>`;
  }

  function viewHitl(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    return card('c-hitl', `HITL observations · ${scopeName()} · ${periodText()}`, 'A coach observes the lesson in person. Held = conducted (scored, not cancelled, abandoned, failed or a test). Held = debriefed + debrief pending + awaiting review. Primary teachers only, on every form (old FICO v3 and, from 13 Nov, FICO v6). <code>/observe2</code> observations use another rubric and are left out.',
      `<div class="kpis">${kpi('HITL observations', N(a.hitl), vsLine(S.prevR ? dPct(a.hitl, S.prevR.all.hitl) : ''))}${kpi('Teachers observed at least once', N(a.hitlT), `${P1(ratio(a.hitlT, a.teachers))} of ${N(a.teachers)} ${S.prevR ? dPts(ratio(a.hitlT, a.teachers), ratio(S.prevR.all.hitlT, S.prevR.all.teachers)) : ''}`)}
        ${kpi('Debriefed', N(a.hitlC), P1(ratio(a.hitlC, a.hitl)))}${kpi('Debrief pending', N(a.hitlP), '')}${kpi('Awaiting review', N(a.hitlA), '')}</div>
        <p class="note">${N(S.data.observe2_excluded || 0)} /observe2 observations (since 1 Aug, all schools) use the impact team's own rubric and are not counted here — see the <a href="#tab=observe2">/observe2 pilot</a> tab.</p>`)
      + hitlAllCard()
      + card('c-hitl-trend', 'HITL observations over time', '', chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.hitl, g.teachersHitl] })),
        [{ name: 'HITL observations', color: NAVY }, { name: 'Teachers observed', color: GREY }]), granSeg())
      + card('c-hitl-t', `By ${level}`, '', table('hitl', [nameCol(level), COL.teachers, COL.hitl, COL.hitlT, COL.hitlPct, COL.hitlC, COL.hitlP, COL.hitlA, ...ficoCols().filter((c) => c.src === 'hitl')], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }));
  }

  // FICO v6 DC total for a group: all three v6 sections pooled, score ÷ maximum (null when no v6 lesson).
  const v6Pooled = (f) => { const s = Calc.V6_DC.reduce((x, k) => x + f[k][0], 0), m = Calc.V6_DC.reduce((x, k) => x + f[k][1], 0); return m ? (100 * s) / m : null; };
  function ficoBlock(a) {
    const rowsH = Calc.SECTIONS.map((s) => {
      const d = a.ficoD[s], h = a.ficoH[s];
      const hc = Calc.V6_DC.includes(s) ? '<span class="dim">on the <a href="#tab=hitl">HITL tab</a></span>' : `${h[2] ? sc(fpct(h)) : '—'} <span class="dim">n=${N(h[2])}</span>`;
      return `<tr><td class="name">${esc(Calc.SECTION_LABEL[s])}</td><td class="n col-dc">${d[2] ? sc(fpct(d)) : '—'} <span class="dim">n=${N(d[2])}</span></td><td class="n col-hitl">${hc}</td></tr>`;
    }).join('');
    return `${legend()}<div class="scroll"><table class="t"><thead><tr><th><button>Section</button></th><th class="n col-dc"><button>DC observations<span class="src">Digital Coach, self-recorded</span></button></th><th class="n col-hitl"><button>HITL observations<span class="src">coach visits</span></button></th></tr></thead><tbody>${rowsH}</tbody></table></div>`;
  }
  function viewFico(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    const odd = (a.odd ? `<p class="note warn">${N(a.odd)} section scores on an unexpected scale were left out.</p>` : '')
      + (S.to >= 104 ? '<p class="note warn"><b>The coach form changed on 13–16 Nov 2026 (FICO v6).</b> HITL section scores here are the old FICO form only, so from 16 Nov they cover very few coach visits. FICO v6 scores are on the <a href="#tab=hitl">HITL observations</a> tab (section FICO v6), kept apart because the two forms must not be compared.</p>' : '')
      + (S.to >= Calc.dateToDay(S.data.window_start, Calc.V6_DC_FROM) ? '<p class="note warn"><b>Digital Coach moved to FICO v6 on 26 Nov 2026.</b> From that day DC lessons are scored on three new sections (the teacher, the children, the subject) instead of the old ones. The v6 sections have their own rows in the table above, on a different scale: never compare them with the old sections. Lesson-plan fidelity is graded the same way on both forms, so it carries on in the same row.</p>' : '');
    return card('c-fico', `FICO section scores · ${scopeName()} · ${periodText()}`,
      'Score ÷ maximum, pooled over sessions. Digital Coach and coach visits are never pooled. <b>Subject knowledge changed on 8 Sep (FICO v3)</b>: subject items now count only when they apply, so the two versions are shown separately and must not be compared. Lesson-plan fidelity counts only lessons with a plan attached. n = sessions.',
      ficoBlock(a) + odd)
      + card('c-fico-trend', 'Digital Coach section scores over time', 'Teaching practices and student engagement (old form, to 25 Nov), the FICO v6 total (teacher + children + subject, from 26 Nov, a new scale), and lesson-plan fidelity (the same grade on both forms, unbroken). Digital Coach only.',
        chart(ser.map((g) => ({ label: bucketLabel(g), values: [...['hlp', 'se', 'lpf'].map((s) => fpct(g.ficoD[s])), v6Pooled(g.ficoD)] })),
          [{ name: 'Teaching practices', color: GREEN }, { name: 'Student engagement', color: NAVY }, { name: 'Lesson-plan fidelity', color: GREY }, { name: 'FICO v6 total', color: '#C2477A' }], 'line'), granSeg())
      + card('c-fico-t', `By ${level}`, 'Green edge = Digital Coach, grey edge = coach visits.', table('fico', [nameCol(level), COL.teachers, COL.dc, COL.hitl, ...ficoCols()], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }))
      + ficoIndicators();
  }

  // FICO v3 indicator analytics: every indicator for DC and HITL, what stands out, and grids by sector and by week.
  function ficoIndicators() {
    const F = Calc.ficoIndStats(S.P, sel());
    const head = `<div class="sec-h"><h2>FICO indicators</h2><p class="note">All 37 FICO indicators, FICO v3 only (observations from 8 Sep 2026), as the average indicator score ÷ 4. Digital Coach and HITL are never pooled. Lesson-plan fidelity (B) counts only lessons with a plan attached. Subject pedagogy F5–F7 count only where the subject applied, and are shown for DC only: HITL still scores them on nearly every lesson whatever the subject, so its figure would mostly be lessons in other subjects. Indicator data is weekly, so the period picks whole weeks · ${esc(scopeName())} · ${periodText()}.</p></div>`;
    if (!F) return head + card('c-fi0', 'FICO indicators', 'Not available yet: the dashboard may still be refreshing after an update. This appears by itself when it finishes.', '');
    if (!F.ind.some((x) => x.dcN || x.hitlN)) return head + card('c-fi0', 'FICO indicators', `No FICO v3 observations in ${periodText()} (v3 starts on 8 Sep 2026).`, '');
    const nn = (n) => `<span class="dim">n=${N(n)}</span>`;
    const scored = (k) => F.ind.filter((x) => (k === 'dc' ? x.dcN : x.hitlN) >= 50);
    const low = (k) => scored(k).sort((a, b) => a[k] - b[k]).slice(0, 5);
    const high = (k) => scored(k).sort((a, b) => b[k] - a[k]).slice(0, 3);
    const gaps = F.ind.filter((x) => x.dcN >= 50 && x.hitlN >= 50).map((x) => ({ ...x, g: x.hitl - x.dc })).sort((a, b) => Math.abs(b.g) - Math.abs(a.g)).slice(0, 3);
    const list = (arr, k) => arr.map((x) => `${x.id} ${esc(x.name)} (${P1(x[k])})`).join(', ');
    const facts = `<ul class="facts">
      ${low('dc').length ? `<li><b>Weakest on the Digital Coach</b>: ${list(low('dc'), 'dc')}.</li>` : ''}
      ${low('hitl').length ? `<li><b>Weakest in HITL observations</b>: ${list(low('hitl'), 'hitl')}.</li>` : ''}
      ${high('dc').length ? `<li><b>Strongest</b> (Digital Coach): ${list(high('dc'), 'dc')}.</li>` : ''}
      ${gaps.length ? `<li><b>Where coaches and the Digital Coach differ most</b>: ${gaps.map((x) => `${x.id} ${esc(x.name)} (HITL ${x.g >= 0 ? '+' : ''}${x.g.toFixed(1)} points)`).join(', ')}.</li>` : ''}
    </ul><p class="note">Ranked only where an indicator has at least 50 scores.</p>`;

    const cols = [
      { k: 'sec', label: 'Section', val: (r) => r.ord, fmt: (r) => esc(Calc.FICO_SEC[r.sec]) },
      { k: 'name', label: 'Indicator', val: (r) => r.id, fmt: (r) => `<b>${r.id}</b> ${esc(r.name)}` },
      { k: 'dc', label: 'Digital Coach', num: true, val: (r) => r.dc, fmt: (r) => (r.dcN ? `${sc(r.dc)} ${nn(r.dcN)}` : '<span class="dim">—</span>') },
      { k: 'hitl', label: 'HITL', num: true, val: (r) => r.hitl, fmt: (r) => (r.hitlN ? `${sc(r.hitl)} ${nn(r.hitlN)}` : `<span class="dim">${/F[567]/.test(r.id) ? 'not shown' : '—'}</span>`) },
      { k: 'gap', label: 'HITL − DC', num: true, title: 'Points by which HITL is above (+) or below (−) the Digital Coach', val: (r) => (r.dcN && r.hitlN ? r.hitl - r.dc : null),
        fmt: (r) => (r.dcN && r.hitlN ? `${r.hitl - r.dc >= 0 ? '+' : ''}${(r.hitl - r.dc).toFixed(1)}` : '<span class="dim">—</span>') },
    ];
    const kind = S.fkind || 'D';
    const seg = `<div class="seg" role="group" aria-label="Show">${[['D', 'Digital Coach'], ['H', 'HITL']].map(([k, l]) => `<button type="button" data-fkind="${k}" aria-pressed="${kind === k}">${l}</button>`).join('')}</div>`;
    const heat = (rows, label) => {
      if (!rows.length) return '<p class="note">No observations in this period.</p>';
      const tpl = `grid-template-columns: minmax(230px, 1.6fr) repeat(${rows.length}, minmax(70px, 1fr))`;
      const headRow = `<div class="qg-r qg-h" style="${tpl}"><span>Indicator</span>${rows.map((r) => `<span>${esc(label(r.key))}</span>`).join('')}</div>`;
      const body = Calc.FICO_IND.map(([id, name], i) => `<div class="qg-r" style="${tpl}"><span class="qg-n fi-n"><b>${id}</b> ${esc(name)}</span>${rows.map((r) => {
        const v = r.v[i];
        if (v === null) return '<span class="hm-c na">—</span>';
        const b = band(v);
        return `<span class="hm-c ${b}${r.n[i] < 30 ? ' thin' : ''}" title="${esc(label(r.key))} · ${id}: ${P1(v)} · ${N(r.n[i])} scores"><span><i>${GLYPH[b]}</i>${Math.round(v)}%</span></span>`;
      }).join('')}</div>`).join('');
      return `<div class="xscroll"><div class="qg fi">${headRow}${body}</div></div>`;
    };
    const legendRow = legend().replace('<span><i class="zero"></i>None in this period</span>', '');
    return head
      + card('c-fi1', 'What stands out', '', facts)
      + card('c-fi2', 'All 37 indicators', 'Each indicator\'s average score ÷ 4. n = scores. Sort by any column.', legendRow + table('fi2', cols, F.ind, { noLegend: true }))
      + card('c-fi3', 'Indicators by sector', `Pick Digital Coach or HITL. Faded cells have fewer than 30 scores.`, `<div class="row">${seg}</div>${legendRow}${heat(F.sectors[kind], (k) => k)}`)
      + card('c-fi4', 'Indicators week by week', `Weeks start on Monday; the first week starts on 8 Sep. Pick Digital Coach or HITL above.`, `<div class="row">${seg}</div>${heat(F.weeks[kind], (w) => `w/c ${nice(Math.max(F.weekStart(w), F.firstDay))}`)}`);
  }

  function viewQuiz(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    return card('c-quiz', `Quizzes · ${scopeName()} · ${periodText()}`,
      `Quizzes made = lesson quizzes written from the teacher's recorded lesson or plan and sent when she said yes. Children = distinct children who sat one through her share link (her own test runs are not children). Lesson and video quizzes are kept apart. Counts only — no child is ever listed.${kidsNote()}`,
      `<div class="kpis">${kpi('Quizzes made', N(a.made), `${N(a.madeT)} teachers ${S.prevR ? dPct(a.made, S.prevR.all.made) : ''}`)}${kpi('Children (lesson quizzes)', N(a.kidsL), `${N(a.sitL)} attempts, ${N(a.finL)} finished`)}
        ${kpi('Children (video quizzes)', N(a.kidsV), `${N(a.sitV)} attempts`)}${kpi('Teachers whose children took a lesson quiz', N(a.quizLT))}</div>`)
      + card('c-quiz-trend', 'Quizzes over time', S.gran === 'day' || S.gran === 'week' || S.gran === 'month' ? 'Children per bucket are distinct within that day, week or month.' : '',
        chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.made, g.kidsL] })), [{ name: 'Quizzes made', color: NAVY }, { name: 'Children (lesson quizzes)', color: GREEN }]), granSeg())
      + card('c-quiz-t', `By ${level}`, level === 'sector' ? 'A child quizzed by teachers in two sectors is counted in each sector but once in the total.' : '',
        table('quiz', [nameCol(level), COL.teachers, COL.made, COL.madeT, COL.kidsL, COL.sitL, COL.finL, COL.qscore, COL.qfin, COL.kidsV, COL.sitV], rows,
          { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }))
      + quizScores(a, ser);
  }

  // Children's quiz scores (provisional: no governed rule yet).
  function quizScores(a, ser) {
    const G = Calc.quizGrid(S.P, sel());
    if (!G) return card('c-qs', "Children's quiz scores", 'Not available yet: the dashboard may still be refreshing after an update, or the last refresh could not load it. Reload the page shortly.', '');
    if (!G.all.f) return card('c-qs', "Children's quiz scores", `No finished lesson quizzes in ${periodText()}.`, '');
    const sc = (o) => (o && o.a ? (100 * o.c) / o.a : null);
    const view = S.qview || 'score';
    const mx = Math.max(1, ...[...G.cells.values()].map((c) => c.f));
    const cell = (o, total) => {
      if (!o || !o.f) return '<span class="hm-c na">—</span>';
      if (view === 'count') return `<span class="hm-c" style="background:rgba(31,122,76,${(0.15 + 0.85 * (o.f / (total ? G.all.f : mx))).toFixed(2)});color:${o.f / (total ? G.all.f : mx) > 0.45 ? '#FFF' : 'var(--fg)'}" title="${N(o.f)} quizzes finished">${N(o.f)}</span>`;
      const v = sc(o), b = band(v);
      return `<span class="hm-c ${b}" title="${P1(v)} average · ${N(o.f)} quizzes finished · ${P1(ratio(o.m, o.f))} mastered"><span><i>${GLYPH[b]}</i>${Math.round(v)}%<small>${N(o.f)} quizzes</small></span></span>`;
    };
    const cols = G.subjects;
    const tpl = `grid-template-columns: minmax(110px, 1.1fr) repeat(${cols.length + 1}, minmax(78px, 1fr))`;
    const head = `<div class="qg-r qg-h" style="${tpl}"><span>Grade</span>${cols.map((c) => `<span>${esc(c)}</span>`).join('')}<span>All subjects</span></div>`;
    const body = G.grades.map((g) => `<div class="qg-r" style="${tpl}"><span class="qg-n">${esc(g)}</span>${cols.map((c) => cell(G.cells.get(`${g}|${c}`))).join('')}${cell(G.rows.get(g), true)}</div>`).join('');
    const foot = `<div class="qg-r qg-t" style="${tpl}"><span class="qg-n">All grades</span>${cols.map((c) => cell(G.cols.get(c), true)).join('')}${cell(G.all, true)}</div>`;
    const seg = `<div class="seg" role="group" aria-label="Show">${[['score', 'Average score'], ['count', 'Quizzes finished']].map(([k, l]) => `<button type="button" data-qview="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>`;
    const all = G.all, avg = sc(all);
    const stack = [['Mastered', all.m, 'var(--t4)'], ['Developing', all.d, 'var(--t2)'], ['Needs practice', all.n, 'var(--t1)']];
    const masteryBar = `<div class="mbar">${stack.map(([l, v, c]) => (v ? `<span style="width:${(100 * v) / all.f}%;background:${c}" title="${l}: ${N(v)} (${P1(ratio(v, all.f))})"></span>` : '')).join('')}</div>
      <div class="legend">${stack.map(([l, v, c]) => `<span><i style="background:${c}"></i>${l} <b>${P1(ratio(v, all.f))}</b> <span class="dim">${N(v)}</span></span>`).join('')}</div>`;
    const trend = chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.qScore] })), [{ name: 'Average score', color: C1 }], 'line');
    return `<div class="sec-h"><h2>Children's quiz scores</h2><p class="note">Average score on finished lesson quizzes = correct answers ÷ questions answered · ${esc(scopeName())} · ${periodText()}. Counts and averages only — no child is named. <b>Provisional</b>: there is no governed rule for quiz scores yet (request TKT-20261027-c75041).</p></div>`
      + card('c-qs', 'Scores at a glance', '', `<div class="kpis">${kpiP('Average score', avg, `${N(all.f)} quizzes finished`)}
          ${kpi('Mastered', P1(ratio(all.m, all.f)), `${N(all.m)} quizzes`)}${kpi('Developing', P1(ratio(all.d, all.f)), `${N(all.d)} quizzes`)}${kpi('Needs practice', P1(ratio(all.n, all.f)), `${N(all.n)} quizzes`)}
          ${kpi('Teachers with scored quizzes', N(a.qT), `of ${N(a.teachers)} primary teachers`)}</div>${masteryBar}`)
      + card('c-qg', 'Scores by grade and subject', "Grade and subject are the quiz's own. A quiz made from a lesson plan always has its exact grade; one made from a recorded lesson sometimes has only a range (e.g. Grades 1–2) when the exact grade could not be told — those rows sit after the grades they cover and are never added into them. Each cell: average score and quizzes finished. Hover a cell for the mastered share.",
        `<div class="row">${seg}</div>${view === 'score' ? legend().replace('<span><i class="zero"></i>None in this period</span>', '') : ''}<div class="xscroll"><div class="qg">${head}${body}${foot}</div></div>`)
      + card('c-qst', 'Average score over time', `By ${S.gran === 'day' ? 'day' : S.gran === 'week' ? 'week' : 'month'}, finished lesson quizzes.`, trend, granSeg());
  }

  // ---------- exam-generator analytics ----------
  function hourGrid(heat, unit) {
    const maxH = Math.max(1, ...heat.flat());
    const hours = Array.from({ length: 24 }, (_, h) => h);
    const shade = (v) => (v ? `rgba(31, 122, 76, ${(0.12 + 0.88 * (v / maxH)).toFixed(2)})` : 'var(--line-2)');
    return `<div class="xscroll"><div class="hh"><span></span>${hours.map((h) => `<span class="hh-x">${h % 3 === 0 ? hourName(h) : ''}</span>`).join('')}
      ${WD.map((w, i) => `<span class="hh-y">${w.slice(0, 3)}</span>${hours.map((h) => `<span class="hh-c" style="background:${shade(heat[i][h])}" data-tip="${w} ${hourName(h)}: ${N(heat[i][h])} ${unit}"></span>`).join('')}`).join('')}</div></div>`;
  }
  function splitBar(parts, total) {
    return `<div class="mbar">${parts.map(([l, v, c]) => (v ? `<span style="width:${(100 * v) / total}%;background:${c}" title="${l}: ${N(v)} (${P1(ratio(v, total))})"></span>` : '')).join('')}</div>
      <div class="legend">${parts.map(([l, v, c]) => `<span><i style="background:${c}"></i>${l} <b>${P1(ratio(v, total))}</b> <span class="dim">${N(v)}</span></span>`).join('')}</div>`;
  }
  function examAnalytics() {
    const E = Calc.examStats(S.P, sel());
    if (!E) return card('c-exa', 'Exam generator analytics', 'Not available yet: the dashboard may still be refreshing after an update, or the last refresh could not load it. Reload the page shortly.', '');
    if (!E.req) return card('c-exa', 'Exam generator analytics', `No exam papers requested in ${periodText()}.`, '');

    const subs = E.subjects.slice().sort((a, b) => b.gen - a.gen);
    const maxS = Math.max(1, ...subs.map((s) => s.gen));
    const subjects = card('c-exs', 'Exams by subject', `Exams generated per subject · ${esc(scopeName())} · ${periodText()}. <b>${esc(subs[0].key)}</b> leads with ${P1(ratio(subs[0].gen, E.gen))} of exams.`,
      `<div class="ladder">${subs.map((s) => `<div class="lrow"><div class="ll"><span>${esc(s.key)}</span><span>${N(s.teachers)} teachers · ${s.req ? (s.q / s.req).toFixed(0) : '—'} questions a paper</span></div>
        <div class="lbar"><div style="width:${(100 * s.gen) / maxS}%;background:${C1}"></div></div><span class="lpct">${N(s.gen)}</span></div>`).join('')}</div>`);

    const grs = E.grades.slice().sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
    const grades = card('c-exg', 'Exams by grade', `Exams generated and requested per grade · ${periodText()}.`,
      chart(grs.map((g) => ({ label: g.key.replace('Grade ', 'G'), values: [g.gen, g.req - g.gen] })), [{ name: 'Generated', color: C1 }, { name: 'Requested but not generated', color: C2 }]));

    const by = (arr, k) => (arr.find((x) => x.key === k) || { req: 0 }).req;
    const how = card('c-exh', 'How papers are made', `Share of exam requests · ${periodText()}. Seen = questions from the textbook's own exercises; Unseen = new questions written from the page text; Both = a mix. Seen/Unseen is about where questions come from, not difficulty.`,
      `<div class="grid"><div><span class="lbl">Question source</span>${splitBar([['Seen', by(E.sources, 's'), C1], ['Both', by(E.sources, 'b'), '#8FD3AE'], ['Unseen', by(E.sources, 'u'), C2]], E.req)}</div>
        <div><span class="lbl">Where requested</span>${splitBar([['WhatsApp', by(E.surfaces, 'w'), C1], ['Teacher portal', by(E.surfaces, 'p'), C2]], E.req)}</div>
        <div><span class="lbl">Question types asked for</span>${splitBar([['Objective (MCQs, fill in the blanks, …)', E.obj, C1], ['Subjective (short and long answers, …)', E.subjq, C2]], (E.obj + E.subjq) || 1)}</div>
        <div class="kpis">${kpi('Questions a paper', E.req ? (E.q / E.req).toFixed(1) : '—', 'asked for, on average')}${kpi('Papers per teacher', E.teachers ? (E.gen / E.teachers).toFixed(1) : '—', `${N(E.teachers)} teachers`)}${kpi('Generated', P1(ratio(E.gen, E.req)), `${N(E.gen)} of ${N(E.req)} requests`)}</div></div>`);

    const avg = E.wd.map((v, i) => (E.wdDays[i] ? v / E.wdDays[i] : 0));
    const busiest = avg.indexOf(Math.max(...avg)), quietest = avg.indexOf(Math.min(...avg));
    const days = card('c-exw', 'Day of the week', `Average exams generated per day · ${periodText()}. <b>${WD[busiest]}</b> is the busiest (${avg[busiest].toFixed(1)} a day); ${WD[quietest]} the quietest (${avg[quietest].toFixed(1)}).`,
      chart(WD.map((w, i) => ({ label: w.slice(0, 3), values: [avg[i]] })), [{ name: 'Exams per day, on average', color: C1 }], 'bar', (v) => v.toFixed(1)));
    const peakH = E.hrs.indexOf(Math.max(...E.hrs));
    const heat = card('c-exhh', 'When exams are generated', `Exams generated by weekday and hour (Pakistan time) · ${periodText()}. Most around <b>${hourName(peakH)}</b>. Darker = more exams.`, hourGrid(E.heat, 'exams'));

    const chs = E.chapters.map((c) => { const [g, s, ch] = c.key.split('|'); return Object.assign(c, { g, s, ch: +ch }); });
    const withCh = chs.reduce((n, c) => n + c.req, 0);
    const ccols = [
      { k: 'name', label: 'Chapter', val: (r) => `${r.g} ${r.s} ${r.ch}`, fmt: (r) => `Chapter ${r.ch}` },
      { k: 'g', label: 'Grade', val: (r) => r.g },
      { k: 's', label: 'Subject', val: (r) => r.s },
      { k: 'gen', label: 'Exams generated', num: true, val: (r) => r.gen, fmt: (r) => N(r.gen) },
      { k: 'teachers', label: 'Teachers', num: true, val: (r) => r.teachers, fmt: (r) => N(r.teachers) },
      { k: 'qa', label: 'Questions a paper', num: true, val: (r) => (r.req ? r.q / r.req : null), fmt: (r) => (r.req ? (r.q / r.req).toFixed(0) : '—') },
    ];
    const chapters = card('c-exc', 'Most examined chapters', `Top 25 chapters by exams generated · ${periodText()}. The chapter is recorded on ${P1(ratio(withCh, E.req))} of requests (the rest name pages instead), so this covers only those.`,
      table('exc', ccols, chs.sort((a, b) => b.gen - a.gen).slice(0, 25), { sort: { k: 'gen', dir: -1 }, noLegend: true }));

    return `<div class="sec-h"><h2>Exam generator analytics</h2><p class="note">${N(E.gen)} exams generated from ${N(E.req)} requests by ${N(E.teachers)} teachers · ${esc(scopeName())} · ${periodText()}</p></div>
      <div class="cards2">${subjects}${grades}</div>${how}${boardPapers(E.board, E.gen)}<div class="cards2">${days}${heat}</div>${chapters}`;
  }

  // FDE board-format papers (grade 5 feature, live from 16 Oct 2026). Provisional: read from the paper's own layout, no governed rule.
  function boardPapers(B, allGen) {
    const title = 'FDE board papers (grade 5)';
    if (!B) return '';
    if (!B.req) return card('c-exb', title, `No FDE board-format papers requested in ${periodText()}. The feature went live on 16 Oct 2026.`, '');
    const by = (arr, k) => (arr.find((x) => x.key === k) || { req: 0 }).req;
    const subs = B.subjects.slice().sort((a, b) => b.gen - a.gen);
    const maxS = Math.max(1, ...subs.map((x) => x.gen));
    const ladder = `<div class="ladder">${subs.map((x) => `<div class="lrow"><div class="ll"><span>${esc(x.key)}</span><span>${N(x.teachers)} teachers</span></div>
        <div class="lbar"><div style="width:${(100 * x.gen) / maxS}%;background:${C1}"></div></div><span class="lpct">${N(x.gen)}</span></div>`).join('')}</div>`;
    const other = B.grades.filter((g) => g.key !== 'Grade 5').reduce((n, g) => n + g.req, 0);
    const first = Math.max(S.from, Math.min(...B.days.keys())), last = Math.min(S.to, S.P.data.today);
    const trend = chart(Array.from({ length: last - first + 1 }, (_, i) => ({ label: nice(first + i), values: [B.days.get(first + i) || 0] })),
      [{ name: 'Board papers generated', color: C1 }]);
    return card('c-exb', title,
      `Exams made in the FDE board format, the paper layout of the grade 5 Federal Directorate of Education board exam · ${esc(scopeName())} · ${periodText()}. <b>Provisional</b>: read from the paper's own layout, there is no governed rule for it yet.${other ? ` ${N(other)} of these requests are for other grades.` : ''}`,
      `<div class="kpis">${kpi('Board papers generated', N(B.gen), `of ${N(B.req)} requested`)}${kpi('Teachers', N(B.teachers), `in ${N(B.schools)} schools`)}${kpi('Papers per teacher', B.teachers ? (B.gen / B.teachers).toFixed(1) : '—')}${kpi('Share of all exams', P1(ratio(B.gen, allGen)), 'generated in this period')}</div>
      <div class="grid"><div><span class="lbl">What the paper covers</span>${splitBar([['Whole FDE syllabus', by(B.scopes, 'f'), C1], ['Chapters picked by teacher', by(B.scopes, 'c'), '#8FD3AE'], ['Pages picked by teacher', by(B.scopes, 'p'), C2], ['Other', by(B.scopes, 'o'), '#BBB']].filter((x) => x[1]), B.req)}</div>
        <div><span class="lbl">Where requested</span>${splitBar([['WhatsApp', by(B.surfaces, 'w'), C1], ['Teacher portal', by(B.surfaces, 'p'), C2]].filter((x) => x[1]), B.req)}</div></div>
      <div class="cards2"><div><span class="lbl">By subject</span>${ladder}</div><div><span class="lbl">By day</span>${trend}</div></div>`);
  }

  function viewExams(R) { return viewExamsBase(R) + examAnalytics(); }
  function viewExamsBase(R) {
    const a = R.all, { level, rows } = levelRows(R);
    const ser = seriesNow();
    return card('c-ex', `Exam generator · ${scopeName()} · ${periodText()}`,
      'A teacher asks Rumi (<code>/assessment</code> on WhatsApp, or the portal) for an exam paper on a grade 1–5 textbook chapter and gets a printable paper with its answer key. Live since 5 Sep 2026. <b>Exams generated</b> = the paper came out (on WhatsApp: stored and sent; in the portal: ready to download). Requested = generated + failed + never finished. Nothing records whether the class sat the paper or how pupils scored.',
      `<div class="kpis">${kpi('Exams generated', N(a.exOk), `of ${N(a.exReq)} requested ${S.prevR ? dPct(a.exOk, S.prevR.all.exOk) : ''}`)}${kpiP('Teachers with a paper', ratio(a.exT, a.teachers), `${N(a.exT)} of ${N(a.teachers)} teachers`)}
        ${kpi('Per teacher with a paper', a.exT ? (a.exOk / a.exT).toFixed(1) : '—', 'papers')}${kpi('Failed', N(a.exFail), `${N(a.exStuck)} never finished`)}${kpi('Edited by teacher', N(a.exEdit), P1(ratio(a.exEdit, a.exOk)) + ' of generated')}</div>`)
      + card('c-ex-trend', 'Exam generator over time', '', chart(ser.map((g) => ({ label: bucketLabel(g), values: [g.exOk, g.teachersEx] })),
        [{ name: 'Exams generated', color: NAVY }, { name: 'Teachers with a paper', color: GREEN }]), granSeg())
      + card('c-ex-t', `By ${level}`, '', table('ex', [nameCol(level), COL.teachers, COL.exOk, COL.exT, COL.exPct, COL.fde, COL.fdeT, COL.exReq, COL.exFail, COL.exStuck, COL.exEdit], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }));
  }

  function viewTraining(R) {
    const a = R.all, { level, rows } = levelRows(R);
    return card('c-tr', `NIETE primary training · ${scopeName()} · all time`,
      'The <b>niete_primary</b> programme: NIETE Level 0 Aspiring Teacher (46 modules), Level 1 Emerging Practitioner (46), Level 2 Skilled Practitioner (40), Level 3 Teacher Leader (39) — 171 modules. <b>On NIETE primary training</b> = the teacher has an active assignment to this programme. There is no training-status column — these steps are the status: on the programme → finished a module → holds a level certificate (each NIETE level ends with a grand quiz, pass mark 80%). All time; the period filter does not apply.',
      `<div class="kpis">${kpi('On NIETE primary training', N(a.onProg), `of ${N(a.teachers)} primary teachers`)}${kpi('Finished a module', N(a.didModule), 'any NIETE level')}
        ${[1, 2, 3, 4].map((l) => kpiP(LEVELS[l - 1], ratio(a.cert[l - 1], a.teachers), `${N(a.cert[l - 1])} of ${N(a.teachers)} certified`)).join('')}</div>`)
      + card('c-tr-t', `By ${level}`, '', table('tr', [nameCol(level), COL.teachers, COL.onProg, COL.didMod, COL.mods, COL.cert1, COL.cert2, COL.cert3, COL.cert4], rows,
        { level, onRow: (k) => drill(level, k), rowKey: (r) => r.key, foot: a }));
  }

  function viewSchools(R) {
    const rows = [...R.schools.values()].map((g) => Object.assign(g, { name: S.data.schools[g.s].name, emis: S.data.schools[g.s].emis, sector: S.data.schools[g.s].sector, key: g.s }));
    const q = S.search.toLowerCase();
    const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.emis.includes(q));
    const cols = [nameCol('school'), { k: 'sector', label: 'Sector', val: (r) => r.sector }, COL.teachers, COL.usage, COL.taught, COL.dc, COL.dcPct,
      ...ficoCols().filter((c) => c.k === 'dc-hlp' || c.k === 'hitl-hlp'), COL.hitl, COL.hitlPct, COL.made, COL.kidsL, COL.exOk, COL.onProg, COL.cert1, COL.cert2, COL.cert3, COL.cert4];
    return card('c-sch', `All schools · ${S.sector || 'All ICT'} · ${periodText()}`, `${N(shown.length)} schools with primary teachers. One complete row per school; click for its teachers.`,
      table('sch', cols, shown, { level: 'school', onRow: (k) => modalOpen({ kind: 'school', key: +k, cols: tableCols.sch }), rowKey: (r) => r.key }),
      `<div class="row"><input class="inp" type="search" id="search" placeholder="Search school or EMIS" value="${esc(S.search)}"></div>`);
  }

  const MISSING = [
    ['', 'Everyone'], ['plan', 'Generated no grade 1–5 plan'], ['taught', 'No plan taught'], ['dc', 'No DC observation'], ['hitl', 'No HITL observation'],
    ['quiz', 'No quiz made'], ['exam', 'No exam paper'], ['prog', 'Not on NIETE primary'], ['l1', 'No Level 0 certificate'],
  ];
  // One teacher table everywhere: the Teachers tab and a school's card show the same measures.
  const teacherCols = () => [COL.g15, COL.plans, COL.opened, COL.taught, COL.dc, ...ficoCols().filter((c) => c.k === 'dc-hlp' || c.k === 'dc-tsk3'), COL.hitl, COL.made, COL.kidsL, COL.exOk, COL.onProg, COL.mods, COL.cert1, COL.cert2, COL.cert3, COL.cert4];
  function viewTeachers(R) {
    const q = S.search.toLowerCase();
    const miss = { plan: (t) => !t.g15, taught: (t) => !t.taught, dc: (t) => !t.dc, hitl: (t) => !t.hitl, quiz: (t) => !t.made, exam: (t) => !t.exOk, prog: (t) => !t.onProg, l1: (t) => !t.certs.includes('1') }[S.missing];
    const rows = R.teachers.filter((t) => (!q || t.name.toLowerCase().includes(q) || S.data.schools[t.s].name.toLowerCase().includes(q)) && (!miss || miss(t)))
      .map((t) => Object.assign(Calc.asGroup(t), { t, name: t.name, key: t.i, school: S.data.schools[t.s].name, sector: S.data.schools[t.s].sector }));
    const cols = [nameCol('teacher'), { k: 'school', label: 'School', val: (r) => r.school, fmt: (r) => `${esc(r.school)} <span class="dim">${esc(r.sector)}</span>` }, ...teacherCols()];
    const tools = `<div class="row"><input class="inp" type="search" id="search" placeholder="Search teacher or school" value="${esc(S.search)}">
      <select class="sel" id="missing" aria-label="Show">${MISSING.map(([k, l]) => `<option value="${k}" ${S.missing === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
    return card('c-tch', `Teachers · ${scopeName()} · ${periodText()}`, `${N(rows.length)} of ${N(R.teachers.length)} primary teachers. Click a teacher for the scorecard. Contains teacher names — internal use only.`,
      table('tch', cols, rows, { level: 'teacher', onRow: (k) => openTeacher(+k), rowKey: (r) => r.key }), tools);
  }

  function viewTrends() {
    const ser = seriesNow();
    const items = (f) => ser.map((g) => ({ label: bucketLabel(g), values: f(g) }));
    return `<div class="cards2">`
      + card('c-a1', 'Teachers who generated a lesson plan', '', chart(items((g) => [g.teachersWithPlan]), [{ name: 'Teachers', color: GREEN }]), granSeg())
      + card('c-a2', 'Plans taught', 'DC observations with one of the teacher&#39;s recent Rumi plans attached (provisional).', chart(items((g) => [g.taught]), [{ name: 'Plans taught', color: NAVY }]), granSeg())
      + card('c-a3', 'Classroom observations', 'DC and HITL observations side by side, never added.', chart(items((g) => [g.dc, g.hitl]), [{ name: 'DC observations', color: GREEN }, { name: 'HITL observations', color: NAVY }]), granSeg())
      + card('c-a4', 'Teaching practices score', 'FICO section C, score ÷ maximum. Digital Coach moved to FICO v6 on 26 Nov 2026: from then its counterpart, “the teacher”, is its own line on a new scale — never read it as a continuation.', chart(items((g) => [fpct(g.ficoD.hlp), fpct(g.ficoH.hlp), fpct(g.ficoD.v6t)]), [{ name: 'DC observations', color: GREEN }, { name: 'HITL observations', color: NAVY }, { name: 'DC, FICO v6: the teacher', color: '#C2477A' }], 'line'), granSeg())
      + card('c-a5', 'Subject knowledge score', 'FICO v2 to 7 Sep, v3 from 8 Sep and, for Digital Coach, v6 “the subject” from 26 Nov are different measures: separate lines, never one.',
        chart(items((g) => [fpct(g.ficoD.tsk2), fpct(g.ficoD.tsk3), fpct(g.ficoH.tsk2), fpct(g.ficoH.tsk3), fpct(g.ficoD.v6s)]),
          [{ name: 'DC v2', color: SOFT }, { name: 'DC v3', color: GREEN }, { name: 'HITL v2', color: GREY }, { name: 'HITL v3', color: NAVY }, { name: 'DC v6: the subject', color: '#C2477A' }], 'line'), granSeg())
      + card('c-a7', 'Exam generator', 'Exams generated by the exam generator, and the teachers who generated one.', chart(items((g) => [g.exOk, g.teachersEx]), [{ name: 'Exams generated', color: NAVY }, { name: 'Teachers with a paper', color: GREEN }]), granSeg())
      + card('c-a6', 'Quizzes', 'Children are distinct within each day, week or month.', chart(items((g) => [g.made, g.kidsL]), [{ name: 'Quizzes made', color: NAVY }, { name: 'Children (lesson quizzes)', color: GREEN }]), granSeg())
      + `</div>`;
  }

  // ---------- teacher scorecard ----------
  function teacherView(ti) {
    const T = S.data.teachers[ti], sc = S.data.schools[T.s];
    const R = Calc.rollup(S.P, { from: S.from, to: S.to, school: T.s });
    const t = R.teachers.find((x) => x.i === ti);
    const g = Calc.asGroup(t);
    const ser = Calc.series(S.P, { from: S.from, to: S.to, school: T.s }, S.gran);
    // per-teacher series from the raw rows
    const by = new Map(ser.map((b) => [b.key, { label: bucketLabel(b), plan: 0, dc: 0, hitl: 0 }]));
    const keyOf = (d) => (S.gran === 'day' ? d : S.gran === 'week' ? Math.max(Calc.mondayOf(S.data.window_start, d), 0) : Calc.monthKey(S.data.window_start, d));
    for (const r of S.P.lp[ti]) if (r[1] >= S.from && r[1] <= S.to && by.has(keyOf(r[1]))) by.get(keyOf(r[1])).plan += r[2] || r[3] ? 1 : 0;
    for (const r of S.P.obs[ti]) if (r[1] >= S.from && r[1] <= S.to && by.has(keyOf(r[1]))) by.get(keyOf(r[1]))[r[2] === 'D' ? 'dc' : 'hitl']++;
    return { title: T.name, sub: `${sc.name} · EMIS ${sc.emis} · ${sc.sector} · teaches ${T.lv.split('').map((c) => ({ P: 'primary', M: 'middle', H: 'high' }[c])).join(' + ')} · ${periodText()}`, html: `<div class="row m-acts"><button class="btn" type="button" data-card="teacher:${ti}">Make appreciation card</button></div><section class="card" id="c-tc"><div class="card-h"><h2>Scorecard</h2><button class="dl" data-dl="c-tc">Download image</button></div>
      <div class="kpis">${kpi('Days a plan was used', N(t.lpDays), 'generated or opened')}${kpi('Plans generated', N(t.plans), 'grade 1–5, with Rumi')}${kpi('Plans opened in the app', N(t.opened), 'grade 1–5')}${kpi('Plans taught', N(t.taught), 'seen in DC observations')}
      ${kpi('DC observations', N(t.dc), 'lessons recorded')}${kpi('HITL observations', N(t.hitl), `${N(t.hitlC)} debriefed`)}
      ${kpi('Quizzes made', N(t.made))}${kpi('Exam generator', N(t.exOk), `papers · ${N(t.exReq)} requested`)}${kpi('Children (lesson quizzes)', N(t.kidsL), `${N(t.sitL)} sittings`)}
      ${kpi('NIETE training', t.onProg ? 'On programme' : 'Not assigned', `${N(g.mods)} of 171 modules · certificates: ${t.certs ? t.certs.split('').map((l) => LEVELS[+l - 1]).join(', ') : 'none'}`)}</div>
      <h2>FICO section scores</h2>${ficoBlock(g)}
      <h2>Activity over time</h2>${chart([...by.values()].map((b) => ({ label: b.label, values: [b.plan, b.dc, b.hitl] })),
        [{ name: S.gran === 'day' ? 'Used a plan' : 'Days a plan was used', color: SOFT }, { name: 'DC observations', color: GREEN }, { name: 'HITL observations', color: NAVY }])}
      <p class="note">Contains teacher names — internal use only.${kidsNote()}</p></section>
      <h2 class="sec-in">HITL observations: score trend and debrief reports</h2>${hitlBlocks(ti)}` };
  }
  // ---------- coach card and a teacher's HITL reports ----------
  const addFico = (f, r) => Calc.addFico(f, r);
  const coachInfo = (id) => (S.data.coaches || []).find((c) => c.id === id);
  const coachLabel = (id) => { const c = coachInfo(id); return c ? c.name || '(no name)' : id ? 'Unknown observer' : 'No observer recorded'; };
  const secPct = (r, i) => (r[i] !== null && r[i + 1] ? (100 * r[i]) / r[i + 1] : null);   // HLP 6, SE 8, LPF 10
  const STAGE = { C: 'Debriefed', P: 'Debrief pending', A: 'Awaiting review' };
  const dayName = (d) => niceY(d);

  function coachView(id) {
    const per = new Map(), schools = new Map();
    let n = 0, C = 0, r = 0, u = 0;
    for (let ti = 0; ti < S.data.teachers.length; ti++) {
      for (const o of S.P.obs[ti]) {
        if (o[2] !== 'H' || o[14] !== id || o[1] < S.from || o[1] > S.to) continue;
        n++; if (o[3] === 'C') C++; if (o[15] === 'r') r++; if (o[15] === 'u') u++;
        if (!per.has(ti)) per.set(ti, []);
        per.get(ti).push(o);
      }
    }
    const rows = [...per.entries()].map(([ti, list]) => {
      const T = S.data.teachers[ti];
      const all = S.P.obs[ti].filter((o) => o[2] === 'H').sort((a, b) => a[1] - b[1]);
      const last = list[list.length - 1], first = all[0], latest = all[all.length - 1];
      const f = Calc.blankFico(); list.forEach((o) => addFico(f, o));
      if (!schools.has(T.s)) schools.set(T.s, { key: T.s, name: S.data.schools[T.s].name, sector: S.data.schools[T.s].sector, teachers: 0, n: 0, fico: Calc.blankFico() });
      const sc = schools.get(T.s); sc.teachers++; sc.n += list.length; list.forEach((o) => addFico(sc.fico, o));
      return { key: ti, name: T.name, school: S.data.schools[T.s].name, n: list.length, all: all.length, last: last[1], fico: f,
        change: all.length > 1 ? (secPct(latest, 6) !== null && secPct(first, 6) !== null ? secPct(latest, 6) - secPct(first, 6) : null) : null };
    });
    const sp = (o, k) => (o.fico[k][2] ? fpct(o.fico[k]) : null);
    const secCols = DC_SECS.map(([k, l]) => ({ k, label: l, num: true, val: (x) => sp(x, k), fmt: (x) => sc(sp(x, k)) }));
    const info = coachInfo(id);
    const tcols = [
      { k: 'name', label: 'Teacher', val: (x) => x.name, fmt: (x) => esc(x.name) },
      { k: 'school', label: 'School', val: (x) => x.school, fmt: (x) => esc(x.school) },
      { k: 'n', label: 'Observed by this coach', num: true, val: (x) => x.n, fmt: (x) => N(x.n) },
      { k: 'all', label: 'All HITL observations', num: true, title: 'By any coach since 1 Aug', val: (x) => x.all, fmt: (x) => N(x.all) },
      { k: 'last', label: 'Last observed', num: true, val: (x) => x.last, fmt: (x) => dayName(x.last) },
      { k: 'change', label: 'Teaching practices change', num: true, title: 'Latest minus first HITL score on teaching practices, for teachers observed more than once', val: (x) => x.change,
        fmt: (x) => (x.change === null ? '<span class="dim">—</span>' : `<span class="${x.change >= 0 ? 'up' : 'down'}">${x.change >= 0 ? '▲' : '▼'} ${Math.abs(x.change).toFixed(1)} pts</span>`) },
      ...secCols,
    ];
    const scols = [
      { k: 'name', label: 'School', val: (x) => x.name, fmt: (x) => esc(x.name) },
      { k: 'sector', label: 'Sector', val: (x) => x.sector, fmt: (x) => esc(x.sector) },
      { k: 'teachers', label: 'Teachers observed', num: true, val: (x) => x.teachers, fmt: (x) => N(x.teachers) },
      { k: 'n', label: 'Observations', num: true, val: (x) => x.n, fmt: (x) => N(x.n) },
      ...secCols,
    ];
    return { title: coachLabel(id), sub: `${info && info.role && info.role !== 'coach' ? `${info.role} · ` : 'Coach · '}${N(n)} HITL observations of ${N(per.size)} teachers in ${N(schools.size)} schools · ${periodText()}`,
      html: `<section class="card" id="m-co"><div class="card-h"><h2>Summary</h2><button class="dl" data-dl="m-co">Download image</button></div>
        <div class="kpis">${kpi('HITL observations', N(n))}${kpi('Teachers observed', N(per.size), `${N(schools.size)} schools`)}${kpi('Debriefed', P1(ratio(C, n)), `${N(C)} of ${N(n)}`)}
        ${kpi('Changed the AI’s scores', P1(ratio(r, n)))}${kpi('Submitted unchanged', P1(ratio(u, n)))}</div>
        <p class="note">Scores are the ones this coach gave. Contains names — internal use only.</p></section>
        <section class="card" id="m-cs"><div class="card-h"><h2>Schools</h2></div>${table('m-csch', scols, [...schools.values()], { sort: { k: 'n', dir: -1 }, noLegend: true })}</section>
        <section class="card" id="m-ct"><div class="card-h"><h2>Teachers</h2></div><p class="note">Click a teacher for every HITL observation they have had, the score trend and each debrief report.</p>
        ${table('m-ctch', tcols, rows, { sort: { k: 'last', dir: -1 }, onRow: (k) => modalOpen({ kind: 'hteacher', key: +k, coach: id }), rowKey: (x) => x.key })}</section>` };
  }

  // A teacher's HITL score trend and debrief reports: shown from the coach card and on every teacher scorecard.
  function hitlBlocks(ti) {
    const all = S.P.obs[ti].filter((o) => o[2] === 'H').sort((a, b) => a[1] - b[1]);
    if (!all.length) return `<section class="card" id="m-hd"><div class="card-h"><h2>HITL debrief reports</h2></div><p class="note">No HITL observation of this teacher since 1 Aug 2026, so there is no debrief report yet.</p></section>`;
    const trend = all.length > 1 ? chart(all.map((o) => ({ label: nice(o[1]), values: [secPct(o, 6), secPct(o, 8), secPct(o, 10)] })),
      [{ name: 'Teaching practices', color: NAVY }, { name: 'Student engagement', color: GREEN }, { name: 'Lesson-plan fidelity', color: GREY }], 'line')
      : '<p class="note">One HITL observation so far, so there is no trend yet.</p>';
    return `<section class="card" id="m-ht"><div class="card-h"><h2>Score trend</h2><button class="dl" data-dl="m-ht">Download image</button></div>
        <p class="note">Each HITL observation's section scores, oldest to newest, whichever coach observed. Subject knowledge is left out because its scale changed on 8 Sep.</p>${trend}</section>
        <section class="card" id="m-hd"><div class="card-h"><h2>HITL debrief reports</h2></div>
        <p class="note">Newest first: what the coach and the AI told the teacher. Read this before observing the teacher again. Words quoted from the classroom are left out (shown as “…”) so no child's words are published. Contains teacher and coach names — internal use only.</p>
        <div id="deb-list" data-t="${ti}"><p class="note">Loading the reports…</p></div></section>`;
  }

  function hitlTeacherView(ti) {
    const T = S.data.teachers[ti], scl = S.data.schools[T.s];
    const n = S.P.obs[ti].filter((o) => o[2] === 'H').length;
    return { title: T.name, sub: `${scl.name} · ${scl.sector} · ${N(n)} HITL observation${n === 1 ? '' : 's'} since 1 Aug 2026`, html: hitlBlocks(ti) };
  }

  async function loadDebriefs(ti) {
    const box = $('#deb-list');
    if (!box) return;
    let j;
    try { const r = await fetch(`/api/debrief?t=${ti}`); j = await r.json(); } catch (e) { j = null; }
    if (!box.isConnected || box.dataset.t !== String(ti)) return;
    if (!j || !j.ready) { box.innerHTML = '<p class="note">The reports are not loaded yet: the dashboard may still be refreshing after an update. Try again shortly.</p>'; return; }
    const scoreOf = new Map();
    for (const o of S.P.obs[ti]) if (o[2] === 'H') { const k = `${o[1]}|${o[14]}`; if (!scoreOf.has(k)) scoreOf.set(k, []); scoreOf.get(k).push(o); }
    const items = j.items.slice().sort((a, b) => b.d - a.d);
    if (!items.length) { box.innerHTML = '<p class="note">No debrief report found for this teacher.</p>'; return; }
    const li = (arr) => (arr.length ? `<ul class="facts">${arr.join('')}</ul>` : '<p class="dim">—</p>');
    box.innerHTML = items.map((x) => {
      const o = (scoreOf.get(`${x.d}|${x.c}`) || []).shift();
      const chips = o ? DC_SECS.map(([k, l]) => { const v = k === 'hlp' ? secPct(o, 6) : k === 'se' ? secPct(o, 8) : k === 'lpf' ? secPct(o, 10) : (o[5] && [20, 24, 28].includes(o[5]) ? (100 * o[4]) / o[5] : null); return v === null ? '' : `<span class="dchip">${esc(l)} ${sc(v)}</span>`; }).join('') : '';
      return `<article class="deb"><header><b>${dayName(x.d)}</b> · ${esc(coachLabel(x.c))} · <span class="dim">${STAGE[x.s] || ''}</span></header>
        ${chips ? `<div class="dchips">${chips}</div>` : ''}
        ${x.su ? `<p>${esc(x.su)}</p>` : ''}
        ${x.fo ? `<div class="dfocus"><span class="lbl">Focus for next time</span><b>${esc(x.fo.t)}</b>${x.fo.r ? `<p>${esc(x.fo.r)}</p>` : ''}${x.fo.y ? `<p><b>Try this tomorrow:</b> ${esc(x.fo.y)}</p>` : ''}</div>` : ''}
        <div class="dgrid"><div><span class="lbl">Strengths</span>${li(x.st.map((s) => `<li><b>${esc(s.t)}</b>${s.i ? ` — ${esc(s.i)}` : ''}</li>`))}</div>
        <div><span class="lbl">Areas of growth</span>${li(x.gr.map((g) => `<li><b>${esc(g.a)}</b>${g.o ? ` — ${esc(g.o)}` : ''}${g.s.length ? `<ul>${g.s.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</li>`))}</div></div>
        <div><span class="lbl">Action plan</span>${li(x.rec.map((t) => `<li>${esc(t)}</li>`))}</div></article>`;
    }).join('');
  }

  // ---------- drill-down card ----------
  // A stack of views shown in the centred card: a sector's schools, a school's teachers, a teacher's scorecard.
  const MS = [];
  function openTeacher(ti) { modalOpen({ kind: 'teacher', key: ti }); }
  function modalOpen(v) {
    if (!$('#modal').open) MS.length = 0;
    MS.push(v);
    renderModal();
  }
  function modalCols(cols, level) {
    const base = cols && cols.length ? cols.slice(1) : [COL.teachers, COL.usage, COL.taught, COL.dc, COL.dcPct, COL.hitl, COL.hitlPct, COL.made, COL.exOk, COL.onProg];
    return [nameCol(level), ...base];
  }
  function miniKpis(g) {
    return `<div class="kpis">${kpi('Primary teachers', N(g.teachers), `${N(g.schools)} school${g.schools === 1 ? '' : 's'}`)}
      ${kpiP('LP reach', ratio(g.g15, g.teachers), `${N(g.g15)} used a plan`)}${kpiP('DC coverage', ratio(g.dcT, g.teachers), `${N(g.dcT)} recorded`)}
      ${kpiP('HITL coverage', ratio(g.hitlT, g.teachers), `${N(g.hitlT)} observed`)}${kpiP('Exam generator', ratio(g.exT, g.teachers), `${N(g.exT)} teachers`)}</div>`;
  }
  function renderModal() {
    const v = MS[MS.length - 1];
    if (!v) return;
    let title, sub, html;
    const trail = MS.map((x) => (x.kind === 'sector' || x.kind === 'mhsector' ? x.key : x.kind === 'school' ? S.data.schools[x.key].name : x.kind === 'mhschool' ? S.data.mh.schools[x.key][2] : x.kind === 'mhteacher' ? S.data.mh.teachers[x.key][1] : x.kind === 'coach' ? coachLabel(x.key) : S.data.teachers[x.key].name));
    if (v.kind === 'sector') {
      const R = Calc.rollup(S.P, { from: S.from, to: S.to, sector: v.key });
      const rows = [...R.schools.values()].map((g) => Object.assign(g, { name: S.data.schools[g.s].name, emis: S.data.schools[g.s].emis, key: g.s }));
      title = v.key;
      sub = `Sector · ${N(R.all.schools)} schools · ${N(R.all.teachers)} primary teachers · ${periodText()}`;
      html = `<section class="card" id="m-c1"><div class="card-h"><h2>Schools in ${esc(v.key)}</h2><button class="dl" data-dl="m-c1">Download image</button></div>${miniKpis(R.all)}
        <p class="note">Click a school to see its teachers.</p>
        ${table('m-sch', modalCols(v.cols, 'school'), rows, { level: 'school', onRow: (k) => modalOpen({ kind: 'school', key: +k, cols: v.cols }), rowKey: (r) => r.key, foot: R.all })}</section>`;
    } else if (v.kind === 'school') {
      const sc = S.data.schools[v.key];
      const R = Calc.rollup(S.P, { from: S.from, to: S.to, school: v.key });
      const rows = R.teachers.map((t) => Object.assign(Calc.asGroup(t), { t, name: t.name, key: t.i }));
      title = sc.name;
      sub = `EMIS ${sc.emis}${MS.length > 1 ? '' : ` · ${sc.sector}`} · ${N(R.all.teachers)} primary teachers · ${periodText()}`;
      html = `<div class="row m-acts"><button class="btn" type="button" data-card="school:${v.key}">Make appreciation card</button><button class="btn" type="button" data-poster="${v.key}">Make school stars poster</button></div><section class="card" id="m-c2"><div class="card-h"><h2>Teachers</h2><button class="dl" data-dl="m-c2">Download image</button></div>${miniKpis(R.all)}
        <p class="note">Click a teacher for the scorecard. Contains teacher names — internal use only.</p>
        ${table('m-tch', [nameCol('teacher'), ...teacherCols()], rows, { level: 'teacher', onRow: (k) => modalOpen({ kind: 'teacher', key: +k }), rowKey: (r) => r.key, foot: R.all })}</section>`
        + schoolCalendarCard(v.key);
    } else if (v.kind === 'mhsector' || v.kind === 'mhschool' || v.kind === 'mhteacher') {
      ({ title, sub, html } = mhModal(v));
    } else if (v.kind === 'coach') {
      ({ title, sub, html } = coachView(v.key));
    } else if (v.kind === 'hteacher') {
      ({ title, sub, html } = hitlTeacherView(v.key, v.coach));
    } else {
      ({ title, sub, html } = teacherView(v.key));
    }
    $('#m-title').textContent = title;
    $('#m-sub').textContent = MS.length > 1 ? `${trail.slice(0, -1).join(' › ')} ›  ${sub}` : sub;
    $('#m-back').hidden = MS.length < 2;
    $('#m-body').innerHTML = html;
    const m = $('#modal');
    if (!m.open) m.showModal();
    $('#m-body').scrollTop = 0;
    drawCharts(m);
    if (v.kind === 'hteacher' || v.kind === 'teacher') loadDebriefs(v.key);
  }


  // ---------- render ----------
  function render() {
    if (!S.data) return;
    if (S.tab !== 'cards') S.cardsOpen = false;
    else if (!S.cardsOpen) {
      S.cardsOpen = true;
      if (S.preset === 'today' || S.preset === 'yesterday') { const p = presets().find((x) => x[0] === '30'); S.preset = '30'; S.from = Math.max(p[2], 0); S.to = p[3]; }
    }
    // Does coaching work? needs visits whose 'after' weeks have passed: opening it on a period that ends inside the
    // last 3 weeks and starts after them (Today ... This month) switches to Since 1 Aug.
    if (S.tab !== 'impact') S.impactOpen = false;
    else if (!S.impactOpen) {
      S.impactOpen = true;
      if (S.from > S.data.today - 21) { const p = presets().find((x) => x[0] === 'all'); S.preset = 'all'; S.from = Math.max(p[2], 0); S.to = p[3]; }
    }
    writeHash();
    $('#cbar').innerHTML = champBar();
    // after × on the bar, a button in the top-right corner of every tab brings it back
    const cbOff = S.P && cbHiddenDay() === String(champData().day) && champData().cats.some((x) => x.winner);
    document.querySelectorAll('.cbar-back').forEach((b) => { b.hidden = !cbOff; });
    $('#nav').innerHTML = NAV.map(([t, items]) => `<div class="nav-g">${t ? `<span class="nav-t">${t}</span>` : ''}${items.map(([k, l]) => `<button type="button" data-tab="${k}" ${S.tab === k ? 'aria-current="page"' : ''}>${l}</button>`).join('')}</div>`).join('');
    $('#h1').textContent = TABS.find((t) => t[0] === S.tab)[1];
    $('#crumbs').innerHTML = crumbs();
    $('#presetSel').innerHTML = presetOptions();
    $('#custom').hidden = S.preset !== 'custom';
    $('#from').value = iso(S.from); $('#to').value = iso(S.to);
    $('#from').min = $('#to').min = iso(0); $('#from').max = $('#to').max = iso(S.data.today);
    const sectors = [...new Set(S.data.schools.map((s) => s.sector))].sort();
    $('#sector').innerHTML = `<option value="">All sectors</option>${sectors.map((s) => `<option ${S.sector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}`;
    const schools = S.data.schools.map((s, i) => [i, s]).filter(([, s]) => !S.sector || s.sector === S.sector).sort((a, b) => a[1].name.localeCompare(b[1].name));
    $('#school').innerHTML = `<option value="">All schools${S.sector ? ` in ${esc(S.sector)}` : ''} (${schools.length})</option>${schools.map(([i, s]) => `<option value="${i}" ${S.school === String(i) ? 'selected' : ''}>${esc(s.name)} (${esc(s.emis)})</option>`).join('')}`;
    $('#period').innerHTML = `<b>${periodText()}</b>`;
    $('#granTop').innerHTML = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([k, l]) => `<button type="button" data-gran="${k}" aria-pressed="${S.gran === k}">${l}</button>`).join('');
    $('#present').textContent = document.body.classList.contains('present') ? 'Exit presentation' : 'Present';
    const R = Calc.rollup(S.P, sel());
    const len = S.to - S.from + 1, pf = S.from - len;
    S.prevR = pf >= 0 ? Calc.rollup(S.P, { ...sel(), from: pf, to: S.from - 1 }) : null;
    S.prevT = new Map(S.prevR ? S.prevR.teachers.map((t) => [t.i, t]) : []);
    S.prevLabel = S.prevR ? (len === 1 ? `the day before (${nice(pf)})` : `the previous ${len} days (${nice(pf)} – ${nice(S.from - 1)})`) : '';
    S.curAll = R.all;
    const missing = Object.entries(S.P.parts).filter(([, ok]) => !ok).map(([k]) => k);
    const NAMES = { exam_detail: 'exam analytics', lp: 'lesson plans', obs: 'observations', exams: 'exam generator', quiz_scores: 'quiz scores', quiz: 'quizzes', quiz_sectors: 'children per sector', training: 'training', mh_training: 'middle & high training', headcount: 'ICT teacher count', data_quality: 'data quality checks' };
    const what = missing.map((k) => NAMES[k] || k).join(', ');
    const warn = !missing.length ? '' : S.refreshing
      ? `<p class="note">Updating now: ${what} will appear in a few minutes. This page will refresh itself.</p>`
      : `<p class="note warn">Some data could not be loaded in the last refresh (${what}); those figures show as blank or zero.</p>`;
    const views = { overview: viewOverview, lp: viewLp, dc: (R) => viewDc(R) + dcAnalytics(), hitl: (R) => viewHitl(R) + hitlAnalytics() + v6Section() + visitSection(), hitlmh: viewHitlMh, observe2: viewObserve2, egra: viewEgra, spotlight: viewSpotlight, calendar: viewCalendar, glossary: viewGlossary, cards: viewCards, mhtraining: viewMh, dq: viewDq, impact: viewImpact, targets: viewTargets, league: viewLeague, usage: viewUsage, coachcheck: viewCoachCheck, kudos: () => (window.Kudos ? window.Kudos.view() : card('c-kd', 'Thank-you wall', '', '<p class="note">The wall could not load. Please reload the page.</p>')), report: viewReport, fico: viewFico, quiz: viewQuiz, exams: viewExams, training: viewTraining, schools: viewSchools, teachers: viewTeachers, trends: viewTrends };
    const fid = document.activeElement && ['search', 'gsearch'].includes(document.activeElement.id) ? document.activeElement.id : null;
    const focus = fid ? document.activeElement.selectionStart : null;
    charts.length = 0;
    if (S.tab !== 'league') { S.lgOpen = false; lgStop(); }
    $('#main').innerHTML = `<div class="grid">${warn}${views[S.tab](R)}</div>`;
    drawCharts($('#main'));
    if (S.tab === 'league') lgAfter();
    track();
    if (focus !== null && $(`#${fid}`)) { $(`#${fid}`).focus(); $(`#${fid}`).setSelectionRange(focus, focus); }
  }

  // ---------- dashboard usage (owner request 2026-11-11) ----------
  // The page records each open and each tab change against a random id kept in this browser (server keeps a hash only;
  // no IP, no name). The Usage tab (admin password = ADMIN_TOKEN, shared with /admin/feedback) shows the counts.
  let uOpened = false;
  function uId() {
    try {
      let v = localStorage.getItem('usage.id');
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(v || '')) { const a = new Uint8Array(16); crypto.getRandomValues(a); v = [...a].map((x) => x.toString(16).padStart(2, '0')).join(''); localStorage.setItem('usage.id', v); }
      return v;
    } catch (e) { return ''; }
  }
  function track() {
    if (S.uTab === S.tab) return;
    S.uTab = S.tab;
    const v = uId(); if (!v) return;
    const d = window.matchMedia && matchMedia('(max-width: 48rem), (pointer: coarse)').matches ? 'm' : 'd';
    const post = (b) => { try { fetch('/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b), keepalive: true }).catch(() => {}); } catch (e) { /* offline */ } };
    if (!uOpened) { uOpened = true; post({ v, open: 1, d }); }
    post({ v, tab: S.tab, d });
  }
  const usTok = () => { try { return sessionStorage.getItem('fbToken') || ''; } catch (e) { return ''; } };
  async function loadUsage() {
    S.usLoading = true;
    try {
      const r = await fetch(`/api/admin/usage?days=${S.usDays || 60}`, { headers: { 'x-admin-token': usTok() }, cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { try { sessionStorage.removeItem('fbToken'); } catch (e) { /* ignore */ } S.usErr = 'That admin password is not right.'; S.usage = null; }
      else if (!r.ok) { S.usErr = j.error || 'Could not load the usage figures.'; S.usage = null; }
      else { S.usErr = ''; S.usage = j; S.usAt = Date.now(); }
    } catch (e) { S.usErr = 'Could not load the usage figures.'; }
    S.usLoading = false;
    if (S.tab === 'usage') render();
  }
  const usDay = (d) => { const [y, m, x] = d.split('-'); return `${+x} ${MONTHS[+m - 1]}${y !== String(new Date().getFullYear()) ? ` ${y}` : ''}`; };
  function viewUsage() {
    const note = 'How many people open this dashboard, and which tabs they use. A person here is one browser on one device: someone on a phone and a laptop counts twice, and clearing the browser counts as new. Only a random id is kept — no name, no IP address. Visits by bots and link previews are left out.';
    if (!usTok()) {
      return card('c-us', 'Dashboard usage', note, `<form id="us-login" class="us-login"><input class="inp" id="us-pw" type="password" autocomplete="current-password" placeholder="Admin password" aria-label="Admin password" required><button class="btn dark" type="submit">Open</button></form>
        <p class="note">The same password as the feedback review page.</p>${S.usErr ? `<p class="note warn">${esc(S.usErr)}</p>` : ''}`);
    }
    const days = S.usDays || 60;
    if (!S.usage || S.usage.days !== days || Date.now() - (S.usAt || 0) > 60000) {
      if (!S.usLoading) loadUsage();
      if (!S.usage) return card('c-us', 'Dashboard usage', note, `<p class="note">${S.usErr ? esc(S.usErr) : 'Loading…'}</p>`);
    }
    const U = S.usage;
    const since = U.tracking_since;
    const tracked = U.daily.filter((x) => since && x.day >= since);
    const td = U.daily[U.daily.length - 1], yd = U.daily[U.daily.length - 2];
    const last7 = tracked.slice(-7);
    const avg7 = last7.length ? last7.reduce((s, x) => s + x.visitors, 0) / last7.length : null;
    const thisMon = U.weekly.find((w) => w.mon <= U.today);
    const prevW = U.weekly[1];
    const seg = `<div class="seg" role="group" aria-label="Period">${[[30, '30 days'], [60, '60 days'], [120, '120 days']].map(([k, l]) => `<button type="button" data-usdays="${k}" aria-pressed="${days === k}">${l}</button>`).join('')}</div>`;
    const kpis = `<div class="kpis">${kpi('Today', N(td.visitors), `${N(td.opens)} opens · ${N(td.new)} new`)}${kpi('Yesterday', yd && since && yd.day >= since ? N(yd.visitors) : '—', yd && since && yd.day >= since ? `${N(yd.opens)} opens` : 'not tracked yet')}${kpi('Daily average', avg7 === null ? '—' : avg7.toFixed(1), `people a day, last ${last7.length} day${last7.length === 1 ? '' : 's'}`)}${kpi('This week', thisMon ? N(thisMon.visitors) : '0', 'different people, Mon–Sun')}${kpi('Last week', prevW ? N(prevW.visitors) : '—', prevW ? `${N(prevW.opens)} opens` : 'not tracked yet')}${kpi(`In ${days} days`, N(U.visitors), `${N(U.returning)} came back on 2+ days`)}</div>`;
    // daily bars (people), with opens in the tooltip; days before tracking began are greyed
    const W = 760, H = 200, pad = 26, n = U.daily.length, bw = (W - pad * 2) / n;
    const mx = Math.max(4, ...U.daily.map((x) => x.visitors));
    const y = (v) => H - 24 - (v / mx) * (H - 44);
    const bars = U.daily.map((x, i) => {
      const X = pad + i * bw, pre = !since || x.day < since;
      const lab = (i === n - 1 || (n - 1 - i) % 7 === 0) ? `<text x="${(X + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="us-ax">${esc(usDay(x.day))}</text>` : '';
      if (pre) return `<rect x="${X.toFixed(1)}" y="${H - 26}" width="${Math.max(1, bw - 2).toFixed(1)}" height="2" class="us-pre"><title>${esc(usDay(x.day))}: not tracked yet</title></rect>${lab}`;
      return `<rect x="${X.toFixed(1)}" y="${y(x.visitors).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${Math.max(0, H - 24 - y(x.visitors)).toFixed(1)}" rx="2" class="us-bar"><title>${esc(usDay(x.day))}: ${x.visitors} ${x.visitors === 1 ? 'person' : 'people'}, ${x.opens} opens, ${x.new} new</title></rect>${x.visitors && n <= 60 ? `<text x="${(X + bw / 2).toFixed(1)}" y="${(y(x.visitors) - 4).toFixed(1)}" text-anchor="middle" class="us-v">${x.visitors}</text>` : ''}${lab}`;
    }).join('');
    const chart = `<div class="us-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="People per day"><line x1="${pad}" x2="${W - pad}" y1="${H - 24}" y2="${H - 24}" class="us-base"/>${bars}</svg></div>`;
    const head = card('c-us', 'Dashboard usage', `${note}${since ? ` Counting since <b>${esc(usDay(since))}</b>.` : ' Counting starts with the next visit.'}`, `${kpis}<h3 class="us-h">People per day</h3>${chart}`, `<div class="row">${seg}</div>`);
    const tabName = (k) => (TABS.find((t) => t[0] === k) || [k, k])[1];
    const tabs = card('c-us-t', 'Most used tabs', `Different people who opened each tab in the last ${days} days, and how many times it was opened.`,
      U.tabs.length ? table('ust', [
        { k: 'tab', label: 'Tab', val: (r) => tabName(r.tab) },
        { k: 'visitors', label: 'People', num: true, val: (r) => r.visitors, fmt: (r) => `${N(r.visitors)} <span class="dim">${U.visitors ? `(${Math.round((r.visitors / U.visitors) * 100)}%)` : ''}</span>` },
        { k: 'views', label: 'Times opened', num: true, val: (r) => r.views, fmt: (r) => N(r.views) },
      ], U.tabs, { noLegend: true, sort: { k: 'visitors', dir: -1 } }) : '<p class="note">No tab views yet.</p>');
    const weeks = card('c-us-w', 'By week', 'Different people each Monday–Sunday week (a person who came on three days counts once).',
      U.weekly.length ? table('usw', [
        { k: 'mon', label: 'Week', val: (r) => r.mon, fmt: (r) => `${esc(usDay(r.mon))} – ${esc(usDay(new Date(Date.parse(`${r.mon}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10)))}${r.mon === (thisMon && thisMon.mon) ? ' <span class="dim">(this week)</span>' : ''}` },
        { k: 'visitors', label: 'People', num: true, val: (r) => r.visitors, fmt: (r) => N(r.visitors) },
        { k: 'opens', label: 'Opens', num: true, val: (r) => r.opens, fmt: (r) => N(r.opens) },
        { k: 'days', label: 'Days with visits', num: true, val: (r) => r.days, fmt: (r) => N(r.days) },
      ], U.weekly, { noLegend: true, sort: { k: 'mon', dir: -1 } }) : '<p class="note">No visits yet.</p>');
    const D = U.devices, dt = D.phone + D.computer + D.both;
    const dev = card('c-us-d', 'Phone or computer', 'Judged from the screen: phones and tablets vs computers.',
      `<div class="kpis">${kpi('Phone only', N(D.phone), dt ? `${Math.round((D.phone / dt) * 100)}%` : '')}${kpi('Computer only', N(D.computer), dt ? `${Math.round((D.computer / dt) * 100)}%` : '')}${kpi('Both', N(D.both), 'the same browser id on both is rare')}</div>
      <p class="note"><button type="button" class="dl" data-usout="1">Sign out of the usage page</button></p>`);
    return head + weeks + tabs + dev;
  }

  // ---------- coach caseload (owner request 2026-11-12) ----------
  // Each coach's current schools and teachers, so the owner can see who has room for more schools. Straight from the
  // app's assignments (leader_schools, read by the data-quality refresh into S.data.dq.schools: emis, sector, name,
  // all-level teachers, "Coach A, Coach B"), so a school a coach adds or removes in the HITL flow shows at the next
  // refresh. Primary teachers from S.data.teachers, middle/high from S.data.mh. Password (COACH_CHECK_PASSWORD on
  // Railway) for the owner and the coaches; kept in this browser.
  const ccPass = () => { try { return localStorage.getItem('ccPass') || ''; } catch (e) { return ''; } };
  function ccIndex() {
    const D = S.data;
    if (S.ccIdx && S.ccIdx.d === D) return S.ccIdx;
    const prim = new Map(), mh = new Map();
    for (const t of D.teachers || []) { const e = D.schools[t.s].emis; prim.set(e, (prim.get(e) || 0) + 1); }
    if (D.mh) for (const t of D.mh.teachers || []) { const e = D.mh.schools[t[0]][0]; mh.set(e, (mh.get(e) || 0) + 1); }
    const list = ((D.dq && D.dq.schools) || []).map((r) => ({ emis: String(r[0]), sector: r[1], name: r[2], total: r[3] || 0,
      coaches: String(r[4] || '').split(', ').map((x) => x.trim()).filter(Boolean), prim: prim.get(String(r[0])) || 0, mh: mh.get(String(r[0])) || 0 }));
    const coaches = new Map();
    for (const s of list) for (const c of s.coaches) { if (!coaches.has(c)) coaches.set(c, []); coaches.get(c).push(s); }
    S.ccIdx = { d: D, list, coaches };
    return S.ccIdx;
  }
  async function ccCheck() {
    S.ccLoading = true;
    try {
      const r = await fetch('/api/coachcheck', { headers: { 'x-check-pass': ccPass() }, cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { S.ccOk = true; S.ccErr = ''; }
      else { try { localStorage.removeItem('ccPass'); } catch (e) { /* ignore */ } S.ccOk = false; S.ccErr = r.status === 401 ? 'That password is not right.' : j.error || 'Could not open the page.'; }
    } catch (e) { S.ccErr = 'Could not open the page.'; }
    S.ccLoading = false;
    if (S.tab === 'coachcheck') render();
  }
  const ccSchoolTable = (id, rows, showCoaches, empty = '<span class="cc-red">no coach</span>') => table(id, [
    { k: 'name', label: 'School', val: (r) => r.name, fmt: (r) => `${esc(r.name)} <span class="dim">EMIS ${esc(r.emis)}</span>` },
    { k: 'sector', label: 'Sector', val: (r) => r.sector },
    { k: 'total', label: 'Total teachers', num: true, val: (r) => r.total, fmt: (r) => N(r.total) },
    { k: 'prim', label: 'Primary teachers', num: true, val: (r) => r.prim, fmt: (r) => N(r.prim) },
    { k: 'mh', label: 'Middle & high teachers', num: true, val: (r) => r.mh, fmt: (r) => N(r.mh) },
    ...(showCoaches ? [{ k: 'co', label: 'Other coaches', val: (r) => r.coaches.join(', '), fmt: (r) => (r.coaches.length ? esc(r.coaches.join(', ')) : empty) }] : []),
  ], rows, { noLegend: true, sort: { k: 'total', dir: -1 } });
  function viewCoachCheck() {
    const note = 'Each coach’s schools and teachers right now, from the school lists in the app: when a coach adds or removes a school in the HITL flow, it shows here after the next refresh (07:13 and 14:13). Teachers = teacher accounts at the school; primary and middle & high overlap (a teacher of both is in both), so they can add to more than the total. A school with two coaches counts for both.';
    if (!ccPass()) {
      return card('c-cc', 'Coach caseload', note, `<form id="cc-login" class="us-login"><input class="inp" id="cc-pw" type="password" inputmode="numeric" autocomplete="off" placeholder="Password" aria-label="Password" required><button class="btn dark" type="submit">Open</button></form>${S.ccErr ? `<p class="note warn">${esc(S.ccErr)}</p>` : ''}`);
    }
    if (!S.ccOk) { if (!S.ccLoading) ccCheck(); return card('c-cc', 'Coach caseload', note, '<p class="note">Opening…</p>'); }
    if (!S.data.dq) return card('c-cc', 'Coach caseload', note, '<p class="note warn">The school lists could not be loaded in the last refresh. They will appear after the next one.</p>');
    const I = ccIndex();
    const inSec = (s) => !S.sector || s.sector === S.sector;
    const rows = [...I.coaches.entries()].filter(([, sch]) => sch.some(inSec)).map(([c, sch]) => ({
      c, sch, sec: [...new Set(sch.map((s) => s.sector))].sort().join(', '), n: sch.length,
      total: sch.reduce((x, s) => x + s.total, 0), prim: sch.reduce((x, s) => x + s.prim, 0), mh: sch.reduce((x, s) => x + s.mh, 0),
      pschools: sch.filter((s) => s.prim > 0).length, mhschools: sch.filter((s) => s.mh > 0).length, shared: sch.filter((s) => s.coaches.length > 1).length,
    }));
    const tot = (k) => rows.reduce((x, r) => x + r[k], 0);
    const nos = I.list.filter((s) => !s.coaches.length && inSec(s));
    const avg = rows.length ? tot('total') / rows.length : 0;
    const kpis = `<div class="kpis">${kpi('Coaches', N(rows.length), S.sector ? `with a school in ${esc(S.sector)}` : 'with at least one school')}${kpi('Schools per coach', rows.length ? (tot('n') / rows.length).toFixed(1) : '—', 'on average')}${kpi('Teachers per coach', rows.length ? Math.round(avg).toLocaleString() : '—', 'on average, all levels')}${kpi('Schools with no coach', N(nos.length), nos.length ? 'listed below' : 'every school has one')}</div>`;
    const head = card('c-cc', `Coach caseload · ${scopeName()}`, note, `${kpis}<p class="note"><button type="button" class="dl" data-ccout="1">Sign out of this page</button></p>`);
    const bar = (r) => { const w = avg ? Math.min(100, (r.total / (avg * 2)) * 100) : 0; return `<span class="cl-bar"><i class="${r.total > avg * 1.3 ? 'hi' : r.total < avg * 0.7 ? 'lo' : ''}" style="width:${w.toFixed(0)}%"></i></span>`; };
    const list = card('c-cc-all', 'Coaches', 'Sorted by teachers, most first. Bar = teachers against twice the average: red = well above average, grey = well below (room for more). Click a coach for their schools.',
      table('ccall', [
        { k: 'c', label: 'Coach', val: (r) => r.c, fmt: (r) => `<b>${esc(r.c)}</b>` },
        { k: 'sec', label: 'Sector', val: (r) => r.sec },
        { k: 'n', label: 'Schools', num: true, val: (r) => r.n, fmt: (r) => N(r.n) },
        { k: 'pschools', label: 'With primary', num: true, val: (r) => r.pschools, fmt: (r) => N(r.pschools), title: 'Schools that have primary teachers' },
        { k: 'mhschools', label: 'With middle & high', num: true, val: (r) => r.mhschools, fmt: (r) => N(r.mhschools), title: 'Schools that have middle or high teachers' },
        { k: 'total', label: 'Total teachers', num: true, val: (r) => r.total, fmt: (r) => `${N(r.total)} ${bar(r)}` },
        { k: 'prim', label: 'Primary teachers', num: true, val: (r) => r.prim, fmt: (r) => N(r.prim) },
        { k: 'mh', label: 'Middle & high teachers', num: true, val: (r) => r.mh, fmt: (r) => N(r.mh) },
        { k: 'shared', label: 'Shared schools', num: true, val: (r) => r.shared, fmt: (r) => (r.shared ? N(r.shared) : '0'), title: 'Schools that another coach also has' },
      ], rows, { noLegend: true, sort: { k: 'total', dir: -1 }, onRow: (k) => { S.ccCoach = S.ccCoach === k ? '' : k; render(); setTimeout(() => { const el = document.getElementById('c-cc-me'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50); }, rowKey: (r) => r.c }));
    const sel = S.ccCoach && I.coaches.get(S.ccCoach);
    const mine = !sel ? '' : card('c-cc-me', `${S.ccCoach} · ${N(sel.length)} school${sel.length === 1 ? '' : 's'}`, 'Other coaches on the same school are shown beside it (— = only this coach).',
      ccSchoolTable('ccme', sel.map((s) => ({ ...s, coaches: s.coaches.filter((c) => c !== S.ccCoach) })), true, '<span class="dim">—</span>'));
    const none = card('c-cc-none', `Schools with no coach · ${N(nos.length)}`, 'Programme schools no coach has in the app yet — the first ones to assign.',
      nos.length ? ccSchoolTable('ccnone', nos, false) : '<p class="note">None: every school has a coach.</p>');
    return head + list + mine + none;
  }

  // Save a section as a PNG. Scrolling tables and grids are opened up first, and the section widened to its full content,
  // so nothing to the right or below a scroll area is cut off; everything is put back afterwards.
  async function download(id) {
    const el = document.getElementById(id);
    if (!el || !window.htmlToImage) return;
    const undo = [], detached = [], added = [];
    const set = (n, prop, val) => { undo.push([n, prop, n.style[prop]]); n.style[prop] = val; };
    const btns = [...document.querySelectorAll(`[data-dl="${id}"]`)].map((x) => [x, x.textContent]);
    btns.forEach(([x]) => { x.textContent = 'Preparing image…'; x.disabled = true; });
    await new Promise((r) => setTimeout(r, 30));
    el.classList.add('snapping');
    try {
      // 1. Long tables: take rows past 60 out of the page for the capture (the CSV has them all).
      for (const tb of el.querySelectorAll('table.t tbody')) {
        const rows = [...tb.rows];
        if (rows.length <= 60) continue;
        for (const r of rows.slice(60)) { detached.push([tb, r]); r.remove(); }
        const tr = document.createElement('tr');
        tr.innerHTML = `<td colspan="${rows[0].cells.length}" class="empty">… and ${N(rows.length - 60)} more rows — use Download CSV for the full table.</td>`;
        tb.appendChild(tr); added.push(tr);
      }
      // 2. Read every scroll area first, then open them all up in one go (no layout thrashing).
      const open = [], sticky = [];
      for (const n of el.querySelectorAll('.scroll, .xscroll, .m-body, [style*="overflow"], th')) {
        const cs = getComputedStyle(n);
        if (cs.position === 'sticky') sticky.push(n);
        if (/(auto|scroll|hidden)/.test(`${cs.overflowX} ${cs.overflowY}`) && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) open.push(n);
      }
      const inner = [...el.querySelectorAll('table, .qg, .cal, .hh, .kpis, svg')].reduce((w, x) => Math.max(w, x.scrollWidth), 0);
      for (const n of open) { set(n, 'overflow', 'visible'); set(n, 'maxHeight', 'none'); set(n, 'height', 'auto'); }
      for (const n of sticky) set(n, 'position', 'static');
      const want = Math.max(el.scrollWidth, inner + 48);
      if (want > el.clientWidth + 1) { set(el, 'width', `${want}px`); set(el, 'maxWidth', 'none'); }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // 3. Browsers cap a canvas at ~16,000 px a side and ~250 M pixels: lower the sharpness for very large sections.
      const W = el.scrollWidth, H = el.scrollHeight;
      const ratio = Math.max(0.5, Math.min(2, 16000 / W, 16000 / H, Math.sqrt(240e6 / (W * H))));
      const url = await htmlToImage.toPng(el, { backgroundColor: getComputedStyle(document.body).backgroundColor, pixelRatio: ratio, width: W, height: H });
      const a = document.createElement('a');
      const title = (el.querySelector('h2') || {}).textContent || 'section';
      a.download = `${title.replace(/[^A-Za-z0-9 –-]+/g, ' ').replace(/\s+/g, '-').slice(0, 80)}.png`;
      a.href = url; a.click();
    } finally {
      for (const [n, prop, val] of undo.reverse()) n.style[prop] = val;
      added.forEach((tr) => tr.remove());
      for (const [tb, r] of detached) tb.appendChild(r);
      el.classList.remove('snapping');
      btns.forEach(([x, t]) => { x.textContent = t; x.disabled = false; });
    }
  }

  // ---------- events ----------
  // ---------- feedback ----------
  // Anyone can send feedback; it goes to the server's feedback store, which only the admin review page reads.
  (function feedback() {
    const dlg = $('#fb'), form = $('#fb-form'), out = $('#fb-msg-out'), send = $('#fb-send');
    if (!dlg) return;
    const tabName = () => ((TABS.find((t) => t[0] === S.tab) || [S.tab, S.tab])[1]);
    const context = () => (S.data ? `${tabName()} · ${scopeName()} · ${periodText()}` : '');
    const close = () => { if (dlg.open) dlg.close(); };
    $('#fb-open').addEventListener('click', () => {
      out.textContent = ''; out.className = 'note'; send.disabled = false;
      $('#fb-ctx').textContent = context() ? `Sent with what you're looking at: ${context()}.` : '';
      dlg.showModal(); $('#fb-msg').focus();
    });
    $('#fb-x').addEventListener('click', close);
    $('#fb-cancel').addEventListener('click', close);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const body = { type: f.get('type'), message: f.get('message'), name: f.get('name'), contact: f.get('contact'), website: f.get('website'), tab: tabName(), context: context() };
      send.disabled = true; out.className = 'note'; out.textContent = 'Sending…';
      try {
        const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not send, please try again.');
        out.textContent = 'Thank you — your feedback is in. Hasnat reviews it and decides what to work on next.';
        form.reset(); setTimeout(close, 2200);
      } catch (err) {
        out.className = 'note warn'; out.textContent = err.message; send.disabled = false;
      }
    });
  })();

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, tr.click');
    if (!b) return;
    if (b.dataset.preset) { if (b.dataset.preset === 'custom') { S.preset = 'custom'; render(); } else setPreset(b.dataset.preset); }
    else if (b.dataset.tab) { S.tab = b.dataset.tab; S.search = ''; render(); window.scrollTo(0, 0); }
    else if (b.dataset.gran) { S.gran = b.dataset.gran; render(); }
    else if (b.dataset.presetAll) { const p = presets().find((x) => x[0] === 'all'); S.preset = 'all'; S.from = Math.max(p[2], 0); S.to = p[3]; render(); }
    else if (b.dataset.lgw) { const L = lgData(); if (b.dataset.lgw === 'play') lgPlay(); else { lgStop(); lgPaint(Math.max(0, Math.min(L.weeks.length - 1, S.lgWeek + (b.dataset.lgw === 'next' ? 1 : -1)))); } }
    else if (b.dataset.lgv) { lgStop(); S.lgView = b.dataset.lgv; S.lgOpen = false; render(); }
    else if (b.dataset.lgsec) { S.lgSel = S.lgSel === b.dataset.lgsec ? '' : b.dataset.lgsec; document.querySelectorAll('.lg-row[data-lgsec]').forEach((x) => x.classList.toggle('sel', x.dataset.lgsec === S.lgSel)); const L = lgData(); const d = document.getElementById('lg-detail'); if (d) d.innerHTML = lgDetail(L, S.lgWeek); const bc = document.getElementById('c-lg-b'); if (bc) bc.outerHTML = lgBump(L, S.lgWeek); }
    else if (b.dataset.lgopen) { lgStop(); S.sector = b.dataset.lgopen; S.school = ''; S.tab = 'overview'; render(); window.scrollTo(0, 0); }
    else if (b.dataset.ccout) { try { localStorage.removeItem('ccPass'); } catch (e) { /* ignore */ } S.ccOk = false; S.ccErr = ''; render(); }
    else if (b.dataset.mhsch !== undefined) { S.mhSch = b.dataset.mhsch; if (S.mhSch !== '') { S.mhQ = ''; S.school = ''; S.sector = ''; } render(); }
    else if (b.dataset.usdays) { S.usDays = +b.dataset.usdays; render(); }
    else if (b.dataset.usout) { try { sessionStorage.removeItem('fbToken'); } catch (e) { /* ignore */ } S.usage = null; S.usErr = ''; render(); }
    else if (b.dataset.tgadd) targetForm();
    else if (b.dataset.tgdel) targetRemove(+b.dataset.tgdel);
    else if (b.dataset.imw) { S.imW = +b.dataset.imw; render(); }
    else if (b.dataset.imsec) { S.imSec = b.dataset.imsec; render(); }
    else if (b.dataset.vovf) { S.vovForm = b.dataset.vovf; render(); }
    else if (b.dataset.dl) download(b.dataset.dl);
    else if (b.dataset.csv) downloadCsv(b.dataset.csv);
    else if (b.dataset.mview) { S.mview = b.dataset.mview; render(); }
    else if (b.dataset.qview) { S.qview = b.dataset.qview; render(); }
    else if (b.dataset.fkind) { S.fkind = b.dataset.fkind; render(); }
    else if (b.dataset.slens) { S.slens = b.dataset.slens; render(); }
    else if (b.dataset.print !== undefined) { window.print(); }
    else if (b.dataset.calm) { S.calMonth = b.dataset.calm; S.calSel = null; render(); }
    else if (b.dataset.calday) {
      S.calSel = b.dataset.calday;
      document.querySelectorAll('.cal-d[data-calday]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const pnl = $('#cal-day'); if (pnl) pnl.innerHTML = calDayPanel(S.events.filter(evInScope), S.calSel);
    }
    else if (b.dataset.caladd !== undefined) { calendarForm(); }
    else if (b.dataset.caldel) { calendarRemove(+b.dataset.caldel); }
    else if (b.dataset.dview) { S.dview = b.dataset.dview; render(); }
    else if (b.dataset.dqgo) {
      if (b.dataset.dqf) S.dqFlags = [b.dataset.dqf];
      render();
      const el = document.getElementById(b.dataset.dqgo);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    else if (b.dataset.mselall) { S[b.dataset.mselall] = []; S.mselOpen = null; render(); }

    else if (b.dataset.card) { const [k, v] = b.dataset.card.split(':'); openCard(k, +v); }
    else if (b.dataset.cmkind) { cardState().kind = b.dataset.cmkind; render(); }
    else if (b.dataset.cmmode) { cardState().mode = b.dataset.cmmode; render(); }
    else if (b.dataset.psrc) { cardState().pSrc = b.dataset.psrc; render(); }
    else if (b.dataset.part) { cardState().pArt = b.dataset.part; render(); }
    else if (b.dataset.poster) openPoster(+b.dataset.poster);
    else if (b.dataset.champ) openChamp(b.dataset.champ);
    else if (b.dataset.cbx !== undefined) { try { localStorage.setItem('cbHidden', b.dataset.cbx); } catch (err) { /* storage blocked */ } render(); }
    else if (b.dataset.cbshow !== undefined) { try { localStorage.removeItem('cbHidden'); } catch (err) { /* storage blocked */ } render(); }
    else if (b.dataset.psave !== undefined || b.dataset.pshare !== undefined) {
      const lbl = b.textContent; b.disabled = true; b.textContent = 'Preparing…';
      posterSave(b.dataset.pshare !== undefined).catch((err) => { console.error(err); alert('Could not make the picture. Please try again.'); }).finally(() => { b.disabled = false; b.textContent = lbl; });
    }
    else if (b.dataset.cmdesign) { cardState().design = b.dataset.cmdesign; render(); }
    else if (b.dataset.cmsave !== undefined || b.dataset.cmshare !== undefined) {
      const lbl = b.textContent; b.disabled = true; b.textContent = 'Preparing…';
      cardSave(b.dataset.cmshare !== undefined).catch((err) => { console.error(err); alert('Could not make the picture. Please try again.'); }).finally(() => { b.disabled = false; b.textContent = lbl; });
    }
    else if (b.dataset.focus) {
      const f = b.dataset.focus, i = f.indexOf(':'), kind = i < 0 ? f : f.slice(0, i), val = i < 0 ? '' : f.slice(i + 1);
      if (kind === 'clear') { S.sector = ''; S.school = ''; }
      else if (kind === 'sector') { S.sector = S.sector === val && S.school === '' && b.closest('#c-hm, .hero') ? '' : val; S.school = ''; }
      else if (kind === 'school') { S.school = S.school === val ? '' : val; if (S.school !== '') S.sector = S.data.schools[+val].sector; }
      else if (kind === 'tab') { S.tab = val; S.search = ''; window.scrollTo(0, 0); }
      render();
    }
    else if (b.id === 'present') { document.body.classList.toggle('present'); render(); }
    else if (b.dataset.sort) {
      const [id, k] = b.dataset.sort.split(':');
      const cur = S.sort[id];
      S.sort[id] = { k, dir: cur && cur.k === k ? -cur.dir : (k === 'name' || k === 'school' || k === 'sector' ? 1 : -1) };
      render();
    } else if (b.dataset.row) { const i = b.dataset.row.indexOf(':'); S.lastTable = b.dataset.row.slice(0, i); const h = rowHandlers[S.lastTable]; if (h) h(b.dataset.row.slice(i + 1)); }
    else if (b.id === 'm-x') $('#modal').close();
    else if (b.id === 'm-back') { MS.pop(); renderModal(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr.click')) e.target.click(); });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'cc-login') { e.preventDefault(); try { localStorage.setItem('ccPass', $('#cc-pw').value.trim()); } catch (x) { /* storage blocked */ } S.ccOk = false; S.ccErr = ''; render(); return; }
    if (e.target.id !== 'us-login') return;
    e.preventDefault();
    try { sessionStorage.setItem('fbToken', $('#us-pw').value); } catch (x) { /* storage blocked */ }
    S.usage = null; S.usErr = ''; render();
  });
  // tick-box dropdowns: remember which one is open across redraws; a click outside closes it
  document.addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('msel')) { if (e.target.open) S.mselOpen = e.target.id; else if (S.mselOpen === e.target.id) S.mselOpen = null; } }, true);
  document.addEventListener('pointerdown', (e) => { document.querySelectorAll('details.msel[open]').forEach((d) => { if (!d.contains(e.target)) { d.open = false; if (S.mselOpen === d.id) S.mselOpen = null; } }); });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'presetSel') { if (t.value === 'custom') { S.preset = 'custom'; render(); } else setPreset(t.value); }
    else if (t.id === 'sector') { S.sector = t.value; S.school = ''; S.mhSch = ''; render(); }
    else if (t.id === 'school') { S.mhSch = ''; S.school = t.value; if (t.value !== '') S.sector = S.data.schools[+t.value].sector; render(); }
    else if (t.id === 'missing') { S.missing = t.value; render(); }
    else if (t.dataset.msel) {
      const key = t.dataset.msel, every = document.querySelectorAll(`[data-msel="${key}"]`).length;
      let cur = (S[key] || []).filter((x) => x !== t.value);
      if (t.checked) cur.push(t.value);
      S[key] = cur.length === every ? [] : cur;   // every box ticked = all
      S.mselOpen = t.closest('details').id; render();
    }
    else if (t.id === 'from' || t.id === 'to') {
      let f = Calc.dateToDay(S.data.window_start, $('#from').value || iso(0)), to = Calc.dateToDay(S.data.window_start, $('#to').value || iso(S.data.today));
      f = Math.max(0, Math.min(f, S.data.today)); to = Math.max(0, Math.min(to, S.data.today));
      if (f > to) [f, to] = [to, f];
      S.from = f; S.to = to; S.preset = 'custom'; render();
    }
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'repMonth') { S.repMonth = e.target.value; render(); } });
  // card maker: choices redraw the tab; typing only redraws the card, so the text box keeps focus
  document.addEventListener('change', (e) => {
    const t = e.target, c = S.card;
    if (!c) return;
    if (t.id === 'cm-school') { c.si = t.value; c.ti = ''; render(); }
    else if (t.id === 'cm-teacher') { c.ti = t.value; render(); }
    else if (t.id === 'cm-temu') { c.temu = t.checked; render(); }
    else if (t.id === 'cm-per') { if (t.value === 'custom') { S.preset = 'custom'; render(); } else setPreset(t.value); }
    else if (t.id === 'cm-cfrom' || t.id === 'cm-cto') {
      const d = t.value ? Calc.dateToDay(S.data.window_start, t.value) : null;
      if (d === null) return;
      if (t.id === 'cm-cfrom') S.from = Math.max(0, Math.min(d, S.data.today)); else S.to = Math.max(0, Math.min(d, S.data.today));
      if (S.from > S.to) [S.from, S.to] = [S.to, S.from];
      S.preset = 'custom'; render();
    }
    else if (t.dataset.ppick) { if (t.checked) c.pInd.add(t.dataset.ppick); else c.pInd.delete(t.dataset.ppick); render(); }
    else if (t.id === 'p-rank') { c.pRank = t.value; render(); }
    else if (t.id === 'p-n') { c.pN = +t.value; render(); }
    else if (t.id === 'p-good') { c.pGood = t.checked; render(); }
    else if (t.id === 'p-whole') { c.pWhole = t.checked; render(); }
    else if (t.dataset.cmpick) { if (t.checked) c.picks.add(t.dataset.cmpick); else c.picks.delete(t.dataset.cmpick); render(); }
  });
  document.addEventListener('input', (e) => {
    const c = S.card, k = { 'cm-title': 'title', 'cm-msg': 'msg', 'cm-from': 'from' }[e.target.id];
    if (c && k) { c[k] = e.target.value; refreshCard(); }
    const pk = { 'p-head': 'pHead', 'p-msg': 'pMsg', 'p-foot': 'pFoot', 'p-minplans': 'pMinPlans', 'p-mindc': 'pMinDc' }[e.target.id];
    if (c && pk) { c[pk] = pk.startsWith('pMin') ? Math.max(0, Math.min(999, Math.floor(+e.target.value || 0))) : e.target.value; refreshPoster(); }
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'mhq') { S.mhQ = e.target.value; const r = document.getElementById('mhq-res'); if (r) r.innerHTML = mhSearchResults(); } });
  document.addEventListener('input', (e) => { if (e.target.id === 'search') { S.search = e.target.value; render(); } else if (e.target.id === 'gsearch') { S.gq = e.target.value; render(); } });
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') e.target.close(); });
  // A pasted or edited link (replaceState in writeHash does not fire this).
  window.addEventListener('hashchange', () => {
    if (!S.data) return;
    readHash();
    if (S.preset !== 'custom') { const p = presets().find((x) => x[0] === S.preset); if (p) { S.from = Math.max(p[2], 0); S.to = p[3]; } }
    S.from = Math.max(0, Math.min(S.from, S.data.today)); S.to = Math.max(S.from, Math.min(S.to, S.data.today));
    render();
  });
  // chart tooltips
  document.addEventListener('mousemove', (e) => {
    const tip = document.getElementById('tip') || Object.assign(document.body.appendChild(document.createElement('div')), { id: 'tip', className: 'tip' });
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) { tip.style.display = 'none'; return; }
    tip.textContent = t.getAttribute('data-tip');
    Object.assign(tip.style, { display: 'block', position: 'fixed', left: `${Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`, top: `${e.clientY + 12}px` });
  });

  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => drawCharts(), 150); });

  function openPoster(si) {
    const c = cardState(); c.mode = 'poster'; c.si = String(si);
    if (S.sector && S.data.schools[si].sector !== S.sector) { S.sector = ''; S.school = ''; }
    if ($('#modal').open) $('#modal').close();
    S.tab = 'cards'; S.search = ''; render(); window.scrollTo(0, 0);
  }

  // ---------- a bridge for TEMU (temu.js) ----------
  // TEMU cannot see inside this file, so it asks through window.Dash: find a teacher or school, go to a tab with
  // filters, list teachers to visit next, list teachers who deserve a thank-you, and open popups, cards or posters.
  window.Dash = {
    ready: () => !!S.data,
    sectors: () => [...new Set(S.data.schools.map((s) => s.sector))].sort(),
    // Teachers and schools whose name (or EMIS) holds every word typed. Primary teachers and schools open their
    // usual popups; middle/high-only teachers and schools (not in the primary roster) open their training popups.
    find(q) {
      const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      const hit = (txt) => words.every((w) => txt.includes(w));
      const out = [];
      S.data.teachers.forEach((t, ti) => { const sc = S.data.schools[t.s]; if (hit(t.name.toLowerCase())) out.push({ kind: 'teacher', key: ti, name: t.name, sub: `Teacher · ${sc.name} · ${sc.sector}` }); });
      S.data.schools.forEach((sc, si) => { if (hit(`${sc.name} ${sc.emis}`.toLowerCase())) out.push({ kind: 'school', key: si, name: sc.name, sub: `School · EMIS ${sc.emis} · ${sc.sector}` }); });
      const M = S.data.mh;
      if (M) {
        const primaryEmis = new Set(S.data.schools.map((sc) => String(sc.emis)));
        M.teachers.forEach((t, i) => { if (!t[2].includes('P') && hit(t[1].toLowerCase())) out.push({ kind: 'mhteacher', key: i, name: t[1], sub: `Middle & high teacher · ${M.schools[t[0]][2]} · ${M.schools[t[0]][1]}` }); });
        M.schools.forEach((sc, si) => { if (!primaryEmis.has(String(sc[0])) && hit(`${sc[2]} ${sc[0]}`.toLowerCase())) out.push({ kind: 'mhschool', key: si, name: sc[2], sub: `Middle & high school · EMIS ${sc[0]} · ${sc[1]}` }); });
      }
      const first = words.join(' ');
      return out.sort((a, b) => (b.name.toLowerCase().startsWith(first) - a.name.toLowerCase().startsWith(first)) || a.name.localeCompare(b.name)).slice(0, 15);
    },
    open(kind, key) { modalOpen({ kind, key }); },
    // Go to a tab with a sector and a period: { tab, sector ('' = all), preset, month (0-11) }.
    go(o) {
      if (o.sector !== undefined) { S.sector = o.sector; S.school = ''; }
      if (o.preset) { const p = presets().find((x) => x[0] === o.preset); if (p && p[2] !== null) { S.preset = o.preset; S.from = Math.max(p[2], 0); S.to = p[3]; } }
      if (o.month !== undefined) {
        const today = iso(S.data.today), m = o.month + 1, y = +today.slice(0, 4) - (m > +today.slice(5, 7) ? 1 : 0);
        const mm = String(m).padStart(2, '0'), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const f = Calc.dateToDay(S.data.window_start, `${y}-${mm}-01`), t = Calc.dateToDay(S.data.window_start, `${y}-${mm}-${last}`);
        if (t < 0) return { error: `There is no data for ${MONTHS[o.month]} ${y}: it starts on 1 Aug 2026.` };
        S.preset = 'custom'; S.from = Math.max(0, f); S.to = Math.min(S.data.today, t);
      }
      if (o.tab) { S.tab = o.tab; S.search = ''; }
      render(); window.scrollTo(0, 0);
      return { tab: TABS.find((t) => t[0] === S.tab)[1], scope: scopeName(), period: periodText() };
    },
    // Primary teachers in the Sector / School filter, for the next coach visit. 'gap': no visit since 1 Aug first,
    // then the longest since the last one; 'low': the lowest teaching practices + student engagement at the last visit.
    visits(mode) {
      const T = S.data.today;
      const rows = [];
      S.data.teachers.forEach((t, ti) => {
        const sc = S.data.schools[t.s];
        if ((S.sector && sc.sector !== S.sector) || (S.school !== '' && t.s !== +S.school)) return;
        const h = S.P.obs[ti].filter((o) => o[2] === 'H').sort((a, b) => a[1] - b[1]), last = h[h.length - 1];
        const num = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : 0);
        const mx = last ? num(last[7]) + num(last[9]) : 0;
        rows.push({ ti, name: t.name, school: sc.name, visits: h.length, since: last ? T - last[1] : null, score: mx ? (100 * (num(last[6]) + num(last[8]))) / mx : null });
      });
      const never = rows.filter((r) => !r.visits).length;
      const sorted = mode === 'low'
        ? rows.filter((r) => r.score !== null).sort((a, b) => a.score - b.score)
        : rows.slice().sort((a, b) => (a.visits ? 1 : 0) - (b.visits ? 1 : 0) || (b.since ?? 0) - (a.since ?? 0) || (a.score ?? 999) - (b.score ?? 999));
      return { scope: scopeName(), teachers: rows.length, never, rows: sorted.slice(0, 12).map((r) => ({ ...r, band: r.score === null ? '' : bandName(r.score) })) };
    },
    // Standout primary teachers for the current filters: lesson plans, DC recordings, quizzes and exam papers, each
    // scaled to the best in scope, plus DC teaching practices when scored, averaged.
    thanks() {
      const R = Calc.rollup(S.P, sel());
      const rows = R.teachers.map((t) => { const g = Calc.asGroup(t); const tk = Calc.dcKey(Calc.dcForm(g.ficoD), 'hlp'), tp = g.ficoD[tk] && g.ficoD[tk][2] ? fpct(g.ficoD[tk]) : null; return { ti: t.i, name: t.name, school: S.data.schools[t.s].name, g, tp }; });
      const keys = ['plans', 'dc', 'made', 'exOk'], max = Object.fromEntries(keys.map((k) => [k, Math.max(0, ...rows.map((r) => r.g[k] || 0))]));
      for (const r of rows) { const parts = keys.map((k) => (max[k] ? (r.g[k] || 0) / max[k] : 0)); if (r.tp !== null) parts.push(r.tp / 100); r.score = parts.reduce((a, b) => a + b, 0) / parts.length; }
      const why = (r) => [[r.g.plans, 'lesson plan'], [r.g.dc, 'DC recording'], [r.g.made, 'quiz'], [r.g.exOk, 'exam paper']].filter(([n]) => n > 0)
        .map(([n, w]) => `${N(n)} ${w}${n === 1 ? '' : w === 'quiz' ? 'zes' : 's'}`).concat(r.tp !== null && r.tp >= 70 ? [`${bandName(r.tp)} teaching practices`] : []).join(' · ');
      const top = rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 6).map((r) => ({ ti: r.ti, name: r.name, school: r.school, why: why(r) }));
      return { scope: scopeName(), period: periodText(), school: S.school !== '' ? +S.school : null, rows: top };
    },
    card(ti) { openCard('teacher', ti); },
    // the day's winners for TEMU's announcement: { day, label, yesterday, wins: [[category, sector, share %]] }
    champions() {
      const C = champData();
      return { day: C.day, label: C.label, yesterday: C.yesterday, wins: C.cats.filter((x) => x.winner).map((x) => [x.label, x.winner, Math.round(100 * x.sh), x.streak, x.record]) };
    },
    poster(si) { openPoster(si); },
  };

  // ---------- install as an app (PWA) ----------
  // sw.js keeps the app files and, for 24 hours at most, the last data on the device. Android and desktop Chrome offer
  // an install prompt we keep for the "Install app" button; iPhone has no prompt, so the button explains Share → Add.
  if ('serviceWorker' in navigator) addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  let installEvt = null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#install-app').hidden = false; });
  addEventListener('appinstalled', () => { installEvt = null; $('#install-app').hidden = true; });
  if (isIOS && !standalone()) $('#install-app').hidden = false;
  $('#install-app').addEventListener('click', () => {
    if (installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; $('#install-app').hidden = true; }); }
    else alert('To install on iPhone or iPad: tap the Share button in Safari, then “Add to Home Screen”.');
  });

  // ---------- load ----------
  async function load() {
    try {
      const r = await fetch('/api/data', { cache: 'no-cache' });
      if (r.status === 503) { $('#main').innerHTML = '<div class="loading">The first refresh is still running; this page will fill in by itself in a few minutes.</div>'; setTimeout(load, 20000); return; }
      S.data = await r.json();
      S.P = Calc.prepare(S.data);
      S.from = 0; S.to = S.data.today;
      readHash();
      if (S.preset !== 'custom') { const p = presets().find((x) => x[0] === S.preset) || presets().find((x) => x[0] === 'all'); S.preset = p[0]; S.from = Math.max(p[2], 0); S.to = p[3]; }
      S.from = Math.max(0, Math.min(S.from, S.data.today)); S.to = Math.max(S.from, Math.min(S.to, S.data.today));
      const a = Calc.rollup(S.P, { from: 0, to: S.data.today }).all;
      $('#headline').innerHTML = `<b>${N(a.teachers)}</b> primary teachers in <b>${N(a.schools)}</b> schools across <b>${new Set(S.data.schools.map((s) => s.sector)).size}</b> ICT sectors · updated ${esc(S.data.as_of)}`;
      $('#rule').textContent = S.data.rule_version || '';
      render();
      status();
      loadEvents();
    } catch (e) {
      console.error(e);
      $('#main').innerHTML = '<div class="loading">Could not load the data. Retrying…</div>';
      setTimeout(load, 15000);
    }
  }
  async function status() {
    try {
      const s = await (await fetch('/api/status', { cache: 'no-store' })).json();
      // New data on the server (a scheduled or post-update refresh finished): reload it in place.
      if (S.data && s.as_of && s.as_of !== S.data.as_of && !s.refreshing) { S.refreshing = false; load(); return; }
      if (S.refreshing !== !!s.refreshing) { S.refreshing = !!s.refreshing; render(); }
      const el = $('#status');
      el.className = s.last_error ? 'warn' : '';
      el.textContent = s.last_error ? `Last refresh had a problem (${s.last_error.slice(0, 160)}); showing data from ${s.as_of}.` : `Refreshes automatically every day at ${(s.schedule_pkt || []).join(' and ')} PKT.`;
    } catch { /* ignore */ }
  }
  setInterval(status, 60000);
  load();
})();
