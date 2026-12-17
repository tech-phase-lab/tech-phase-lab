import type { ResultFact } from "./market-results";
import { guidanceRevision, outlookName, type EpsConsensus } from "./x-post-copy.ts";

/** The results card as one scannable table (owner, Nov 23: "hard to read, unusable"): 項目 / 実績 / 前年比 / 市場予想との差, then the
 * company's own guidance. Every value is the brief's own figure (read from the company's release); a ratio shown here (operating
 * margin, change from a year ago) is computed only from two such figures. Nothing is estimated; a figure that is missing is omitted. */
export type TableRow = { key: string; label: { ja: string; en: string }; actual: { ja: string; en: string };
  yoy: { ja: string; en: string } | null;
  /** Under the actual, small and in parentheses (owner, Nov 28): 「（会社予想 540〜560億ドル）」 under revenue, 「（市場予想 8.10ドル）」 under
   * the EPS the consensus matched, 「従来予想を上方修正」 under an outlook. No verdict word on a result. */
  note: { ja: string; en: string } | null; tone: "up" | "down" | null };
export type EarningsTable = { results: TableRow[]; guidance: TableRow[] };

const AMOUNT = /^(\$|€|NT\$|₩)?(-?)\$?(\d+(?:\.\d+)?)([BMKT]?)$/;
const SCALE: Record<string, number> = { T: 1e12, B: 1e9, M: 1e6, K: 1e3, "": 1 };
type Parsed = { currency: string; value: number; unit: string };
export function parseFigure(text: string): Parsed | null {
  const m = AMOUNT.exec(text.trim());
  if (!m) return null;
  const n = Number(m[3]);
  return Number.isFinite(n) ? { currency: m[1] ?? "", value: (m[2] ? -1 : 1) * n * SCALE[m[4]], unit: m[4] } : null;
}
const group = (n: number) => n.toLocaleString("en-US");
/** Rounded half up on the printed decimal (775.5M -> 7.76億, not the binary 7.75499… -> 7.75). */
const fixed = (n: number, digits: number) => { const r = Number(`${Math.round(Number(`${n}e${digits}`))}e-${digits}`); return String(Number.isFinite(r) && !String(n).includes("e") ? r : Number(n.toFixed(digits))); };

/** Japanese money: 1億ドル and over in 億 (14.71億ドル, 1,158億ドル), under it in 万 (3,323万ドル). Always the magnitude: the sign is in the label. */
export function moneyJa(usd: number, currency = "$"): string {
  const unit = currency === "€" ? "ユーロ" : currency === "NT$" ? "台湾ドル" : currency === "₩" ? "ウォン" : "ドル";
  const v = Math.abs(usd);
  if (v >= 1e12) return `${fixed(v / 1e12, 2)}兆${unit}`;
  if (v >= 1e8) { const oku = v / 1e8; return `${oku >= 1000 ? group(Math.round(oku)) : fixed(oku, 2)}億${unit}`; }
  if (v >= 1e4) return `${group(Math.round(v / 1e4))}万${unit}`;
  return `${group(Math.round(v))}${unit}`;
}
export function moneyEn(usd: number, currency = "$"): string {
  const v = Math.abs(usd);
  const [n, u] = v >= 1e12 ? [v / 1e12, "T"] : v >= 1e9 ? [v / 1e9, "B"] : v >= 1e6 ? [v / 1e6, "M"] : [v, ""];
  return `${currency}${fixed(n, n < 10 ? 2 : n < 1000 ? 1 : 0)}${u}`;
}
const perShare = (v: number, currency = "$") => ({ ja: `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}${currency === "$" ? "ドル" : currency}`, en: `${v < 0 ? "−" : ""}${currency}${Math.abs(v).toFixed(2)}` });
/** "+1,097%" with a thousands separator, as the X copy writes it (Nov 28: MU's table read "+1097%"). */
const pct = (n: number, digits = 0) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;

