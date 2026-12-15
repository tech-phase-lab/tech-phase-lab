import "server-only";
import { FRED_SERIES, fromObservations, readFredCsv, readFredTable, type Backfill } from "./economic-history";

/** The earlier releases of each indicator from FRED, without a key, kept by the data cache for six hours. A series that cannot be read
 * is left out (its bars then come from the stored results only).
 * Dec 15 (production: `{"ok":true,"series":{}}` after 15.2 s): fredgraph.csv answers in 8–11 s a series even from a fast network and did
 * not answer within 15 s from Vercel, so every series timed out. Each series is now read from FRED's table page (fred.stlouisfed.org/data/<id>,
 * the same figures, under a second), and fredgraph.csv is asked only when that page fails. */
export async function loadEconomicBackfill(now = Date.now()): Promise<Backfill> {
  // two years: six quarters of GDP and the month before the oldest monthly change
  const start = new Date(now - 730 * 86_400_000).toISOString().slice(0, 10);
  const table = async (id: string) => {
    const response = await fetch(`https://fred.stlouisfed.org/data/${id}`, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Source unavailable");
    const rows = readFredTable(await response.text()); // the whole series; only the last periods are kept below
    if (!rows.length) throw new Error("No observations");
    return rows;
  };
  const csv = async (id: string) => {
    const response = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${start}`, {
      next: { revalidate: 21600 }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("Source unavailable");
    return readFredCsv(await response.text());
  };
  const entries = await Promise.all(Object.entries(FRED_SERIES).map(async ([key, spec]) => {
    try {
      const rows = await table(spec.id).catch(() => csv(spec.id));
      return [key, fromObservations(key, rows).slice(-14)] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry[1].length > 0));
}
