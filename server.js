// ICT Dashboard: serves the page and refreshes its data from the Taleemabad data service
// (MCP over HTTP) at set times each day. Every sql/*.sql query is run, unpacked and checked here; the page
// does the date filtering and roll-ups in the browser from the compact arrays in /api/data.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const db = require('./db');
const { buildMh, buildMhCatalog } = require('./mh');
const { buildDq } = require('./dq');
const { buildHeadcount, buildRoster, buildLp, buildObservations, buildQuizzes, buildQuizSectors, buildExams, buildTraining, buildLessons, buildLpDetail, buildQuizScores, buildExamDetail, buildTeacherGrades, buildCoaches, buildDebriefs, buildObserve2, buildHitlMore, buildPilot, buildFicoInd, rosterSig } = require('./unpack');
const { buildEgra, buildEgraDraws, egraSummary } = require('./egra');
const FB = require('./feedback');
const EV = require('./events');
const TG = require('./targets');
const KD = require('./kudos');
const US = require('./usage');
const CC = require('./coachcheck');

const PORT = Number(process.env.PORT) || 3000;
// The Taleemabad data service (MCP over HTTP). Set it in the host's environment; it is never kept in the code.
const MCP_URL = process.env.MCP_URL || '';
const MCP_USER = process.env.TALEEMABAD_USER || '';
const MCP_TOKEN = process.env.TALEEMABAD_API_TOKEN || ''; // only needed if the data service turns on strict auth
const RULE_VERSION = process.env.RULE_VERSION || 'v0.39.4';
const REFRESH_TOKEN = process.env.REFRESH_TOKEN || '';
const PAGE_SIZE = Math.min(Math.max(Number(process.env.PAGE_SIZE) || 50, 10), 100);
// Daily refresh times in Pakistan time, "HH:MM" comma-separated.
const REFRESH_TIMES_PKT = (process.env.REFRESH_TIMES_PKT || '07:13,14:13')
  .split(',').map((t) => t.trim().match(/^(\d{1,2}):(\d{2})$/)).filter(Boolean)
  .map((m) => ({ h: Number(m[1]), m: Number(m[2]) }))
  .filter((t) => t.h < 24 && t.m < 60);
if (!REFRESH_TIMES_PKT.length) throw new Error('REFRESH_TIMES_PKT has no valid HH:MM times');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'data.json');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';   // opens the feedback review page; set on Railway, never in code
// Admin password checks are limited: 10 wrong tries per visitor an hour, then blocked (owner chose a short password,
// 2026-11-12). Returns 'ok' | 'wrong' | 'blocked' | 'off'. A request without the header is not a try.
let adminGate = null;
function adminCheck(req) {
  if (!req.headers['x-admin-token']) return ADMIN_TOKEN ? 'wrong' : 'off';
  adminGate = adminGate || CC.createGate(ADMIN_TOKEN, 10);
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  return adminGate(req.headers['x-admin-token'], ip);
}
let feedbackStore = null;
let eventStore = null;
let targetStore = null;
let kudosStore = null;
let usageStore = null;
const checkGate = CC.createGate(process.env.COACH_CHECK_PASSWORD || '');   // owner + coaches; set on Railway
const usageLimit = KD.createLimiter(600, 200000);   // page views per visitor per hour
// Thank-you wall: open to anyone with the link (owner 2026-11-10: no team code); the Gmail app password lives only on Railway.
const kudosMailer = KD.createMailer({ user: process.env.GMAIL_USER || '', pass: process.env.GMAIL_APP_PASSWORD || '' });
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://web-production-5de5b7.up.railway.app').replace(/\/+$/, '');
const kudosWriteLimit = KD.createLimiter(30, 2000);      // notes, comments and removals per visitor per hour
const kudosReactLimit = KD.createLimiter(300, 20000);    // reactions
const kudosEmailLimit = KD.createLimiter(10, 200);       // emails: 10 per visitor per hour, 200 a day in all (Gmail allows ~500)
const targetLimit = FB.createLimiter();
// School calendar: coaches often add entries together from one office network (one IP), so the per-visitor cap is
// per network, not per person - 8 an hour blocked a room of coaches on 2026-12-04 (15 entries in an hour from 9 coaches).
const eventLimit = KD.createLimiter(60, 1500);      // adds and removals per network per hour; 1,500 a day in all
const feedbackLimit = FB.createLimiter();
const PUBLIC_DIR = path.join(__dirname, 'public');

const WINDOW_START = '2026-08-01';               // day 0 of every "day" index in the queries
const COMMON = fs.readFileSync(path.join(__dirname, 'sql', '_common.sql'), 'utf8').trim();
const loadSql = (name) => fs.readFileSync(path.join(__dirname, 'sql', `${name}.sql`), 'utf8').replace('{{COMMON}}', COMMON);
const SQL = Object.fromEntries(['roster', 'lp', 'lp_detail', 'lp_lessons', 'observations', 'quizzes', 'quiz_sectors', 'quiz_scores', 'exams', 'exam_detail', 'teacher_grades', 'coaches', 'debriefs', 'observe2', 'hitl_more', 'pilot', 'fico_ind', 'egra', 'egra_hist', 'egra_draws', 'training', 'mh_training', 'mh_catalog', 'headcount', 'data_quality', 'dq_coaches'].map((n) => [n, loadSql(n)]));

let state = { data: null, gz: null, as_of: null, last_attempt: null, last_error: null, refreshing: false, parts: {}, last_refresh: null };
const STARTED_AT = new Date().toISOString();

