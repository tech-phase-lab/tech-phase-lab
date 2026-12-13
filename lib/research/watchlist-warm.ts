import { favoriteListsKey } from "./favorite-lists.ts";
import { favoriteStocksKey } from "./favorites.ts";
import { parseWatchlistSnapshot, signInHint, watchlistSnapshotKey } from "./watchlist-snapshot.ts";
import { STOCK_LOGOS } from "./stock-logos.ts";
import { QUOTE_STARTUP_MS, STARTUP_LOGOS } from "./quote-startup.ts";

/** Speed-1209 (owner: the watchlist opened blank, then names, then charts and prices): moving to the watchlist inside the app (the bottom menu,
 * the side menu) loads no new HTML, so the quote request the first HTML starts (lib/research/quote-startup.ts) never ran; the page asked for
 * its lists and prices only after the route had arrived and mounted. The finger touching a watchlist link now starts the same reads:
 *  - the account's lists (GET /api/research/favorites) for a signed-in browser, adopted once by the page's first read (use-favorite-lists.ts),
 *  - the first list's quotes with the address the page's first poll uses (adopted through takeQuoteStartup, exactly as the HTML's request),
 *    from this device's lists (signed out), the lists this device last showed for the same sign-in, or the account's lists once read,
 *  - the logo tiles of the first rows.
 * Nothing is drawn from these reads that the page's own first reads would not draw; an answer for another address is ignored. */
const TICKER = /^[A-Z][A-Z0-9.-]{0,14}$/;
const LIST_ID = /^[a-zA-Z0-9-]{1,80}$/;
const SELECTION_KEY = "tech-phase:watchlist-selection:v1";
export const FAVORITES_WARM_MS = 10_000;

type Lists = { id: string; name?: string; tickers: string[] }[];
const clean = (value: unknown): string[] => {
  const out: string[] = [];
  if (Array.isArray(value)) for (const item of value) if (typeof item === "string" && TICKER.test(item) && !out.includes(item)) out.push(item);
  return out.slice(0, 100);
};
const parse = (raw: string | null): unknown => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

/** The tickers of the list the page shows first: the list selected in this tab, else the first. The same rule as the HTML's script. */
export function firstListTickers(lists: Lists, chosen: string | null): string[] {
  const id = chosen && LIST_ID.test(chosen) ? chosen : "default";
  if (id === "default") return clean(lists[0]?.tickers);
  const list = lists.slice(1, 21).find(item => item && item.id === id && typeof item.name === "string");
  return list ? clean(list.tickers) : [];
}
export const startupQuotesUrl = (tickers: string[]) => `/api/research/market/quotes?tickers=${encodeURIComponent(tickers.join(","))}&history=1&fast=1`;

type Reply = { ok: boolean; status: number; body: Record<string, unknown> };
let favorites: { at: number; reply: Promise<Reply> } | null = null;
/** The account's lists read when the link was touched, or with the page's first HTML (lib/research/quote-startup.ts, watchlist-speed-1213),
 * once and only while fresh; null otherwise. */
export function takeWarmFavorites(): Promise<Reply> | null {
  const held = favorites;
  favorites = null;
  if (held && Date.now() - held.at < FAVORITES_WARM_MS) return held.reply;
  const first = typeof window === "undefined" ? undefined : window.__techPhaseFavoritesStartup;
  if (first) delete window.__techPhaseFavoritesStartup;
  return first && Date.now() - first.startedAt < FAVORITES_WARM_MS ? first.reply : null;
}

function startQuotes(tickers: string[]) {
  if (!tickers.length) return;
  const url = startupQuotesUrl(tickers);
  const pending = window.__techPhaseQuoteStartup;
  if (pending && pending.url === url && Date.now() - pending.startedAt < QUOTE_STARTUP_MS) return;
  const request = fetch(url, { cache: "no-store", credentials: "same-origin" }).then(response => response.json().then((body: Record<string, unknown>) => ({ ok: response.ok, body })));
  request.catch(() => { /* the page asks again */ });
  window.__techPhaseQuoteStartup = { url, startedAt: Date.now(), request };
  for (const ticker of tickers.slice(0, STARTUP_LOGOS)) {
    if (!STOCK_LOGOS.has(ticker)) continue;
    const image = new Image();
    image.decoding = "async";
    image.src = `/logos/${encodeURIComponent(ticker)}.png`;
  }
}

let lastWarm = 0;
/** Called when a finger or the mouse button goes down on a link to the watchlist (not on the watchlist itself). */
export function warmWatchlist() {
  try {
    if (Date.now() - lastWarm < 3_000 || location.pathname.replace(/\/$/, "") === "/research/watchlist") return;
    lastWarm = Date.now();
    const hint = signInHint(document.cookie);
    if (hint === null) return;
    let chosen: string | null = null;
    try { chosen = sessionStorage.getItem(SELECTION_KEY); } catch { /* default list */ }
    if (hint === "out") {
      const legacy = localStorage.getItem(favoriteStocksKey), raw = localStorage.getItem(favoriteListsKey);
      const stored = parse(raw && raw.length <= 200_000 ? raw : null) as { lists?: Lists } | null;
      const lists: Lists = [{ id: "default", tickers: clean(parse(legacy && legacy.length <= 10_000 ? legacy : null)) }, ...(Array.isArray(stored?.lists) ? stored.lists : [])];
      startQuotes(firstListTickers(lists, chosen));
      return;
    }
    // Signed in: the lists this device last showed for the same sign-in start the prices at once; the account's lists are read beside them.
    const snapshot = parseWatchlistSnapshot(localStorage.getItem(watchlistSnapshotKey));
    const known = snapshot.owner === hint && snapshot.lists ? firstListTickers(snapshot.lists.lists, chosen) : null;
    if (known) startQuotes(known);
    const reply = fetch("/api/research/favorites", { method: "GET", cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(12_000) })
      .then(async response => ({ ok: response.ok, status: response.status, body: await response.json() as Record<string, unknown> }));
    reply.catch(() => { if (favorites?.reply === reply) favorites = null; });
    favorites = { at: Date.now(), reply };
    if (!known) void reply.then(({ ok, body }) => {
      const document = body.document as { lists?: Lists } | undefined;
      if (ok && body.ok === true && Array.isArray(document?.lists) && document.lists.length) startQuotes(firstListTickers(document.lists, chosen));
    }, () => undefined);
  } catch { /* storage or cookies unavailable: the page reads as before */ }
}
