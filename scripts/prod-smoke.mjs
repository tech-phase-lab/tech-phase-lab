#!/usr/bin/env node
// Production smoke check (Nov 30 sweep). The deep-analysis panel was hidden from every PRO member from Oct 11 to Nov 30 because the
// monitor answered 404, the site answered 503 and the panel rendered nothing; no check looked at the data itself. This script reads
// each important feature the way the site does and prints one PASS / FAIL line per feature, based on real data coming back, not on
// the status code alone.
//
//   node scripts/prod-smoke.mjs --state <Playwright storage state of the HQ audit account>   (or PROD_SMOKE_STATE=<path>)
//   options: --base https://techphase.app   --only <substring>   --json
//
// Read-only: GET requests only, nothing is written, nothing is bought. Without a state file only the anonymous checks run (member
// checks are reported as SKIP). The storage state is read, never changed; no cookie, token or header value is ever printed.
// Exit code: 0 when every check passed, 1 when any failed, 2 on a usage error. An expired sign-in is SESSION (not a failure).
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const BASE = (option("base") ?? process.env.PROD_SMOKE_BASE ?? "https://techphase.app").replace(/\/$/, "");
const STATE = option("state") ?? process.env.PROD_SMOKE_STATE;
const ONLY = option("only");
const JSON_OUT = args.includes("--json");
const PAUSE_MS = 700; // one request at a time, well under the site's per-address limits
const DAY = 86_400_000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const ageDays = value => (Date.now() - Date.parse(value)) / DAY;
const len = value => Array.isArray(value) ? value.length : 0;
/** Number of entries in an object of lists (company-wire: { TICKER: [items] }). */
const listsLen = value => value && typeof value === "object" ? Object.values(value).reduce((n, v) => n + len(v), 0) : 0;

/** Clerk's session token lasts 60 s and a browser page renews it about every 50 s. Dec 2: the cookie was renewed once at the start, and
 * the RESOLUTE checks, which run about a minute later at the end of the list, failed (entitlements 503, risk and notification settings
 * 401) with an expired token while the same calls from a member's page succeeded. A token older than this is renewed before a request. */
export const TOKEN_RENEW_AFTER_MS = 40_000;

/** The member's cookies: a fresh session token from Clerk's frontend API with the stored client cookie (a stored session token lasts
 * one minute). Returns an async function giving a Cookie header value, renewed when the token is older than TOKEN_RENEW_AFTER_MS;
 * it is only ever sent to the site and to its own Clerk host, never printed. */
