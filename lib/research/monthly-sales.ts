import type { ResultBrief, ResultFact } from "./market-results";
import { headlineValue, type EarningsFlashRow, type YearChange } from "./result-news.ts";

/** TSMC's monthly revenue report on ハイテク速報 (owner, Dec 10: 「月次売上を決算と勘違いしてる？載せるにしてもこの載せ方じゃダメでしょ」).
 * A monthly sales report is not a results release: its row has its own tag 「月次売上」 / "Monthly sales", stays out of the 「決算」 filter,
 * and is laid out as the earnings rows are (the AVGO card): 「11月の月次売上」, then 「売上 NT$5,619億・前月比 −4.3%」, and when opened a table
 * of this month's revenue, its change from last month and from the same month a year earlier, and the year to date, the values in the
 * flash's units (headlineValue: NT$5,619億 / NT$5.05兆) and every change in colour. */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const isMonthlySales = (brief: Pick<ResultBrief, "researchId">) => !!brief.researchId?.startsWith("ir-monthly-");

/** "+59.7%" / "-4.3%" / "(4.3)%" → its change, in colour; null for anything else. */
function stated(raw: string | undefined, lang: "ja" | "en"): YearChange | null {
  const match = /^\s*([+-]?)\(?(\d+(?:\.\d+)?)\)?%\s*$/.exec(raw ?? "");
  if (!match) return null;
  const n = Number(match[2]) * (match[1] === "-" || /\(/.test(raw ?? "") ? -1 : 1);
  if (n === 0) return { text: "0.0%", tone: "flat" };
  return { text: `${n < 0 ? (lang === "ja" ? "−" : "-") : "+"}${Math.abs(n).toFixed(1)}%`, tone: n > 0 ? "up" : "down" };
}
const growth = (fact: ResultFact | undefined) => fact?.comparisons?.growth;

export type MonthlySalesFlash = { period: string; figures: string[]; table: EarningsFlashRow[]; footnote: string };

/** The 速報 row's headline and table for a monthly sales report, or null when its period or revenue does not read. */
export function monthlySalesFlash(brief: ResultBrief, lang: "ja" | "en"): MonthlySalesFlash | null {
  const m = /^(20\d\d)-(\d\d)$/.exec(brief.period ?? "");
  const facts = brief.facts ?? [];
  const revenue = facts.find(fact => fact.key === "revenue");
  if (!m || !revenue || !isMonthlySales(brief)) return null;
  const month = Number(m[2]), ja = lang === "ja", name = MONTHS[month - 1];
  if (!name) return null;
  const mom = stated(facts.find(fact => fact.key === "revenue-mom")?.value, lang);
  const yoy = stated(growth(revenue), lang);
  const ytd = facts.find(fact => fact.key === "revenue-ytd");
  const table: EarningsFlashRow[] = [
    { key: "revenue", label: ja ? `売上高（${month}月）` : `Revenue (${name.slice(0, 3)})`, value: headlineValue(revenue.value, lang), change: null },
    ...(mom ? [{ key: "revenue-mom", label: ja ? "前月比" : "vs. last month", value: mom.text, change: null, valueTone: mom.tone }] : []),
    ...(yoy ? [{ key: "revenue-yoy", label: ja ? "前年同月比" : "vs. a year ago", value: yoy.text, change: null, valueTone: yoy.tone }] : []),
    ...(ytd ? [{ key: "revenue-ytd", label: ja ? `年初来（1〜${month}月）` : `Year to date (Jan–${name.slice(0, 3)})`,
      value: headlineValue(ytd.value, lang), change: stated(growth(ytd), lang) }] : []),
  ];
  const figures = [ja ? `売上 ${headlineValue(revenue.value, "ja")}` : `Rev ${headlineValue(revenue.value, "en")}`,
    ...(mom ? [ja ? `前月比 ${mom.text}` : `${mom.text} MoM`] : [])];
  const range = month === 1 ? (ja ? "1月" : "Jan") : ja ? `1〜${month}月` : `Jan–${name.slice(0, 3)}`;
  const beside = table.some(row => row.change);
  return { period: ja ? `${month}月の月次売上` : `${name} monthly sales`, figures, table,
    footnote: ja ? `色つきの数字は増減${beside ? `（年初来の横は前年${range}と比べた変化）` : ""}`
      : `Colored figures: changes${beside ? ` (beside year to date: vs. ${range} a year earlier)` : ""}` };
}
