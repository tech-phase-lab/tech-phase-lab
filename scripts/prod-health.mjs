#!/usr/bin/env node
// Production health check (owner, Dec 7: from launch on, Claude checks every day that stock prices, news, alerts, earnings, economic
// results, the weekly, RESOLUTE, billing and the rest are not stalled). prod-smoke.mjs asks "does each feature answer with real data";
// this script asks "is each feed still moving", against what the U.S. market calendar says should have happened by now:
//
//   - quotes must be minutes old during the regular session, and carry the last close outside it (Twelve Data has no overnight session);
//   - an earnings release or an economic indicator in the release schedule must be on the site within minutes of its time;
//   - the monitor's own lanes (backups, threads, push, streams, radar refresh, earnings patrol) must be healthy on /health
//     (Dec 7: /health needs a token; set RESEARCH_MONITOR_TOKEN, RESEARCH_API_TOKEN or RESEARCH_CRON_REPORT_TOKEN in the environment).
//
//   node scripts/prod-health.mjs                      public checks only (PRO checks are SKIP)
//   node scripts/prod-health.mjs --state <file>       + PRO / RESOLUTE / billing checks with the HQ audit account's Playwright storage state
//   options: --base https://techphase.app  --monitor <monitor base>  --now <ISO time, for a dry run>  --json
//
// Each line: PASS / WARN / FAIL / SKIP / SESSION, the feature, one Japanese reason. SESSION means the stored sign-in has expired: the PRO
// checks did not run, which is not a site failure (sign in again and re-run). Railway cron jobs and Vercel runtime errors are not readable
// from here; the scheduled check reads them through the Railway and Vercel connectors (see the stored prompt in the PR).
// Read-only: GET requests only, no cookie, token or ticket value is ever printed. Exit code: 1 when any FAIL, else 0 (2 on a usage error).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { memberCookies } from "./prod-smoke.mjs";
import { usMarketSession } from "../lib/research/us-market-session.ts";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---- market calendar (pure) ----

const STEP = 5 * MINUTE;
/** The latest U.S. regular-session close at or before `at` (ms), or null outside the holiday calendar (2026–2027). */
export function lastRegularClose(at) {
  let t = Math.floor(at / STEP) * STEP;
  for (let i = 0; i < 12 * 24 * 6; i++, t -= STEP) {
    const now = usMarketSession(new Date(t)), before = usMarketSession(new Date(t - STEP));
    if (now === null || before === null) return null;
    if (before === "regular" && now !== "regular") return t;
  }
  return null;
}
/** The start (ms) of the regular session `at` is in, or null when it is not in one. */
export function regularOpen(at) {
  if (usMarketSession(new Date(at)) !== "regular") return null;
  let t = Math.floor(at / STEP) * STEP;
  while (usMarketSession(new Date(t - STEP)) === "regular") t -= STEP;
  return t;
}
const etParts = at => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", month: "2-digit", day: "2-digit", hourCycle: "h23" })
  .formatToParts(new Date(at)).map(p => [p.type, p.value]));
/** Spot FX trades from Sunday 17:00 to Friday 17:00 New York time; Dec 25 and Jan 1 are thin or shut, so they are treated as closed. */
export function fxOpen(at) {
  const p = etParts(at), minutes = Number(p.hour) * 60 + Number(p.minute);
  if (`${p.month}-${p.day}` === "12-25" || `${p.month}-${p.day}` === "01-01") return false;
  if (p.weekday === "Sat") return false;
  if (p.weekday === "Sun") return minutes >= 17 * 60 + 30;  // half an hour for the first quotes
  if (p.weekday === "Fri") return minutes < 17 * 60;
  return true;
}

// ---- verdicts (pure: each returns [result, Japanese reason]) ----

const ageMin = (at, now) => Math.round((now - (typeof at === "number" ? at : Date.parse(at))) / MINUTE);
const fmtAge = minutes => minutes < 120 ? `${minutes}分前` : minutes < 2880 ? `${Math.round(minutes / 60)}時間前` : `${Math.round(minutes / 1440)}日前`;
const jst = ms => new Date(ms + 9 * HOUR).toISOString().slice(5, 16).replace("T", " ") + " JST";
const list = value => Array.isArray(value) ? value : [];