/** Keys whose value is per share; the rest of the money keys are totals. */
const PER_SHARE = new Set(["eps", "adjusted-eps"]);
/** Label for each key; a total that can be negative names the loss itself (純損失 / 営業損失), never 純損益. */
const NAMES: Record<string, [string, string, string?, string?]> = {
  revenue: ["売上高", "Revenue"],
  // segment revenue as the release names it (MRVL's end markets, Dec 2)
  "data-center-revenue": ["データセンター売上高", "Data Center revenue"],
  "communications-revenue": ["通信・その他売上高", "Communications and other revenue"],
  arr: ["ARR", "ARR"],
  // GAAP figures plain, the company's non-GAAP figures 「（調整後）」 after the name (owner, Nov 28: 「EPS」 and 「EPS（調整後）」; Dec 2:
  // every figure in both bases, each labelled)
  "gross-margin": ["粗利益率", "Gross margin"],
  "adjusted-gross-margin": ["粗利益率（調整後）", "Gross margin (adjusted)"],
  "operating-income": ["営業利益", "Operating income", "営業損失", "Operating loss"],
  "adjusted-operating-income": ["営業利益（調整後）", "Operating income (adjusted)", "営業損失（調整後）", "Operating loss (adjusted)"],
  "operating-margin": ["営業利益率", "Operating margin"],
  "adjusted-operating-margin": ["営業利益率（調整後）", "Operating margin (adjusted)"],
  "net-income": ["純利益", "Net income", "純損失", "Net loss"],
  "adjusted-net-income": ["純利益（調整後）", "Net income (adjusted)", "純損失（調整後）", "Net loss (adjusted)"],
  eps: ["EPS", "EPS"],
  "adjusted-eps": ["EPS（調整後）", "EPS (adjusted)"],
  "adjusted-ebitda": ["調整後EBITDA", "Adjusted EBITDA"],
  "operating-cash-flow": ["営業CF", "Operating cash flow"],
  "free-cash-flow": ["フリーCF", "Free cash flow"],
  capex: ["設備投資", "Capital expenditures"],
  "share-repurchases": ["自社株買い", "Share repurchases"],
  cash: ["期末現金・同等物", "Cash and equivalents"],
  "cash-and-investments": ["現金・短期投資", "Cash and short-term investments"],
};
/** Each GAAP figure with its adjusted figure right under it. */
const ORDER = ["revenue", "data-center-revenue", "communications-revenue", "arr", "gross-margin", "adjusted-gross-margin", "operating-income",
  "adjusted-operating-income", "operating-margin", "adjusted-operating-margin", "net-income", "adjusted-net-income", "eps", "adjusted-eps",
  "adjusted-ebitda", "operating-cash-flow", "capex", "free-cash-flow", "share-repurchases", "cash", "cash-and-investments"];
/** Segment revenue: its share of revenue is shown under it (owner, Dec 2: 「データセンター 26.50億ドル +75%（売上構成比 84%）」). */
const SEGMENTS = new Set(["data-center-revenue", "communications-revenue"]);
/** A margin the release does not state: profit ÷ revenue, both the release's own figures, this quarter and (for 前年比) a year earlier. */
const DERIVED_MARGIN: Record<string, string> = { "operating-margin": "operating-income", "adjusted-operating-margin": "adjusted-operating-income" };

function yearOnYear(key: string, fact: ResultFact, now: Parsed | null): TableRow["yoy"] {
  const stated = (fact.comparisons as { growth?: string } | undefined)?.growth;
  if (stated && /^[+-]\d+(?:\.\d+)?%$/.test(stated)) { const n = Number(stated.slice(0, -1)); return { ja: pct(n, stated.includes(".") ? 1 : 0), en: pct(n, stated.includes(".") ? 1 : 0) }; }
  const before = fact.comparisons?.yearAgo;
  if (!before) return null;
  if (fact.value.endsWith("%") && before.endsWith("%")) {
    const d = Number(fact.value.slice(0, -1)) - Number(before.slice(0, -1));
    return Number.isFinite(d) ? { ja: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}pt`, en: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts` } : null;
  }
  const prior = parseFigure(before);
  if (!now || !prior || now.currency !== prior.currency) return null;
  const a = now.value, b = prior.value;
  if (b > 0 && a >= 0) return { ja: pct((a - b) / b * 100), en: pct((a - b) / b * 100) };
  if (b === 0) return null;
  // A loss on either side has no meaningful percentage: the year-ago figure with its sign, as the card's 前年比 cell writes it (Dec 6,
  // owner: 「赤字縮小だけってどういうこと？数字は？」, then no 「前年」 and no words, 「普通に-3.300億みたいに書けばいいだけ」), in this line's own
  // notation without ドル: 「EPS −0.65ドル（−0.87）・純損失 2.29億ドル（−2.94億）」.
  const sign = b < 0 ? "−" : "", currency = prior.currency || "$";
  return PER_SHARE.has(key) ? { ja: `${sign}${Math.abs(b).toFixed(2)}`, en: `${sign}${currency}${Math.abs(b).toFixed(2)}` }
    : { ja: `${sign}${moneyJa(b, currency).replace(/(?<!台湾)ドル$/, "")}`, en: `${sign}${moneyEn(b, currency)}` };
}