function log(...a) { console.log(new Date().toISOString(), ...a); }

function pktStamp(d = new Date()) {
  const p = new Date(d.getTime() + 5 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.getUTCFullYear()}-${pad(p.getUTCMonth() + 1)}-${pad(p.getUTCDate())} ${pad(p.getUTCHours())}:${pad(p.getUTCMinutes())} PKT`;
}
// Today's day index (days since WINDOW_START, Pakistan date).
const todayIndex = () => Math.round((Date.parse(pktStamp().slice(0, 10)) - Date.parse(WINDOW_START)) / 86400000);

// The data service answers either plain JSON or a server-sent-events stream.
async function readRpc(res) {
  const text = await res.text();
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
    const datas = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    for (let i = datas.length - 1; i >= 0; i--) {
      try { const j = JSON.parse(datas[i]); if (j.result || j.error) return j; } catch { /* keep looking */ }
    }
    throw new Error('no JSON-RPC result in event stream');
  }
  return JSON.parse(text);
}

// The data service allows 20 queries a minute per person. Space queries out to stay under it, and wait and retry
// when it still says RATE_LIMITED, so a long refresh never drops a part for being too quick.
const MIN_GAP_MS = 3200;
let lastQueryAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function executeQuery(sql, question) {
  for (let attempt = 1; ; attempt++) {
    const wait = lastQueryAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastQueryAt = Date.now();
    try {
      return await executeQueryOnce(sql, question);
    } catch (e) {
      const msg = String(e.message || e);
      // A dropped connection (undici 'terminated', reset, 'fetch failed') is retried twice: the queries only read.
      const net = /^(terminated|fetch failed|other side closed)$|ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|socket hang up/i.test(msg) || /terminated|fetch failed/i.test(String((e.cause && e.cause.message) || ''));
      if (net && attempt < 3) { log(`connection dropped (${msg.slice(0, 80)}), retry ${attempt}`); await sleep(10000 * attempt); continue; }
      if (!/RATE_LIMITED/.test(msg) || attempt >= 6) throw e;
      log(`rate limited, waiting before retry ${attempt}`);
      await sleep(15000 * attempt);
    }
  }
}

async function executeQueryOnce(sql, question) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'X-Taleemabad-User': MCP_USER,
    'X-Taleemabad-Surface': 'railway-dashboard',
  };
  if (MCP_TOKEN) headers.Authorization = `Bearer ${MCP_TOKEN}`;
  const body = {
    jsonrpc: '2.0', id: Date.now(), method: 'tools/call',
    params: { name: 'execute_query', arguments: { sql, question, rule_version: RULE_VERSION, asked_by: MCP_USER, surface: 'railway-dashboard' } },
  };
  const res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) });
  if (!res.ok) throw new Error(`data service HTTP ${res.status}`);
  const rpc = await readRpc(res);
  if (rpc.error) throw new Error(`data service error: ${rpc.error.message || JSON.stringify(rpc.error)}`);
  const content = rpc.result && rpc.result.content && rpc.result.content[0];
  if (!content || content.type !== 'text') throw new Error('unexpected tool result shape');
  if (rpc.result.isError) throw new Error(`query failed: ${content.text.slice(0, 300)}`);
  let out = JSON.parse(content.text);
  if (typeof out.result === 'string') out = JSON.parse(out.result);
  if (out.status !== 'ok') throw new Error(`query status ${out.status}: ${JSON.stringify(out).slice(0, 300)}`);
  if (out.truncated) throw new Error('result truncated');
  return out.rows || [];
}

const QUESTIONS = {
  roster: 'scheduled refresh: ICT Dashboard, primary teachers per programme school (teacher headcount 1e, PRIMARY level)',
  lp: 'scheduled refresh: ICT Dashboard, lesson plans got and taught per primary teacher per day since 1 Aug 2026',
  observations: 'scheduled refresh: ICT Dashboard, Digital Coach and coach-visit observations with FICO section scores per primary teacher since 1 Aug 2026',
  quizzes: 'scheduled refresh: ICT Dashboard, quizzes made and children taking quizzes per primary teacher since 1 Aug 2026 (counts only)',
  quiz_sectors: 'scheduled refresh: ICT Dashboard, distinct children taking quizzes per sector since 1 Aug 2026 (counts only)',
  lp_detail: 'scheduled refresh: ICT Dashboard, lesson plans generated per primary teacher by day, hour and curriculum lesson, and lessons taught in DC, since 1 Aug 2026',
  lp_lessons: 'scheduled refresh: ICT Dashboard, curriculum lesson catalogue (lesson, grade, subject, title)',
  quiz_scores: 'scheduled refresh: ICT Dashboard, children\'s finished lesson-quiz scores per primary teacher, day, grade and subject since 1 Aug 2026 (aggregates only, provisional)',
  egra: 'scheduled refresh: ICT Dashboard, learning assessment (EGRA / EGMA) totals per day, school and grade (no child ids) - page shows masked counts only',
  egra_hist: 'scheduled refresh: ICT Dashboard, learning assessment words-a-minute and fluency spread per day, school and grade, for medians (counts only)',
  egra_draws: 'scheduled refresh: ICT Dashboard, learning assessment random sample per programme school (drawn, tested, absent, refused) - counts only',
  fico_ind: 'scheduled refresh: ICT Dashboard, FICO v3 indicator scores per school, DC vs HITL, by week since 8 Sep 2026',
  pilot: 'scheduled refresh: ICT Dashboard, FICO /observe2 pilot field forms - provisional, DC and final levels, evidence check marks, priorities (study design of 7 Oct 2026)',
  hitl_more: 'scheduled refresh: ICT Dashboard, HITL coach and principal visits not in the primary FICO set since 1 Aug 2026 - middle/high teachers on any form, FICO v6 and FDE grade 6-12 forms - form, levels, section scores, observer',
  observe2: 'scheduled refresh: ICT Dashboard, /observe2 (fico17) coach visits of primary teachers since 1 Aug 2026 - levels, priorities, children\'s thinking',
  debriefs: 'scheduled refresh: ICT Dashboard, HITL debrief reports per primary teacher since 1 Aug 2026 (summary, strengths, growth areas, action plan, focus area; no verbatim classroom quotes)',
  coaches: 'scheduled refresh: ICT Dashboard, coaches and principals who held HITL observations of programme-school teachers since 1 Aug 2026, with names and a principal’s own school (internal use only)',
  teacher_grades: 'scheduled refresh: ICT Dashboard, the grades each primary teacher teaches on the class roster, for DC observations by grade',
  exam_detail: 'scheduled refresh: ICT Dashboard, exam papers per primary teacher by day, hour, grade, subject, seen/unseen, surface and chapter since 1 Aug 2026',
  exams: 'scheduled refresh: ICT Dashboard, exam papers from the /assessment generator per primary teacher per day since 1 Aug 2026',
  training: 'scheduled refresh: ICT Dashboard, NIETE primary training per primary teacher, all time',
  mh_training: 'scheduled refresh: ICT Dashboard, middle and high teachers (any level mix including middle or high) per school with their middle/high training: programme, modules and certificates per level, all time',
  mh_catalog: 'scheduled refresh: ICT Dashboard, middle/high training levels and modules per level (NIETE levels 3-4, Oxbridge, Beaconhouse, I-SAPS)',
  headcount: 'scheduled refresh: ICT Dashboard, total ICT teacher count by level (primary only, middle/high only, both, no level) per sector and all ICT',
  data_quality: 'scheduled refresh: ICT Dashboard, data quality per programme school: teachers with no level recorded, blank names or the same name twice at a school, and the coaches assigned to each school (names, internal use only)',
  dq_coaches: 'scheduled refresh: ICT Dashboard, data quality: coach accounts with no school assigned (names, internal use only)',
};

// Run a per-school packed query page by page (stable ORDER BY school_id) until a short page comes back.
// Pages by school id (keyset), not OFFSET: the data can change between page queries during a refresh, and an
// OFFSET then shifts, repeating or skipping a school. Each page asks for the schools after the last one seen.
async function runPaged(name, size = PAGE_SIZE) {
  const base = SQL[name].replace(/\s*LIMIT \{\{LIMIT\}\} OFFSET \{\{OFFSET\}\}\s*$/, '');
  if (base === SQL[name]) throw new Error(`${name}: query has no LIMIT/OFFSET placeholder`);
  const rows = [];
  let after = '';
  for (let page = 1; ; page++) {
    if (!/^[0-9a-f-]*$/i.test(after)) throw new Error(`${name}: unexpected school id`);
    const sql = `SELECT * FROM (
${base}
) WHERE school_id > '${after}' ORDER BY school_id LIMIT ${size}`;
    const got = await executeQuery(sql, `${QUESTIONS[name]} (page ${page})`);
    rows.push(...got);
    if (got.length < size) break;
    after = String(got[got.length - 1].school_id);
    if (page > 400) throw new Error(`${name}: too many pages`);
  }
  if (new Set(rows.map((r) => r.school_id)).size !== rows.length) throw new Error(`${name}: a school came back twice across pages`);
  return rows;
}

// Results with several rows per school (the learning assessment's totals since 2026-12-09), paged by their whole key
// (keyset, never OFFSET): keys = [[column, 's' for text]]; text keys must be ids or plain words, numbers finite.
async function runRows(name, keys, size = PAGE_SIZE) {
  const base = SQL[name].replace(/\s*LIMIT \{\{LIMIT\}\} OFFSET \{\{OFFSET\}\}\s*$/, '');
  if (base === SQL[name]) throw new Error(`${name}: query has no LIMIT/OFFSET placeholder`);
  const lit = (row, [c, t]) => {
    const v = row[c];
    if (t === 's') { if (!/^[0-9a-z_-]*$/i.test(String(v))) throw new Error(`${name}: unexpected ${c}`); return `'${v}'`; }
    if (!Number.isFinite(Number(v))) throw new Error(`${name}: unexpected ${c}`);
    return String(Number(v));
  };
  const order = keys.map(([c]) => c).join(', ');
  const rows = [];
  let last = null;
  for (let page = 1; ; page++) {
    const where = last ? `WHERE ${keys.map((k, i) => `(${[...keys.slice(0, i).map((e) => `${e[0]} = ${lit(last, e)}`), `${k[0]} > ${lit(last, k)}`].join(' AND ')})`).join(' OR ')}` : '';
    const got = await executeQuery(`SELECT * FROM (
${base}
) ${where} ORDER BY ${order} LIMIT ${size}`, `${QUESTIONS[name]} (page ${page})`);
    rows.push(...got);
    if (got.length < size) break;
    last = got[got.length - 1];
    if (page > 400) throw new Error(`${name}: too many pages`);
  }
  if (new Set(rows.map((r) => keys.map(([c]) => r[c]).join('|'))).size !== rows.length) throw new Error(`${name}: a row came back twice across pages`);
  return rows;
}

// Teacher indexes are only stable within one roster, so a failed part keeps its earlier values only when the
// roster signature is unchanged (prev is null otherwise) and the part is left empty instead.
function carryPart(prev, part) {
  if (!prev || !prev[part]) return null;
  return prev[part];
}

async function refresh(reason) {
  if (state.refreshing) return;
  state.refreshing = true;
  state.last_attempt = new Date().toISOString();
  const t0 = Date.now();
  log(`refresh start (${reason})`);
  try {
    if (!MCP_USER) throw new Error('TALEEMABAD_USER is not set');
    if (!MCP_URL) throw new Error('MCP_URL is not set');
    // Build the whole refresh off to the side and swap it in once.
    const ro = buildRoster(await runPaged('roster'));
    const prev = state.data && state.data.roster_sig === rosterSig(ro) ? state.data : null;
    const next = { as_of: pktStamp(), window_start: WINDOW_START, today: todayIndex(), rule_version: RULE_VERSION,
      schools: ro.schools, teachers: ro.teachers, roster_sig: rosterSig(ro), errors: [] };
    const parts = [
      ['lp', async () => ({ lp: buildLp(await runPaged('lp'), ro) })],
      ['observations', async () => { const o = buildObservations(await runPaged('observations'), ro); return { obs: o.rows, observe2_excluded: o.observe2_excluded }; }],
      ['quizzes', async () => ({ quiz: buildQuizzes(await runPaged('quizzes'), ro) })],
      ['quiz_sectors', async () => ({ quiz_sectors: buildQuizSectors(await executeQuery(SQL.quiz_sectors, QUESTIONS.quiz_sectors)) })],
      ['quiz_scores', async () => ({ qscore: buildQuizScores(await runPaged('quiz_scores'), ro) })],
      ['exams', async () => ({ exams: buildExams(await runPaged('exams'), ro) })],
      ['exam_detail', async () => ({ exd: buildExamDetail(await runPaged('exam_detail'), ro) })],
      ['teacher_grades', async () => ({ tgr: buildTeacherGrades(await runPaged('teacher_grades'), ro) })],
      ['coaches', async () => ({ coaches: buildCoaches(await executeQuery(SQL.coaches, QUESTIONS.coaches)) })],
      ['egra', async () => {
        const cell = [['school_id', 's'], ['day'], ['g'], ['cnt'], ['r']];
        return { egra: buildEgra(await runRows('egra', cell), await runRows('egra_hist', [...cell, ['m'], ['v']]), ro) };
      }],
      ['egra_draws', async () => ({ egraDraws: buildEgraDraws(await runRows('egra_draws', [['school_id', 's'], ['y'], ['q'], ['status', 's']]), ro) })],
      ['fico_ind', async () => ({ fi: buildFicoInd(await runPaged('fico_ind'), ro) })],
      ['pilot', async () => ({ pilot: buildPilot(await executeQuery(SQL.pilot, QUESTIONS.pilot), ro) })],
      ['observe2', async () => ({ o2: buildObserve2(await runPaged('observe2'), ro) })],
      ['hitl_more', async () => ({ hm: buildHitlMore(await runPaged('hitl_more'), ro) })],
      ['debriefs', async () => ({ deb: buildDebriefs(await runPaged('debriefs', 10), ro) })],
      ['lp_detail', async () => {
        const lessons = buildLessons(await executeQuery(SQL.lp_lessons, QUESTIONS.lp_lessons));
        return { lpd: buildLpDetail(await runPaged('lp_detail', Math.min(PAGE_SIZE, 25)), ro, lessons) };
      }],
      ['training', async () => ({ training: buildTraining(await runPaged('training'), ro) })],
      ['headcount', async () => ({ hc: buildHeadcount(await executeQuery(SQL.headcount, QUESTIONS.headcount)) })],
      ['mh_training', async () => {
        const levels = buildMhCatalog(await executeQuery(SQL.mh_catalog, QUESTIONS.mh_catalog));
        return { mh: buildMh(await runPaged('mh_training'), levels) };
      }],
      ['data_quality', async () => ({ dq: buildDq(await runPaged('data_quality'), await executeQuery(SQL.dq_coaches, QUESTIONS.dq_coaches)) })],
    ];
    const KEYS = { lp: ['lp'], observations: ['obs', 'observe2_excluded'], quizzes: ['quiz'], quiz_sectors: ['quiz_sectors'], exams: ['exams'], lp_detail: ['lpd'], quiz_scores: ['qscore'], exam_detail: ['exd'], teacher_grades: ['tgr'], coaches: ['coaches'], debriefs: ['deb'], observe2: ['o2'], hitl_more: ['hm'], pilot: ['pilot'], fico_ind: ['fi'], egra: ['egra'], egra_draws: ['egraDraws'], training: ['training'], mh_training: ['mh'], headcount: ['hc'], data_quality: ['dq'] };
    for (const [name, run] of parts) {
      const p0 = Date.now();
      try {
        Object.assign(next, await run());
        log(`${name} ok`);
        state.parts[name] = { ok: true, seconds: Math.round((Date.now() - p0) / 1000), at: new Date().toISOString(), last_ok: new Date().toISOString() };
      } catch (e) {
        state.parts[name] = { ok: false, error: String(e.message || e).slice(0, 600), at: new Date().toISOString(), last_ok: (state.parts[name] || {}).last_ok || null };
        // Keep the previous values only when the roster is unchanged (teacher indexes must line up).
        // mh, hc and dq have their own rosters, so their earlier copies stay valid whatever the primary roster did.
        for (const k of KEYS[name]) next[k] = ['mh_training', 'headcount', 'data_quality'].includes(name) ? (state.data && state.data[k]) || null : carryPart(prev, k);
        next.errors.push(`${name}: ${e.message || e}`);
        log(`${name} failed${prev ? ', keeping previous' : ''}: ${e.message || e}`);
      }
    }
    log(`refresh done in ${Math.round((Date.now() - t0) / 1000)}s: ${ro.schools.length} schools, ${ro.teachers.length} teachers, `
      + `${(next.lp || []).length} LP days, ${(next.obs || []).length} observations, ${next.errors.length} errors`);
    next.refreshed_at = new Date().toISOString();
    setData(next);
    state.last_error = next.errors.length ? next.errors.join('; ') : null;
    state.last_refresh = { finished_at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), errors: next.errors.length,
      schools: ro.schools.length, teachers: ro.teachers.length };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(next));
    if (db.enabled()) {
      try { await db.saveCache(next); log('saved cache to Postgres'); }
      catch (e) { log(`Postgres save failed (dashboard unaffected): ${e.message || e}`); }
    }
  } catch (e) {
    state.last_error = String(e.message || e);
    log(`refresh failed, keeping previous data: ${state.last_error}`);
    setTimeout(() => refresh('retry'), 30 * 60 * 1000);
  } finally {
    state.refreshing = false;
  }
}

// The debrief text (~9 MB) stays on the server and is served one teacher at a time by /api/debrief.
function setData(data) {
  const { deb, egra, egraDraws, ...pub } = data;   // children's tests and debrief text never go out whole
  state.data = data;
  state.deb = deb || null;
  state.egra = egra || null;
  state.egraDraws = egraDraws || null;
  state.as_of = data.as_of;
  state.gz = zlib.gzipSync(JSON.stringify(pub));
}

function msUntilNextRun() {
  const now = new Date();
  let best = Infinity;
  for (const t of REFRESH_TIMES_PKT) {
    const next = new Date(now);
    next.setUTCHours(t.h - 5, t.m, 0, 0); // PKT is UTC+5; negative hours roll back a day
    while (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    best = Math.min(best, next - now);
  }
  return best;
}

function scheduleDaily() {
  const ms = msUntilNextRun();
  log(`next scheduled refresh in ${Math.round(ms / 60000)} min`);
  setTimeout(async () => { await refresh('scheduled'); scheduleDaily(); }, ms);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function send(res, code, body, type, extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}

const schedule = () => REFRESH_TIMES_PKT.map((t) => `${String(t.h).padStart(2, '0')}:${String(t.m).padStart(2, '0')}`);

// index.html with each script and stylesheet stamped by a hash of its content, so browsers never run stale code.
const hashOf = (f) => require('crypto').createHash('sha1').update(fs.readFileSync(path.join(PUBLIC_DIR, f))).digest('hex').slice(0, 10);
const INDEX_HTML = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
  .replace('__V_CSS__', hashOf('app.css')).replace('__V_CALC__', hashOf('calc.js')).replace('__V_APP__', hashOf('app.js')).replace('__V_TEMU__', hashOf('temu.js')).replace('__V_KUDOS__', hashOf('kudos.js'));

// Read a small JSON request body (feedback), refusing anything over the limit.
function readJson(req, max = 16000) {
  return new Promise((resolve) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

async function handleFeedback(req, res, url) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  if (!feedbackStore) return json(503, { error: 'Feedback is starting up, try again in a moment.' });
  if (req.method === 'POST' && url.pathname === '/api/feedback') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!feedbackLimit(ip)) return json(429, { error: 'Thanks — that is a lot of feedback for one hour. Please try again later.' });
    const v = FB.validate(await readJson(req));
    if (v.spam) return json(200, { ok: true });
    if (v.error) return json(400, { error: v.error });
    const saved = await feedbackStore.add(v.row);
    log(`feedback #${saved.id} (${v.row.type})`);
    return json(200, { ok: true, id: saved.id });
  }
  if (!url.pathname.startsWith('/api/admin/feedback')) return json(404, { error: 'not found' });
  if (!ADMIN_TOKEN) return json(503, { error: 'The review page is not set up yet: add ADMIN_TOKEN on Railway.' });
  { const a = adminCheck(req); if (a === 'blocked') return json(429, { error: 'Too many wrong passwords. Please try again in an hour.' }); if (a !== 'ok') return json(401, { error: 'Wrong password.' }); }
  if (req.method === 'GET' && url.pathname === '/api/admin/feedback') {
    const status = FB.STATUSES.includes(url.searchParams.get('status')) ? url.searchParams.get('status') : null;
    const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 1), 3650);
    return json(200, { items: await feedbackStore.list({ status, days }), types: FB.TYPES, statuses: FB.STATUSES });
  }
  const m = url.pathname.match(/^\/api\/admin\/feedback\/(\d{1,9})$/);
  if (req.method === 'POST' && m) {
    const b = (await readJson(req)) || {};
    const status = FB.STATUSES.includes(b.status) ? b.status : undefined;
    const note = typeof b.note === 'string' ? b.note.slice(0, 2000) : undefined;
    const row = await feedbackStore.update(+m[1], { status, note });
    return row ? json(200, { ok: true, item: row }) : json(404, { error: 'not found' });
  }
  return json(405, { error: 'method not allowed' });
}

