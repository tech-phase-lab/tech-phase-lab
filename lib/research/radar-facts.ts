/** Financial Radar numbers from SEC "company facts" (standard us-gaap tags), tolerant of how companies name things.
 *
 *  - Earning power = operating cash flow as a share of revenue; free cash flow (minus capital expenditure) is kept for the detail.
 *  - Staying power = cash and short-term investments / (borrowings + lease liabilities), at the balance date.
 *  - Flows use the latest fiscal year when the balance date is a year end, otherwise the trailing four quarters
 *    (last fiscal year + this year to date - last year's same period). Which one was used is recorded.
 *  - The previous earnings snapshot is computed the same way one filing earlier, so the movement (dotted line, arrows)
 *    comes from the same data and updates itself when a new filing appears.
 */
type Fact = { start?: string; end: string; val: number; form: string; filed: string };
type Unit = Record<string, Fact[]>;
export type CompanyFacts = { facts?: Record<string, Record<string, { units?: Record<string, unknown> }>> };

export type RadarSnapshot = {
  /** Balance date the snapshot is as of. */
  end: string;
  /** "annual" when a full fiscal year ends on that date, "ttm" for the trailing four quarters. */
  basis: "annual" | "ttm";
  revenue: number;
  /** Operating cash flow as a percentage of revenue (the "earning power" axis). */
  ocfMargin: number;
  /** Free cash flow (operating cash flow - capital expenditure) as a percentage of revenue. */
  fcfMargin: number;
  /** Cash and short-term investments divided by borrowings plus lease liabilities. */
  cover: number;
  /** Revenue growth against the same period a year earlier, in percent; null when that year is not available. */
  revenueGrowth: number | null;
  /** True for a company with no revenue (not yet selling): earning power cannot be calculated, so it is a stand-in of -1000% and the screen says "no revenue". */
  noRevenue?: boolean;
  /** True when customer prepayments received in these twelve months (more than a year of revenue) were taken out of the operating cash flow
   * before the margins were worked out (Nov 24: Nebius 231%, IREN 276%; see PREPAID_SHARE). */
  prepaid?: boolean;
};
/** The newest periodic report the SEC lists for the company (10-Q, 10-K, 20-F, 40-F, or a 6-K whose statements were read), so the
 * radar's period can be compared with what was actually filed (radar-filings.ts). */
export type LatestFiling = { form: string; period: string; filed: string };
export type RadarFacts = { latest: RadarSnapshot | null; previous: RadarSnapshot | null; reason?: string; filing?: LatestFiling | null; /** A newer filing exists that could not be read (a code). */ unread?: string | null };

// A 6-K carries a foreign filer's quarter (Nebius, Nov 2026); its statements are read from the exhibit when the SEC has no XBRL for it.
const FORMS = new Set(["10-K", "10-K/A", "10-Q", "10-Q/A", "20-F", "20-F/A", "40-F", "40-F/A", "6-K", "6-K/A"]);
const DAY = 86_400_000;
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const near = (a: string, b: string, within: number) => Math.abs(day(a) - day(b)) <= within;
const shift = (date: string, days: number) => new Date((day(date) + days) * DAY).toISOString().slice(0, 10);