function valueOf(key: string, fact: ResultFact): { actual: TableRow["actual"]; parsed: Parsed | null } | null {
  if (fact.value.endsWith("%") && /^-?\d+(?:\.\d+)?%$/.test(fact.value)) { const t = fact.value.replace(/^-/, "−"); return { actual: { ja: t, en: t }, parsed: null }; }
  const parsed = parseFigure(fact.value);
  if (!parsed) return null;
  // a per-share amount outside EPS (Micron's quarterly dividend, Dec 17) is written as one
  if (PER_SHARE.has(key) || /per share$/i.test(fact.en)) return { actual: perShare(parsed.value, parsed.currency || "$"), parsed };
  return { actual: { ja: moneyJa(parsed.value, parsed.currency || "$"), en: moneyEn(parsed.value, parsed.currency || "$") }, parsed };
}

/** "$1.5232B-$1.5292B" -> 15.23〜15.29億ドル; "$1.25-$1.26" -> 1.25〜1.26ドル; "$130.0B ± 3%" -> 1,300億ドル±3%;
 * "$61.5B ± $1.5B" -> 615億ドル±15億ドル (Micron's midpoint and dollar band, as the release writes it). */
export function guidanceValue(key: string, value: string): TableRow["actual"] | null {
  const percent = /^(\d+(?:\.\d+)?)%(?:-(\d+(?:\.\d+)?)%)?$/.exec(value);  // "55.3%-56.3%" (a margin outlook) -> 55.3〜56.3%
  if (percent) return percent[2] ? { ja: `${percent[1]}〜${percent[2]}%`, en: `${percent[1]}–${percent[2]}%` } : { ja: value, en: value };
  const band = /^(.+?) ± (\d+(?:\.\d+)?%)$/.exec(value);
  if (band) { const v = guidanceValue(key, band[1]); return v ? { ja: `${v.ja}±${band[2]}`, en: `${v.en} ± ${band[2]}` } : null; }
  const dollars = /^(.+?) ± ((?:\$|€|NT\$|₩)\d+(?:\.\d+)?[BMKT]?)$/.exec(value);
  if (dollars) {
    const v = guidanceValue(key, dollars[1]), w = guidanceValue(key, dollars[2]);
    return v && w ? { ja: `${v.ja}±${w.ja}`, en: `${v.en} ± ${w.en}` } : null;
  }
  const parts = value.split(/-(?=\$|€|NT\$|₩)/);
  const nums = parts.map(parseFigure);
  if (!parts.length || parts.length > 2 || nums.some(n => n === null)) return null;
  const [lo, hi] = [nums[0]!, nums[nums.length - 1]!];
  const cur = lo.currency || "$";
  if (/eps/.test(key)) {
    const a = perShare(lo.value, cur), b = perShare(hi.value, cur);
    return parts.length === 1 ? a : { ja: `${a.ja.replace(/ドル$/, "")}〜${b.ja}`, en: `${a.en}–${b.en}` };
  }
  if (parts.length === 1) return { ja: moneyJa(lo.value, cur), en: moneyEn(lo.value, cur) };
  const ja = moneyJa(lo.value, cur), jb = moneyJa(hi.value, cur);
  const unit = /[兆億万]?(?:ドル|ユーロ|台湾ドル|ウォン)$/.exec(ja)?.[0];
  return { ja: unit && jb.endsWith(unit) ? `${ja.slice(0, -unit.length)}〜${jb}` : `${ja}〜${jb}`, en: `${moneyEn(lo.value, cur)}–${moneyEn(hi.value, cur)}` };
}