// School calendar: anyone with the link can read, add and remove (owner decision 2026-10-30: no passcode).
// Removing only hides an entry (soft delete), and changes are rate-limited per visitor.
async function handleEvents(req, res, url) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  if (!eventStore) return json(503, { error: 'The calendar is starting up, try again in a moment.' });
  if (req.method === 'GET' && url.pathname === '/api/events') return json(200, { items: [...EV.NATIONAL, ...(await eventStore.list())].sort((a, b) => a.from.localeCompare(b.from)), types: EV.TYPES, writable: true });
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!eventLimit(ip)) return json(429, { error: 'Too many calendar changes from this network in the last hour; please try again in a few minutes.' });
  if (req.method === 'POST' && url.pathname === '/api/events') {
    const known = state.data ? { emis: new Set(state.data.schools.map((s) => String(s.emis))), sectors: new Set(state.data.schools.map((s) => s.sector)) } : null;
    const v = EV.validate(await readJson(req), known);
    if (v.error) return json(400, { error: v.error });
    const item = await eventStore.add(v.row);
    log(`calendar entry #${item.id} (${item.type}, ${item.scope}) by ${item.coach}`);
    return json(200, { ok: true, item });
  }
  const m = url.pathname.match(/^\/api\/events\/(\d{1,9})\/delete$/);
  if (req.method === 'POST' && m) {
    if (!(await eventStore.remove(+m[1]))) return json(404, { error: 'not found' });
    log(`calendar entry #${m[1]} removed`);
    return json(200, { ok: true });
  }
  return json(405, { error: 'method not allowed' });
}