export const REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "SalesRevenueGoodsNet", "ifrs-full:Revenue", "ifrs-full:RevenueFromContractsWithCustomers"];
export const OPERATING_CASH = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "ifrs-full:CashFlowsFromUsedInOperatingActivities"];
export const CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets", "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "ifrs-full:PurchaseOfPropertyPlantAndEquipment"];
/** The cash flow statement's change in customer prepayments (contract liabilities / deferred revenue): positive when more was received in advance. */
export const PREPAYMENTS = ["IncreaseDecreaseInContractWithCustomerLiability", "IncreaseDecreaseInDeferredRevenue", "IncreaseDecreaseInDeferredRevenueAndCustomerAdvancesAndDeposits", "IncreaseDecreaseInCustomerAdvances", "ifrs-full:IncreaseDecreaseInContractLiabilities"];
/** The change in receivables: positive when receivables grew (money billed, not yet collected). */
export const RECEIVABLES = ["IncreaseDecreaseInAccountsReceivable", "IncreaseDecreaseInReceivables", "IncreaseDecreaseInAccountsAndOtherReceivables", "ifrs-full:IncreaseDecreaseInTradeAndOtherReceivables"];
export const CASH = ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash", "ifrs-full:CashAndCashEquivalents"];
const CASH_AND_INVESTMENTS = ["CashCashEquivalentsAndShortTermInvestments", "CashCashEquivalentsAndMarketableSecurities"];
const SHORT_INVESTMENTS = ["MarketableSecuritiesCurrent", "ShortTermInvestments", "DebtSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent", "OtherShortTermInvestments"];
const DEBT_TOTAL = ["DebtLongtermAndShorttermCombinedAmount", "LongTermDebt", "DebtAndCapitalLeaseObligations", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "DebtInstrumentCarryingAmount", "ifrs-full:Borrowings"];
const DEBT_CURRENT = ["DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "NotesPayableCurrent", "ConvertibleNotesPayableCurrent", "ConvertibleDebtCurrent", "SeniorNotesCurrent", "ifrs-full:CurrentBorrowings"];
// Dec 6: SentinelOne filed its new convertible notes only as ConvertibleLongTermNotesPayable (the non-current convertible notes), which
// was not read; its convertible-debt proceeds then made the balance date unusable and the radar stayed on the quarter before.
const DEBT_LONG = ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesPayable", "ConvertibleLongTermNotesPayable", "ConvertibleNotesPayableNoncurrent", "ConvertibleDebtNoncurrent", "SeniorNotesNoncurrent", "NotesPayableNoncurrent", "LongTermLineOfCredit", "ConvertibleDebt", "ConvertibleNotesPayable", "SeniorNotes", "SecuredDebt", "ifrs-full:NoncurrentBorrowings"];
const SHORT_BORROWINGS = ["ShortTermBorrowings", "CommercialPaper", "LinesOfCreditCurrent", "ShortTermBankLoansAndNotesPayable"];
// IFRS has one lease model: its lease liabilities sit with the operating leases.
const LEASE_OPERATING = { total: ["OperatingLeaseLiability", "ifrs-full:LeaseLiabilities"], current: ["OperatingLeaseLiabilityCurrent", "ifrs-full:CurrentLeaseLiabilities"], long: ["OperatingLeaseLiabilityNoncurrent", "ifrs-full:NoncurrentLeaseLiabilities"] };
const LEASE_FINANCE = { total: ["FinanceLeaseLiability"], current: ["FinanceLeaseLiabilityCurrent"], long: ["FinanceLeaseLiabilityNoncurrent"] };

const taxonomyOf = (tag: string) => tag.includes(":") ? tag.split(":", 2) as [string, string] : ["us-gaap", tag] as const;
/** A tag's USD facts; "ifrs-full:Name" reads the IFRS taxonomy (a foreign filer's 20-F), a bare name reads us-gaap. */
function series(data: CompanyFacts, tag: string): Fact[] {
  const [taxonomy, name] = taxonomyOf(tag);
  const units = data.facts?.[taxonomy]?.[name]?.units as Unit | undefined;
  const rows = units?.USD;
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row.val === "number" && Number.isFinite(row.val) && typeof row.end === "string" && typeof row.filed === "string" && FORMS.has(row.form) && /^\d{4}-\d{2}-\d{2}$/.test(row.end));
}
/** Latest-filed value among facts that pass `accept`; a restated figure replaces the original. */
function pick(rows: Fact[], accept: (row: Fact) => boolean): Fact | null {
  let best: Fact | null = null;
  for (const row of rows) if (accept(row) && (!best || row.filed > best.filed)) best = row;
  return best;
}
const duration = (row: Fact) => row.start ? day(row.end) - day(row.start) + 1 : NaN;

/** The year to date ending around `end`: the latest filed; of one filing's quarter and year to date (same filing date), the longer, since
 * the trailing year is built from the year to date. */
