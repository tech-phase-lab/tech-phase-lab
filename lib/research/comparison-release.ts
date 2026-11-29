/**
 * The quarter a company has just reported, before its quarterly report (10-Q) is filed (HQ, Nov 29: NVDA reported Q3 FY2027 on Nov 17 and
 * the comparison still showed the quarter to Jul 26 twelve days later, while its company page already showed Q3).
 *
 * The comparison's figures come from machine-readable filings (XBRL) and the provider's standardized statements. An earnings release
 * (8-K Exhibit 99.1) carries no XBRL, and the provider can take weeks to add the quarter. The release's own figures are used only as the
 * monitor reads them for the company page (scripts/research/issuer_result_flash.py): the deterministic table reader, the company's own
 * filing or host, every figure checked against the changes the release itself states. Only what such a reading gives with its year-ago
 * value is taken: revenue and operating income (growth, profitability and the newest point of the margin series). Cash flow, the balance
 * sheet and the share count stay the previous quarter's filing, and the screen says which figures are which (`release`).
 */
import type { Fact, Financials } from "./comparison.ts";
import { DETERMINISTIC, FLASH_ID, hostAllowed, normalizePeriod, parseAmount, releaseDay, type FlashBrief } from "./company-earnings-live.ts";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthEnd = (d: string) => iso(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)) === d;
/** The end of the quarter after `end`: three months later for a calendar month-end; 13 weeks later for a 52/53-week year (NVIDIA: Jul 26 →
 *  Oct 25). A 14-week quarter (once in five or six years) would end a week later; the screen names the release's own period label. */
export function nextQuarterEnd(end: string): string {
  if (monthEnd(end)) return iso(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) + 3, 0));
  return iso(Date.parse(`${end}T00:00:00Z`) + 91 * DAY);
}

/** The monitor's checked table reading of the company's release filed on `day` (within two days), or null. */
export function releaseBrief(briefs: unknown, ticker: string, day: string, cik: string | null): FlashBrief | null {
  if (!Array.isArray(briefs)) return null;
  const at = Date.parse(`${day}T00:00:00Z`);
  const own = (url: unknown) => typeof url === "string" && (hostAllowed(ticker, url)
    || (!!cik && new RegExp(`^https://www\\.sec\\.gov/Archives/edgar/data/${Number(cik)}/\\d{18}/[A-Za-z0-9._-]+$`).test(url)));
  return (briefs as FlashBrief[]).filter(b => b && b.ticker === ticker && b.kind === "earnings" && FLASH_ID.test(String(b.researchId ?? "")) && DETERMINISTIC.has(b.method)
    && typeof b.publishedAt === "string" && own(b.url) && Array.isArray(b.facts))
    .map(b => ({ b, d: releaseDay(b.publishedAt!) }))
    .filter(x => x.d && Math.abs(Date.parse(`${x.d}T00:00:00Z`) - at) <= 2 * DAY)
    .sort((a, b) => b.d!.localeCompare(a.d!))[0]?.b ?? null;
}

/** The filing's figures with the release's quarter laid over them, or null when the release does not give both figures with their year-ago
 *  values in the filing's currency, or its period does not follow the filing's quarter. */
export function releaseOverlay(sec: Financials, brief: FlashBrief, day: string): Financials | null {
  const q = sec.quarterRevenue;
  if (sec.status !== "ready" || !q || sec.periodMonths || !brief.facts) return null;
  const fact = (key: string) => brief.facts!.find(f => f && f.key === key);
  const amount = (value: unknown) => typeof value === "string" ? parseAmount(value) : null;
  const rev = fact("revenue"), oi = fact("operating-income");
  const [revNow, revAgo, oiNow, oiAgo] = [amount(rev?.value), amount(rev?.comparisons?.yearAgo), amount(oi?.value), amount(oi?.comparisons?.yearAgo)];
  if (!revNow || !revAgo || !oiNow || !oiAgo || [revNow, revAgo, oiNow, oiAgo].some(a => a.currency !== q.unit) || revNow.millions <= 0 || revAgo.millions <= 0) return null;
  const period = normalizePeriod(brief.period);
  if (!period || typeof brief.url !== "string") return null;
  const end = nextQuarterEnd(q.end), start = iso(Date.parse(`${q.end}T00:00:00Z`) + DAY);
  const released = Date.parse(`${day}T00:00:00Z`) - Date.parse(`${end}T00:00:00Z`);
  // The release follows the quarter it reports, within the time a company has to report it.
  if (released < 0 || released > 75 * DAY) return null;
  const yearAgo = (d: string) => iso(Date.parse(`${d}T00:00:00Z`) - (monthEnd(d) ? 365 : 364) * DAY);
  const fact_ = (millions: number, tag: string, s: string, e: string): Fact => ({ value: millions * 1e6, unit: q.unit, start: s, end: e, filed: day, accession: null, tag, basis: q.basis });
  const margin = oiNow.millions / revNow.millions * 100;
  const series = !sec.marginPeriod && sec.quarterMargins && sec.quarterMargins.length === 4 ? [{ periodEnd: end, value: margin }, ...sec.quarterMargins.slice(0, 3)] : null;
  return {
    ...sec,
    dataWarnings: [],
    quarterRevenue: fact_(revNow.millions, "EarningsRelease", start, end),
    previousQuarterRevenue: fact_(revAgo.millions, "EarningsRelease", yearAgo(start), yearAgo(end)),
    quarterOperatingIncome: fact_(oiNow.millions, "EarningsRelease", start, end),
    quarterRevenueGrowth: (revNow.millions / revAgo.millions - 1) * 100,
    quarterRevenueQoq: (revNow.millions / (q.value / 1e6) - 1) * 100,
    quarterOperatingMargin: margin,
    quarterMargins: series,
    quarterRevenueTtm: null,
    quarterSourceUrl: brief.url,
    // The previous quarter's balance sheet still scores financial strength; the screen says it is the previous quarter's.
    ...(sec.balance ? { balanceFromQuarter: sec.balance.end } : {}),
    release: { period, day, url: brief.url, publisher: typeof brief.publisher === "string" && brief.publisher.length <= 80 ? brief.publisher : "Earnings release", fromQuarter: q.end },
  };
}