// Targets: same rules as the school calendar (anyone with the link; soft delete; rate-limited).
async function handleTargets(req, res, url) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  if (!targetStore) return json(503, { error: 'Targets are starting up, try again in a moment.' });
  if (req.method === 'GET' && url.pathname === '/api/targets') return json(200, { items: await targetStore.list() });
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!targetLimit(ip)) return json(429, { error: 'Too many changes in an hour; please try again later.' });
  if (req.method === 'POST' && url.pathname === '/api/targets') {
    const known = state.data ? { emis: new Set(state.data.schools.map((s) => String(s.emis))), sectors: new Set(state.data.schools.map((s) => s.sector)) } : null;
    const v = TG.validate(await readJson(req), known, pktStamp().slice(0, 10));
    if (v.error) return json(400, { error: v.error });
    const item = await targetStore.add(v.row);
    log(`target #${item.id} (${item.metric} ${item.target}% ${item.scope} by ${item.deadline}) by ${item.owner}`);
    return json(200, { ok: true, item });
  }
  const m = url.pathname.match(/^\/api\/targets\/(\d{1,9})\/delete$/);
  if (req.method === 'POST' && m) {
    if (!(await targetStore.remove(+m[1]))) return json(404, { error: 'not found' });
    log(`target #${m[1]} removed`);
    return json(200, { ok: true });
  }
  return json(405, { error: 'method not allowed' });
}

