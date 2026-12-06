/** The daily logo batch (owner, Dec 6): stocks opened from the stock search without a logo tile get one, made once a day with the same pipeline
 * as every other logo. Reads the list the site's server leaves on the monitor (lib/research/logo-requests.ts → POST /logos/wanted;
 * scripts/research/logo_requests.py), keeps the tickers still without a tile, then runs fetch_logos.mts and normalize_logos.py for those only:
 * new tiles go to public/logos and are added to STOCK_LOGOS (lib/research/stock-logos.ts); every tile already there is kept as it is.
 *
 * Usage (from the repository root): node --experimental-strip-types scripts/logos/daily_logos.mts <work dir> [TICKER ...]
 * Without tickers it reads the list from LOGOS_WANTED_URL — the site's public route (https://techphase.app/api/research/logos/wanted), which
 * reads the monitor with the site's own server token, so the daily GitHub Actions job (.github/workflows/daily-logos.yml) needs no secret —
 * or else from the monitor itself (RESEARCH_MONITOR_URL and RESEARCH_MONITOR_TOKEN). The tiles reach the site with the next deploy of the
 * changed files; this script never commits, pushes or deploys (the workflow opens a pull request). */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STOCK_LOGOS } from "../../lib/research/stock-logos.ts";

export const MAX_PER_RUN = 200;

/** The tickers the monitor holds, most asked first. */
export async function wantedTickers(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Promise<string[]> {
  if (env.LOGOS_WANTED_URL) {
    const url = new URL(env.LOGOS_WANTED_URL);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("LOGOS_WANTED_URL must be https");
    const response = await fetcher(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const body = await response.json().catch(() => null) as { ok?: boolean; tickers?: unknown; available?: boolean } | null;
    if (!response.ok || !body?.ok || !Array.isArray(body.tickers)) throw new Error(`site answered ${response.status}`);
    if (body.available === false) console.log("the site could not read the monitor's list (not deployed yet, or unreachable): nothing to make");
    return body.tickers.filter((t): t is string => typeof t === "string");
  }
  if (!env.RESEARCH_MONITOR_URL || !env.RESEARCH_MONITOR_TOKEN) throw new Error("LOGOS_WANTED_URL, or RESEARCH_MONITOR_URL and RESEARCH_MONITOR_TOKEN, are needed");
  const url = new URL(env.RESEARCH_MONITOR_URL);
  url.pathname = `${url.pathname.replace(/\/$/, "")}/logos/wanted/list`; url.search = ""; url.hash = "";
  const response = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${env.RESEARCH_MONITOR_TOKEN}`, "Content-Type": "application/json" },
    body: "{}", signal: AbortSignal.timeout(15_000) });
  const body = await response.json().catch(() => null) as { ok?: boolean; tickers?: unknown } | null;
  if (!response.ok || !body?.ok || !Array.isArray(body.tickers)) throw new Error(`monitor answered ${response.status}`);
  return body.tickers.filter((t): t is string => typeof t === "string");
}

/** The tickers to make today: valid, still without a tile, at most MAX_PER_RUN. */
export const dueTickers = (wanted: string[], have: ReadonlySet<string> = STOCK_LOGOS) =>
  [...new Set(wanted.map(t => t.toUpperCase()).filter(t => /^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(t) && !have.has(t)))].slice(0, MAX_PER_RUN);

async function main(dir: string | undefined, asked: string[]) {
  if (!dir) throw new Error("usage: daily_logos.mts <work dir> [TICKER ...]");
  const work = resolve(dir);
  const due = dueTickers(asked.length ? asked : await wantedTickers());
  if (!due.length) { console.log("no new tickers"); return; }
  mkdirSync(work, { recursive: true });
  const root = fileURLToPath(new URL("../../", import.meta.url));
  execFileSync(process.execPath, ["--experimental-strip-types", "scripts/logos/fetch_logos.mts", work, ...due], { cwd: root, stdio: "inherit" });
  execFileSync("python3", ["-I", "scripts/logos/normalize_logos.py", work, "public/logos"], { cwd: root, stdio: "inherit" });
  const report = JSON.parse(readFileSync(`${work}/report.json`, "utf8")) as Record<string, string>;
  const made = Object.entries(report).filter(([, how]) => !how.startsWith("initials")).map(([t]) => t);
  console.log(`made ${made.length} of ${due.length}: ${made.join(" ") || "—"}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv[2], process.argv.slice(3));
