/** Downloads the logo candidates for scripts/logos/normalize_logos.py: <dir>/fmp/<TICKER>, <dir>/td/<TICKER> and <dir>/tickers.json.
 * Usage: fetch_logos.mts <dir> [TICKER ...]. Without tickers: every stock the site shows (site_tickers.mts, owner Dec 6) and every ticker of
 * stock-logo-domains.ts; a Capital Map holding listed only outside the U.S. is left out (its local ticker is not the sources' U.S. symbol). */
import { LOGO_DOMAINS } from "../../lib/research/stock-logo-domains.ts";
import { siteTickers } from "./site_tickers.mts";
import { mkdirSync, writeFileSync } from "node:fs";
const out = process.argv[2];
const asked = process.argv.slice(3).map(t => t.toUpperCase());
const tickers = asked.length ? [...new Set(asked)] : [...new Set([...siteTickers().filter(t => !t.foreign).map(t => t.ticker), ...Object.keys(LOGO_DOMAINS)])];
for (const dir of ["fmp", "td"]) mkdirSync(`${out}/${dir}`, { recursive: true });
writeFileSync(`${out}/tickers.json`, JSON.stringify(tickers));
const blocked = new Map<string, string>();
let i = 0;
async function get(url: string, path: string) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(10000) }); const ty = r.headers.get("content-type") ?? "";
    if (r.ok && ty.startsWith("image/")) writeFileSync(path, Buffer.from(await r.arrayBuffer()));
    else if (r.status === 403 || r.status === 407) blocked.set(new URL(url).host, `HTTP ${r.status}`); }
  catch (error) { blocked.set(new URL(url).host, error instanceof Error ? error.message : String(error)); }
}
async function worker() { while (i < tickers.length) { const t = tickers[i++];
  if (LOGO_DOMAINS[t]) await get(`https://api.twelvedata.com/logo/${LOGO_DOMAINS[t]}`, `${out}/td/${t}`);
  await get(`https://financialmodelingprep.com/image-stock/${t}.png`, `${out}/fmp/${t}`); } }
await Promise.all(Array.from({ length: 8 }, worker));
// A host the network refused (or that timed out) is reported, never hidden: its tickers then fall back to the other source or to letters.
writeFileSync(`${out}/blocked.json`, JSON.stringify(Object.fromEntries(blocked), null, 1));
console.log(tickers.length, blocked.size ? `blocked: ${[...blocked].map(([h, w]) => `${h} (${w})`).join(", ")}` : "");
