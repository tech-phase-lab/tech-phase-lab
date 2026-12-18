/** 決算の深掘り, new design (owner, Dec 18: INSTRUCTIONS of deep-dive-all-1218). One section for PRO: the conclusion card with six numbers,
 * 「伸びは鈍ったのか」 (revenue per week when the quarters differ in length) or 「売上の推移」, 「伸びの中身」 (the revenue increase by segment), the
 * theme cards, the cycle card, 「現金の使い道」, 読み方の分岐 and a band with market estimates and the price after the release.
 *
 * Every number is the company's own or calculated here from it (scripts/research/dive_evidence.py makes the same calculations for the
 * monitor; tests check both against Micron FQ1 FY27). The words (headline, points, themes, readings, branches) come from the release's
 * single PRO deep-analysis call (scripts/research/deep_dive_copy.py) or from hand-written words (lib/research/deep-dive/authored). A part that
 * cannot be built is left out whole, never shown empty; the conclusion card and its numbers need code only. */
import type { Copy } from "./data";
import { diveScaled, diveUnit, fixedHalfUp, type DiveCurrency } from "./dive-money.ts";

type Lang = "ja" | "en";
export type DeepFacts = {
  version: number; ticker: string; period: string; periodEnd: string; releasedOn?: string; currency: DiveCurrency;
  revenue: { current: number; previous: number; yearAgo: number | null };
  eps: { value: number; adjusted: boolean } | null;
  grossMargin: { current: number; previous: number | null } | null;
  guidance: { low: number; high: number } | null;
  priorGuidance: { revenueLow?: number; revenueHigh?: number; epsLow?: number; epsHigh?: number; grossMargin?: number } | null;
  quarters: { label: string; end: string; start?: string; revenue: number }[];
  segments: { key: string; nameJa: string; nameEn: string; current: number; previous: number }[] | null;
  cash: { operating?: number; operatingPrevious?: number; capex?: number; capexPrevious?: number; freeCashFlow?: number; freeCashFlowAdjusted?: boolean;
    freeCashFlowRecord?: boolean; held?: number; dividendPerShare?: number; buybackAdded?: number } | null;
  inventoryDays: { current: number; previous: number | null } | null;
  sources?: { url: string; title: string; kind: string }[];
};
export type Tone = "up" | "down" | "neutral";
export type DeepTheme = {
  kind: "compare2" | "timeline" | "stats3" | "bullets"; title: Copy; subtitle: Copy | null;
  columns: { title: Copy; value: Copy; note: Copy | null; rows: { label: Copy; value: Copy; tone: Tone }[]; verdict: Copy | null; tone: Tone }[];
  points: { when: Copy; label: Copy }[]; stats: { label: Copy; value: Copy; note: Copy | null }[]; bullets: Copy[]; readings: Copy[];
};
export type CashKey = "held" | "buybackAdded" | "dividendPerShare" | "operating" | "capex" | "freeCashFlow";
export type DeepCopyBlock = {
  headline: Copy | null; bullets: Copy[]; themes: DeepTheme[];
  mix: { readings: Copy[] } | null;
  cycle: { title: Copy | null; subtitle: Copy | null; readings: Copy[] } | null;
  cash: { subtitle: Copy | null; notes: { key: CashKey; note: Copy }[]; readings: Copy[] } | null;
  branches: { case: "base" | "upside" | "reassessment"; conditions: Copy[]; reading: Copy }[];
};
/** The market's expectations (scripts/research/release_consensus.py) and the price after the release; any part may be missing. */
export type DeepBand = {
  consensus: { revenue?: number; eps?: number; outlook?: number } | null;
  price: { closeOn: string; close: number; afterHoursPercent: number } | null;
};
export type DeepDiveInput = {
  ticker: string; name: string; period: string; releasedOn: string; facts: DeepFacts; copy: DeepCopyBlock | null; band: DeepBand | null;
  labels: { margin: Copy; eps: Copy };
  /** Dec 18: the words are the automatic draft (scripts/research/auto_dive.py); set for the owner accounts only (the hold button). */
  auto?: { held: boolean; memberVisible: boolean } | null;
};

/* ---- the site's words rules (INSTRUCTIONS 3) --------------------------------------------------------------------------------- */
/** Never used anywhere in the deep dive: the comparison is 「予想を3.4%上回る」 only. */
export const BANNED_WORDING = /今回比|見通しの上限を.{0,16}上回/;
const ADVICE = /おすすめ|オススメ|買い時|売り時|買うべき|売るべき|目標株価|\bbuy\b|\bsell\b|price target|recommend/i;
const BAD_SHAPE = /[▲▼…\n]|<br/i;

/* ---- parsing (a part that does not fit is dropped; the rest stays) ------------------------------------------------------------ */
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
function copyOf(v: unknown, max = 300): Copy | null {
  if (!isRecord(v) || typeof v.ja !== "string" || typeof v.en !== "string") return null;
  const ja = v.ja.trim(), en = v.en.trim();
  if (!ja || !en || ja.length > max || en.length > max * 2) return null;
  if (BANNED_WORDING.test(ja) || ADVICE.test(ja) || ADVICE.test(en) || BAD_SHAPE.test(ja) || BAD_SHAPE.test(en) || /\$|billion|million/i.test(ja)) return null;
  return { ja, en };
}
const copies = (v: unknown, max: number): Copy[] => Array.isArray(v) ? v.map(item => copyOf(item)).filter((c): c is Copy => !!c).slice(0, max) : [];
const tone = (v: unknown): Tone => v === "up" || v === "down" ? v : "neutral";

