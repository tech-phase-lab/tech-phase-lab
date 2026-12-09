import fiscal from "../../scripts/research/fiscal_year_ends.json" with { type: "json" };

/** The fiscal year ends the monitor's period labels come from (SEC EDGAR submissions fiscalYearEnd, scripts/research/generic_results.py). */
const FISCAL_YEAR_END: Record<string, { fiscalYearEnd?: string | null }> = fiscal.companies;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 86_400_000;

/** (fiscal year, quarter) of a quarter ending on `end` for a fiscal year ending each year on `fye` ('MMDD'), named by the calendar year its
 * last day falls in; null when uncertain. The same rule as scripts/research/generic_results.py fiscal_quarter. */
function fiscalQuarter(end: number, fye: string): { year: number; quarter: number } | null {
  if (!/^(0[1-9]|1[0-2])[0-3]\d$/.test(fye)) return null;
  const month = Number(fye.slice(0, 2)), day = Number(fye.slice(2));
  const yearEnd = (year: number) => Date.UTC(year, month - 1, Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()));
  const endYear = new Date(end).getUTCFullYear();
  const year = [endYear - 1, endYear, endYear + 1, endYear + 2].find(y => yearEnd(y) >= end - 10 * DAY);
  if (year === undefined) return null;
  const days = Math.round((end - yearEnd(year - 1)) / DAY), quarter = Math.round(days / 91.31);
  return quarter >= 1 && quarter <= 4 && Math.abs(days - quarter * 91.31) <= 12 ? { year, quarter } : null;
}
const calendarYear = (fye: string) => /^12(2\d|3[01])$/.test(fye) || /^010[1-7]$/.test(fye);

/** An earnings flash's quarter in one form (owner, Dec 9): 「Q1 FY2027」 for a company that names its fiscal years, 「Q3 2026」 for a
 * calendar-year company. Arm's "Q2 FYE27" reads Q2 FY2027; Lam Research's "Sep 2026 quarter" is placed in its fiscal year from the stored
 * fiscal year end (Q1 FY2027). Anything else is returned as given. */
export function flashPeriod(ticker: string, period: string): string {
  const text = period.trim();
  const fye = /^Q([1-4]) ?FYE ?(\d\d)$/i.exec(text);
  if (fye) return `Q${fye[1]} FY20${fye[2]}`;
  const fy = /^Q([1-4]) ?FY ?(20\d\d)$/i.exec(text);
  if (fy) return `Q${fy[1]} FY${fy[2]}`;
  const month = /^([A-Z][a-z]{2})[a-z]* (20\d\d) quarter$/.exec(text);
  const yearEnd = FISCAL_YEAR_END[ticker]?.fiscalYearEnd;
  if (month && MONTHS.includes(month[1]) && yearEnd) {
    const index = MONTHS.indexOf(month[1]), year = Number(month[2]);
    const found = fiscalQuarter(Date.UTC(year, index + 1, 0), yearEnd);
    if (found) return calendarYear(yearEnd) ? `Q${found.quarter} ${found.year}` : `Q${found.quarter} FY${found.year}`;
  }
  return text;
}
