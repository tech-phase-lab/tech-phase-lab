import "server-only";
import { FRED_SERIES, fromObservations, readFredTable, type Backfill } from "./economic-history";
import { readMonitor } from "./tech-news-server";

/** The earlier releases of each indicator from FRED. A series that cannot be read is left out (its bars then come from the stored
 * results only).
 * Dec 15 (production): read from the Vercel functions, fredgraph.csv did not answer within 15 s, and after #1460 FRED's table page did
 * not answer within 8 s either (the route answered `{"series":{}}` after 23 s), although both answer a plain client elsewhere. The
 * Railway monitor now reads FRED and keeps the observations (GET /economic-history, scripts/research/fred_history.py); this turns them
 * into periods. Only a series the monitor does not have is asked of FRED's table page directly, briefly. */
export async function loadEconomicBackfill(): Promise<Backfill> {
  let observations: Record<string, unknown> = {};
  try {
    const body = await readMonitor("economic-history", 500_000, 8_000) as { observations?: unknown };
    if (body.observations && typeof body.observations === "object") observations = body.observations as Record<string, unknown>;
  } catch { /* the direct read below */ }
  const rowsOf = (raw: unknown) => Array.isArray(raw) ? raw.flatMap(row => Array.isArray(row) && typeof row[0] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row[0])
    && typeof row[1] === "number" && Number.isFinite(row[1]) ? [{ date: row[0], value: row[1] }] : []).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const direct = async (id: string) => {
    const response = await fetch(`https://fred.stlouisfed.org/data/${id}`, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error("Source unavailable");
    return readFredTable(await response.text());
  };
  const entries = await Promise.all(Object.entries(FRED_SERIES).map(async ([key, spec]) => {
    try {
      const kept = rowsOf(observations[spec.id]);
      const rows = kept.length ? kept : await direct(spec.id);
      return [key, fromObservations(key, rows).slice(-14)] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry[1].length > 0));
}
