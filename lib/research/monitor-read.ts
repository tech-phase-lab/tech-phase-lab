import { createSharedRead } from "./shared-read.ts";

/** The site's reads of the Railway monitor's public feeds (/news, /company-wire, …), with the address and server token checks every
 * route used (RESEARCH_MONITOR_URL / RESEARCH_MONITOR_TOKEN; HTTPS only, no credentials in the address).
 *
 * Launch load (Dec 16): every page opened /api/research/news and /api/research/company-wire two to four times, each FREE answer read both
 * feeds, and the news panels poll every 5 seconds, so the monitor (one process) received one read per visitor and per poll. On Vercel
 * the reads are now shared by everything an instance serves (lib/research/shared-read.ts): at most one read per feed every
 * FRESH_MS per instance, whatever the number of visitors, and the last good copy (at most LAST_GOOD_MS old) when the monitor does not
 * answer, instead of an empty screen. A local run and the tests (no VERCEL variable) read the monitor on every call, as before.
 * The answer is the parsed JSON; callers must not modify it (the routes build new objects from it). */
export type MonitorFeed = "news" | "research-notes" | "company-wire" | "earnings-results" | "economic-results" | "economic-history" | "company-dives" | "price-targets";

/** The monitor recomputes /news at most every 2 seconds (RESEARCH_NEWS_CACHE_SECONDS); a shorter copy here would not be newer. */
export const FRESH_MS = 2_000;
/** While one read is running, a copy this young is answered at once instead of waiting behind it. */
export const BUSY_MS = 15_000;
/** A monitor outage or restart (a deploy takes about a minute) shows the last good copy for up to ten minutes. */
export const LAST_GOOD_MS = 10 * 60_000;

const shared = createSharedRead<unknown>({ freshMs: FRESH_MS, busyMs: BUSY_MS, lastGoodMs: LAST_GOOD_MS });
export const sharingEnabled = () => !!process.env.VERCEL;

export function monitorUrl(path: MonitorFeed, search: Record<string, string> = {}): { url: URL; token: string } {
  const base = process.env.RESEARCH_MONITOR_URL;
  const token = process.env.RESEARCH_MONITOR_TOKEN;
  if (!base || !token) throw new Error("Not configured");
  const url = new URL(base);
  if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) throw new Error("Invalid monitor");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${path}`; url.search = ""; url.hash = "";
  if (path === "news" && process.env.VERCEL_ENV === "preview") url.searchParams.set("originalPreview", "1");
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return { url, token };
}

async function readOnce(path: MonitorFeed, maxBytes: number, timeoutMs: number, search: Record<string, string>): Promise<unknown> {
  const { url, token } = monitorUrl(path, search);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error("Unavailable");
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error("Oversized response");
  return JSON.parse(text);
}

/** One parsed monitor feed. Throws when it cannot be read and no last good copy is left (the routes then answer 503 as before). */
export async function readMonitorFeed(path: MonitorFeed, maxBytes: number, timeoutMs: number, search: Record<string, string> = {}): Promise<unknown> {
  if (!sharingEnabled()) return readOnce(path, maxBytes, timeoutMs, search);
  // The address (with its query) and the size limit are the key: a caller with a smaller limit never receives a larger copy.
  const key = `${monitorUrl(path, search).url.pathname}?${new URLSearchParams(search).toString()}|${process.env.VERCEL_ENV === "preview" ? "p" : ""}|${maxBytes}`;
  return shared.read(key, () => readOnce(path, maxBytes, timeoutMs, search));
}

/** Tests only. */
export const clearSharedMonitorReads = () => shared.clear();
