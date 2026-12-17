/** 銘柄検索「今日の注目」/ "In focus today" (owner, Nov 26): six stocks of the last regular session, computed on the server into one shared
 * daily snapshot (lib/research/search-focus-server.ts) that the site's minute job keeps. No server-only / Next imports so the rules can be
 * tested directly.
 *
 * - Candidates: every stock of the search's 17 themes, every company the site tracks for 速報 and earnings (providers.json), and any stock
 *   that reported earnings or appeared in 速報 that day.
 * - Volume multiple: the session's volume ÷ the average volume of the 20 sessions before it, from the same daily bars the stock pages read.
 * - A stock qualifies when it reported earnings that day, appeared in 速報 that day, or traded at least 2× its average volume.
 * - The six largest multiples among those; fewer than six are filled with the largest absolute day changes.
 * - Owner, Dec 18 (search-focus-fix-1218: NVDA +11.9% and MU's earnings missing on Dec 17): a stock with earnings on the session always
 *   comes first; and while the session's volume is still partial (FOCUS_PARTIAL_MULTIPLE) the multiple is not used at all: the qualified
 *   stocks are ranked by their absolute day change instead, until the bars are read again (focusRereadDue). */
import type { Bar } from "./market-quote.ts";
import { displayClock, zoneLabel } from "./display-time.ts";
import { leveragedAsOf } from "./leveraged-etfs.ts";
import { marketBanner, marketPhase, regularCloseMinutes } from "./us-market-session.ts";

export const FOCUS_ROWS = 6;
/** PC (owner, Nov 29): 「今日の注目」 in two columns down the theme list's height, twelve stocks. The first six are the phone's six, in the same order. */
export const FOCUS_ROWS_PC = 12;
export const FOCUS_MIN_MULTIPLE = 2;
export const FOCUS_AVERAGE_SESSIONS = 20;
/** Daily bars asked per stock: the session, the 20 before it, and the close before those (= its previous close when the session's own
 * bar is still missing). */
export const FOCUS_BARS = FOCUS_AVERAGE_SESSIONS + 2;
/** A session's daily bar is taken as final this long after the regular close (16:00 ET, 13:00 on an early-close day of
 * lib/research/us-market-session.ts): the closing auction's prints are in by then. */
export const SETTLE_DELAY_MINUTES = 15;
export const CLOSE_SETTLED_MINUTES = 16 * 60 + SETTLE_DELAY_MINUTES;
/** Owner, Dec 18 (search-focus-fix-1218): the provider's daily bar of a session read soon after the close holds only part of the day's
 * volume (Dec 17, read after 16:15 ET: NVDA 0.03× its 20-session average, MU 0.03×, ARM 0.11×, on the day NVDA rose 11.9%). When the
 * median multiple of the session's stocks is below this, the volumes are taken as partial and the multiple ranks nothing. */
export const FOCUS_PARTIAL_MULTIPLE = 0.3;
/** A stock whose multiple still looks partial is read again, once at each of two later points (volumeCheckpoint): this long after the
 * regular close of the session (20:00 ET; 17:00 on an early-close day), and at this New York time on the next day (04:00 ET). At most
 * two more reads a stock and session, and none for a stock whose volume already looked complete. */
export const FOCUS_REREAD_AFTER_CLOSE_MINUTES = 4 * 60;
export const FOCUS_REREAD_NEXT_DAY_MINUTES = 4 * 60;

/** One stock's figures for its last completed session. */
export type FocusStat = { date: string; close: number; change: number | null; volume: number | null; average: number | null; multiple: number | null };
export type FocusFlags = { earnings: string[]; flash: string[] };
export type FocusRow = { ticker: string; name: string; change: number | null; multiple: number | null; earnings: boolean; flash: boolean };