export function judgeQuotes(body, now) {
  const quotes = Object.values(body?.quotes ?? {}).filter(q => q && Number.isFinite(Date.parse(q.asOf)) && Number.isFinite(q.price));
  if (quotes.length < 3) return ["FAIL", `株価が取れていません（${quotes.length}銘柄）`];
  const newest = Math.max(...quotes.map(q => Date.parse(q.asOf)));
  const session = usMarketSession(new Date(now));
  if (session === null) return ["WARN", "米国市場カレンダーの範囲外です（us-market-session.ts を延長してください）"];
  const open = regularOpen(now);
  if (open !== null) {
    if (now - open < 15 * MINUTE) return ["PASS", `寄り付き直後（最新 ${fmtAge(ageMin(newest, now))}）`];
    const age = ageMin(newest, now);
    return age <= 20 ? ["PASS", `取引中・最新 ${fmtAge(age)}`] : age <= 60 ? ["WARN", `取引中なのに最新が${fmtAge(age)}`] : ["FAIL", `取引中なのに株価が${fmtAge(age)}から止まっています`];
  }
  const close = lastRegularClose(now);
  if (close === null) return ["WARN", "直近の終値の時刻が分かりません"];
  // Twelve Data's last bar is the 15:59 minute; extended-hours prints may be newer. Overnight trading is not provided.
  return newest >= close - 10 * MINUTE ? ["PASS", `${session === "pre" ? "プレ" : session === "post" ? "アフター" : "休場"}・直近の終値（${jst(close)}）を反映`]
    : ["FAIL", `直近の終値（${jst(close)}）が反映されていません（最新 ${jst(newest)}）`];
}

export function judgeFx(body, now) {
  const q = body?.quotes?.["USD/JPY"];
  if (!q || !Number.isFinite(Date.parse(q.asOf))) return ["FAIL", "ドル円が取れていません"];
  const age = ageMin(q.asOf, now);
  if (!fxOpen(now)) return ["PASS", `為替市場は休み（最新 ${fmtAge(age)}）`];
  return age <= 30 ? ["PASS", `ドル円 最新 ${fmtAge(age)}`] : age <= 120 ? ["WARN", `ドル円が${fmtAge(age)}から更新されていません`] : ["FAIL", `ドル円が${fmtAge(age)}から止まっています`];
}

/** Hours of `from..to` that fall on U.S. trading days (weekends and NYSE holidays do not count). */
export function tradingHours(from, to) {
  let total = 0;
  for (let t = from; t < to; t += 15 * MINUTE) {
    const s = usMarketSession(new Date(t));
    if (s !== "holiday" && !(s === "closed" && ["Sat", "Sun"].includes(etParts(t).weekday))) total += Math.min(15 * MINUTE, to - t);
  }
  return total / HOUR;
}

export function judgeNewest(label, times, now, { warnHours, failHours, trading = true }) {
  const valid = times.map(t => Date.parse(t)).filter(Number.isFinite);
  if (!valid.length) return ["FAIL", `${label}が1件もありません`];
  const newest = Math.max(...valid);
  const hours = trading ? tradingHours(newest, now) : (now - newest) / HOUR;
  const text = `最新 ${fmtAge(ageMin(newest, now))}${trading ? `（取引日で${Math.round(hours)}時間）` : ""}`;
  return hours <= warnHours ? ["PASS", text] : hours <= failHours ? ["WARN", `${label}の更新が遅れています・${text}`] : ["FAIL", `${label}が止まっています・${text}`];
}

const INDICATOR_RESULT = { jobs: "jobs", cpi: "cpi", ppi: "ppi", pce: "pce", adp: "adp", fomc: "fomc" };
const LOOKBACK = 4 * DAY;