export function parseDeepFacts(raw: unknown): DeepFacts | null {
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.ticker !== "string" || typeof raw.period !== "string" || typeof raw.periodEnd !== "string") return null;
  const rev = isRecord(raw.revenue) ? raw.revenue : null;
  const current = num(rev?.current), previous = num(rev?.previous);
  if (current === null || previous === null || current <= 0 || previous <= 0) return null;
  const currency = (["USD", "EUR", "TWD", "KRW"] as const).find(c => c === raw.currency);
  if (!currency) return null;
  // Every figure read from a document must carry its quoted source line (evidence): one without it is not shown (owner, Dec 18: no
  // number that cannot be tied to its source). A file without an evidence list (the monitor's earlier format) keeps none of them.
  const cited = new Set(Array.isArray(raw.evidence) ? raw.evidence.flatMap(e => isRecord(e) && typeof e.field === "string" && typeof e.quote === "string" && e.quote.trim() && typeof e.url === "string" && /^https:\/\//.test(e.url) ? [e.field] : []) : []);
  if (Array.isArray(raw.evidence) && !cited.has("revenue.current")) return null;  // the revenue itself must be quoted
  const pg = isRecord(raw.priorGuidance) ? raw.priorGuidance : null;
  const cash = isRecord(raw.cash) ? raw.cash : null;
  const quarters = Array.isArray(raw.quarters) ? raw.quarters.flatMap(q => isRecord(q) && typeof q.label === "string" && typeof q.end === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(q.end) && num(q.revenue) !== null ? [{ label: q.label, end: q.end, ...(typeof q.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(q.start) ? { start: q.start } : {}), revenue: q.revenue as number }] : []) : [];
  const segments = Array.isArray(raw.segments) ? raw.segments.flatMap(s => isRecord(s) && typeof s.key === "string" && typeof s.nameJa === "string" && typeof s.nameEn === "string"
    && cited.has(`segments.${s.key}.current`) && cited.has(`segments.${s.key}.previous`) && num(s.current) !== null && num(s.previous) !== null ? [{ key: s.key, nameJa: s.nameJa, nameEn: s.nameEn, current: s.current as number, previous: s.previous as number }] : []) : null;
  const g = isRecord(raw.guidance) ? raw.guidance : null, gm = isRecord(raw.grossMargin) ? raw.grossMargin : null, eps = isRecord(raw.eps) ? raw.eps : null;
  const inv = isRecord(raw.inventoryDays) ? raw.inventoryDays : null;
  const field: Record<string, string> = { revenueLow: "priorGuidance.revenue", revenueHigh: "priorGuidance.revenue", epsLow: "priorGuidance.eps", epsHigh: "priorGuidance.eps", grossMargin: "priorGuidance.grossMargin" };
  const pick = <K extends string>(from: Record<string, unknown> | null, keys: readonly K[], prefix: string) => from ? Object.fromEntries(keys.flatMap(k =>
    num(from[k]) !== null && cited.has(prefix === "priorGuidance" ? field[k] : `${prefix}.${k}`) ? [[k, from[k]]] : [])) as Partial<Record<K, number>> : null;
  return {
    version: 1, ticker: raw.ticker, period: raw.period, periodEnd: raw.periodEnd, releasedOn: typeof raw.releasedOn === "string" ? raw.releasedOn : undefined, currency,
    revenue: { current, previous, yearAgo: num(rev?.yearAgo) },
    eps: eps && num(eps.value) !== null && cited.has("eps") ? { value: eps.value as number, adjusted: eps.adjusted !== false } : null,
    grossMargin: gm && num(gm.current) !== null && cited.has("grossMargin") ? { current: gm.current as number, previous: num(gm.previous) } : null,
    guidance: g && cited.has("guidance.low") && cited.has("guidance.high") && num(g.low) !== null && num(g.high) !== null && (g.low as number) > 0 && (g.low as number) <= (g.high as number) ? { low: g.low as number, high: g.high as number } : null,
    priorGuidance: pick(pg, ["revenueLow", "revenueHigh", "epsLow", "epsHigh", "grossMargin"] as const, "priorGuidance"),
    quarters, segments: segments && segments.length ? segments : null,
    cash: cash ? { ...pick(cash, ["operating", "operatingPrevious", "capex", "capexPrevious", "freeCashFlow", "held", "dividendPerShare", "buybackAdded"] as const, "cash"),
      freeCashFlowAdjusted: cash.freeCashFlowAdjusted === true, freeCashFlowRecord: cash.freeCashFlowRecord === true && cited.has("cash.freeCashFlowRecord") } : null,
    inventoryDays: inv && num(inv.current) !== null && cited.has("inventoryDays") ? { current: inv.current as number, previous: num(inv.previous) } : null,
    sources: Array.isArray(raw.sources) ? raw.sources.flatMap(s => isRecord(s) && typeof s.url === "string" && /^https:\/\//.test(s.url) ? [{ url: s.url, title: String(s.title ?? ""), kind: String(s.kind ?? "") }] : []) : [],
  };
}

const KINDS = ["compare2", "timeline", "stats3", "bullets"] as const;
/** Dec 18 (owner: 「MU同様に3つぐらい追加したい」): up to eight theme cards, two by two on a PC, one under another on a phone. */
export const MAX_THEMES = 8;
const CASES = ["base", "upside", "reassessment"] as const;
const CASH_KEYS: readonly CashKey[] = ["held", "buybackAdded", "dividendPerShare", "operating", "capex", "freeCashFlow"];
function theme(raw: unknown): DeepTheme | null {
  if (!isRecord(raw)) return null;
  const kind = KINDS.find(k => k === raw.kind), title = copyOf(raw.title, 40);
  if (!kind || !title || /。$/.test(title.ja)) return null;
  const columns = Array.isArray(raw.columns) ? raw.columns.flatMap(c => {
    if (!isRecord(c)) return [];
    const t = copyOf(c.title, 40), v = copyOf(c.value, 40);
    if (!t || !v) return [];
    const rows = Array.isArray(c.rows) ? c.rows.flatMap(r => isRecord(r) && copyOf(r.label, 30) && copyOf(r.value, 40) ? [{ label: copyOf(r.label, 30)!, value: copyOf(r.value, 40)!, tone: tone(r.tone) }] : []).slice(0, 2) : [];
    return [{ title: t, value: v, note: copyOf(c.note, 60), rows, verdict: copyOf(c.verdict, 40), tone: tone(c.tone) }];
  }) : [];
  const points = Array.isArray(raw.points) ? raw.points.flatMap(p => isRecord(p) && copyOf(p.when, 30) && copyOf(p.label, 40) ? [{ when: copyOf(p.when, 30)!, label: copyOf(p.label, 40)! }] : []) : [];
  const stats = Array.isArray(raw.stats) ? raw.stats.flatMap(s => isRecord(s) && copyOf(s.label, 40) && copyOf(s.value, 40) ? [{ label: copyOf(s.label, 40)!, value: copyOf(s.value, 40)!, note: copyOf(s.note, 60) }] : []) : [];
  const out: DeepTheme = { kind, title, subtitle: copyOf(raw.subtitle, 60), columns: kind === "compare2" ? columns.slice(0, 2) : [], points: points.slice(0, 3),
    stats: kind === "stats3" ? stats.slice(0, 3) : [], bullets: copies(raw.bullets, kind === "bullets" ? 4 : 3), readings: copies(raw.readings, 2) };
  const ok = kind === "compare2" ? out.columns.length === 2 : kind === "timeline" ? out.points.length === 3 : kind === "stats3" ? out.stats.length >= 2 : out.bullets.length >= 2;
  return ok ? out : null;
}
export function parseDeepCopy(raw: unknown): DeepCopyBlock | null {
  if (!isRecord(raw)) return null;
  const headline = copyOf(raw.headline, 24);
  const mix = isRecord(raw.mix) ? { readings: copies(raw.mix.readings, 2) } : null;
  const cycle = isRecord(raw.cycle) ? { title: copyOf(raw.cycle.title, 40), subtitle: copyOf(raw.cycle.subtitle, 60), readings: copies(raw.cycle.readings, 2) } : null;
  const cash = isRecord(raw.cash) ? { subtitle: copyOf(raw.cash.subtitle, 60), readings: copies(raw.cash.readings, 2),
    notes: Array.isArray(raw.cash.notes) ? raw.cash.notes.flatMap(n => isRecord(n) && CASH_KEYS.includes(n.key as CashKey) && copyOf(n.note, 40) ? [{ key: n.key as CashKey, note: copyOf(n.note, 40)! }] : []) : [] } : null;
  const branches = Array.isArray(raw.branches) ? raw.branches.flatMap(b => {
    if (!isRecord(b)) return [];
    const c = CASES.find(x => x === b.case), conditions = copies(b.conditions, 3), reading = copyOf(b.reading, 80);
    return c && conditions.length && reading ? [{ case: c, conditions, reading }] : [];
  }).filter((b, i, all) => all.findIndex(x => x.case === b.case) === i).sort((a, b) => CASES.indexOf(a.case) - CASES.indexOf(b.case)) : [];
  return { headline: headline && !/\d|。$/.test(headline.ja) ? headline : null, bullets: copies(raw.bullets, 3),
    themes: Array.isArray(raw.themes) ? raw.themes.map(theme).filter((t): t is DeepTheme => !!t).slice(0, MAX_THEMES) : [],
    mix: mix?.readings.length ? mix : null, cycle, cash, branches };
}

/** Segment names in Japanese where a dive file still carries an English word (owner rule: no English names in Japanese text). The same
 * names as scripts/research/deep_analysis.py SEGMENT_GLOSSARY. */
const SEGMENT_JA: Record<string, Record<string, string>> = { GOOGL: { services: "グーグルサービス", cloud: "グーグルクラウド" } };
export const segmentJa = (ticker: string, key: string, name: string) => SEGMENT_JA[ticker]?.[key] ?? name;

/* ---- calculations (the same as dive_evidence.derived) -------------------------------------------------------------------------- */
/** now / before - 1 in percent at one decimal, half up (Python Decimal ROUND_HALF_UP). */
export const pct = (now: number, before: number) => Number(fixedHalfUp((now / before - 1) * 100, 1));
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
export function quarterWeeks(quarters: DeepFacts["quarters"]): (number | null)[] {
  return quarters.map((q, i) => {
    const days = q.start ? day(q.end) - day(q.start) + 1 : i > 0 ? day(q.end) - day(quarters[i - 1].end) : null;
    return days !== null && days % 7 === 0 && days >= 84 && days <= 105 ? days / 7 : null;
  });
}
export type Derived = {
  revenueQoq: number; outlook: { low: number; high: number; mid: number; qoq: number } | null;
  vsPrior: { revenue?: number; eps?: number; grossMarginPoints?: number };
  operatingQoq: number | null; capexRatio: { current: number; previous: number | null } | null;
  weeks: { differ: boolean; bars: { label: string; weeks: number; perWeek: number }[]; growth: [number, number]; headline: [number, number] } | null;
  segmentDelta: { total: number; revenueDelta: number; rows: { key: string; nameJa: string; nameEn: string; delta: number; share: number }[] } | null;
};
export function derive(f: DeepFacts): Derived {
  const g = f.guidance, p = f.priorGuidance ?? {}, c = f.cash ?? {};
  const mid = g ? (g.low + g.high) / 2 : null;
  const vsPrior: Derived["vsPrior"] = {};
  if (p.revenueLow !== undefined && p.revenueHigh !== undefined) vsPrior.revenue = pct(f.revenue.current, (p.revenueLow + p.revenueHigh) / 2);
  if (p.epsLow !== undefined && p.epsHigh !== undefined && f.eps) vsPrior.eps = pct(f.eps.value, (p.epsLow + p.epsHigh) / 2);
  if (p.grossMargin !== undefined && f.grossMargin) vsPrior.grossMarginPoints = Number(fixedHalfUp(f.grossMargin.current - p.grossMargin, 2));
  const weeks = quarterWeeks(f.quarters), last = f.quarters.slice(-3), lastWeeks = weeks.slice(-3);
  let w: Derived["weeks"] = null;
  if (last.length === 3 && lastWeeks.every(x => x)) {
    const per = last.map((q, i) => q.revenue / lastWeeks[i]!);
    w = { differ: lastWeeks[2] !== lastWeeks[1], bars: last.map((q, i) => ({ label: q.label, weeks: lastWeeks[i]!, perWeek: per[i] })),
      growth: [pct(per[1], per[0]), pct(per[2], per[1])], headline: [pct(last[1].revenue, last[0].revenue), pct(last[2].revenue, last[1].revenue)] };
  }
  let segmentDelta: Derived["segmentDelta"] = null;
  const segs = f.segments ?? [];
  if (segs.length >= 2) {
    const rows = segs.map(s => ({ s, d: s.current - s.previous }));
    const total = rows.reduce((sum, r) => sum + r.d, 0);
    if (total > 0 && rows.every(r => r.d >= 0)) segmentDelta = { total, revenueDelta: f.revenue.current - f.revenue.previous,
      rows: rows.sort((a, b) => b.d - a.d).map(({ s, d }) => ({ key: s.key, nameJa: s.nameJa, nameEn: s.nameEn, delta: d, share: Number(fixedHalfUp(d / total * 100, 1)) })) };
  }
  return {
    revenueQoq: pct(f.revenue.current, f.revenue.previous),
    outlook: g && mid !== null ? { low: g.low, high: g.high, mid, qoq: pct(mid, f.revenue.current) } : null,
    vsPrior, operatingQoq: c.operating !== undefined && c.operatingPrevious ? pct(c.operating, c.operatingPrevious) : null,
    capexRatio: c.capex !== undefined ? { current: Number(fixedHalfUp(c.capex / f.revenue.current * 100, 1)),
      previous: c.capexPrevious !== undefined ? Number(fixedHalfUp(c.capexPrevious / f.revenue.previous * 100, 1)) : null } : null,
    weeks: w, segmentDelta,
  };
}

/* ---- the view ---------------------------------------------------------------------------------------------------------------- */
export type Tile = { label: string; short?: string; value: string; unit: string; note: string | null; tone: "up" | "down" | "gold" | "muted"; key: string };
export type Part = { name: string; shown: boolean; reason: string };
export type DeepDiveView = {
  title: string; sub: string;
  conclusion: { headline: string | null; bullets: string[]; big: Tile[]; small: Tile[]; note: string | null };
  growth: { kind: "weeks"; title: string; subtitle: string; unit: string; bars: { label: string; sub: string; value: string; height: number; now: boolean; longer: boolean }[];
    tags: string[]; rows: { label: string; value: string; strong: boolean }[] }
    | { kind: "trend"; title: string; subtitle: string; unit: string; bars: { label: string; value: string; height: number; now: boolean }[] } | null;
  mix: { title: string; subtitle: string; segments: { name: string; delta: string; share: number; shareText: string | null }[]; readings: string[] } | null;
  themes: ResolvedTheme[];
  cycle: { title: string; subtitle: string | null; rows: { label: string; before: string; after: string }[]; readings: string[] } | null;
  cash: { title: string; subtitle: string | null; stats: { label: string; value: string; unit: string; note: string | null }[]; readings: string[] } | null;
  branches: { title: string; note: string; boxes: { key: string; label: string; conditionsLabel: string; conditions: string[]; readingLabel: string; reading: string }[] } | null;
  band: { consensus: { title: string; tags: { label: string; value: string; tone: "up" | "down" }[] } | null; price: { title: string; closeLabel: string; close: string; tag: string; tone: "up" | "down" } | null } | null;
  parts: Part[];
};
export type ResolvedTheme = {
  kind: DeepTheme["kind"]; title: string; subtitle: string | null; readings: string[]; bullets: string[];
  columns: { title: string; value: string; note: string | null; rows: { label: string; value: string; tone: Tone }[]; verdict: string | null; tone: Tone }[];
  points: { when: string; label: string }[]; stats: { label: string; value: string; note: string | null }[];
};

/** The cycle card follows semiconductors, memory and equipment (INSTRUCTIONS 5-3). */
export const CYCLICAL = new Set(["MU", "SKHY", "SNDK", "NVDA", "AMD", "ARM", "TSM", "ASML", "MRVL", "CRDO", "ALAB", "LITE"]);
const signed = (v: number, unit = "%", places = 1) => `${v > 0 ? "+" : v < 0 ? "-" : ""}${fixedHalfUp(Math.abs(v), places)}${unit}`;
const trimZero = (text: string) => text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
/** One decimal kept (「+15.0億ドル」, as the mock shows the bar values and the segment increases). */
const one = (m: number, cur: DiveCurrency, lang: Lang) => { const text = diveScaled(m, cur, lang, lang === "ja" ? 1 : 2); return lang === "ja" && !text.includes(".") ? `${text}.0` : text; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "FQ3 2026" / "Q3 FY2026" → fiscal 2026 Q3; "Q3 2026" → calendar 2026 Q3; history labels "Q3" carry no year. */
function quarterOf(label: string): { q: number; year: number | null; fiscal: boolean } | null {
  const m = /^F?Q([1-4])(?:\s+(FYE?)?\s?(\d{2}|20\d{2}))?$/.exec(label.trim());
  if (!m) return null;
  const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
  return { q: Number(m[1]), year, fiscal: label.startsWith("FQ") || !!m[2] };
}
/** Bar labels: the first and every new year in full (「2026年度3Q」「2027年度1Q」), the rest by quarter (「4Q」). */
function barLabels(labels: string[], periodLabel: string, lang: Lang): string[] {
  const own = quarterOf(periodLabel);
  const parsed = labels.map(quarterOf);
  // labels without a year ("Q3"): count back from the period
  const years: (number | null)[] = parsed.map(p => p?.year ?? null);
  if (own?.year) for (let i = parsed.length - 1, y = own.year, q = own.q; i >= 0; i--) {
    if (years[i] === null && parsed[i]) years[i] = parsed[i]!.q <= q ? y : y - 1;
    if (parsed[i]) { y = years[i]!; q = parsed[i]!.q; }
  }
  const fiscal = own?.fiscal ?? false;
  return parsed.map((p, i) => {
    if (!p || years[i] === null) return labels[i];
    const fullYear = i === 0 || years[i] !== years[i - 1];
    if (lang === "ja") return fullYear ? `${years[i]}年${fiscal ? "度" : ""}${p.q}Q` : `${p.q}Q`;
    return fullYear ? `Q${p.q} ${fiscal ? "FY" : ""}${years[i]}` : `Q${p.q}`;
  });
}

export function deepDiveView(input: DeepDiveInput, lang: Lang): DeepDiveView {
  const ja = lang === "ja", f = input.facts, cur = f.currency, d = derive(f), copy = input.copy;
  const parts: Part[] = [];
  const part = (name: string, shown: boolean, reason: string) => { parts.push({ name, shown, reason }); return shown; };
  const t = (c: Copy | null | undefined) => c ? c[lang] : null;
  const unit = diveUnit(cur, lang);
  /** an amount in the tile's form: value and unit apart (「636.1」「億ドル」 / "$63.61" "B") */
  const amount = (m: number, places = 1) => ja ? { value: diveScaled(m, cur, "ja", places), unit: unit } : { value: `${unit.slice(0, -1)}${diveScaled(m, cur, "en", 2)}`, unit: unit.slice(-1) };
  const perShare = (v: number) => ja ? { value: fixedHalfUp(v, cur === "KRW" ? 0 : 2), unit: { USD: "ドル", EUR: "ユーロ", TWD: "台湾ドル", KRW: "ウォン" }[cur] }
    : { value: `${{ USD: "$", EUR: "€", TWD: "NT$", KRW: "₩" }[cur]}${fixedHalfUp(v, cur === "KRW" ? 0 : 2)}`, unit: "" };
  /** 「予想を3.4%上回る」「予想を0.75P上回る」; a gap that rounds to zero is 「予想どおり」. */
  const vsNote = (v: number, points = false) => {
    const text = points ? trimZero(fixedHalfUp(Math.abs(v), 2)) : fixedHalfUp(Math.abs(v), 1);
    if (Number(text) === 0) return ja ? "予想どおり" : "In line with the outlook";
    return ja ? `予想を${text}${points ? "P" : "%"}${v >= 0 ? "上回る" : "下回る"}` : `${text}${points ? " pts" : "%"} ${v >= 0 ? "above" : "below"} the outlook`;
  };
  const qoqNote = (v: number, points = false) => ja ? `前期比 ${signed(v, points ? "P" : "%")}` : `${signed(v, points ? " pts" : "%")} QoQ`;
  let usedOutlook = false;

  /* conclusion: big three */
  const big: Tile[] = [];
  const rv = amount(f.revenue.current);
  if (d.vsPrior.revenue !== undefined) usedOutlook = true;
  big.push({ key: "revenue", label: ja ? "売上高" : "Revenue", ...rv, note: d.vsPrior.revenue !== undefined ? vsNote(d.vsPrior.revenue) : qoqNote(d.revenueQoq),
    tone: (d.vsPrior.revenue ?? d.revenueQoq) >= 0 ? "up" : "down" });
  if (f.eps) {
    if (d.vsPrior.eps !== undefined) usedOutlook = true;
    big.push({ key: "eps", label: input.labels.eps[lang], ...perShare(f.eps.value), note: d.vsPrior.eps !== undefined ? vsNote(d.vsPrior.eps) : null, tone: (d.vsPrior.eps ?? 0) >= 0 ? "up" : "down" });
  }
  if (d.outlook) {
    // enough decimals that a narrow range never reads as one number (PLTR's 2,649–2,653 million is 26.49〜26.53, not 26.5〜26.5)
    const o = d.outlook, jp = [1, 2, 3].find(p => diveScaled(o.low, cur, "ja", p) !== diveScaled(o.high, cur, "ja", p)) ?? 1;
    const range = o.low === o.high ? amount(o.low) : ja
      ? { value: `${diveScaled(o.low, cur, "ja", jp)}〜${diveScaled(o.high, cur, "ja", jp)}`, unit }
      : { value: `${unit.slice(0, -1)}${diveScaled(o.low, cur, "en", 2)}–${diveScaled(o.high, cur, "en", 2)}`, unit: unit.slice(-1) };
    big.push({ key: "outlook", label: ja ? "次期の売上見通し" : "Next-quarter revenue outlook", ...range, tone: o.qoq >= 0 ? "up" : "down",
      note: o.low === o.high ? qoqNote(o.qoq) : ja ? `中央値${diveScaled(o.mid, cur, "ja", 1)}${unit} 前期比 ${signed(o.qoq)}` : `Midpoint ${unit.slice(0, -1)}${diveScaled(o.mid, cur, "en", 2)}${unit.slice(-1)}, ${signed(o.qoq)} QoQ` });
  }
  /* small three */
  const small: Tile[] = [], c = f.cash ?? {};
  if (c.operating !== undefined) small.push({ key: "operating", label: ja ? "営業キャッシュフロー" : "Operating cash flow", ...amount(c.operating),
    note: d.operatingQoq !== null ? qoqNote(d.operatingQoq) : null, tone: (d.operatingQoq ?? 0) >= 0 ? "up" : "down" });
  if (c.freeCashFlow !== undefined) small.push({ key: "fcf", label: ja ? `${c.freeCashFlowAdjusted ? "調整後" : ""}フリーキャッシュフロー` : `${c.freeCashFlowAdjusted ? "Adj. " : ""}free cash flow`,
    short: ja ? `${c.freeCashFlowAdjusted ? "調整後" : ""}FCF` : `${c.freeCashFlowAdjusted ? "Adj. " : ""}FCF`, ...amount(c.freeCashFlow),
    note: c.freeCashFlowRecord ? (ja ? "過去最高" : "Record") : null, tone: "gold" });
  if (f.grossMargin) {
    const v = d.vsPrior.grossMarginPoints;
    if (v !== undefined) usedOutlook = true;
    const prev = f.grossMargin.previous;
    small.push({ key: "margin", label: input.labels.margin[lang], value: `${fixedHalfUp(f.grossMargin.current, 1)}%`, unit: "",
      note: v !== undefined ? vsNote(v, true) : prev !== null ? qoqNote(Number(fixedHalfUp(f.grossMargin.current - prev, 1)), true) : null,
      tone: (v ?? (prev !== null ? f.grossMargin.current - prev : 0)) >= 0 ? "up" : "down" });
  }
  part("結論の見出し", !!copy?.headline, copy?.headline ? "モデル出力(チェック済み)" : "見出しの文がまだ無い(この決算の分析が新しい形で書かれていない)");
  part("ポイント(箇条書き)", !!copy?.bullets.length, copy?.bullets.length ? `${copy.bullets.length}行` : "箇条書きの文がまだ無い");
  part("数字(大きい3つ)", big.length > 0, `${big.length}つ: ${big.map(b => b.key).join("・")}`);
  part("数字(小さい3つ)", small.length > 0, small.length ? `${small.length}つ: ${small.map(s => s.key).join("・")}` : "キャッシュフローと粗利益率が決算資料から読めない");
  part("予想との比較(前回の範囲の中央値)", usedOutlook, usedOutlook ? "前回の決算の見通しの範囲が読めた" : "前回の決算の見通しの範囲が読めない(前期比で表示)");

  /* growth */
  let growth: DeepDiveView["growth"] = null;
  if (d.weeks && d.weeks.differ) {
    const w = d.weeks, max = Math.max(...w.bars.map(b => b.perWeek)), labels = barLabels(w.bars.map(b => b.label), f.period, lang);
    growth = { kind: "weeks", title: ja ? "伸びは鈍ったのか" : "Did growth slow?", unit: ja ? `単位は${unit}` : `In ${unit}`,
      subtitle: ja ? `前期は${w.bars[1].weeks}週 今期は${w.bars[2].weeks}週なので 1週あたりで比べる` : `Last quarter had ${w.bars[1].weeks} weeks and this one ${w.bars[2].weeks}, so compare per week`,
      bars: w.bars.map((b, i) => ({ label: labels[i], sub: ja ? `${b.weeks}週` : `${b.weeks} wks`, value: one(b.perWeek, cur, lang), height: b.perWeek / max * 100, now: i === 2, longer: b.weeks > 13 })),
      tags: w.growth.map(g => signed(g)),
      rows: [{ label: ja ? "見出しの前期比" : "Headline QoQ", value: `${signed(w.headline[0])} → ${signed(w.headline[1])}`, strong: false },
        { label: ja ? "1週あたり" : "Per week", value: `${signed(w.growth[0])} → ${signed(w.growth[1])}`, strong: true }] };
    part("伸びは鈍ったのか", true, `週数 ${w.bars.map(b => b.weeks).join("→")}`);
  } else {
    const q = f.quarters.slice(-5);
    if (q.length >= 3) {
      const max = Math.max(...q.map(x => x.revenue)), labels = barLabels(q.map(x => x.label), f.period, lang);
      growth = { kind: "trend", title: ja ? "売上の推移" : "Revenue trend", unit: ja ? `単位は${unit}` : `In ${unit}`,
        subtitle: ja ? `直近${q.length}四半期の売上` : `Revenue, last ${q.length} quarters`,
        bars: q.map((x, i) => ({ label: labels[i], value: one(x.revenue, cur, lang), height: x.revenue / max * 100, now: i === q.length - 1 })) };
    }
    part("伸びは鈍ったのか", false, d.weeks ? "直近の週数が前期と同じ(売上の推移を出す)" : "暦の四半期(週数で割り切れない)ので売上の推移を出す");
    part("売上の推移", !!growth, growth ? `${q.length}四半期` : "過去の四半期の売上が足りない");
  }

  /* mix */
  let mix: DeepDiveView["mix"] = null;
  if (d.segmentDelta) {
    const s = d.segmentDelta;
    mix = { title: ja ? "伸びの中身" : "What grew", subtitle: ja ? `売上の増加分 ${one(s.revenueDelta, cur, "ja")}${unit}の部門別の内訳(前期比)` : `Revenue increase of ${unit.slice(0, -1)}${diveScaled(s.revenueDelta, cur, "en", 2)}${unit.slice(-1)} by segment (QoQ)`,
      segments: s.rows.map(r => ({ name: ja ? segmentJa(input.ticker, r.key, r.nameJa) : r.nameEn, delta: ja ? `+${one(r.delta, cur, "ja")}${unit}` : `+${unit.slice(0, -1)}${diveScaled(r.delta, cur, "en", 2)}${unit.slice(-1)}`,
        share: r.share, shareText: r.share >= 15 ? `${Math.round(r.share)}%` : null })),
      readings: (copy?.mix?.readings ?? []).map(r => r[lang]) };
  }
  part("伸びの中身", !!mix, mix ? `${mix.segments.length}部門${mix.readings.length ? "・読みあり" : "・読みの文なし"}` : (f.segments?.length ?? 0) < 2 ? "部門別の売上(今期と前期)が2部門以上ない" : "減った部門があり増加分の内訳にならない");

  /* themes */
  const themes: ResolvedTheme[] = (copy?.themes ?? []).map(th => ({ kind: th.kind, title: th.title[lang], subtitle: t(th.subtitle), readings: th.readings.map(r => r[lang]), bullets: th.bullets.map(b => b[lang]),
    columns: th.columns.map(col => ({ title: col.title[lang], value: col.value[lang], note: t(col.note), rows: col.rows.map(r => ({ label: r.label[lang], value: r.value[lang], tone: r.tone })), verdict: t(col.verdict), tone: col.tone })),
    points: th.points.map(p => ({ when: p.when[lang], label: p.label[lang] })), stats: th.stats.map(s => ({ label: s.label[lang], value: s.value[lang], note: t(s.note) })) }));
  part("テーマカード", themes.length > 0, themes.length ? themes.map(x => x.title).join(" / ") : "テーマの文がまだ無い(モデルの出力が無い)");

  /* cycle (shift3) */
  let cycle: DeepDiveView["cycle"] = null;
  if (CYCLICAL.has(input.ticker)) {
    const rows: { label: string; before: string; after: string }[] = [];
    if (d.outlook) rows.push({ label: ja ? "売上の伸び" : "Revenue growth", before: ja ? `今期 ${signed(d.revenueQoq)}` : `This qtr ${signed(d.revenueQoq)}`, after: ja ? `次期の見通し ${signed(d.outlook.qoq)}` : `Next-qtr outlook ${signed(d.outlook.qoq)}` });
    if (d.capexRatio && d.capexRatio.previous !== null) rows.push({ label: ja ? "設備投資の売上比" : "Capex to revenue", before: ja ? `前期 ${fixedHalfUp(d.capexRatio.previous, 1)}%` : `Last qtr ${fixedHalfUp(d.capexRatio.previous, 1)}%`, after: ja ? `今期 ${fixedHalfUp(d.capexRatio.current, 1)}%` : `This qtr ${fixedHalfUp(d.capexRatio.current, 1)}%` });
    if (f.inventoryDays && f.inventoryDays.previous !== null) rows.push({ label: ja ? "在庫日数" : "Days of inventory", before: ja ? `前期 ${f.inventoryDays.previous}日` : `Last qtr ${f.inventoryDays.previous} days`, after: ja ? `今期 ${f.inventoryDays.current}日` : `This qtr ${f.inventoryDays.current} days` });
    if (rows.length >= 2) cycle = { title: t(copy?.cycle?.title) ?? (ja ? "景気の波を見る数字" : "Reading the cycle"), subtitle: t(copy?.cycle?.subtitle) ?? (ja ? "伸びの鈍化・設備投資・在庫を前と今で比べる" : "Slowing growth, capital spending and inventory, before and now"),
      rows, readings: (copy?.cycle?.readings ?? []).map(r => r[lang]) };
    part("景気の波(shift3)", !!cycle, cycle ? `${rows.length}行` : `取れる値が${rows.length}行(2行未満)`);
  } else part("景気の波(shift3)", false, "景気の波を見る業種(半導体・メモリー・装置)ではない");

  /* cash use (stats3) */
  const notes = new Map((copy?.cash?.notes ?? []).map(n => [n.key, n.note[lang]]));
  const stats: NonNullable<DeepDiveView["cash"]>["stats"] = [];
  if (c.held !== undefined) stats.push({ label: ja ? "現金と投資有価証券" : "Cash and investments", ...amount(c.held), note: notes.get("held") ?? null });
  if (c.buybackAdded !== undefined) { const a = amount(c.buybackAdded); stats.push({ label: ja ? "自社株買いの枠" : "Buyback authorization", value: `+${a.value}`, unit: a.unit, note: notes.get("buybackAdded") ?? (ja ? "今回の追加分" : "added this quarter") }); }
  if (c.dividendPerShare !== undefined) stats.push({ label: ja ? "配当" : "Dividend", ...perShare(c.dividendPerShare), note: notes.get("dividendPerShare") ?? (ja ? "1株あたり" : "per share") });
  if (stats.length < 3 && c.capex !== undefined) stats.push({ label: ja ? "設備投資" : "Capital expenditure", ...amount(c.capex), note: notes.get("capex") ?? null });
  // Dec 18 (owner: 「もっと表示できるなら表示したい」): the card also stands on checked words alone, with whatever figures there are (one or none)
  const cashReadings = (copy?.cash?.readings ?? []).map(r => r[lang]);
  const cash = stats.length >= 2 || cashReadings.length ? { title: ja ? "現金の使い道" : "Where the cash goes", subtitle: t(copy?.cash?.subtitle), stats: stats.slice(0, 3), readings: cashReadings } : null;
  part("現金の使い道", !!cash, cash ? (stats.length ? stats.slice(0, 3).map(s => s.label).join("・") : "読みだけ") : `取れた行が${stats.length}行(2行未満)で読みも無い`);

  /* branches */
  const LABEL = { base: { ja: "想定どおり", en: "As expected" }, upside: { ja: "上振れ", en: "Upside" }, reassessment: { ja: "見直し", en: "Reassess" } };
  const branches = copy?.branches.length ? { title: ja ? "読み方の分岐" : "How to read what comes next", note: ja ? "予想ではなく 次の開示で確かめる条件" : "Not a forecast: conditions to check in the next disclosure",
    boxes: copy.branches.map(b => ({ key: b.case, label: LABEL[b.case][lang], conditionsLabel: ja ? "条件" : "If", conditions: b.conditions.map(x => x[lang]), readingLabel: ja ? "読み" : "Reading", reading: b.reading[lang] })) } : null;
  part("読み方の分岐", !!branches, branches ? `${branches.boxes.length}つ` : "分岐の文がまだ無い");

  /* band */
  const cons = input.band?.consensus ?? null, tags: { label: string; value: string; tone: "up" | "down" }[] = [];
  if (cons?.revenue) { const v = pct(f.revenue.current, cons.revenue); tags.push({ label: ja ? "売上高" : "Revenue", value: signed(v), tone: v >= 0 ? "up" : "down" }); }
  if (cons?.eps && f.eps) { const v = pct(f.eps.value, cons.eps); tags.push({ label: "EPS", value: signed(v), tone: v >= 0 ? "up" : "down" }); }
  if (cons?.outlook && d.outlook) { const v = pct(d.outlook.mid, cons.outlook); tags.push({ label: ja ? "次期見通し" : "Outlook", value: signed(v), tone: v >= 0 ? "up" : "down" }); }
  const pr = input.band?.price ?? null;
  const price = pr ? { title: ja ? "決算後の株価" : "Share price after the release", closeLabel: ja ? `${Number(pr.closeOn.slice(5, 7))}/${Number(pr.closeOn.slice(8, 10))}終値` : `${MONTHS[Number(pr.closeOn.slice(5, 7)) - 1]} ${Number(pr.closeOn.slice(8, 10))} close`,
    close: pr.close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), tag: ja ? `時間外 ${signed(pr.afterHoursPercent)}` : `After hours ${signed(pr.afterHoursPercent)}`, tone: (pr.afterHoursPercent >= 0 ? "up" : "down") as "up" | "down" } : null;
  const band = tags.length || price ? { consensus: tags.length ? { title: ja ? "市場予想との差" : "Against market estimates", tags } : null, price } : null;
  part("帯: 市場予想との差", tags.length > 0, tags.length ? tags.map(x => x.label).join("・") : "市場予想が取れていない(この決算の速報に予想の数字が無い)");
  part("帯: 決算後の株価", !!price, price ? "時間外あり" : "時間外の値動きが無い(発表直後の時間外の間だけ出す)");

  const released = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.releasedOn);
  return {
    title: ja ? "決算の深掘り" : "Earnings Deep Dive",
    sub: [input.name, input.ticker, periodText(f.period, lang), released ? (ja ? `${Number(released[2])}/${Number(released[3])}発表` : `Reported ${MONTHS[Number(released[2]) - 1]} ${Number(released[3])}`) : ""].filter(Boolean).join(ja ? "・" : " · "),
    conclusion: { headline: t(copy?.headline), bullets: (copy?.bullets ?? []).map(b => b[lang]), big, small,
      note: usedOutlook ? (ja ? "予想との比較は 前回の決算で会社が示した範囲の中央値が基準" : "Compared with the midpoint of the range the company gave last quarter") : null },
    growth, mix, themes, cycle, cash, branches, band, parts,
  };
}

/** "FQ1 2027" → 「2027年度第1四半期(FQ1)」 / "Q3 2026" → 「2026年第3四半期」. */
export function periodText(period: string, lang: Lang): string {
  const q = quarterOf(period);
  if (!q || !q.year) return period;
  if (lang === "en") return period;
  return q.fiscal ? `${q.year}年度第${q.q}四半期(FQ${q.q})` : `${q.year}年第${q.q}四半期`;
}

/** Facts from a checked dive file alone (lib/research/dives/<TICKER>.json or the monitor's draft), when no stored facts match its quarter. */
export function factsFromDive(dive: { ticker: string; period: string; periodEnd: string; releasedOn: string; currency: DiveCurrency;
  numbers: { revenue: { current: number; previous: number; yearAgo: number | null }; adjustedEPS: number | null; grossMargin: { current: number; previous: number } | null;
    guidance: { low: number; high: number } | null; segments: { key: string; nameJa: string; nameEn: string; revenue: number; previous: number }[] | null };
  history: { label: string; end: string; value: number }[] }): DeepFacts {
  const n = dive.numbers;
  return { version: 1, ticker: dive.ticker, period: dive.period, periodEnd: dive.periodEnd, releasedOn: dive.releasedOn, currency: dive.currency,
    revenue: n.revenue, eps: n.adjustedEPS !== null ? { value: n.adjustedEPS, adjusted: true } : null,
    grossMargin: n.grossMargin ? { current: n.grossMargin.current, previous: n.grossMargin.previous } : null,
    guidance: n.guidance ? { low: n.guidance.low, high: n.guidance.high } : null, priorGuidance: null,
    quarters: [...dive.history.slice(-4).map(h => ({ label: h.label, end: h.end, revenue: h.value })), { label: dive.period, end: dive.periodEnd, revenue: n.revenue.current }],
    segments: n.segments?.length ? n.segments.map(s => ({ key: s.key, nameJa: s.nameJa, nameEn: s.nameEn, current: s.revenue, previous: s.previous })) : null,
    cash: null, inventoryDays: null, sources: [] };
}

/** The stored facts of the same quarter fill in what the dive file does not carry (the previous outlook, cash, inventory, quarter lengths);
 * the dive's own figures stay. A stored file of another quarter, or with another revenue, is not used. */
export function mergeFacts(base: DeepFacts, stored: DeepFacts | null): DeepFacts {
  if (!stored || stored.period !== base.period || Math.abs(stored.revenue.current - base.revenue.current) > 0.5) return base;
  return { ...base, priorGuidance: stored.priorGuidance, cash: stored.cash, inventoryDays: stored.inventoryDays, sources: stored.sources,
    quarters: stored.quarters.length >= base.quarters.length ? stored.quarters : base.quarters,
    eps: base.eps ?? stored.eps, grossMargin: base.grossMargin ?? stored.grossMargin, segments: base.segments ?? stored.segments };
}