const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function etParts(now: number) {
  const p = Object.fromEntries(ET.formatToParts(new Date(now)).map(part => [part.type, part.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: p.weekday, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
/** The New York date of an instant ("2026-11-25"); a date-only text is returned as it is. */
export function etDate(at: string | number): string {
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const t = typeof at === "number" ? at : Date.parse(at);
  return Number.isFinite(t) ? etParts(t).date : "";
}
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekend = (date: string) => { const d = new Date(`${date}T12:00:00Z`).getUTCDay(); return d === 0 || d === 6; };

/** The last weekday whose close has settled: the session the snapshot should hold. A market holiday is a weekday too: its bars simply end
 * the session before, and the snapshot is not read again until the next session settles. */
export function settledSession(now: number): string {
  const { date, minutes } = etParts(now);
  let day = minutes >= regularCloseMinutes(date) + SETTLE_DELAY_MINUTES ? date : shiftDay(date, -1);
  while (weekend(day)) day = shiftDay(day, -1);
  return day;
}

/** The figures of the last completed session in a daily series (newest first or oldest first). A bar of `session`'s day or later is used
 * only once that session has settled (`settled`); the provider's bar of a day still trading would give a partial volume. */
export function focusStat(bars: Bar[], settled: string): FocusStat | null {
  const daily = bars.filter(bar => /^\d{4}-\d{2}-\d{2}/.test(bar.at) && bar.at.slice(0, 10) <= settled && Number.isFinite(bar.close) && bar.close > 0)
    .sort((a, b) => b.at.localeCompare(a.at));
  const [last, previous] = daily;
  if (!last) return null;
  const before = daily.slice(1, 1 + FOCUS_AVERAGE_SESSIONS).map(bar => bar.volume).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  const average = before.length === FOCUS_AVERAGE_SESSIONS ? before.reduce((sum, v) => sum + v, 0) / FOCUS_AVERAGE_SESSIONS : null;
  const volume = typeof last.volume === "number" && Number.isFinite(last.volume) ? last.volume : null;
  return {
    date: last.at.slice(0, 10), close: last.close,
    change: previous ? Math.round((last.close / previous.close - 1) * 10_000) / 100 : null,
    volume, average: average === null ? null : Math.round(average),
    multiple: volume !== null && average ? Math.round((volume / average) * 100) / 100 : null,
  };
}

/** The session the snapshot shows: the newest date most stocks have (one stock's stray bar cannot move it). */
export function focusSession(stats: Record<string, FocusStat>): string | null {
  const count = new Map<string, number>();
  for (const stat of Object.values(stats)) count.set(stat.date, (count.get(stat.date) ?? 0) + 1);
  const total = [...count.values()].reduce((a, b) => a + b, 0);
  const dates = [...count.keys()].sort().reverse();
  const common = [...dates].sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0))[0] ?? null;
  return dates.find(date => (count.get(date) ?? 0) * 2 >= total) ?? common;
}

/** The six stocks (owner, Nov 26; `count` twelve for the PC, whose first six are the same six). Only stocks of `session` take part; `names` gives the row's company name. */
export function rankFocus(stats: Record<string, FocusStat>, flags: FocusFlags, session: string | null, names: (ticker: string) => string, count = FOCUS_ROWS): FocusRow[] {
  if (!session) return [];
  const earnings = new Set(flags.earnings), flash = new Set(flags.flash);
  const rows: FocusRow[] = Object.entries(stats).filter(([, stat]) => stat.date === session)
    .map(([ticker, stat]) => ({ ticker, name: names(ticker), change: stat.change, multiple: stat.multiple, earnings: earnings.has(ticker), flash: flash.has(ticker) }));
  const byChange = (a: FocusRow, b: FocusRow) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) || a.ticker.localeCompare(b.ticker);
  const byMultiple = (a: FocusRow, b: FocusRow) => (b.multiple ?? -1) - (a.multiple ?? -1) || byChange(a, b);
  // Partial volumes (FOCUS_PARTIAL_MULTIPLE): the multiple neither qualifies nor orders a stock; the day change orders them.
  const partial = volumesPartial(rows);
  const order = partial ? byChange : byMultiple;
  // A stock with earnings on the session comes first, ahead of everything ranked by multiple or change.
  const reported = rows.filter(row => row.earnings).sort(order);
  const others = rows.filter(row => !row.earnings && (row.flash || (!partial && (row.multiple ?? 0) >= FOCUS_MIN_MULTIPLE))).sort(order);
  const qualified = [...reported, ...others].slice(0, count);
  const taken = new Set(qualified.map(row => row.ticker));
  const movers = rows.filter(row => !taken.has(row.ticker) && row.change !== null)
    .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!) || a.ticker.localeCompare(b.ticker));
  return [...qualified, ...movers].slice(0, count);
}

