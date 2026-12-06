import { STOCK_LOGOS } from "./stock-logos.ts";

/** A stock opened from the stock search that has no logo tile yet (owner, Dec 6) is told to the monitor (scripts/research/logo_requests.py,
 * POST /logos/wanted), which keeps the list; once a day scripts/logos/daily_logos.mts makes those tiles with the same pipeline
 * (fetch_logos.mts → normalize_logos.py) and adds them. Nothing waits for it, a failure changes nothing, and each ticker is sent at most once a
 * day per instance. */
const told = new Map<string, number>();
const DAY_MS = 86_400_000;
export async function requestMissingLogo(ticker: string, env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch, now = Date.now()): Promise<boolean> {
  const t = ticker.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(t) || STOCK_LOGOS.has(t) || now - (told.get(t) ?? -Infinity) < DAY_MS) return false;
  if (!env.RESEARCH_MONITOR_URL || !env.RESEARCH_MONITOR_TOKEN) return false;
  told.set(t, now);
  try {
    const url = new URL(env.RESEARCH_MONITOR_URL);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/logos/wanted`; url.search = ""; url.hash = "";
    await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${env.RESEARCH_MONITOR_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tickers: [t] }), cache: "no-store", signal: AbortSignal.timeout(3000) });
    return true;
  } catch { return false; }
}
