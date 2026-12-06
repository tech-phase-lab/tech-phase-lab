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

/** The tickers still waiting for a tile, as the public route /api/research/logos/wanted answers them (owner, Dec 6: the daily job runs on
 * GitHub Actions without any secret, so it reads this list from the site, and the site reads the monitor with its own server token).
 * Tickers only, valid ones without a tile, at most MAX_WANTED. Never throws: with no monitor configured, a monitor that does not have
 * /logos/wanted/list yet (the site deploys from main before the monitor's next deploy), or any failure, the list is empty and `available`
 * is false. */
export const MAX_WANTED = 200;
export async function readWantedLogos(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Promise<{ tickers: string[]; available: boolean }> {
  const none = { tickers: [], available: false };
  if (!env.RESEARCH_MONITOR_URL || !env.RESEARCH_MONITOR_TOKEN) return none;
  try {
    const url = new URL(env.RESEARCH_MONITOR_URL);
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== "https:" && !(env.NODE_ENV !== "production" && local))) return none;
    url.pathname = `${url.pathname.replace(/\/$/, "")}/logos/wanted/list`; url.search = ""; url.hash = "";
    const response = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${env.RESEARCH_MONITOR_TOKEN}`, "Content-Type": "application/json" },
      body: "{}", cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return none;
    const text = await response.text();
    if (text.length > 64_000) return none;
    const body = JSON.parse(text) as { ok?: boolean; tickers?: unknown } | null;
    if (!body?.ok || !Array.isArray(body.tickers)) return none;
    const tickers = [...new Set(body.tickers.filter((t): t is string => typeof t === "string").map(t => t.toUpperCase()))]
      .filter(t => /^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(t) && !STOCK_LOGOS.has(t)).slice(0, MAX_WANTED);
    return { tickers, available: true };
  } catch { return none; }
}
