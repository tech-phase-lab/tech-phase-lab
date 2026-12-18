/** The market's expectations for the band of 決算の深掘り, read from the stored results flashes. Kept out of deep-dive.ts, which the
 * browser loads, so the flash parsers stay on the server. */
import { parseAmount, parsePerShare } from "./company-earnings-live.ts";
import type { DeepBand, DeepFacts } from "./deep-dive.ts";

const DAY_MS = 86_400_000;
type FlashBrief = { ticker?: unknown; kind?: unknown; publishedAt?: unknown; facts?: unknown };
type FlashFact = { key?: unknown; value?: unknown; comparisons?: { consensus?: unknown } | null };

/** The market's expectations stored with this release's results flash (scripts/research/release_consensus.py), for the band.
 * Owner, Dec 18 (Micron FQ1 FY27): the monitor stored the release twice (two IR flashes 4 minutes apart), the newer one with a revenue
 * estimate from another source ($62.28B) and no EPS estimate; the band took the first one it found and showed only 「売上高 +2.1%」.
 * Now each flash of the release is read on its own and one is used whole, never mixed: only a flash whose own actual figures are the
 * page's (revenue, and the EPS of the same basis: adjusted with adjusted, GAAP with GAAP) counts; of those, the one with the most
 * estimates, on a tie the earlier one (the first stored flash of the release). An estimate in another currency is left out. */
export function consensusFromBriefs(briefs: unknown, ticker: string, releasedOn: string, facts: DeepFacts): DeepBand["consensus"] {
  if (!Array.isArray(briefs)) return null;
  const at = Date.parse(`${releasedOn}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  const money = (value: unknown) => { const a = typeof value === "string" ? parseAmount(value) : null; return a && a.currency === facts.currency ? a.millions : undefined; };
  const share = (value: unknown) => { const a = typeof value === "string" ? parsePerShare(value) : null; return a && a.currency === facts.currency ? a.value : undefined; };
  const picked: { out: NonNullable<DeepBand["consensus"]>; count: number; at: number }[] = [];
  for (const raw of briefs as FlashBrief[]) {
    if (!raw || typeof raw !== "object" || raw.ticker !== ticker || raw.kind !== "earnings" || typeof raw.publishedAt !== "string" || !Array.isArray(raw.facts)) continue;
    const published = Date.parse(raw.publishedAt);
    if (!Number.isFinite(published) || Math.abs(Date.parse(`${raw.publishedAt.slice(0, 10)}T00:00:00Z`) - at) > 2 * DAY_MS) continue;
    const list = raw.facts as FlashFact[];
    const fact = (key: string) => list.find(f => f && typeof f === "object" && f.key === key);
    // the flash's own revenue must be the page's: another quarter or another release is not compared
    const actual = money(fact("revenue")?.value);
    if (actual === undefined || Math.abs(actual - facts.revenue.current) > 0.5) continue;
    const out: NonNullable<DeepBand["consensus"]> = {};
    const revenue = money(fact("revenue")?.comparisons?.consensus);
    if (revenue) out.revenue = revenue;
    if (facts.eps) {
      const e = fact(facts.eps.adjusted ? "adjusted-eps" : "eps"), own = share(e?.value), estimate = share(e?.comparisons?.consensus);
      if (own !== undefined && Math.abs(own - facts.eps.value) < 0.005 && estimate) out.eps = estimate;
    }
    const outlook = money(fact("guidance-revenue")?.comparisons?.consensus);
    if (outlook) out.outlook = outlook;
    picked.push({ out, count: Object.keys(out).length, at: published });
  }
  const best = picked.filter(p => p.count).sort((a, b) => b.count - a.count || a.at - b.at)[0];
  return best ? best.out : null;
}