/** Economic indicators in the release schedule that came out in the last four days must be on the site 15 minutes later. */
export function judgeEconomic(schedule, results, now) {
  const due = schedule.filter(e => e.kind === "economic" && e.phase === "release" && INDICATOR_RESULT[e.indicator]
    && Date.parse(e.at) <= now - 15 * MINUTE && Date.parse(e.at) >= now - LOOKBACK);
  const upcoming = schedule.filter(e => e.kind === "economic" && Date.parse(e.at) > now && Date.parse(e.at) <= now + DAY);
  const next = upcoming.length ? `・次は${upcoming.map(e => `${e.titleJa ?? e.id} ${jst(Date.parse(e.at))}`).join("、")}` : "";
  const missing = due.filter(e => !list(results).some(r => typeof r?.id === "string" && r.id.startsWith(`${INDICATOR_RESULT[e.indicator]}-`)
    && Math.abs(Date.parse(r.releasedAt) - Date.parse(e.at)) <= 3 * HOUR));
  if (missing.length) return ["FAIL", `発表から15分たっても結果が出ていません: ${missing.map(e => `${e.titleJa ?? e.id}（${jst(Date.parse(e.at))}）`).join("、")}`];
  return ["PASS", `${due.length ? `直近4日の${due.length}件はすべて掲載済み` : "直近4日の予定なし"}${next}`];
}

/** Earnings releases in the schedule: an exact release time must be on the site within 20 minutes (45: FAIL); a "call-close" release
 * (published around the close, time not exact) within 30 / 60 minutes; a release known only by its call by the call's start + 15. */
export function judgeEarnings(schedule, briefs, now) {
  const byTicker = new Map();
  for (const e of schedule) {
    if (e.kind !== "earnings" || !e.ticker) continue;
    const at = Date.parse(e.at);
    if (!(at >= now - LOOKBACK && at <= now)) continue;
    const kind = e.phase === "call" ? "call" : e.id.endsWith("-call-close") ? "approx" : "exact";
    const key = `${e.ticker}:${new Date(at - 12 * HOUR).toISOString().slice(0, 10)}`;
    const known = byTicker.get(key);
    if (!known || (known.kind === "call" && kind !== "call")) byTicker.set(key, { ticker: e.ticker, at, kind, title: e.titleJa ?? e.id });
  }
  const problems = [], warnings = [];
  for (const e of byTicker.values()) {
    const [warn, fail] = e.kind === "exact" ? [20, 45] : e.kind === "approx" ? [30, 60] : [15, 15];
    const from = e.kind === "call" ? e.at - 14 * HOUR : e.at - HOUR;
    const found = list(briefs).some(b => b?.ticker === e.ticker && Date.parse(b.observedAt ?? b.publicAt) >= from && Date.parse(b.observedAt ?? b.publicAt) <= e.at + 12 * HOUR);
    const late = (now - e.at) / MINUTE;
    if (found) continue;
    if (late > fail) problems.push(`${e.ticker}（${jst(e.at)}予定・${Math.round(late)}分経過）`);
    else if (late > warn) warnings.push(`${e.ticker}（${Math.round(late)}分経過）`);
  }
  if (problems.length) return ["FAIL", `決算速報に出ていません: ${problems.join("、")}`];
  if (warnings.length) return ["WARN", `決算速報がまだです: ${warnings.join("、")}`];
  const done = [...byTicker.values()].map(e => e.ticker);
  return ["PASS", done.length ? `直近4日の${[...new Set(done)].join("・")}は掲載済み` : "直近4日の決算予定なし"];
}