function yearToDate(rows: Fact[], end: string): Fact | null {
  let best: Fact | null = null;
  for (const row of rows) {
    if (!near(row.end, end, 4) || duration(row) < 80 || duration(row) > 290) continue;
    if (!best || row.filed > best.filed || (row.filed === best.filed && duration(row) > duration(best) + 20)) best = row;
  }
  return best;
}
/** One flow (revenue, cash flow) for the twelve months ending around `end`. */
function twelveMonths(data: CompanyFacts, tags: string[], end: string): { value: number; basis: "annual" | "ttm" } | null {
  const durations = (tag: string) => series(data, tag).filter(row => row.start);
  const priorYearOf = (rows: Fact[], ytd: Fact) => pick(rows, row => near(row.end, shift(ytd.start!, -1), 8) && duration(row) >= 350 && duration(row) <= 380);
  const partial: { ytd: Fact; priorYtd: Fact }[] = [];
  for (const tag of tags) {
    const rows = durations(tag);
    const year = pick(rows, row => near(row.end, end, 9) && duration(row) >= 350 && duration(row) <= 380);
    if (year) return { value: year.val, basis: "annual" };
    const ytd = yearToDate(rows, end);
    if (!ytd?.start) continue;
    const priorYtd = pick(rows, row => near(row.end, shift(end, -365), 8) && near(row.start!, shift(ytd.start!, -365), 8) && Math.abs(duration(row) - duration(ytd)) <= 8);
    const priorYear = priorYearOf(rows, ytd);
    if (priorYtd && priorYear) return { value: priorYear.val + ytd.val - priorYtd.val, basis: "ttm" };
    if (priorYtd) partial.push({ ytd, priorYtd });
  }
  // The quarters and the last year filed under different names of the same line (Nov 18: Arista's capital spending is
  // PaymentsToAcquirePropertyPlantAndEquipment in its 10-Qs but PaymentsToAcquireProductiveAssets in its 10-K; Applied Optoelectronics
  // renamed it in 2026), which left both on an old quarter. The year to date and the same period a year earlier still come from one
  // name; only the last full year is taken from another name of the same list.
  for (const { ytd, priorYtd } of partial) {
    for (const tag of tags) {
      const priorYear = priorYearOf(durations(tag), ytd);
      if (priorYear) return { value: priorYear.val + ytd.val - priorYtd.val, basis: "ttm" };
    }
  }
  return null;
}
function instant(data: CompanyFacts, tags: string[], end: string): number | null {
  for (const tag of tags) {
    const row = pick(series(data, tag).filter(r => !r.start), r => r.end === end);
    if (row) return row.val;
  }
  return null;
}
const sumKnown = (values: (number | null)[]) => values.reduce<number>((sum, v) => sum + (v ?? 0), 0);

function cashAt(data: CompanyFacts, end: string): number | null {
  const combined = instant(data, CASH_AND_INVESTMENTS, end);
  if (combined !== null) return combined;
  const cash = instant(data, CASH, end);
  if (cash === null) return null;
  return cash + (instant(data, SHORT_INVESTMENTS, end) ?? 0);
}
const BORROWING_NAME = /^(?:DebtInstrument|LongTermDebt|ShortTermBorrow|NotesPayable|ConvertibleNotes|ConvertibleLongTermNotes|ConvertibleDebt|ConvertibleSubordinatedDebt|LineOfCredit|LinesOfCredit|CommercialPaper|SeniorNotes|SecuredDebt|DebtCurrent|DebtLongterm|ProceedsFromIssuanceOfDebt|ProceedsFromIssuanceOfLongTermDebt|RepaymentsOfDebt|RepaymentsOfLongTermDebt|ProceedsFromNotesPayable|ProceedsFromConvertibleDebt)/;
/** True when nothing was borrowed under any name in the year to `end`: such a company files no debt line, so an
 * absent line means no debt. */
