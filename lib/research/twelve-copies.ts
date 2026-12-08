import "server-only";
import type { DurableStore, Entry } from "./twelve-budget.ts";
import { decodeValue, encodeValue } from "./twelve-copies-wire.ts";
export { COMPARE_READ_ATTEMPTS, READ_TIMEOUT_MS, WRITE_ATTEMPTS, WRITE_TIMEOUT_MS } from "./twelve-copies-wire.ts";

/** Durable copies of the costly Twelve Data answers, kept by the Railway monitor (scripts/research/twelve_copies.py, POST /twelve/copies/get
 * and /twelve/copies/put) at the site's existing monitor address and server token (RESEARCH_MONITOR_URL / RESEARCH_MONITOR_TOKEN).
 *
 * Production, Nov 26: the Next.js data cache (Vercel's Runtime Cache, which Vercel describes as ephemeral and regional) lost the comparison's
 * daily statistics copies within hours. ASML and AVNT, stored at 00:21 UTC, and UNFI, stored at 03:30, were all missing at 08:00–08:05.
 * YUM (05:35) and SONO (07:51) were still there. The entries are about 2 KB, far below the 2 MB entry limit, and nothing in the site revalidates
 * a tag or a path. A lost copy cost 50 credits again on a member's request, and those refusals starved the warm job. The runtime cache stays the fast
 * first read; these copies are what is left when it has lost one. Any failure here is a miss and never an error. */

/** The kinds kept here (scripts/research/twelve_copies.py KINDS; a test keeps them equal). */
export const DURABLE_KINDS = ["compare-statistics", "compare-statements", "compare-series", "md-facts-stats-v2", "md-facts-next-earnings-v2", "portfolio-splits"] as const;
export type DurableKind = (typeof DURABLE_KINDS)[number];
const isKind = (name: string): name is DurableKind => (DURABLE_KINDS as readonly string[]).includes(name);

/** The monitor's address for `path`, or null when it is not configured (the same rules as the allocator's lease). */
export function monitorEndpoint(path: string): { url: URL; token: string } | null {
  const base = process.env.RESEARCH_MONITOR_URL, token = process.env.RESEARCH_MONITOR_TOKEN;
  if (!base || !token) return null;
  try {
    const url = new URL(base);
    if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) return null;
    url.pathname = `${url.pathname.replace(/\/$/, "")}${path}`; url.search = ""; url.hash = "";
    return { url, token };
  } catch { return null; }
}

/** One request to the monitor: 1.5 s by default (the market data reader, portfolio splits); the comparison's copies pass READ_TIMEOUT_MS /
 *  WRITE_TIMEOUT_MS and their attempts (twelve-copies-wire.ts). */
const DEFAULT_TIMEOUT_MS = 1_500;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function post(path: string, body: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Record<string, unknown> | null> {
  const target = monitorEndpoint(path);
  if (!target) return null;
  try {
    const response = await fetch(target.url, { method: "POST", headers: { Authorization: `Bearer ${target.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const answer = await response.json().catch(() => null) as Record<string, unknown> | null;
    return answer?.ok === true ? answer : null;
  } catch { return null; }
}
/** `post`, asked again (after a short pause) while the monitor gives no answer: a time-out, a 499/5xx or a refused connection. */
async function postRetried(path: string, body: unknown, attempts: number, timeoutMs: number): Promise<Record<string, unknown> | null> {
  let answer = await post(path, body, timeoutMs);
  for (let i = 1; i < attempts && !answer && monitorEndpoint(path); i++) { await pause(150 * i); answer = await post(path, body, timeoutMs); }
  return answer;
}

/** The stored copies of these keys ({} when none, or when the monitor cannot be reached). `attempts`: how many times to ask when the
 *  monitor does not answer (a time-out or an error, not an answer without the key). Dec 8: a single lost read of a price series showed
 *  price momentum as 「—」 (PRO check, AAPL and MSFT at 08:22 UTC), so every comparison copy is asked up to COMPARE_READ_ATTEMPTS times
 *  (twelve-store kept*). */
export async function durableGet(kind: DurableKind, keys: string[], attempts = 1, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Record<string, Entry<unknown>>> {
  if (!keys.length) return {};
  const body = { kind, keys: [...new Set(keys)].slice(0, 64) };
  const answer = await postRetried("/twelve/copies/get", body, attempts, timeoutMs);
  const copies = answer?.copies;
  const out: Record<string, Entry<unknown>> = {};
  if (!copies || typeof copies !== "object") return out;
  for (const [key, copy] of Object.entries(copies as Record<string, { at?: unknown; value?: unknown }>)) {
    if (!copy || typeof copy.at !== "number" || !Number.isFinite(copy.at) || !("value" in copy)) continue;
    try { out[key] = { at: copy.at, value: decodeValue(copy.value) }; } catch { /* an unreadable copy is a miss */ }
  }
  return out;
}

/** Stores a copy (the monitor keeps the newest per kind and key). false when it could not be stored. `attempts` / `timeoutMs` as for
 *  durableGet (the comparison's job passes WRITE_ATTEMPTS and WRITE_TIMEOUT_MS). */
export async function durablePut(kind: DurableKind, key: string, entry: Entry<unknown>, attempts = 1, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<boolean> {
  const at = Math.round(entry.at), wire = encodeValue(entry.value);
  if (!wire) return false;
  const send = (body: unknown) => postRetried("/twelve/copies/put", body, attempts, timeoutMs);
  if ("value" in wire) return (await send({ kind, key, at, value: wire.value }))?.stored === true;
  // In order; the monitor stores the value once the last part has arrived.
  let stored = false;
  for (const [part, chunk] of wire.chunks.entries()) {
    const answer = await send({ kind, key, at, part, parts: wire.chunks.length, chunk });
    if (!answer) return false;
    stored = answer.stored === true;
  }
  return stored;
}

/** The shared reader's durable side (lib/research/twelve-budget.ts createReader): only for a ReadSpec marked `durable`. */
export const durableCopies: DurableStore = {
  async get(name, key) { return isKind(name) ? (await durableGet(name, [key]))[key] ?? null : null; },
  async put(name, key, entry) { if (isKind(name)) await durablePut(name, key, entry); },
};