/** The monitor's own lanes, from its /health (read with the server token since Dec 7). */
export function judgeMonitor(h, now) {
  const out = [];
  const add = (name, result, reason) => out.push([name, result, reason]);
  if (!h || typeof h !== "object") return [["監視サーバー /health", "FAIL", "応答がありません"]];
  const issues = list(h.health?.issues);
  const cycle = Number(h.lastCycleAgeSeconds);
  add("監視サーバーの巡回", !h.ready || cycle > 300 ? "FAIL" : issues.length ? "WARN" : "PASS",
    !h.ready ? "準備できていません" : cycle > 300 ? `巡回が${Math.round(cycle / 60)}分止まっています` : issues.length ? `注意: ${issues.join(", ")}` : `巡回 ${Math.round(cycle)}秒前・問題なし`);
  const w = h.workerThreads ?? {};
  const dead = [...list(w.dead), ...list(w.failed), ...list(w.notStarted)], failing = list(w.failing);
  add("監視サーバーの処理(スレッド)", dead.length ? "FAIL" : failing.length ? "WARN" : "PASS",
    dead.length ? `止まった処理: ${dead.join(", ")}` : failing.length ? `失敗を繰り返す処理: ${failing.join(", ")}` : `${w.running ?? "?"}/${w.total ?? "?"} 稼働`);
  const b = h.backup ?? {};
  add("監視データのバックアップ", b.status === "ok" && !b.overdue ? "PASS" : b.enabled === false ? "WARN" : "FAIL",
    b.status === "ok" && !b.overdue ? `最後の成功 ${fmtAge(Math.round((b.lastSuccessAgeSeconds ?? 0) / 60))}` : `状態 ${b.status ?? "不明"}${b.lastError ? `（${b.lastError}）` : ""}`);
  add("障害の見張り(incident watch)", h.incidentWatch?.healthy === true ? "PASS" : "FAIL", h.incidentWatch?.healthy === true ? "稼働中" : `止まっています（${h.incidentWatch?.lastError ?? "不明"}）`);
  const p = h.webPush ?? {};
  add("会員へのスマホ通知", p.status === "ready" && !p.pollOverdue && !p.consecutiveFailures ? "PASS" : "FAIL",
    p.status === "ready" && !p.pollOverdue && !p.consecutiveFailures ? `登録端末 ${p.activeDevices ?? 0}・送信ループ正常` : `状態 ${p.status}・遅延 ${p.pollOverdue}・連続失敗 ${p.consecutiveFailures ?? 0}`);
  const n = h.notification ?? {};
  add("運営者への障害通知", n.enabled && !n.lastError ? "PASS" : "FAIL", n.enabled && !n.lastError ? `配信 ${n.delivered ?? 0}/${n.attempts ?? 0}` : `配信が無効か失敗（${n.lastError ?? "無効"}）`);
  for (const [key, label] of [["priceTargetStream", "目標株価の速報ストリーム(監視側)"], ["newsStream", "ニュースの速報ストリーム(監視側)"]]) {
    const s = h[key] ?? {};
    add(label, s.healthy === true ? "PASS" : "FAIL", s.healthy === true ? `読み取り失敗 ${s.readFailures ?? 0}` : `不調（連続失敗 ${s.consecutiveFailures ?? "?"}）`);
  }
  const r = h.radarRefresh ?? {};
  const radarAge = (now - Date.parse(r.checkedAt)) / HOUR;
  add("財務レーダーの定時更新", r.status === "ok" && radarAge <= 16 && !list(r.failures).length ? "PASS" : r.status === "ok" && radarAge <= 30 ? "WARN" : "FAIL",
    `状態 ${r.status ?? "不明"}・最後の更新 ${Number.isFinite(radarAge) ? `${Math.round(radarAge)}時間前` : "不明"}・失敗 ${list(r.failures).length}・遅れ ${list(r.stale).length}`);
  const e = h.earningsPatrol ?? {};
  const problems = Object.entries(e.lastRun?.problems ?? {}).map(([t, codes]) => `${t}:${list(codes).join("/")}`);
  const patrolAge = (now - Date.parse(e.lastRun?.at)) / HOUR;
  add("決算の欄の点検(SEC照合)", e.status !== "running" || !(patrolAge <= 6) ? "FAIL" : problems.length || list(e.reconcile?.differs).length ? "WARN" : "PASS",
    e.status !== "running" || !(patrolAge <= 6) ? `点検が動いていません（最後 ${Number.isFinite(patrolAge) ? `${Math.round(patrolAge)}時間前` : "不明"}）` : problems.length ? `点検で指摘: ${problems.join(", ")}` : `${e.lastRun?.checked ?? "?"}社すべて一致`);
  const s = h.stockNewsIntake ?? {};
  const intakeAge = (now - Date.parse(s.checkedAt)) / MINUTE;
  add("Stock News API の取り込み", s.status === "ok" && intakeAge <= 30 ? "PASS" : "FAIL", `状態 ${s.status ?? "不明"}・最後 ${Number.isFinite(intakeAge) ? fmtAge(Math.round(intakeAge)) : "不明"}`);
  const t = h.companyWireTranslation ?? {};
  add("企業ニュースの翻訳", !t.failingSince && !t.stalledSince && !t.budgetReached ? "PASS" : "FAIL",
    !t.failingSince && !t.stalledSince && !t.budgetReached ? `24時間で${t.calls24h ?? "?"}回/上限${t.dailyLimit ?? "?"}` : `失敗 ${t.failingSince ?? "-"}・停滞 ${t.stalledSince ?? "-"}・上限 ${t.budgetReached ? "到達" : "未"}`);
  const c = h.comparisonWarm ?? {};
  const warmAge = (now - Date.parse(c.checkedAt)) / HOUR;
  add("銘柄比較の事前計算", c.status === "ok" && warmAge <= 3 ? "PASS" : "WARN", `状態 ${c.status ?? "不明"}・最後 ${Number.isFinite(warmAge) ? `${Math.round(warmAge * 60)}分前` : "不明"}`);
  const sec = h.secAccess ?? {};
  add("SECへのアクセス", sec.paused ? "FAIL" : sec.consecutiveFailures > 3 ? "WARN" : "PASS", sec.paused ? `一時停止中（${sec.pausedSeconds}秒）` : `連続失敗 ${sec.consecutiveFailures ?? 0}`);
  const inc = h.incidents ?? {};
  add("未解決の監視インシデント", "PASS", `未解決 ${inc.open ?? "?"} 件（参考・通知済みのもの含む）`);
  return out;
}

