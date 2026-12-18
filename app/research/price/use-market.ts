"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { newYorkDate, nextEarningsSoon, type MarketFacts } from "@/lib/research/market-quote";
import type { FavoriteQuote } from "@/lib/research/favorite-lists";
import { keepHistory } from "@/lib/research/quote-history";
import { boundedHandoff, takeQuoteStartup } from "@/lib/research/quote-startup";

export type CardQuote = FavoriteQuote & {
  name?: string; exchange?: string; open?: number | null; high?: number | null; low?: number | null; previousClose?: number | null; volume?: number | null;
  week52Low?: number | null; week52High?: number | null;
};
type State<T> = { data: T | null; failed: boolean; loaded: boolean; /** when the last good answer arrived (ms) */ at?: number | null };

type Answer = { ok: boolean; body: Record<string, unknown> };
const read = (url: string, signal?: AbortSignal): Promise<Answer> => fetch(url, { signal, cache: "no-store" }).then(async response => ({ ok: response.ok, body: await response.json() as Record<string, unknown> }));
/** Reads started before a card exists (the stock search, owner Dec 8: the finger touching a result starts its price): the card's first read
 * takes the answer instead of asking again. Kept 10 seconds, used once. */
const warm = new Map<string, { at: number; answer: Promise<Answer> }>();
const WARM_MS = 10_000;
export function prewarm(url: string) {
  const held = warm.get(url);
  if (held && Date.now() - held.at < WARM_MS) return;
  const answer = read(url);
  answer.catch(() => { /* the card asks again */ });
  warm.set(url, { at: Date.now(), answer });
}
function takeWarm(url: string) {
  const held = warm.get(url);
  warm.delete(url);
  return held && Date.now() - held.at < WARM_MS ? held.answer : null;
}

/** Reads a JSON endpoint now and again every `every` ms while the tab is visible. The server caches for about a minute.
 * `keep`: when the address changes (a stock added to the watchlist), the last answer stays on the screen until the new one arrives, instead of
 * every row going blank for a moment (owner, Nov 25); only what the old answer did not have (the added stock) waits. */