/** 「通期見通し 売上高」 -> 「通期売上」 (the section is already headed 「次の見通し」). */
const outlookLabel = (ja: string) => outlookName(ja).replace(/見通し(?=（[^（）]+）$|$)/, "").replace(/調整後(EPS|粗利益率|営業利益率?|営業費用)$/, "$1（調整後）");
/** Outlook rows: revenue, then the margins, then the EPS (GAAP before adjusted), the full year after the next quarter. */
const GUIDANCE_RANK = ["revenue", "gross-margin", "adjusted-gross-margin", "operating-expenses", "adjusted-operating-expenses", "eps", "adjusted-eps"];
const guidanceRank = (key: string) => { const i = GUIDANCE_RANK.indexOf(key.replace(/^guidance-(?:fy-)?/, "")); return i < 0 ? GUIDANCE_RANK.length : i; };

/** 「（市場予想 5.32億ドル）」: the expectation stored with this figure (release_consensus.py); its source is never named. */
function articleConsensus(key: string, fact: ResultFact): TableRow["note"] {
  const c = fact.comparisons?.consensus;
  if (!c) return null;
  const v = c.endsWith("%") ? { ja: c, en: c } : PER_SHARE.has(key) || /eps/.test(key) ? (() => { const p = parseFigure(c); return p ? perShare(p.value) : null; })()
    : (() => { const p = parseFigure(c); return p ? { ja: moneyJa(p.value, p.currency || "$"), en: moneyEn(p.value, p.currency || "$") } : null; })();
  return v ? { ja: `（市場予想 ${v.ja}）`, en: `(Consensus ${v.en})` } : null;
}
const joinNotes = (a: TableRow["note"], b: TableRow["note"]): TableRow["note"] => !a ? b : !b ? a : { ja: `${a.ja}${b.ja}`, en: `${a.en} ${b.en}` };

/** The consensus (when attached) belongs to the EPS basis it matched: `consensusKey` is "adjusted-eps" or "eps". `revenueGuidance` is
 * the company's own outlook for this quarter, given in its previous release (earnings-guidance.ts); never estimated. */