// ---- network ----

async function get(url, { cookie, headers = {}, timeout = 45_000 } = {}) {
  const started = Date.now();
  try {
    const response = await fetch(url, { headers: { Accept: "application/json", ...headers, ...(cookie ? { Cookie: cookie } : {}) }, redirect: "manual", signal: AbortSignal.timeout(timeout) });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, body: null, ms: Date.now() - started, error: error?.name === "TimeoutError" ? "時間切れ" : "接続できません" };
  }
}

/** Ask the site for a stream ticket the way a browser page does, then open the monitor's event stream for a few seconds. */
async function streamCheck(base, route) {
  const t = await get(`${base}${route}`, { headers: { Origin: base } });
  if (t.status !== 200 || t.body?.ok !== true || typeof t.body.url !== "string" || typeof t.body.ticket !== "string") return ["FAIL", `入場券が出ません（HTTP ${t.status}）`];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const r = await fetch(t.body.url, { headers: { Authorization: `Bearer ${t.body.ticket}`, Origin: base, Accept: "text/event-stream" }, signal: controller.signal });
    const type = r.headers.get("content-type") ?? "";
    controller.abort();
    return r.status === 200 && type.startsWith("text/event-stream") ? ["PASS", "接続できました"] : ["FAIL", `接続できません（HTTP ${r.status}）`];
  } catch (error) {
    return ["FAIL", controller.signal.aborted ? "8秒以内に応答がありません" : "接続できません"];
  } finally { clearTimeout(timer); }
}

// ---- the run ----

/** Dec 7 (owner): the monitor's /health needs a token. The site's server token (RESEARCH_MONITOR_TOKEN; the monitor calls it
 * RESEARCH_API_TOKEN) or the daily cron's RESEARCH_CRON_REPORT_TOKEN, from the environment; sent to an https monitor (or a local one) only. */