function noRecentBorrowing(data: CompanyFacts, end: string): boolean {
  const from = shift(end, -400);
  const tags = Object.keys(data.facts?.["us-gaap"] ?? {});
  return !tags.some(tag => BORROWING_NAME.test(tag) && series(data, tag).some(row => Math.abs(row.val) > 0 && row.end >= from && row.end <= shift(end, 5)));
}
function leaseAt(data: CompanyFacts, kind: typeof LEASE_OPERATING, end: string): number {
  const total = instant(data, kind.total, end);
  if (total !== null) return total;
  return sumKnown([instant(data, kind.current, end), instant(data, kind.long, end)]);
}
/** Borrowings plus leases at the balance date; null when the balance sheet names no borrowing at all.
 * Companies use "LongTermDebt" both for the whole and for the non-current part, so it is only used as the long
 * part when no explicit non-current tag exists. */
function owedAt(data: CompanyFacts, end: string): number | null {
  const explicitCurrent = instant(data, ["DebtCurrent"], end);
  const current = explicitCurrent ?? (instant(data, DEBT_CURRENT.slice(1), end));
  const short = explicitCurrent === null ? instant(data, SHORT_BORROWINGS, end) : null; // DebtCurrent already holds them
  const long = instant(data, DEBT_LONG, end) ?? instant(data, DEBT_TOTAL, end);
  const operating = leaseAt(data, LEASE_OPERATING, end), finance = leaseAt(data, LEASE_FINANCE, end);
  const named = current !== null || long !== null || short !== null || operating > 0 || finance > 0;
  if (named) return sumKnown([current, short, long]) + operating + finance;
  // Nothing borrowed under any name for a year: a company with no debt files no debt line.
  return noRecentBorrowing(data, end) ? 0 : null;
}

export const NO_REVENUE_MARGIN = -1000;
/** Customer prepayments are taken out of the operating cash flow when the twelve months' increase is more than a full year of revenue
 * (money for years ahead, which is not earned yet). On Nov 24 only Nebius (4.3 years of revenue) and IREN (3.6) were above it, both with
 * operating cash flow above their revenue; the next were CoreWeave (0.63) and GE Vernova's turbine deposits (0.57), then Vertiv (0.23),
 * and subscription billing at most 0.18 (CrowdStrike, Arista). */
export const PREPAID_SHARE = 1;

/** Every revenue name gives its twelve months; the first usable one is used. A part of revenue cannot exceed the whole, so when the
 * total ("Revenues") is smaller than the name chosen, that name mixes two definitions and the total is used (Nov 24: IREN's 10-Q restated
 * last year's contract revenue without its bitcoin mining, which made its trailing year 900 million dollars instead of 695). */
function revenueTag(data: CompanyFacts, end: string, basis: "annual" | "ttm"): { tag: string; value: number } | "none" | null {
  let sawRevenue = false, chosen: { tag: string; value: number } | null = null;
  for (const tag of REVENUE) {
    const now = twelveMonths(data, [tag], end);
    if (now && now.value > 0) sawRevenue = true;
    // Revenue and cash flow must cover exactly the same twelve months: both the fiscal year, or both the trailing four quarters.
    if (!now || now.value <= 0 || now.basis !== basis) continue;
    chosen = { tag, value: now.value };
    break;
  }
  if (!chosen) return sawRevenue ? null : "none";
  if (chosen.tag !== "Revenues") {
    const total = twelveMonths(data, ["Revenues"], end);
    if (total && total.basis === basis && total.value > 0 && total.value < chosen.value * 0.99) return { tag: "Revenues", value: total.value };
  }
  return chosen;
}

/** Growth against the same period a year earlier. The trailing year a year ago first; when that cannot be added up (a foreign filer
 * whose older quarters were never read, a newly listed company), this year to date against the same months a year earlier, which one
 * report states side by side (Nov 24: Nebius and Applied Digital showed "売上 —"). */
function growthOf(data: CompanyFacts, tag: string, end: string, value: number, basis: "annual" | "ttm"): number | null {
  const before = twelveMonths(data, [tag], shift(end, -364));
  if (before && before.value > 0) return (value / before.value - 1) * 100;
  if (basis !== "ttm") return null;
  const rows = series(data, tag).filter(row => row.start);
  const ytd = yearToDate(rows, end);
  if (!ytd?.start) return null;
  const prior = pick(rows, row => near(row.end, shift(ytd.end, -365), 8) && near(row.start!, shift(ytd.start!, -365), 8) && Math.abs(duration(row) - duration(ytd)) <= 8);
  return prior && prior.val > 0 && ytd.val > 0 ? (ytd.val / prior.val - 1) * 100 : null;
}