export function earningsTable(facts: ResultFact[], consensus: EpsConsensus | null = null, consensusKey: string | null = null, revenueGuidance: string | null = null): EarningsTable {
  const byKey = new Map<string, ResultFact>();
  for (const fact of facts) if (!byKey.has(fact.key)) byKey.set(fact.key, fact);
  const results: TableRow[] = [];
  const revenue = byKey.get("revenue"), revenueValue = revenue ? parseFigure(revenue.value) : null;
  // A year-ago GAAP net income far above the year-ago adjusted one (both printed in the release's reconciliation) means that quarter
  // carried one-time gains: MRVL Q3 FY26 sold its automotive Ethernet business ($1.90B GAAP against $655M adjusted), so its GAAP EPS
  // read −66% while the adjusted EPS grew 46% (Dec 2). The GAAP rows then say so; their 前年比 stays as printed.
  const agoOf = (key: string) => { const f = byKey.get(key); return f?.comparisons?.yearAgo ? parseFigure(f.comparisons.yearAgo) : null; };
  const gaapAgo = agoOf("net-income"), adjustedAgo = agoOf("adjusted-net-income");
  const oneOffYearAgo = !!gaapAgo && !!adjustedAgo && adjustedAgo.value > 0 && gaapAgo.value > adjustedAgo.value * 1.5;
  const keys = [...ORDER, ...[...byKey.keys()].filter(key => !ORDER.includes(key) && !key.startsWith("guidance-") && key !== "capex-guidance")];
  for (const key of keys) {
    if (DERIVED_MARGIN[key] && !byKey.has(key)) {
      // derived: operating income ÷ revenue, both the release's own figures; 前年比 in points from the two year-earlier figures
      const op = byKey.get(DERIVED_MARGIN[key]), opValue = op ? parseFigure(op.value) : null;
      if (opValue && revenueValue && revenueValue.value > 0 && opValue.currency === revenueValue.currency) {
        const m = opValue.value / revenueValue.value * 100;
        const opAgo = op?.comparisons?.yearAgo ? parseFigure(op.comparisons.yearAgo) : null, revAgo = revenue?.comparisons?.yearAgo ? parseFigure(revenue.comparisons.yearAgo) : null;
        const before = opAgo && revAgo && revAgo.value > 0 && opAgo.currency === revAgo.currency ? opAgo.value / revAgo.value * 100 : null;
        const d = before === null ? null : Number(m.toFixed(1)) - Number(before.toFixed(1));
        const shown = `${m < 0 ? "−" : ""}${Math.abs(m).toFixed(1)}%`;
        const gaapToo = key === "operating-margin" && byKey.has("adjusted-operating-income");
        results.push({ key, label: gaapToo ? { ja: `${NAMES[key][0]}（GAAP）`, en: `${NAMES[key][1]} (GAAP)` } : { ja: NAMES[key][0], en: NAMES[key][1] }, actual: { ja: shown, en: shown },
          yoy: d === null ? null : { ja: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}pt`, en: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts` }, note: null, tone: null });
      }
      continue;
    }
    if (key === "free-cash-flow" && !byKey.has(key)) {
      // derived when the release prints both (MRVL, Dec 2): operating cash flow − capital expenditures, named so
      const ocf = byKey.get("operating-cash-flow") ? parseFigure(byKey.get("operating-cash-flow")!.value) : null, capex = byKey.get("capex") ? parseFigure(byKey.get("capex")!.value) : null;
      const ocfAgo = agoOf("operating-cash-flow"), capexAgo = agoOf("capex");
      if (ocf && capex && ocf.currency === capex.currency) {
        const v = ocf.value - capex.value, before = ocfAgo && capexAgo ? ocfAgo.value - capexAgo.value : null;
        results.push({ key, label: { ja: "フリーCF（営業CF−設備投資）", en: "Free cash flow (OCF − capex)" }, actual: { ja: `${v < 0 ? "−" : ""}${moneyJa(v, ocf.currency || "$")}`, en: `${v < 0 ? "−" : ""}${moneyEn(v, ocf.currency || "$")}` },
          yoy: before !== null && before > 0 && v >= 0 ? { ja: pct((v - before) / before * 100), en: pct((v - before) / before * 100) } : null, note: null, tone: null });
      }
      continue;
    }
    const fact = byKey.get(key);
    if (!fact) continue;
    const shown = valueOf(key, fact);
    if (!shown) continue;
    const name = NAMES[key];
    const negative = (shown.parsed?.value ?? 0) < 0 && !PER_SHARE.has(key);
    const named = name ? (negative && name[2] ? { ja: name[2], en: name[3]! } : { ja: name[0], en: name[1] }) : { ja: fact.ja, en: fact.en };
    // GAAP named as such when the card also shows the adjusted figure (owner, Dec 2: MRVL's 「EPS 0.75ドル −66%」 read as the headline EPS)
    const label = byKey.has(`adjusted-${key}`) ? { ja: `${named.ja}（GAAP）`, en: `${named.en} (GAAP)` } : named;
    let note: TableRow["note"] = null;
    if (consensus && consensusKey === key && shown.parsed) {
      const e = perShare(consensus.estimate);
      note = { ja: `（市場予想 ${e.ja}）`, en: `(Consensus ${e.en})` };
    }
    if (key === "revenue" && revenueGuidance) {
      const g = guidanceValue("guidance-revenue", revenueGuidance);
      if (g) note = { ja: `（会社予想 ${g.ja}）`, en: `(Guidance ${g.en})` };
    }
    // the expectation a stored article states (Dec 2), with its publisher; Twelve Data's EPS consensus above wins on its own basis
    if (!(consensus && consensusKey === key)) note = joinNotes(note, articleConsensus(key, fact));
    if (!note && SEGMENTS.has(key) && shown.parsed && revenueValue && revenueValue.value > 0 && shown.parsed.currency === revenueValue.currency)
      note = { ja: `（売上構成比 ${Math.round(shown.parsed.value / revenueValue.value * 100)}%）`, en: `(${Math.round(shown.parsed.value / revenueValue.value * 100)}% of revenue)` };
    if (!note && oneOffYearAgo && (key === "net-income" || key === "eps"))
      note = { ja: "（前年同期は一時的な利益を含む。調整後の数字では除外）", en: "(Year-ago quarter included one-time gains, excluded from the adjusted figure)" };
    results.push({ key, label, actual: shown.actual, yoy: yearOnYear(key, fact, shown.parsed), note, tone: null });
  }
  const guidance: TableRow[] = [];
  for (const fact of facts) {
    if (!fact.key.startsWith("guidance-") && fact.key !== "capex-guidance") continue;
    const actual = guidanceValue(fact.key, fact.value);
    if (!actual) continue;
    // Against the company's previous outlook for the same period, when we hold it (owner, Nov 28): 上方修正 green, 下方修正 red.
    const revision = guidanceRevision(fact.value, (fact.comparisons as { priorGuidance?: string } | undefined)?.priorGuidance);
    const note = revision === "up" ? { ja: "従来予想を上方修正", en: "Raised from the previous outlook" } : revision === "down" ? { ja: "従来予想を下方修正", en: "Lowered from the previous outlook" }
      : revision === "same" ? { ja: "従来予想を据え置き", en: "Unchanged from the previous outlook" } : null;
    const expected = articleConsensus(fact.key, fact);
    guidance.push({ key: fact.key, label: { ja: outlookLabel(fact.ja), en: fact.en.replace(/^Full-year guidance\s+/i, "Full-year ").replace(/^Next-quarter guidance\s+/i, "Next-quarter ").replace(/^Guidance\s+(\w)/i, (_, c: string) => c.toUpperCase()) }, actual, yoy: null, note: joinNotes(note, expected),
      tone: revision === "down" ? "down" : revision ? "up" : null });
  }
  // next quarter first, then the full year
  guidance.sort((a, b) => Number(/fy-|通期|Full-year/i.test(a.label.ja + a.key)) - Number(/fy-|通期|Full-year/i.test(b.label.ja + b.key))
    || guidanceRank(a.key) - guidanceRank(b.key));
  return { results, guidance };
}