export function memberCookies(state, { base = BASE, fetchImpl = fetch, now = Date.now } = {}) {
  const cookies = Array.isArray(state.cookies) ? state.cookies : [];
  const client = cookies.find(c => c.name === "__client" && /(^|\.)clerk\./.test(c.domain ?? ""));
  const session = cookies.find(c => c.name === "__session");
  if (!client || !session) throw new Error("the state file has no Clerk sign-in (sign in again with the HQ login script)");
  const payload = JSON.parse(Buffer.from(session.value.split(".")[1] ?? "", "base64url").toString("utf8"));
  if (typeof payload.sid !== "string") throw new Error("the stored session has no session id");
  const host = client.domain.replace(/^\./, "");
  const site = new URL(base).hostname;
  let current = null;
  return async () => {
    if (current && now() - current.at < TOKEN_RENEW_AFTER_MS) return current.cookie;
    const response = await fetchImpl(`https://${host}/v1/client/sessions/${encodeURIComponent(payload.sid)}/tokens`, {
      method: "POST", headers: { Cookie: `__client=${client.value}`, Origin: base }, signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || typeof body?.jwt !== "string") throw new Error(`Clerk did not renew the session (HTTP ${response.status}); sign in again`);
    const parts = [];
    for (const c of cookies) {
      const domain = (c.domain ?? "").replace(/^\./, "");
      if (domain !== site && !site.endsWith(`.${domain}`)) continue;
      if (/^__session(_|$)/.test(c.name)) parts.push(`${c.name}=${body.jwt}`);
      else if (/^__client_uat(_|$)/.test(c.name)) parts.push(`${c.name}=${c.value}`);
    }
    current = { at: now(), cookie: parts.join("; ") };
    return current.cookie;
  };
}

async function get(path, cookie) {
  const started = Date.now();
  try {
    const response = await fetch(BASE + path, { headers: { Accept: "application/json", ...(cookie ? { Cookie: cookie } : {}) }, redirect: "manual", signal: AbortSignal.timeout(45_000) });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, bytes: text.length, body, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, bytes: 0, body: null, ms: Date.now() - started, error: error?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

/** FRED publishes Treasury yields the next business day and WTI about a week late, so: older than 6 days (yields) or 10 days (WTI). */
const macroStale = item => ageDays(item.date) > (item.id === "DCOILWTICO" ? 10 : 6);

// Each check: the feature's name, who reads it, the path, and a test returning "" when the data is real or the reason when it is not.
const T = ["NVDA", "MRVL", "CRDO", "AAPL"];
const month = isoDay().slice(0, 7), lastMonth = isoDay(-28).slice(0, 7);
const CHECKS = [
  // ---- anonymous (FREE / public pages) ----
  ["会員判定(未ログイン)", "anon", "/api/research/member", b => b?.status === "signed-out" ? "" : `status=${b?.status}`],
  ["監視の稼働(freshness)", "anon", "/api/research/freshness", b => b?.status !== "ok" ? `status=${b?.status}` : ageDays(b.lastCycleAt) * 24 * 60 > 30 ? `last cycle ${b.lastCycleAt}` : ""],
  ["ハイテク速報(FREE)", "anon", "/api/research/news", b => b?.ok !== true ? "not ok" : len(b.resultBriefs) + len(b.eventResults) + len(b.analystUpdates) + len(b.officialUpdates) === 0 ? "no stories at all" : ""],
  ["企業の公式発表(FREE)", "anon", "/api/research/company-wire", b => listsLen(b?.items) ? "" : "no items"],
  ["決算速報の結果(今月/先月)", "anon", `/api/research/earnings-results?month=${month}`, async b => len(b?.resultBriefs) ? "" : len((await get(`/api/research/earnings-results?month=${lastMonth}`)).body?.resultBriefs) ? "" : "no results this month or last"],
  ["経済指標の結果", "anon", "/api/research/economic-results", b => len(b?.eventResults) ? "" : "no results"],
  ["経済指標の推移", "anon", "/api/research/economic-history", b => b?.series && Object.keys(b.series).length ? "" : "no series"],
  ["監視銘柄の直近決算", "anon", "/api/research/company-earnings", b => !b?.monitorRead ? "monitor not read" : !len(b.companies) ? "no companies" : b.companies.some(c => c.missing) ? `missing: ${b.companies.filter(c => c.missing).map(c => c.ticker).join(",")}` : ""],
  ["米国債・原油(マーケット)", "anon", "/api/research/macro", b => len(b?.items) < 3 ? `items=${len(b?.items)}` : b.items.some(macroStale) ? `stale: ${b.items.filter(macroStale).map(i => `${i.id} ${i.date}`).join(", ")}` : ""],
  ["マーケット一覧(snapshot)", "anon", "/api/research/market/snapshot", b => b?.quotes && Object.keys(b.quotes).length ? "" : "no quotes"],
  ["株価(4銘柄)", "anon", `/api/research/market/quotes?tickers=${T.join(",")}`, b => { const q = b?.quotes ?? {}; const miss = T.filter(t => !(q[t] && Number.isFinite(q[t].price ?? q[t].close))); return miss.length ? `no price: ${miss.join(",")}` : ""; }],
  ["チャート(NVDA 1か月)", "anon", "/api/research/market/chart?ticker=NVDA&range=1m", b => len(b?.bars) >= 10 ? "" : `bars=${len(b?.bars)}`],
  ["期間騰落の基準(NVDA)", "anon", "/api/research/market/period-bases?ticker=NVDA", b => b?.bases?.["1w"] && b.bases["1y"] ? "" : "no bases"],
  ["指標(EPS・時価総額 NVDA)", "anon", "/api/research/market/facts?ticker=NVDA", b => Number.isFinite(b?.facts?.marketCap) && Number.isFinite(b?.facts?.eps) ? "" : "no facts"],
  ["レバレッジETF", "anon", "/api/research/market/leveraged", b => len(b?.rows) ? "" : "no rows"],
  ["目標株価", "anon", "/api/research/price-targets", b => len(b?.items) ? "" : "no items"],
  ["財務レーダー(FREE 半導体)", "anon", "/api/research/radar?genre=semis", b => len(b?.radar?.dots) ? "" : "no dots"],
  ["財務レーダーの更新遅れ", "anon", "/api/research/radar/freshness", b => b?.ok !== true ? "not ok" : len(b.stale) ? `stale: ${b.stale.map(s => `${s.ticker}:${s.code}`).join(",")}` : ""],
  ["資本マップ(13F)", "anon", "/api/research/capital-map?ids=all", b => b?.holdings && Object.values(b.holdings).some(h => len(h?.current?.holdings ?? h?.current)) ? "" : "no holdings"],
  ["連関マップ(NVDA無料サンプル)", "anon", "/api/research/chain-map?ticker=NVDA", b => b?.chain ? "" : "no chain"],
  ["銘柄ページ(NVDA)", "anon", "/api/research/stocks?ticker=NVDA", b => b?.profile ? "" : "no profile"],
  ["銘柄検索", "anon", "/api/research/stocks?q=nvidia", b => len(b?.results) ? "" : "no results"],
  // ---- PRO + RESOLUTE member (HQ audit account) ----
  ["会員判定(PRO)", "member", "/api/research/member", b => b?.status === "signed-in" && b.plan === "pro" && b.accessExpiresAt > Date.now() ? "" : `status=${b?.status} plan=${b?.plan}`],
  ["深掘り分析(PRO)", "member", "/api/research/deep-analysis", b => len(b?.items) ? "" : "no analyses"],
  ["ハイテク速報(PRO)", "member", "/api/research/news", b => b?.ok !== true ? "not ok" : len(b.resultBriefs) + len(b.eventResults) + len(b.analystUpdates) + len(b.officialUpdates) === 0 ? "no stories at all" : ""],
  ["企業の公式発表(PRO)", "member", "/api/research/company-wire", b => listsLen(b?.items) ? "" : "no items"],
  ["銘柄比較(NVDA・AMD)", "member", "/api/research/compare?tickers=NVDA,AMD", b => len(b?.result?.companies) === 2 ? "" : "no comparison"],
  ["銘柄比較(MRVL・CRDO)", "member", "/api/research/compare?tickers=MRVL,CRDO", b => len(b?.result?.companies) === 2 ? "" : "no comparison"],
  ...["MRVL", "CRDO", "AAPL"].map(t => [`連関マップ(${t})`, "member", `/api/research/chain-map?ticker=${t}`, b => b?.chain ? "" : "no chain"]),
  ["テーマランキング", "member", "/api/research/themes?group=all", b => len(b?.stocks) ? "" : "no stocks"],
  ["財務レーダー(PRO 通信)", "member", "/api/research/radar?genre=network", b => b?.radar?.tier === "pro" && len(b.radar.dots) ? "" : `tier=${b?.radar?.tier}`],
  ["クジラ(機関・空売り・インサイダー・自社株買い)", "member", "/api/research/whales", b => { const empty = ["institutional", "short", "insiders", "buybacks"].filter(k => !len(b?.[k])); return empty.length ? `empty: ${empty.join(",")}` : ""; }],
  ["トレジャーハント(割安チェック)", "member", "/api/research/value-check", b => len(b?.universes?.all?.items) ? "" : "no items"],
  ["監視銘柄の決算(PRO)", "member", "/api/research/watch-earnings", b => b?.status === "ready" && b.snapshot ? "" : `status=${b?.status}`],
  ["ノートの今週(4銘柄)", "member", `/api/research/notebook-week?tickers=${T.join(",")}`, b => b?.covered > 0 ? "" : `covered=${b?.covered}`],
  ["ポートフォリオの株価", "member", "/api/research/portfolio/quotes?tickers=NVDA,AAPL", b => b?.quotes?.NVDA?.close > 0 && b.usdJpy > 0 ? "" : "no quotes"],
  ["ポートフォリオの為替履歴", "member", "/api/research/portfolio/fx-history", b => len(b?.dates) ? "" : "no history"],
  ["コラム・ノート", "member", "/api/research/posts", b => len(b?.items) ? "" : "no posts"],
  ["週刊レポート", "member", "/api/research/weekly-issues", b => len(b?.issues) || b?.latest ? "" : "no issues"],
  ["Q&A", "member", "/api/research/questions", b => b?.ok === true ? "" : "not ok"],
  ["お気に入り・保存", "member", "/api/research/saved", b => b?.ok === true ? "" : "not ok"],
  ["通知設定(PRO)", "member", "/api/research/notifications", b => b?.enabled === true && b.pro === true ? "" : `enabled=${b?.enabled} pro=${b?.pro}`],
  ["RESOLUTE 利用権", "member", "/api/resolute/entitlements", b => b?.canUseTools === true ? "" : "cannot use tools"],
  ["RESOLUTE 衝撃度ゲージ", "member", "/api/resolute/risk", b => len(b?.articles) && b.state !== "failed" ? "" : `state=${b?.state} articles=${len(b?.articles)}`],
  ["RESOLUTE 通知設定", "member", "/api/resolute/notification-settings", b => b?.settings ? "" : "no settings"],
];

async function main() {
  if (args.includes("--help")) { console.log("usage: node scripts/prod-smoke.mjs [--state <storage-state.json>] [--base <url>] [--only <text>] [--json]"); return 0; }
  let memberCookie = null, cookie = null, memberProblem = STATE ? "" : "no --state given";
  if (STATE) {
    try { memberCookie = memberCookies(JSON.parse(fs.readFileSync(STATE, "utf8"))); cookie = await memberCookie(); } catch (error) { memberProblem = error.message; }
  }
  const results = [];
  for (const [name, who, path, test] of CHECKS) {
    if (ONLY && !name.includes(ONLY) && !path.includes(ONLY)) continue;
    // Dec 7: an expired stored sign-in is not a site failure: SESSION, not counted as FAIL (sign in again and re-run the PRO checks).
    if (who === "member" && !cookie) { results.push({ name, who, path, result: memberProblem === "no --state given" ? "SKIP" : "SESSION", reason: memberProblem }); continue; }
    if (who === "member") {
      try { cookie = await memberCookie(); } catch (error) { results.push({ name, who, path, result: "SESSION", reason: error.message }); continue; }
    }
    const r = await get(path, who === "member" ? cookie : null);
    let reason = r.error ?? (r.status !== 200 ? `HTTP ${r.status}` : r.body === null ? "not JSON" : "");
    if (!reason) { try { reason = await test(r.body); } catch (error) { reason = `unexpected shape (${error?.message ?? "error"})`; } }
    results.push({ name, who, path, result: reason ? "FAIL" : "PASS", reason, status: r.status, bytes: r.bytes, ms: r.ms });
    await sleep(PAUSE_MS);
  }
  if (JSON_OUT) console.log(JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 1));
  else for (const r of results) console.log(`${r.result.padEnd(4)} ${r.who === "member" ? "PRO " : "FREE"} ${r.name} — ${r.path}${r.reason ? ` — ${r.reason}` : ""}${r.status !== undefined ? ` (HTTP ${r.status}, ${r.bytes} bytes)` : ""}`);
  const failed = results.filter(r => r.result === "FAIL").length;
  const skipped = results.filter(r => r.result === "SKIP").length, session = results.filter(r => r.result === "SESSION").length;
  if (!JSON_OUT) console.log(`\n${results.length - failed - skipped - session} PASS / ${failed} FAIL / ${skipped} SKIP${session ? ` / ${session} SESSION（点検用アカウントのログイン切れ・サイトの障害ではありません）` : ""} — ${BASE} ${new Date().toISOString()}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }, error => { console.error(`prod-smoke: ${error?.message ?? error}`); process.exitCode = 2; });
}
