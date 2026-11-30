/** 原油・米国債 (マーケット): the latest two daily observations of each series.
 *
 * Production audit, Nov 30: the cards showed the 10- and 30-year yields of 11/25 and WTI of 11/24 on 11/30. Not a broken read: FRED
 * itself had nothing newer. FRED's DGS10/DGS30 come from the Fed's H.15, posted a business day after the Treasury's own daily yield curve,
 * and DCOILWTICO is EIA's spot price, which EIA publishes once a week. So:
 * - yields: the Treasury's daily par yield curve (the same numbers DGS10/DGS30 repeat a day later), FRED only when the Treasury fails;
 * - WTI: the market board's shared quote of WTI/USD (kept by the minute job; this read never asks the provider), FRED/EIA when the
 *   board has no recent copy.
 * The Treasury and FRED reads are kept by the data cache for an hour, so the API (app/api/research/macro) and the page's first paint
 * (app/research/market/page.tsx) share one copy. */
export const MACRO_SERIES = ["DCOILWTICO", "DGS10", "DGS30"] as const;
export type MacroSource = "treasury" | "fred" | "board";
export type MacroQuote = { id: string; date?: string; value?: number; previous?: number; previousDate?: string; unavailable?: boolean; source?: MacroSource };
/** The board's WTI/USD quote (lib/research/market-data BoardQuote), or null when it has none. */
export type WtiQuote = { price: number; change: number | null; asOf: string } | null;

const TREASURY_COLUMNS: Record<string, string> = { DGS10: "10 Yr", DGS30: "30 Yr" };
/** A board copy older than this is not shown as the current price (the FRED/EIA value with its own date is shown instead). */
export const WTI_MAX_AGE_MS = 4 * 86_400_000;

type Row = { date: string; value: number };
const latestTwo = (rows: Row[]) => {
  const sorted = rows.slice().sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted.at(-1), previous = sorted.at(-2);
  if (!latest || !previous) throw new Error("No observations");
  return { ...latest, previous: previous.value, previousDate: previous.date };
};

/** FRED's graph CSV: DATE,VALUE rows; "." and blanks are holidays. */
export function parseFredCsv(text: string): Row[] {
  return text.trim().split(/\r?\n/).slice(1)
    .map(line => line.split(","))
    .filter(([date, value]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && value?.trim() && Number.isFinite(Number(value)))
    .map(([date, value]) => ({ date, value: Number(value) }));
}

/** The Treasury's daily par yield curve CSV (Date,"1 Mo",…,"10 Yr",…,"30 Yr"; dates MM/DD/YYYY, newest first) for one column. */
export function parseTreasuryCsv(text: string, column: string): Row[] {
  const lines = text.trim().split(/\r?\n/);
  const header = (lines.shift() ?? "").split(",").map(cell => cell.replace(/^"|"$/g, "").trim());
  const at = header.indexOf(column);
  if (header[0] !== "Date" || at < 1) return [];
  return lines.map(line => line.split(",")).flatMap(cells => {
    const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cells[0]?.trim() ?? ""), value = Number(cells[at]);
    return date && cells[at]?.trim() && Number.isFinite(value) ? [{ date: `${date[3]}-${date[1]}-${date[2]}`, value }] : [];
  });
}

const treasuryUrl = (month: string) => `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/${month}?type=daily_treasury_yield_curve&field_tdr_date_value_month=${month}&page&_format=csv`;
const monthOf = (time: number) => new Date(time).toISOString().slice(0, 7).replace("-", "");

/** The board quote's New York trading date (its asOf is a UTC instant). */
const newYorkDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export function wtiFromBoard(quote: WtiQuote, now: number): MacroQuote | null {
  if (!quote || !Number.isFinite(quote.price) || quote.price <= 0 || quote.change === null || !Number.isFinite(quote.change)) return null;
  const at = Date.parse(quote.asOf);
  if (!Number.isFinite(at) || at > now + 60_000 || now - at > WTI_MAX_AGE_MS) return null;
  const previous = Math.round((quote.price - quote.change) * 100) / 100;
  if (!(previous > 0)) return null;
  return { id: "DCOILWTICO", date: newYorkDate(quote.asOf), value: Math.round(quote.price * 100) / 100, previous, source: "board" };
}

export async function loadMacro(wti: () => Promise<WtiQuote> = async () => null, now = Date.now()): Promise<MacroQuote[]> {
  const start = new Date(now - 45 * 86400000).toISOString().slice(0, 10);
  const fred = async (id: string): Promise<MacroQuote> => {
    const response = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${start}`, {
      next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Source unavailable");
    return { id, ...latestTwo(parseFredCsv(await response.text())), source: "fred" };
  };
  // This month and the one before, so the first business day of a month still has a previous value.
  const treasury = Promise.all([monthOf(now), monthOf(now - 20 * 86400000)].filter((month, i, all) => all.indexOf(month) === i).map(async month => {
    const response = await fetch(treasuryUrl(month), { next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Source unavailable");
    return response.text();
  }));
  return Promise.all(MACRO_SERIES.map(async id => {
    try {
      if (id === "DCOILWTICO") {
        const board = wtiFromBoard(await wti().catch(() => null), now);
        if (board) return board;
        return await fred(id);
      }
      try {
        const rows = (await treasury).flatMap(text => parseTreasuryCsv(text, TREASURY_COLUMNS[id]));
        return { id, ...latestTwo([...new Map(rows.map(row => [row.date, row])).values()]), source: "treasury" as const };
      } catch {
        return await fred(id);
      }
    } catch {
      return { id, unavailable: true };
    }
  }));
}