export function monitorHeaders(monitor, env = process.env) {
  const token = ["RESEARCH_MONITOR_TOKEN", "RESEARCH_API_TOKEN", "RESEARCH_CRON_REPORT_TOKEN"].map(k => env[k]?.trim()).find(v => v && !/[\r\n]/.test(v));
  let url;
  try { url = new URL(monitor); } catch { return null; }
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  return token && (url.protocol === "https:" || local) ? { Authorization: `Bearer ${token}` } : null;
}

export async function run({ base, monitor, now, state, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const results = [];
  const add = (group, name, [result, reason]) => results.push({ group, name, result, reason });
  const site = p => get(`${base}${p}`);
  const http = (r, what) => r.error ? ["FAIL", `${what}: ${r.error}`] : r.status !== 200 || !r.body ? ["FAIL", `${what}: HTTP ${r.status}`] : null;
  const session = usMarketSession(new Date(now));
  add("市場", "米国市場の状態", ["PASS", { regular: "通常取引中", pre: "プレマーケット", post: "アフターマーケット", closed: "休場（夜間・週末）", holiday: "米国の祝日" }[session] ?? "カレンダー範囲外"]);

  // Monitor
  const monitorAuth = monitorHeaders(monitor);
  const health = monitorAuth ? await get(`${monitor}/health`, { headers: monitorAuth, timeout: 60_000 }) : null;
  if (!health) add("監視", "監視サーバー /health", ["FAIL", "監視サーバーの合言葉（RESEARCH_MONITOR_TOKEN など）が環境にないため読めません"]);
  else if (http(health, "監視サーバー")) add("監視", "監視サーバー /health", http(health, "監視サーバー"));
  else for (const [name, result, reason] of judgeMonitor(health.body, now)) add("監視", name, [result, reason]);

  // The site's link to the monitor (the "delayed" banner). One delayed read is common for a few seconds: read again after 40 s.
  let fresh = await site("/api/research/freshness");
  if (fresh.body?.status === "delayed") { await sleep(40_000); fresh = await site("/api/research/freshness"); }
  add("サイト", "サイト→監視の接続(遅延表示)", http(fresh, "freshness") ?? (fresh.body.status === "ok" ? ["PASS", "正常（遅延の表示なし）"]
    : fresh.body.status === "delayed" ? ["FAIL", "40秒あけて2回とも「遅れています」の表示"] : ["FAIL", "サイトが監視サーバーに届きません（unreachable）"]));

  // Prices
  const quotes = await site("/api/research/market/quotes?tickers=NVDA,AAPL,MSFT,SPY");
  add("株価", "株価(NVDA・AAPL・MSFT・SPY)", http(quotes, "株価") ?? judgeQuotes(quotes.body, now));
  const snapshot = await site("/api/research/market/snapshot");
  add("株価", "為替(ドル円)", http(snapshot, "マーケット一覧") ?? judgeFx(snapshot.body, now));
  const chart = await site("/api/research/market/chart?ticker=NVDA&range=1m");
  add("株価", "チャート(NVDA 1か月)", http(chart, "チャート") ?? (list(chart.body.bars).length >= 10 ? ["PASS", `${list(chart.body.bars).length}本`] : ["FAIL", `足が${list(chart.body.bars).length}本しかありません`]));

  // News and alerts
  const wire = await site("/api/research/company-wire");
  add("ニュース", "企業ニュース(ホームのLIVE帯)", http(wire, "企業ニュース") ?? judgeNewest("企業ニュース", Object.values(wire.body.items ?? {}).flat().map(i => i?.publishedAt), now, { warnHours: 6, failHours: 12 }));
  const news = await site("/api/research/news");
  add("ニュース", "ハイテク速報(FREE)", http(news, "ハイテク速報") ?? judgeNewest("ハイテク速報",
    ["officialUpdates", "analystUpdates", "marketUpdates", "resultBriefs"].flatMap(k => list(news.body[k])).map(e => e?.observedAt ?? e?.publishedAt), now, { warnHours: 48, failHours: 72 }));
  const targets = await site("/api/research/price-targets");
  add("ニュース", "目標株価", http(targets, "目標株価") ?? judgeNewest("目標株価", list(targets.body.items).map(i => i?.observedAt ?? i?.publishedAt), now, { warnHours: 30, failHours: 72 }));
  add("ニュース", "目標株価の速報ストリーム(接続)", await streamCheck(base, "/api/research/price-targets/stream"));
  add("ニュース", "ニュースの速報ストリーム(接続)", await streamCheck(base, "/api/research/news/stream"));

  // Scheduled releases
  let schedule = [];
  try { schedule = list(JSON.parse(fs.readFileSync(path.join(HERE, "research", "release_schedule.json"), "utf8")).events); } catch { /* reported below */ }
  if (!schedule.length) add("予定", "決算・指標の予定表", ["WARN", "release_schedule.json が読めません"]);
  const months = [...new Set([0, -LOOKBACK].map(d => new Date(now + d).toISOString().slice(0, 7)))];
  const briefs = [];
  let earningsError = null;
  for (const month of months) {
    const r = await site(`/api/research/earnings-results?month=${month}`);
    earningsError ??= http(r, "決算速報");
    briefs.push(...list(r.body?.resultBriefs));
  }
  add("予定", "決算速報(予定どおり掲載)", earningsError ?? judgeEarnings(schedule, briefs, now));
  const econ = await site("/api/research/economic-results");
  add("予定", "経済指標の結果(15分以内)", http(econ, "経済指標") ?? judgeEconomic(schedule, econ.body.eventResults, now));
  const radar = await site("/api/research/radar/freshness");
  add("予定", "財務レーダー(SEC提出との差)", http(radar, "財務レーダー") ?? (radar.body.ok !== true ? ["FAIL", "判定できません"]
    : !list(radar.body.stale).length ? ["PASS", `${radar.body.total}社すべて最新`] : list(radar.body.stale).length <= 3
      ? ["WARN", `遅れ: ${list(radar.body.stale).map(s => `${s.ticker}(${s.code})`).join(", ")}`] : ["FAIL", `${list(radar.body.stale).length}社が遅れています`]));
  const macro = await site("/api/research/macro");
  add("予定", "米国債・原油(FRED)", http(macro, "マクロ") ?? judgeNewest("米国債・原油", list(macro.body.items).map(i => i?.date), now, { warnHours: 6 * 24, failHours: 10 * 24, trading: false }));

  // Member checks
  if (!state) {
    add("PRO", "PRO・RESOLUTE・課金", ["SKIP", "--state がないため未実施"]);
  } else {
    let cookie;
    try { cookie = memberCookies(JSON.parse(fs.readFileSync(state, "utf8")), { base }); await cookie(); }
    catch (error) { cookie = null; add("PRO", "PRO・RESOLUTE・課金", ["SESSION", `点検用アカウントのログインが切れています（${String(error?.message ?? error).slice(0, 80)}）。サイトの障害ではありません`]); }
    if (cookie) {
      const member = async p => get(`${base}${p}`, { cookie: await cookie() });
      const me = await member("/api/research/member");
      if (me.body?.status !== "signed-in") add("PRO", "PRO・RESOLUTE・課金", ["SESSION", "点検用アカウントがログアウト扱いです。サイトの障害ではありません"]);
      else {
        add("PRO", "会員判定(PRO)", me.body.plan === "pro" && me.body.accessExpiresAt > now ? ["PASS", "PRO有効"] : ["FAIL", `plan=${me.body.plan}`]);
        const weekly = await member("/api/research/weekly-issues");
        // The list carries the issue date (YYYY-MM-DD, JST) rather than publishedAt; read either.
        const published = [weekly.body?.issue?.publishedAt, weekly.body?.issue?.date, ...list(weekly.body?.issues).flatMap(i => [i?.publishedAt, i?.date])].filter(Boolean);
        add("PRO", "週刊レポート(最新号)", http(weekly, "週刊") ?? judgeNewest("週刊レポート", published, now, { warnHours: 9 * 24, failHours: 16 * 24, trading: false }));
        const ent = await member("/api/resolute/entitlements");
        // The audit account may hold PRO only: without RESOLUTE the two RESOLUTE checks cannot run (account limit, not a site fault).
        const hasResolute = ent.status === 200 && ent.body?.canUseTools === true;
        if (ent.status === 200 && !hasResolute) add("RESOLUTE", "RESOLUTE（衝撃度ゲージ・利用権）", ["SKIP", "点検用アカウントに RESOLUTE がないため未実施（サイトの障害ではありません）"]);
        else {
        const risk = await member("/api/resolute/risk");
        const today = new Date(now + 9 * HOUR).toISOString().slice(0, 10), yesterday = new Date(now - 15 * HOUR).toISOString().slice(0, 10);
        // The Shock Gauge edition is published at 08:20 JST every day; before 08:50 JST yesterday's edition is still the latest.
        const expected = new Date(now + 9 * HOUR).toISOString().slice(11, 16) >= "08:50" ? today : yesterday;
        add("RESOLUTE", "衝撃度ゲージ(今日の号)", http(risk, "衝撃度") ?? (risk.body.state === "failed" ? ["FAIL", "更新に失敗した号です"]
          : risk.body.date >= expected && list(risk.body.articles).length ? ["PASS", `${risk.body.date}号・${list(risk.body.articles).length}本`]
            : ["FAIL", `最新が${risk.body.date ?? "なし"}号（${expected}号が出ているはず）・状態 ${risk.body.state}`]));
        add("RESOLUTE", "RESOLUTE 利用権", http(ent, "利用権") ?? (ent.body.canUseTools === true ? ["PASS", "利用可"] : ["FAIL", "利用できません"]));
        }
        const billing = await member("/api/research/billing/live/status");
        add("課金", "課金サービス(本番)の応答", billing.status === 200 && billing.body && !billing.body.error ? ["PASS", `応答 ${billing.ms}ms`]
          : ["FAIL", `HTTP ${billing.status}${billing.body?.error ? `（${billing.body.error}）` : ""}`]);
        const deep = await member("/api/research/deep-analysis");
        add("PRO", "深掘り分析", http(deep, "深掘り") ?? (list(deep.body.items).length ? ["PASS", `${list(deep.body.items).length}件`] : ["FAIL", "0件"]));
      }
    }
  }
  add("外部", "Railway の定期ジョブ・Vercel のエラー率", ["SKIP", "このスクリプトでは見られません（定期チェックでコネクタから確認）"]);
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const option = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  if (args.includes("--help")) { console.log("usage: node scripts/prod-health.mjs [--state <storage-state.json>] [--base <url>] [--monitor <url>] [--now <ISO>] [--json]"); return 0; }
  const base = (option("base") ?? process.env.PROD_SMOKE_BASE ?? "https://techphase.app").replace(/\/$/, "");
  const monitor = (option("monitor") ?? process.env.PROD_HEALTH_MONITOR ?? "https://research-monitor-staging-research-staging.up.railway.app").replace(/\/$/, "");
  const now = option("now") ? Date.parse(option("now")) : Date.now();
  if (!Number.isFinite(now)) { console.error("prod-health: --now is not a time"); return 2; }
  const results = await run({ base, monitor, now, state: option("state") ?? process.env.PROD_SMOKE_STATE });
  const count = k => results.filter(r => r.result === k).length;
  if (args.includes("--json")) console.log(JSON.stringify({ base, at: new Date(now).toISOString(), results }, null, 1));
  else {
    for (const r of results) console.log(`${r.result.padEnd(7)} [${r.group}] ${r.name} — ${r.reason}`);
    console.log(`\nPASS ${count("PASS")} / WARN ${count("WARN")} / FAIL ${count("FAIL")} / SKIP ${count("SKIP")}${count("SESSION") ? " / SESSION（要再ログイン）" : ""} — ${base} ${jst(now)}`);
  }
  return count("FAIL") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }, error => { console.error(`prod-health: ${error?.message ?? error}`); process.exitCode = 2; });
}