// Thank-you wall: anyone with the link; ownership and reactions use the browser's random key.
async function handleKudos(req, res, url) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  if (!kudosStore) return json(503, { error: 'The wall is starting up, try again in a moment.' });
  const viewer = KD.viewerOf(req);
  if (!viewer) return json(400, { error: 'Please reload the page.' });
  const admin = adminCheck(req) === 'ok';
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const p = url.pathname;
  if (req.method === 'GET' && p === '/api/kudos') {
    return json(200, { items: await kudosStore.list(viewer), email: !!kudosMailer, reacts: KD.REACTS, admin });
  }
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });
  let m;
  if ((m = p.match(/^\/api\/kudos\/(\d{1,9})\/react$/))) {
    if (!kudosReactLimit(ip)) return json(429, { error: 'That is a lot of reactions; please try again later.' });
    const b = (await readJson(req, 2000)) || {};
    if (!KD.REACTS.includes(b.emoji)) return json(400, { error: 'Unknown reaction.' });
    const item = await kudosStore.react(+m[1], b.emoji, viewer);
    return item ? json(200, { ok: true, item }) : json(404, { error: 'This note was removed.' });
  }
  if (!kudosWriteLimit(ip)) return json(429, { error: 'Too many notes and comments in an hour; please try again later.' });
  if (p === '/api/kudos') {
    const v = KD.validateNote(await readJson(req, 20000));
    if (v.error) return json(400, { error: v.error });
    let emailNote = null;
    if (v.row.email && !kudosMailer) emailNote = 'off';
    else if (v.row.email && !kudosEmailLimit(ip)) { emailNote = 'limit'; v.row.email = null; }
    const item = await kudosStore.add(v.row, viewer);
    log(`thank-you note #${item.id} (${v.row.email ? 'with email' : 'no email'})`);
    if (v.row.email && kudosMailer) {
      kudosStore.emailOf(item.id)
        .then((n) => kudosMailer.send(n, `${PUBLIC_URL}/#tab=kudos`))
        .then(() => kudosStore.setEmailStatus(item.id, 'sent'))
        .then(() => log(`thank-you note #${item.id} emailed`))
        .catch((e) => { log(`thank-you note #${item.id} email failed: ${e.message || e}`); kudosStore.setEmailStatus(item.id, 'failed').catch(() => {}); });
    }
    return json(200, { ok: true, item, email: emailNote || (v.row.email ? 'sending' : null) });
  }
  if ((m = p.match(/^\/api\/kudos\/(\d{1,9})\/comments$/))) {
    const v = KD.validateComment(await readJson(req, 4000));
    if (v.error) return json(400, { error: v.error });
    const item = await kudosStore.comment(+m[1], v.row, viewer);
    return item ? json(200, { ok: true, item }) : json(404, { error: 'This note was removed.' });
  }
  if ((m = p.match(/^\/api\/kudos\/(\d{1,9})\/delete$/))) {
    const r = await kudosStore.removeNote(+m[1], viewer, admin);
    if (r === 'ok') log(`thank-you note #${m[1]} removed${admin ? ' by admin' : ''}`);
    return r === 'ok' ? json(200, { ok: true }) : r === 'forbidden' ? json(403, { error: 'Only the person who wrote this note can remove it.' }) : json(404, { error: 'not found' });
  }
  if ((m = p.match(/^\/api\/kudos\/comments\/(\d{1,9})\/delete$/))) {
    const r = await kudosStore.removeComment(+m[1], viewer, admin);
    if (r.status === 'forbidden') return json(403, { error: 'Only the person who wrote this comment can remove it.' });
    if (r.status !== 'ok') return json(404, { error: 'not found' });
    return json(200, { ok: true, item: await kudosStore.get(r.note, viewer) });
  }
  return json(404, { error: 'not found' });
}