/** The collapsed row keeps its EPS names (owner, Nov 28: the list rows stay as they are). */
const HEADLINE_NAMES: Record<string, { ja: string; en: string }> = { eps: { ja: "EPS（GAAP）", en: "EPS (GAAP)" }, "adjusted-eps": { ja: "調整後EPS", en: "Adjusted EPS" } };

/** The collapsed row's figures in order: revenue (with its change), the EPS (adjusted first), and the net result. */
export function headlineParts(facts: ResultFact[], lang: "ja" | "en"): string[] {
  const { results } = earningsTable(facts);
  const pick = ["revenue", results.some(r => r.key === "adjusted-eps") ? "adjusted-eps" : "eps", "net-income"];
  return pick.map(key => results.find(r => r.key === key)).filter((r): r is TableRow => !!r)
    .map(r => `${(HEADLINE_NAMES[r.key] ?? r.label)[lang].replace(/（GAAP）| \(GAAP\)/, "")} ${r.actual[lang]}${r.yoy ? (lang === "ja" ? `（${r.yoy.ja}）` : ` (${r.yoy.en})`) : ""}`);
}
/** One line for the collapsed row: revenue (with its change), the EPS (adjusted first), and the net result. */
export function headline(facts: ResultFact[], lang: "ja" | "en"): string | null {
  const parts = headlineParts(facts, lang);
  return parts.length ? parts.join(lang === "ja" ? "・" : " · ") : null;
}
/** The calendar's collapsed result row (owner, Dec 12: AVGO's line took three lines on an iPhone): the first two of those figures only
 * (revenue and the EPS; without an EPS, revenue and the net result), each kept whole, so the row is at most two lines at 390px and breaks
 * only between figures. The opened card has every figure. */
export const COMPACT_FIGURES = 2;
export function compactHeadline(facts: ResultFact[], lang: "ja" | "en"): string[] {
  return headlineParts(facts, lang).slice(0, COMPACT_FIGURES);
}

/** The X post button is shown only for a card that has revenue, an EPS and the company's guidance (owner, Nov 23). */
export function postable(facts: ResultFact[]): boolean {
  const keys = new Set(facts.map(f => f.key));
  return keys.has("revenue") && (keys.has("eps") || keys.has("adjusted-eps")) && facts.some(f => f.key.startsWith("guidance-"));
}