export function usePolled<T>(url: string | null, pick: (body: Record<string, unknown>) => T | null, every: number, keep = false, merge?: (old: T | null, next: T) => T,
  /** Asks again after `ms` instead of `every` when the answer was not usable or `when` says it is incomplete. */
  retry?: { ms: number; when: (body: Record<string, unknown>) => boolean },
  /** An answer drawn into the first HTML (a stock page, speed Nov 26): shown at once; the first read still runs and replaces it. */
  initial?: { body: Record<string, unknown>; at: number } | null): State<T> {
  const [state, setState] = useState<State<T> & { url: string | null }>(() => {
    const data = initial ? pick(initial.body) : null;
    return data ? { data, failed: false, loaded: true, at: initial!.at, url } : { data: null, failed: false, loaded: false, url };
  });
  useEffect(() => {
    if (!url) return;
    let stopped = false, first = true, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
    const run = async () => {
      controller = new AbortController();
      const signal = controller.signal;
      let wait = every;
      try {
        // The watchlist's first answer may already be on its way from the page's first HTML (lib/research/quote-startup.ts);
        // otherwise a read started when the search result was touched is reused once.
        const early = takeQuoteStartup(url);
        const warmed = !early && first ? takeWarm(url) : null;
        first = false;
        // A handed-over answer that does not come within HANDOFF_WAIT_MS (or fails) is asked again at once (watchlist-toolbar-1214).
        const { ok, body } = await (early ? boundedHandoff(early).catch(() => read(url, signal)) : warmed ?? read(url, signal));
        if (stopped) return;
        const picked = ok && body.ok === true ? pick(body) : null;
        if (retry && (picked === null || retry.when(body))) wait = retry.ms;
        const at = Date.now();
        setState(old => {
          const data = picked && merge ? merge(old.url === url || keep ? old.data : null, picked) : picked;
          return { url, data: data ?? (old.url === url || keep ? old.data : null), failed: data === null, loaded: true, at: data ? at : old.url === url ? old.at : null };
        });
      } catch { if (retry) wait = retry.ms; if (!stopped) setState(old => ({ url, data: old.url === url || keep ? old.data : null, failed: true, loaded: true })); }
      if (!stopped) timer = setTimeout(() => { if (document.visibilityState === "visible") void run(); else timer = setTimeout(run, every); }, wait);
    };
    void run();
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
  // `pick` is a module-level function at every call site.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, every, keep]);
  return state.url === url ? state : { data: keep ? state.data : null, failed: false, loaded: false };
}
const pickQuotes = (body: Record<string, unknown>) => body.quotes as Record<string, CardQuote>;

/** An answer whose statistics are missing (`complete: false`) keeps the last facts this page had and asks again in a minute, not in six hours. */
const pickFacts = (body: Record<string, unknown>) => {
  const read = body.facts as MarketFacts | undefined;
  // 次回決算 (owner, Dec 18): a date already past in New York is never shown, even from an answer kept since before it.
  const facts = read?.nextEarnings && read.nextEarnings < newYorkDate(Date.now()) ? { ...read, nextEarnings: null, nextEarningsKnown: true } : read;
  return facts && (body.complete !== false || facts.nextEarnings || facts.nextEarningsKnown) ? facts : null;
};
/** Asked again in a minute when the statistics are missing, and while the next earnings date is today or tomorrow in New York (the date goes
 * as soon as the results are out, not six hours later). */
const factsRetry = { ms: 60_000, when: (body: Record<string, unknown>) => body.complete === false || nextEarningsSoon((body.facts as MarketFacts | undefined)?.nextEarnings, Date.now()) };
/** `fast` (the watchlist and a stock's page): asked every 15 seconds; the server reads the provider again only while the plan's minute leaves room. */
export const quotesUrl = (tickers: string[], history = false, fast = false) => `/api/research/market/quotes?tickers=${encodeURIComponent(tickers.join(","))}${history ? "&history=1" : ""}${fast ? "&fast=1" : ""}`;
export const factsUrl = (ticker: string) => `/api/research/market/facts?ticker=${encodeURIComponent(ticker)}`;
export const useQuotes = (tickers: string[], history = false, fast = false, keep = false, initial: { quotes: Record<string, unknown>; at: number } | null = null) => usePolled<Record<string, CardQuote>>(
  tickers.length ? quotesUrl(tickers, history, fast) : null, pickQuotes, fast ? 15_000 : 60_000, keep, history ? keepHistory : undefined,
  undefined, initial && { body: { ok: true, quotes: initial.quotes }, at: initial.at });
/** `initial`: figures the server read from the shared copies (a 監視22銘柄 company page), shown at once; the first read still runs. */
export const useFacts = (ticker: string, initial: { body: Record<string, unknown>; at: number } | null = null) => usePolled<MarketFacts>(factsUrl(ticker), pickFacts, 6 * 3600_000, false, undefined, factsRetry, initial);

const key = "tech-phase:quote-numbers-hidden:v1", event = "tech-phase:quote-numbers-hidden";
const subscribe = (notify: () => void) => { window.addEventListener("storage", notify); window.addEventListener(event, notify); return () => { window.removeEventListener("storage", notify); window.removeEventListener(event, notify); }; };
let session: boolean | undefined;
const snapshot = () => { if (session !== undefined) return session; try { return localStorage.getItem(key) === "1"; } catch { return false; } };
/** The eye button: numbers hidden or shown, kept in this browser. */
export function useNumbersHidden() {
  const hidden = useSyncExternalStore(subscribe, snapshot, () => false);
  const set = (value: boolean) => { session = value; try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* kept for this visit */ } window.dispatchEvent(new Event(event)); };
  return [hidden, set] as const;
}

/** Company names as the cards show them: "Micron Technology Inc" → "Micron Technology", "Alphabet / Google" → "Alphabet", never cut with an ellipsis. */
export { shortCompanyName as shortName } from "@/lib/research/company-short-name";