// Coach caseload: the page checks the password here (owner and coaches); the figures come from /api/data.
async function handleCheck(req, res) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const g = checkGate(req.headers['x-check-pass'], ip);
  if (g === 'off') return json(503, { error: 'The coach caseload page is not set up yet: add COACH_CHECK_PASSWORD on Railway.' });
  if (g === 'blocked') return json(429, { error: 'Too many wrong passwords. Please try again in an hour.' });
  if (g !== 'ok') return json(401, { error: 'Wrong password.' });
  return json(200, { ok: true });
}

// Dashboard usage: the page records opens and tab views (anonymous: a hashed random browser id); the admin reads it.
async function handleUsage(req, res, url) {
  const json = (code, o) => send(res, code, JSON.stringify(o), TYPES['.json'], { 'Cache-Control': 'no-store' });
  if (!usageStore) return json(503, { error: 'starting up' });
  if (req.method === 'POST' && url.pathname === '/api/usage') {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const v = US.validate(await readJson(req, 1000), req.headers['user-agent']);
    if (v.row && usageLimit(ip)) await usageStore.add(pktStamp().slice(0, 10), v.row);
    return send(res, 204, '', 'text/plain', { 'Cache-Control': 'no-store' });
  }
  if (req.method === 'GET' && url.pathname === '/api/admin/usage') {
    if (!ADMIN_TOKEN) return json(503, { error: 'The usage page is not set up yet: add ADMIN_TOKEN on Railway.' });
    { const a = adminCheck(req); if (a === 'blocked') return json(429, { error: 'Too many wrong passwords. Please try again in an hour.' }); if (a !== 'ok') return json(401, { error: 'Wrong password.' }); }
    const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '60', 10) || 60, 7), 400);
    return json(200, US.summarize(await usageStore.all(), pktStamp().slice(0, 10), days));
  }
  return json(405, { error: 'method not allowed' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/coachcheck') {
    handleCheck(req, res).catch((e) => { log(`coach caseload error: ${e.message || e}`); send(res, 500, '{"error":"failed"}', TYPES['.json']); });
    return;
  }
  if (url.pathname === '/api/usage' || url.pathname === '/api/admin/usage') {
    handleUsage(req, res, url).catch((e) => { log(`usage error: ${e.message || e}`); send(res, 500, '{"error":"usage failed"}', TYPES['.json']); });
    return;
  }
  if (url.pathname === '/api/kudos' || url.pathname.startsWith('/api/kudos/')) {
    handleKudos(req, res, url).catch((e) => { log(`thank-you wall error: ${e.message || e}`); send(res, 500, '{"error":"Could not save, please try again."}', TYPES['.json']); });
    return;
  }
  if (url.pathname === '/api/targets' || url.pathname.startsWith('/api/targets/')) {
    handleTargets(req, res, url).catch((e) => { log(`targets error: ${e.message || e}`); send(res, 500, '{"error":"Could not save, please try again."}', TYPES['.json']); });
    return;
  }
  if (url.pathname === '/api/events' || url.pathname.startsWith('/api/events/')) {
    handleEvents(req, res, url).catch((e) => { log(`calendar error: ${e.message || e}`); send(res, 500, '{"error":"Could not save, please try again."}', TYPES['.json']); });
    return;
  }
  if (url.pathname === '/api/feedback' || url.pathname.startsWith('/api/admin/feedback')) {
    handleFeedback(req, res, url).catch((e) => { log(`feedback error: ${e.message || e}`); send(res, 500, '{"error":"Could not save, please try again."}', TYPES['.json']); });
    return;
  }
  if (req.method === 'GET' && (url.pathname === '/admin/feedback' || url.pathname === '/admin/feedback/')) {
    return send(res, 200, fs.readFileSync(path.join(PUBLIC_DIR, 'admin.html')), TYPES['.html'], { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' });
  }
  if (req.method === 'GET' && url.pathname === '/api/status') {
    return send(res, 200, JSON.stringify({ as_of: state.as_of, last_attempt: state.last_attempt, last_error: state.last_error,
      refreshing: state.refreshing, schedule_pkt: schedule(), ready: !!state.gz }), 'application/json', { 'Cache-Control': 'no-store' });
  }
  if (req.method === 'GET' && url.pathname === '/api/data') {
    if (!state.gz) return send(res, 503, JSON.stringify({ error: 'loading', last_error: state.last_error }), 'application/json', { 'Cache-Control': 'no-store' });
    const head = { 'Cache-Control': 'no-cache', ETag: `"${state.as_of}"` };
    if (req.headers['if-none-match'] === head.ETag) return send(res, 304, '', 'application/json', head);
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return send(res, 200, state.gz, 'application/json', { ...head, 'Content-Encoding': 'gzip' });
    return send(res, 200, zlib.gunzipSync(state.gz), 'application/json', head);
  }
  if (req.method === 'GET' && url.pathname === '/api/debrief') {
    const t = url.searchParams.get('t');
    if (!/^\d{1,6}$/.test(t || '')) return send(res, 400, '{"error":"bad teacher"}', TYPES['.json']);
    const body = JSON.stringify({ as_of: state.as_of, ready: !!state.deb, items: (state.deb && state.deb[t]) || [] });
    return send(res, 200, body, TYPES['.json'], { 'Cache-Control': 'no-cache' });
  }
  if (req.method === 'GET' && url.pathname === '/api/egra') {
    if (!state.egra) return send(res, 200, JSON.stringify({ ready: false }), TYPES['.json'], { 'Cache-Control': 'no-cache' });
    const q = Object.fromEntries(['from', 'to', 'sector', 'school'].map((k) => [k, url.searchParams.get(k) || '']));
    if ([q.from, q.to, q.school].some((v) => v && !/^\d{1,5}$/.test(v)) || q.sector.length > 60) return send(res, 400, '{"error":"bad query"}', TYPES['.json']);
    return send(res, 200, JSON.stringify({ as_of: state.as_of, ...egraSummary(state.egra, state.egraDraws, state.data, q) }), TYPES['.json'], { 'Cache-Control': 'no-cache' });
  }
  // Detailed, public health report for monitoring: per part ok / error / last success, data age, deployed version.
  if (req.method === 'GET' && url.pathname === '/api/health') {
    const ageH = state.data && state.data.refreshed_at ? (Date.now() - Date.parse(state.data.refreshed_at)) / 3600000 : null;
    return send(res, 200, JSON.stringify({
      ok: !!state.data && !state.last_error && ageH !== null && ageH < 26,
      as_of: state.as_of, refreshing: state.refreshing, last_attempt: state.last_attempt, last_error: state.last_error,
      last_refresh: state.last_refresh || null, data_age_hours: ageH === null ? null : +ageH.toFixed(2), parts: state.parts,
      schedule_pkt: schedule(), version: (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 12) || null, started_at: STARTED_AT,
      rule_version: RULE_VERSION,
    }, null, 1), TYPES['.json'], { 'Cache-Control': 'no-cache' });
  }
  if (req.method === 'GET' && url.pathname === '/healthz') {
    return send(res, 200, JSON.stringify({ ok: true, teachers: state.data ? state.data.teachers.length : 0, as_of: state.as_of, last_error: state.last_error }), 'application/json');
  }
  if (req.method === 'POST' && url.pathname === '/api/refresh') {
    if (!REFRESH_TOKEN || req.headers['x-refresh-token'] !== REFRESH_TOKEN) return send(res, 403, 'forbidden', 'text/plain');
    refresh('manual');
    return send(res, 202, 'refresh started', 'text/plain');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
  if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, INDEX_HTML, TYPES['.html'], { 'Cache-Control': 'no-cache' });
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 404, 'not found', 'text/plain');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'not found', 'text/plain');
    const ext = path.extname(file);
    // Page and scripts change with each deploy, so browsers must revalidate them; fonts and images rarely change.
    send(res, 200, buf, TYPES[ext] || 'application/octet-stream',
      { 'Cache-Control': ['.html', '.js', '.css', '.json', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=604800' });
  });
});