/** Customer prepayments received in the twelve months, when they exceed PREPAID_SHARE times revenue: the increase in contract liabilities,
 * less what of it was billed and is still unpaid (the growth in receivables), so that money not yet received is not taken out twice. */
function prepaidCash(data: CompanyFacts, end: string, basis: "annual" | "ttm", revenue: number): number {
  const advance = twelveMonths(data, PREPAYMENTS, end);
  if (!advance || advance.basis !== basis || advance.value <= revenue * PREPAID_SHARE) return 0;
  const receivable = twelveMonths(data, RECEIVABLES, end);
  const unpaid = receivable && receivable.basis === basis ? Math.max(0, receivable.value) : 0;
  return Math.max(0, advance.value - unpaid);
}

function snapshotAt(data: CompanyFacts, end: string): RadarSnapshot | null {
  const cash = cashAt(data, end), owed = owedAt(data, end);
  if (cash === null || cash < 0 || owed === null || owed < 0) return null;
  const operating = twelveMonths(data, OPERATING_CASH, end), capex = twelveMonths(data, CAPEX, end);
  if (!operating || !capex || operating.basis !== capex.basis) return null;
  const cover = owed > 0 ? cash / owed : Number.POSITIVE_INFINITY;
  const revenue = revenueTag(data, end, operating.basis);
  // No revenue for these twelve months (not selling yet, or too little history to add up a year): the balance sheet is still shown, earning power is not.
  if (revenue === "none") return { end, basis: operating.basis, revenue: 0, ocfMargin: NO_REVENUE_MARGIN, fcfMargin: NO_REVENUE_MARGIN, cover, revenueGrowth: null, noRevenue: true };
  if (!revenue) return null;
  const prepaid = prepaidCash(data, end, operating.basis, revenue.value);
  const earned = operating.value - prepaid;
  return {
    end, basis: operating.basis, revenue: revenue.value,
    ocfMargin: earned / revenue.value * 100,
    fcfMargin: (earned - Math.abs(capex.value)) / revenue.value * 100,
    cover, revenueGrowth: growthOf(data, revenue.tag, end, revenue.value, operating.basis),
    ...(prepaid > 0 ? { prepaid: true } : {}),
  };
}

/** True when the cash line is filed only in another currency (an IFRS filer reporting in euros): the radar's sizes are dollars, so it is not drawn. */
function otherCurrency(data: CompanyFacts): boolean {
  return CASH.some(tag => {
    const [taxonomy, name] = taxonomyOf(tag);
    const units = data.facts?.[taxonomy]?.[name]?.units;
    return !!units && Object.keys(units).some(unit => unit !== "USD");
  });
}

/** Latest snapshot and the one before it (the previous earnings), from one company-facts payload. */
export function radarFacts(data: unknown, now = Date.now()): RadarFacts {
  const root = data as CompanyFacts;
  const ends = new Set<string>();
  for (const tag of [...CASH, ...CASH_AND_INVESTMENTS]) for (const row of series(root, tag)) if (!row.start) ends.add(row.end);
  const candidates = [...ends].filter(end => day(end) <= now / DAY).sort().reverse().slice(0, 10);
  if (!candidates.length) return { latest: null, previous: null, reason: otherCurrency(root) ? "currency" : "no-balance-sheet" };
  let latest: RadarSnapshot | null = null, previous: RadarSnapshot | null = null;
  for (const end of candidates) {
    const snapshot = snapshotAt(root, end);
    if (!snapshot) { if (!latest && now / DAY - day(end) > 400) break; continue; }
    if (!latest) latest = snapshot;
    else if (day(latest.end) - day(end) >= 60) { previous = snapshot; break; }
  }
  if (!latest) return { latest: null, previous: null, reason: "not-derivable" };
  return { latest, previous };
}