/** The session's volumes are still partial: the median multiple of its stocks is below FOCUS_PARTIAL_MULTIPLE (none known: not partial). */
export function volumesPartial(rows: readonly { multiple: number | null }[]): boolean {
  const known = rows.map(row => row.multiple).filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!known.length) return false;
  const middle = Math.floor(known.length / 2);
  const median = known.length % 2 ? known[middle] : (known[middle - 1] + known[middle]) / 2;
  return median < FOCUS_PARTIAL_MULTIPLE;
}

/** Which of the two re-read points of `settled` (FOCUS_REREAD_*) have passed at `at`: 0 none, 1 the evening of the session, 2 the next
 * morning (04:00 ET of the next day, or any later day). A read taken at `at` holds the volume known at that point. */
export function volumeCheckpoint(settled: string, at: number): number {
  const { date, minutes } = etParts(at);
  if (!date || date < settled) return 0;
  if (date === settled) return minutes >= regularCloseMinutes(settled) + FOCUS_REREAD_AFTER_CLOSE_MINUTES ? 1 : 0;
  return date > shiftDay(settled, 1) || minutes >= FOCUS_REREAD_NEXT_DAY_MINUTES ? 2 : 1;
}

/** The stocks to read again for `settled` (owner, Dec 18): read for it, with the session's bar, a multiple that still looks partial
 * (below FOCUS_PARTIAL_MULTIPLE), read before the last re-read point passed at `now` (`checked`: the point each read was taken at), and
 * not tried in the last `retryMs`. */
export function focusRereadDue(candidates: readonly string[], stats: Record<string, FocusStat>, read: Record<string, string>, checked: Record<string, number>,
  tried: Record<string, number>, settled: string, now: number, retryMs = 20 * 60_000): string[] {
  const point = volumeCheckpoint(settled, now);
  if (!point) return [];
  return candidates.filter(ticker => {
    const stat = stats[ticker];
    return read[ticker] === settled && stat?.date === settled && stat.multiple !== null && stat.multiple < FOCUS_PARTIAL_MULTIPLE
      && (checked[ticker] ?? 0) < point && now - (tried[ticker] ?? -Infinity) >= retryMs;
  });
}

/** Tickers with earnings on `session` (New York date): the site's calendar (a dated or a date-only entry) and the results feed. */
export function earningsOn(session: string, sources: {
  calendar?: { kind: string; ticker?: string; startsAt: string }[];
  dateOnly?: { kind: string; ticker?: string; date: string }[];
  results?: { kind: string; ticker: string; publishedAt: string }[];
}): string[] {
  const out = new Set<string>();
  for (const event of sources.calendar ?? []) if (event.kind === "earnings" && event.ticker && etDate(event.startsAt) === session) out.add(event.ticker);
  for (const event of sources.dateOnly ?? []) if (event.kind === "earnings" && event.ticker && event.date === session) out.add(event.ticker);
  for (const brief of sources.results ?? []) if (brief.kind === "earnings" && brief.ticker && etDate(brief.publishedAt) === session) out.add(brief.ticker);
  return [...out].filter(validTicker).sort();
}

/** Tickers of 速報 rows (lib/research/flash-rows.ts) dated `session` (New York date). Earnings rows count as earnings as well. */
export function flashOn(session: string, rows: { kind: string; tickers: string[]; at: string; timeKind: string }[]): FocusFlags {
  const flash = new Set<string>(), earnings = new Set<string>();
  for (const row of rows) {
    if ((row.timeKind === "date" ? row.at : etDate(row.at)) !== session) continue;
    for (const ticker of row.tickers) { flash.add(ticker); if (row.kind === "earnings") earnings.add(ticker); }
  }
  return { flash: [...flash].filter(validTicker).sort(), earnings: [...earnings].filter(validTicker).sort() };
}

export const validTicker = (ticker: string) => /^[A-Z][A-Z0-9.]{0,6}$/.test(ticker);

/** The stocks still to be read for `settled`: never read for it, and not tried in the last `retryMs`. */
export function focusDue(candidates: readonly string[], read: Record<string, string>, tried: Record<string, number>, settled: string, now: number, retryMs = 20 * 60_000): string[] {
  return candidates.filter(ticker => read[ticker] !== settled && now - (tried[ticker] ?? -Infinity) >= retryMs);
}