try {
  setData(JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')));
  log(`loaded cached data from ${state.as_of}`);
} catch { /* first boot: no cache yet */ }

(async () => {
  try {
    if (await db.init()) {
      log('Postgres connected');
      if (!state.data) {
        const c = await db.loadCache();
        if (c && c.teachers) { setData(c); log(`loaded cached data from Postgres (${c.as_of})`); }
      }
    } else log('DATABASE_URL not set: startup cache is the local file only');
  } catch (e) {
    log(`Postgres unavailable, continuing without it: ${e.message || e}`);
  }
  feedbackStore = FB.createStore({ pool: db.enabled() ? db.getPool() : null, file: path.join(DATA_DIR, 'feedback.json') });
  eventStore = EV.createStore({ pool: db.enabled() ? db.getPool() : null, file: path.join(DATA_DIR, 'events.json') });
  usageStore = US.createStore({ pool: db.enabled() ? db.getPool() : null, file: path.join(DATA_DIR, 'usage.json') });
  kudosStore = KD.createStore({ pool: db.enabled() ? db.getPool() : null, file: path.join(DATA_DIR, 'kudos.json') });
  targetStore = TG.createStore({ pool: db.enabled() ? db.getPool() : null, file: path.join(DATA_DIR, 'targets.json') });
  server.listen(PORT, () => {
    log(`listening on ${PORT}`);
    refresh('startup');
    scheduleDaily();
  });
})();
