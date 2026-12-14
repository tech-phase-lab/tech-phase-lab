import { FRED_SERIES } from "@/lib/research/economic-history";
import { loadEconomicBackfill } from "@/lib/research/economic-history-server";

/** Earlier releases of the economic indicators from FRED (owner, Nov 28), for the calendar's opened rows. FREE and the same for every
 * visitor; FRED is read at most every six hours. */
export async function GET() {
  const series = await loadEconomicBackfill();
  // Dec 15: when FRED is slow and a series is left out, the answer is kept for five minutes only, so a partial or empty answer
  // is not served for six hours.
  const complete = Object.keys(series).length >= Object.keys(FRED_SERIES).length;
  const cache = complete ? "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400" : "public, max-age=60, s-maxage=300";
  return Response.json({ ok: true, series }, { headers: { "Cache-Control": cache } });
}