/** "11/25 終値" / "Nov 25 close". */
export function closeLabel(session: string, lang: "ja" | "en"): string {
  const [, month, day] = session.split("-").map(Number);
  if (lang === "ja") return `${month}/${day} 終値`;
  return `${new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(`${session}T12:00:00Z`))} ${day} close`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Live during the U.S. regular session (owner, Nov 27: 「今日の注目」 showed the last settled close while the market was open).
// The minute job reads the candidates' quotes into the same snapshot, about every FOCUS_LIVE_AGE_MS per stock and never more than
// FOCUS_LIVE_PER_MINUTE symbols a minute; members still only read the snapshot.

/** At most this many quote symbols a minute (one credit each), whatever the number of candidates: ~85 candidates every 5 minutes is ~17. */
export const FOCUS_LIVE_PER_MINUTE = 20;
/** A stock's live quote is read again once this old. */
export const FOCUS_LIVE_AGE_MS = 5 * 60_000;
/** One stock's live figures: the quote's day change against the previous close, its price, volume so far, and when it was read. */
export type FocusLive = { date: string; price: number; change: number | null; volume: number | null; at: number };

/** The U.S. regular session (NYSE holidays and early closes from lib/research/us-market-session.ts) is open at `now`. */
export const regularSession = (now: number) => marketPhase(new Date(now)) === "regular";

/** The stocks whose live quote is due at `now` (none outside the regular session): never read today first, then the oldest, at most `cap`.
 * `tried`: the last attempt that brought no quote of today (a refused batch, a symbol the provider does not serve), waited out the same way. */
export function liveDue(candidates: readonly string[], live: Record<string, FocusLive>, now: number, cap = FOCUS_LIVE_PER_MINUTE, tried: Record<string, number> = {}): string[] {
  if (!regularSession(now)) return [];
  const today = etDate(now);
  const age = (ticker: string) => {
    const entry = live[ticker], read = entry && entry.date === today ? now - entry.at : Infinity;
    return Math.min(read, tried[ticker] === undefined ? Infinity : now - tried[ticker]);
  };
  return candidates.filter(ticker => age(ticker) >= FOCUS_LIVE_AGE_MS)
    .sort((a, b) => age(b) - age(a) || a.localeCompare(b)).slice(0, Math.max(0, cap));
}

/** The session the live figures show: today (New York) once at least half the candidates have today's quote and today is newer than the
 * settled session; null otherwise (before the first reads, and once the settled session has caught up after the close). */
export function liveSession(live: Record<string, FocusLive>, candidates: readonly string[], settled: string | null, now: number): string | null {
  const today = etDate(now);
  if (settled && today <= settled) return null;
  const count = candidates.filter(ticker => live[ticker]?.date === today).length;
  return count > 0 && count * 2 >= candidates.length ? today : null;
}

/** The figures rankFocus reads, from the live quotes of `session`: the day change so far and the volume so far over the 20-session average
 * of the settled figures. */
export function liveStats(stats: Record<string, FocusStat>, live: Record<string, FocusLive>, session: string): Record<string, FocusStat> {
  const out: Record<string, FocusStat> = {};
  for (const [ticker, entry] of Object.entries(live)) {
    if (entry.date !== session) continue;
    const average = stats[ticker]?.average ?? null;
    out[ticker] = { date: session, close: entry.price, change: entry.change, volume: entry.volume, average,
      multiple: entry.volume !== null && average ? Math.round((entry.volume / average) * 100) / 100 : null };
  }
  return out;
}

/** The label beside 「今日の注目」: while the regular session is open the market page's wording with the read time (「取引中 ・ 23:45 JST」 /
 * "Open · 10:45 ET", lib/research/us-market-session.ts marketBanner); live figures after the close, before the settled session is read,
 * the レバETF list's 「11/27 05:58 JST 時点」; the settled session 「11/25 終値」. */
export function focusLabel(view: { session: string | null; live?: { at: number; open: boolean } | null }, lang: "ja" | "en"): string | null {
  if (!view.session) return null;
  if (!view.live) return closeLabel(view.session, lang);
  if (!view.live.open) return leveragedAsOf(view.live.at, lang === "ja");
  return `${marketBanner("regular")[lang]}${lang === "ja" ? " ・ " : " · "}${displayClock(view.live.at, lang)} ${zoneLabel(lang)}`;
}
