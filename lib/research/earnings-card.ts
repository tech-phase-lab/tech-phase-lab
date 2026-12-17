import type { ReleasePoint, ResultFact } from "./market-results";
import type { EpsConsensus } from "./x-post-copy.ts";

/**
 * The opened earnings card (owner, Dec 2, earnings-card-1202: 「決算カードはXの速報以上の中身に」), built only from the release's own
 * figures (issuer_result_flash + release_extras), the market's expectation stored with a figure (release_consensus: a results post or a
 * news sentence, never named) and Twelve Data's EPS consensus on its own basis. Nothing is estimated; a missing figure is not shown.
 *
 * Order (見本_決算カード.png): verdict chips, 今期の実績 (adjusted first), 事業別の売上, 次の四半期の見通し, その他の数字 (GAAP figures,
 * cash flow; closed at first), 決算資料のポイント. Every row names its basis (調整後 / GAAP) where the release has both, and carries its
 * change from a year ago (rates in pt). The dot beside an actual compares it with the expectation when the card has any expectation,
 * otherwise with a year ago (±2% for amounts, ±0.5pt for rates; reversed for costs).
 */
export type Text = { ja: string; en: string };
export type Dot = "up" | "even" | "down";
export type CardRow = {
  key: string; label: Text; basis: Text | null; actual: Text; consensus: Text | null; yoy: Text | null; yoyTone: "up" | "down" | null;
  dot: Dot | null; share?: string; note?: Text;
  /** A loss on either side: the words with the year-ago figure written out (赤字縮小（前年−0.87ドル）), for the copy for X and the
   * cell's title; the cell itself shows only the year-ago figure (`yoy`: 前年−0.87), so it keeps the one line a percentage takes. */
  yoyWords?: Text;
  /** A figure the card must show that the release does not print (owner, Dec 2: 「資料に記載なし」). */
  absent?: boolean;
};
export type Chip = { label: Text; dot: Dot };
export type EarningsCard = {
  mode: "consensus" | "yoy"; chips: Chip[]; results: CardRow[]; segments: CardRow[]; outlook: CardRow[]; others: CardRow[];
  points: Text[]; legend: Text; copyReady: boolean; missing: string[];
};

const ADJ: Text = { ja: "調整後", en: "Adjusted" }, GAAP: Text = { ja: "GAAP", en: "GAAP" };
const SCALE: Record<string, number> = { T: 1e12, B: 1e9, M: 1e6, K: 1e3, "": 1 };
type Num = { value: number; currency: string; decimalsM: number; decimals: number; unit: string };
/** "$540.189M" -> 540,189,000 (decimals 3 in millions); "$3.1552B" -> 3,155,200,000; "$1.36" -> 1.36. */
export function num(text: string | undefined): Num | null {
  const m = /^(\$|€|NT\$|₩)?(-?)\$?(\d+(?:\.(\d+))?)([BMKT]?)$/.exec((text ?? "").trim());
  if (!m) return null;
  const value = (m[2] ? -1 : 1) * Number(m[3]) * SCALE[m[5]];
  const decimals = (m[4] ?? "").length, shift = m[5] === "B" ? 3 : m[5] === "T" ? 6 : m[5] === "M" ? 0 : -6;
  return Number.isFinite(value) ? { value, currency: m[1] ?? "$", decimalsM: Math.max(0, decimals - shift), decimals, unit: m[5] } : null;
}
/** A rate as the card writes it: one decimal, a minus sign (U+2212) like every other figure (Dec 6: SNOW's 営業利益率 read "-12.9%"). */
const percent = (p: number) => `${p < 0 && p.toFixed(1) !== "-0.0" ? "−" : ""}${Math.abs(p).toFixed(1)}%`;
const pctNum = (text: string | undefined) => { const m = /^(-?\d+(?:\.\d+)?)%$/.exec(text ?? ""); return m ? Number(m[1]) : null; };
/** Half up on the printed decimal (775.5M -> 7.76億, not the binary 7.75). */
const round = (n: number, digits: number) => Number(`${Math.round(Number(`${n}e${digits}`))}e-${digits}`);
const fixed = (n: number, digits: number) => (String(n).includes("e") ? n : round(n, digits)).toFixed(digits);
const unitJa = (currency: string) => currency === "€" ? "ユーロ" : currency === "NT$" ? "台湾ドル" : currency === "₩" ? "ウォン" : "ドル";

/** Money in Japanese as the cards write it: under 10億 with three decimals when the release prints thousands (CRDO 5.402億ドル),
 * otherwise two (MRVL 5.05億ドル, 26.50億ドル); 1,000億 and over in whole 億; under 1億 in 万. `outlook`: as precise as the release. */
export function money(n: Num, outlook = false): Text {
  const v = Math.abs(n.value), sign = n.value < 0 ? "−" : "", oku = v / 1e8;
  // an outlook keeps the release's own precision: $3.9B -> 39.0億, $1.126B -> 11.26億, $645M -> 6.45億
  const written = oku >= 100 ? 0 : n.unit === "B" ? Math.max(n.decimals - 1, 1) : n.unit === "M" ? n.decimals + 2 : 2;
  const ja = v >= 1e11 ? `${Math.round(oku).toLocaleString("en-US")}億` : v >= 1e8 ? `${fixed(oku, outlook ? written : oku >= 100 ? 1 : oku < 10 && n.decimalsM >= 3 ? 3 : 2)}億`
    : `${Math.round(v / 1e4).toLocaleString("en-US")}万`;
  const [x, u] = v >= 1e9 ? [v / 1e9, "B"] : v >= 1e6 ? [v / 1e6, "M"] : [v, ""];
  // an outlook in English keeps the release's digits too ($1.719B–$1.724B, not $1.72B–$1.72B)
  const printed = u === n.unit ? n.decimals : u === "B" && n.unit === "M" ? n.decimals + 3 : 0;
  const digits = Math.max(x < 10 ? 2 : 1, outlook ? printed : 0);
  return { ja: `${sign}${ja}${unitJa(n.currency)}`, en: `${sign}${n.currency}${fixed(x, digits)}${u}` };
}
const perShare = (v: number, currency = "$"): Text => ({ ja: `${v < 0 ? "−" : ""}${fixed(Math.abs(v), 2)}${unitJa(currency)}`, en: `${v < 0 ? "−" : ""}${currency}${fixed(Math.abs(v), 2)}` });
const isPerShare = (key: string) => /(^|-)eps$/.test(key);  // eps, adjusted-eps, adr-eps, guidance-…-eps

/** An outlook exactly as the release writes it: "$3.9B ± 5%" -> 39.0億ドル ±5%; "$645M-$655M" -> 6.45〜6.55億ドル; "$1.47 ± $0.09" ->
 * 1.47ドル ±0.09; "65.0%-67.0%" -> 65.0〜67.0%. */
export function outlookValue(key: string, value: string): Text | null {
  // a floor (Oracle's full year, Dec 14: "total revenue above $90 billion" -> ">$90B" -> 900億ドル超; ">=" -> 以上)
  const floor = /^(>=?)(.+)$/.exec(value);
  if (floor) { const v = outlookValue(key, floor[2]); return v ? { ja: `${v.ja}${floor[1] === ">" ? "超" : "以上"}`, en: `${floor[1] === ">" ? "Above" : "At least"} ${v.en}` } : null; }
  const percent = /^(\d+(?:\.\d+)?)%(?:-(\d+(?:\.\d+)?)%)?$/.exec(value);
  if (percent) return percent[2] ? { ja: `${percent[1]}〜${percent[2]}%`, en: `${percent[1]}–${percent[2]}%` } : { ja: value, en: value };
  const pctBand = /^(.+?) ± (\d+(?:\.\d+)?%)$/.exec(value);
  if (pctBand) { const v = outlookValue(key, pctBand[1]); return v ? { ja: `${v.ja} ±${pctBand[2]}`, en: `${v.en} ± ${pctBand[2]}` } : null; }
  const band = /^(.+?) ± ((?:\$|€|NT\$|₩)\d+(?:\.\d+)?[BMKT]?)$/.exec(value);
  if (band) {
    const v = outlookValue(key, band[1]), w = num(band[2]);
    if (!v || !w) return null;
    const width = isPerShare(key) ? fixed(w.value, 2) : money(w, true).ja.replace(/ドル$/, "");
    return { ja: `${v.ja} ±${width}`, en: `${v.en} ± ${band[2]}` };
  }
  const parts = value.split(/-(?=\$|€|NT\$|₩)/).map(num);
  if (!parts.length || parts.length > 2 || parts.some(p => !p)) return null;
  const [lo, hi] = [parts[0]!, parts[parts.length - 1]!];
  if (isPerShare(key)) {
    const a = perShare(lo.value, lo.currency), b = perShare(hi.value, hi.currency);
    return parts.length === 1 ? a : { ja: `${a.ja.replace(/ドル$/, "")}〜${b.ja}`, en: `${a.en}–${b.en}` };
  }
  const a = money(lo, true), b = money(hi, true);
  if (parts.length === 1) return a;
  const unit = /[億万](?:ドル|ユーロ|台湾ドル|ウォン)$/.exec(a.ja)?.[0];
  return { ja: unit && b.ja.endsWith(unit) ? `${a.ja.slice(0, -unit.length)}〜${b.ja}` : `${a.ja}〜${b.ja}`, en: `${a.en}–${b.en}` };
}
/** An outlook's midpoint, for comparing it with the expectation (§3: 見通しは中央値で比べる). */
function outlookMid(value: string): number | null {
  if (value.startsWith(">")) return null;  // a floor has no midpoint to compare
  const percent = /^(\d+(?:\.\d+)?)%(?:-(\d+(?:\.\d+)?)%)?$/.exec(value);
  if (percent) return (Number(percent[1]) + Number(percent[2] ?? percent[1])) / 2;
  const band = /^(.+?) ± /.exec(value);
  if (band) return num(band[1])?.value ?? null;
  const parts = value.split(/-(?=\$|€|NT\$|₩)/).map(num);
  return parts.every(Boolean) && parts.length && parts.length <= 2 ? (parts[0]!.value + parts[parts.length - 1]!.value) / 2 : null;
}

const pct = (n: number, digits: number): Text => { const t = `${n >= 0 ? "+" : "−"}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`; return { ja: t, en: t }; };
const pt = (d: number): Text => ({ ja: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}pt`, en: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts` });

/** Costs: less is better (their dot is reversed). */
const COST = new Set(["capex", "operating-expenses", "adjusted-operating-expenses"]);
/** No change from a year ago is shown for these (§2: the period's buyback amount). */
const NO_YOY = new Set(["share-repurchases"]);

type Draft = { key: string; label: Text; basis: Text | null; kind: "money" | "share" | "percent"; now: number; before: number | null; beforeText?: Text; actual: Text;
  consensus: number | null; consensusText: Text | null; stated?: string; share?: string; note?: Text };

function draftOf(fact: ResultFact, label: Text, basis: Text | null): Draft | null {
  const c = fact.comparisons;
  const p = pctNum(fact.value);
  if (p !== null) {
    const est = pctNum(c?.consensus);
    return { key: fact.key, label, basis, kind: "percent", now: p, before: pctNum(c?.yearAgo), actual: { ja: percent(p), en: percent(p) },
      consensus: est, consensusText: est === null ? null : { ja: percent(est), en: percent(est) } };
  }
  const n = num(fact.value);
  if (!n) return null;
  // a per-share amount outside EPS (Micron's quarterly dividend, Dec 17) is written as one, never as 0万ドル
  const share = isPerShare(fact.key) || /per share$/i.test(fact.en);
  const est = num(c?.consensus), ago = num(c?.yearAgo);
  return { key: fact.key, label, basis, kind: share ? "share" : "money", now: n.value, before: ago?.value ?? null,
    ...(ago ? { beforeText: share ? perShare(ago.value, ago.currency) : money(ago) } : {}),
    actual: share ? perShare(n.value, n.currency) : money(n), consensus: est?.value ?? null,
    consensusText: est ? (share ? { ja: fixed(est.value, 2), en: `$${fixed(est.value, 2)}` } : (() => { const m = money(est, true); return { ja: m.ja.replace(/ドル$/, ""), en: m.en }; })()) : null,
    stated: (c as { growth?: string } | undefined)?.growth };
}

function yoyOf(d: Draft, digits: number): { yoy: Text | null; change: number | null; words?: Text } {
  if (NO_YOY.has(d.key)) return { yoy: null, change: null };
  if (d.kind === "percent") return d.before === null ? { yoy: null, change: null } : { yoy: pt(round(d.now, 1) - round(d.before, 1)), change: round(d.now, 1) - round(d.before, 1) };
  if (d.stated && /^[+-]\d+(?:\.\d+)?%$/.test(d.stated)) { const v = Number(d.stated.slice(0, -1)); return { yoy: pct(v, digits), change: v }; }
  if (d.before === null || d.before === 0) return { yoy: null, change: null };
  if (d.before > 0 && d.now >= 0) { const v = (d.now - d.before) / d.before * 100; return { yoy: pct(v, digits), change: v }; }
  const words = d.before < 0 && d.now >= 0 ? { ja: "黒字転換", en: "Swung to a profit" } : d.before >= 0 && d.now < 0 ? { ja: "赤字転換", en: "Swung to a loss" }
    : d.now > d.before ? { ja: "赤字縮小", en: "Loss narrowed" } : { ja: "赤字拡大", en: "Loss widened" };
  // Dec 6 (owner: 「赤字縮小だけってどういうこと？数字は？」): a loss has no meaningful percentage, so the year-ago figure is shown instead.
  // Owner, same day: 「赤字縮小（前年−0.87ドル）これにしたら枠に収まらないだろ？行数が変わるかどうかも常に意識してくれ」, then
  // 「前年比なんだから前年なんていらなくね？普通にさっきみたいに-3.300億みたいに書けばいいだけ」: the cell, under the 前年比 heading, holds the
  // year-ago figure alone, written as the 実績 column writes it without ドル (−3.295億, −0.87; "−$329.5M"; under $1M in thousands, −$756K),
  // one line like a percentage. Narrowed / widened is the cell's colour, as for a percentage; the words stay in the copy for X and the
  // cell's title (`yoyWords`). tests/earnings-card-loss-yoy.test.mjs keeps every such text within the width measured at 360px with an
  // expectation in the row.
  if (!d.beforeText) return { yoy: words, change: d.now > d.before ? 1 : -1 };
  const currency = /^−?(\D+?)\d/.exec(d.beforeText.en)?.[1] ?? "$", small = d.kind === "money" && Math.round(Math.abs(d.before) / 1e3) < 1000;
  const ago = { ja: d.beforeText.ja.replace(/(?<!台湾)ドル$/, ""),
    en: small ? `${d.before < 0 ? "−" : ""}${currency}${Math.round(Math.abs(d.before) / 1e3)}K` : d.beforeText.en };
  return { yoy: ago, change: d.now > d.before ? 1 : -1, words: { ja: `${words.ja}（前年${d.beforeText.ja}）`, en: `${words.en} (yr ago ${d.beforeText.en})` } };
}

/** ±1% against the expectation (rates: the same tenth of a point), above or below otherwise. */
function versus(d: Pick<Draft, "kind" | "now" | "consensus">): Dot | null {
  if (d.consensus === null) return null;
  if (d.kind === "percent") return Math.abs(d.now - d.consensus) < 0.05 ? "even" : d.now > d.consensus ? "up" : "down";
  const gap = d.consensus === 0 ? d.now : (d.now - d.consensus) / Math.abs(d.consensus);
  return Math.abs(gap) <= 0.01 ? "even" : gap > 0 ? "up" : "down";
}
function versusYearAgo(d: Draft, change: number | null): Dot | null {
  if (change === null) return null;
  const even = d.kind === "percent" ? Math.abs(change) <= 0.5 : Math.abs(change) <= 2;
  const dot: Dot = even ? "even" : change > 0 ? "up" : "down";
  return COST.has(d.key) && dot !== "even" ? (dot === "up" ? "down" : "up") : dot;
}

const LABEL: Record<string, Text> = {
  revenue: { ja: "売上高", en: "Revenue" }, eps: { ja: "EPS", en: "EPS" }, "gross-margin": { ja: "粗利益率", en: "Gross margin" },
  "operating-income": { ja: "営業利益", en: "Operating income" }, "operating-margin": { ja: "営業利益率", en: "Operating margin" },
  "net-income": { ja: "純利益", en: "Net income" }, "operating-expenses": { ja: "営業費用", en: "Operating expenses" },
  "data-center-revenue": { ja: "データセンター", en: "Data center" }, "communications-revenue": { ja: "通信・その他", en: "Communications and other" },
  "operating-cash-flow": { ja: "営業キャッシュフロー", en: "Operating cash flow" }, capex: { ja: "設備投資", en: "Capital expenditures" },
  "free-cash-flow": { ja: "フリーキャッシュフロー", en: "Free cash flow" }, "share-repurchases": { ja: "自社株買い", en: "Share repurchases" },
  dividends: { ja: "配当", en: "Dividends" }, cash: { ja: "期末の現金", en: "Cash at period end" },
  "cash-and-investments": { ja: "現金・短期投資", en: "Cash and short-term investments" }, arr: { ja: "ARR", en: "ARR" },
  "adjusted-ebitda": { ja: "EBITDA", en: "EBITDA" },
};
/** A figure the release defines its own way keeps that name (Micron, Dec 17): net capex, cash with long-term investments, a dividend per share. */
const OWN_LABEL: Record<string, Text> = {
  "Capital expenditures, net": { ja: "設備投資（純額）", en: "Capex, net" },
  "Cash, investments and restricted cash": { ja: "現金・有価証券", en: "Cash and investments" },
  "Quarterly dividend per share": { ja: "1株配当", en: "Dividend per share" },
};
const LOSS: Record<string, Text> = { "operating-income": { ja: "営業損失", en: "Operating loss" }, "net-income": { ja: "純損失", en: "Net loss" } };
const SEGMENTS = ["data-center-revenue", "communications-revenue"];
const METRICS = ["eps", "gross-margin", "operating-income", "operating-margin", "net-income"];

/** The card. `eps`: Twelve Data's consensus on the basis it matched (`epsKey`), used where no other expectation is stored. */
export function earningsCard(facts: ResultFact[], points: ReleasePoint[] = [], eps: EpsConsensus | null = null, epsKey: string | null = null): EarningsCard {
  const byKey = new Map<string, ResultFact>();
  for (const fact of facts) if (!byKey.has(fact.key)) byKey.set(fact.key, fact);
  if (eps && epsKey && byKey.has(epsKey) && !byKey.get(epsKey)!.comparisons?.consensus) {
    const f = byKey.get(epsKey)!;
    byKey.set(epsKey, { ...f, comparisons: { ...f.comparisons, consensus: `$${eps.estimate.toFixed(2)}` } });
  }
  const revenue = byKey.get("revenue"), revenueNum = num(revenue?.value);
  // derived margins (operating income ÷ revenue, both the release's own figures) and free cash flow (operating cash flow − capex)
  const margin = (key: string, from: string) => {
    const op = num(byKey.get(from)?.value), r = revenueNum, opAgo = num(byKey.get(from)?.comparisons?.yearAgo), rAgo = num(revenue?.comparisons?.yearAgo);
    if (!op || !r || r.value <= 0 || byKey.has(key)) return;
    byKey.set(key, { key, ja: "", en: "", value: `${round(op.value / r.value * 100, 1)}%`,
      ...(opAgo && rAgo && rAgo.value > 0 ? { comparisons: { yearAgo: `${round(opAgo.value / rAgo.value * 100, 1)}%` } } : {}) });
  };
  margin("operating-margin", "operating-income");
  margin("adjusted-operating-margin", "adjusted-operating-income");
  const ocf = byKey.get("operating-cash-flow"), capex = byKey.get("capex");
  if (!byKey.has("free-cash-flow") && num(ocf?.value) && num(capex?.value)) {
    const f = (a?: string, b?: string) => { const x = num(a), y = num(b); return x && y ? `$${round((x.value - y.value) / 1e6, 1)}M` : undefined; };
    const ago = f(ocf!.comparisons?.yearAgo, capex!.comparisons?.yearAgo);
    byKey.set("free-cash-flow", { key: "free-cash-flow", ja: "", en: "", value: f(ocf!.value, capex!.value)!, ...(ago ? { comparisons: { yearAgo: ago } } : {}) });
  }

  const used = new Set<string>();
  const drafts = { results: [] as Draft[], segments: [] as Draft[], outlook: [] as Draft[], others: [] as Draft[] };
  const add = (section: keyof typeof drafts, key: string, label: Text, basis: Text | null) => {
    const fact = byKey.get(key);
    if (!fact || used.has(key)) return;
    const negative = (num(fact.value)?.value ?? 0) < 0;
    const metric = key.replace(/^adjusted-/, "");
    const d = draftOf(fact, negative && LOSS[metric] ? LOSS[metric] : label, basis);
    if (d) { used.add(key); drafts[section].push(d); }
  };
  add("results", "revenue", LABEL.revenue, null);
  for (const metric of METRICS) {
    const adjusted = byKey.has(`adjusted-${metric}`);
    if (adjusted) add("results", `adjusted-${metric}`, LABEL[metric], ADJ);
    add(adjusted ? "others" : "results", metric, LABEL[metric], adjusted || hasAdjusted(byKey) ? GAAP : null);
    // TSMC: the EPS per ADR unit in US dollars right under its NT$ EPS (§7-1)
    if (metric === "eps") add("results", "adr-eps", { ja: "EPS（ADR1単位）", en: "EPS per ADR" }, null);
  }
  // segments as the release names them: MRVL's end markets, and any `segment-*-revenue` (Broadcom's two segments, Dec 2)
  for (const key of [...SEGMENTS, ...facts.map(f => f.key).filter(k => /^segment-[a-z]+-revenue$/.test(k))])
    add("segments", key, LABEL[key] ?? { ja: byKey.get(key)?.ja ?? key, en: byKey.get(key)?.en ?? key }, null);
  // a segment's own margins, where the release prints them (Micron's business units, Dec 17): one line under its row
  for (const d of drafts.segments) {
    const unit = /^segment-([a-z]+)-revenue$/.exec(d.key)?.[1];
    const gm = unit ? pctNum(byKey.get(`segment-${unit}-gross-margin`)?.value) : null, om = unit ? pctNum(byKey.get(`segment-${unit}-operating-margin`)?.value) : null;
    if (gm === null && om === null) continue;
    const parts = [gm === null ? null : { ja: `粗利益率${percent(gm)}`, en: `Gross margin ${percent(gm)}` }, om === null ? null : { ja: `営業利益率${percent(om)}`, en: `Operating margin ${percent(om)}` }]
      .filter((p): p is Text => p !== null);
    d.note = { ja: parts.map(p => p.ja).join("・"), en: parts.map(p => p.en).join(", ") };
  }
  const gross = [...drafts.segments];
  if (revenueNum && revenueNum.value > 0) for (const d of gross) d.share = `${Math.round(d.now / revenueNum.value * 100)}%`;
  // outlook: adjusted where the release gives it, the GAAP outlook under その他の数字
  const outlook = facts.filter(f => f.key.startsWith("guidance-") || f.key === "capex-guidance");
  for (const f of outlook) {
    const metric = f.key.replace(/^guidance-(?:fy-)?(?:adjusted-)?/, "");
    const adjusted = /^guidance-(?:fy-)?adjusted-/.test(f.key);
    const twin = outlook.some(o => o !== f && o.key.replace(/adjusted-/, "") === f.key.replace(/adjusted-/, "") && /adjusted-/.test(o.key) !== adjusted);
    const year = /^guidance-fy-|通期|full[- ]year/i.test(f.key + f.ja + f.en);
    const name = LABEL[metric] ?? { ja: f.ja.replace(/^(?:次四半期|通期)?(?:見通し|会社予想)\s*/, "").replace(/（[^（）]*）$/, ""), en: f.en };
    const label = year ? { ja: `通期 ${name.ja}`, en: `Full-year ${name.en}` } : name;
    const shown = outlookValue(f.key, f.value);
    if (!shown) continue;
    const est = f.comparisons?.consensus, mid = outlookMid(f.value);
    const kind = /%$/.test(f.value.split("-").pop()!) ? "percent" : isPerShare(f.key) ? "share" : "money";
    const estNum = kind === "percent" ? pctNum(est) : num(est)?.value ?? null;
    const d: Draft = { key: f.key, label, basis: adjusted ? ADJ : twin || metric === "eps" ? GAAP : null, kind, now: mid ?? NaN, before: null, actual: shown,
      consensus: mid === null ? null : estNum,
      consensusText: estNum === null ? null : kind === "percent" ? { ja: `${estNum}%`, en: `${estNum}%` } : kind === "share" ? { ja: fixed(estNum, 2), en: `$${fixed(estNum, 2)}` }
        : (() => { const m = money(num(est)!, true); return { ja: m.ja.replace(/ドル$/, ""), en: m.en }; })() };
    if (twin && !adjusted) drafts.others.push({ ...d, label: { ja: `見通し ${label.ja}`, en: `Outlook ${label.en}` } });
    else drafts.outlook.push(d);
  }
  const rank = (key: string) => { const i = ["revenue", "revenue-growth", "gross-margin", "operating-margin", "operating-expenses", "eps"].indexOf(key.replace(/^guidance-(?:fy-)?(?:adjusted-)?/, "")); return (key.includes("-fy-") ? 10 : 0) + (i < 0 ? 6 : i); };
  drafts.outlook.sort((a, b) => rank(a.key) - rank(b.key));
  // operating expenses (Micron, Dec 17): adjusted first, GAAP under it
  if (byKey.has("adjusted-operating-expenses")) add("others", "adjusted-operating-expenses", LABEL["operating-expenses"], ADJ);
  add("others", "operating-expenses", LABEL["operating-expenses"], byKey.has("adjusted-operating-expenses") ? GAAP : null);
  for (const key of ["operating-cash-flow", "capex", "free-cash-flow", "share-repurchases", "dividends", "cash", "cash-and-investments", "arr", "adjusted-ebitda"]) {
    const own = OWN_LABEL[byKey.get(key)?.en ?? ""];
    add("others", key, own ?? LABEL[key], key === "adjusted-ebitda" || /^Adjusted /.test(byKey.get(key)?.en ?? "") ? ADJ : null);
  }

  const mode: EarningsCard["mode"] = [...drafts.results, ...drafts.outlook].some(d => d.consensus !== null) ? "consensus" : "yoy";
  const row = (d: Draft, digits: number): CardRow => {
    const { yoy, change, words } = yoyOf(d, digits);
    const dot = mode === "consensus" ? versus(d) : d.key.startsWith("guidance-") ? null : versusYearAgo(d, change);
    return { key: d.key, label: d.label, basis: d.basis, actual: d.actual, consensus: d.consensusText, yoy,
      yoyTone: yoy ? (change !== null && change < 0 ? "down" : change !== null && change > 0 ? "up" : null) : null, dot,
      ...(d.share ? { share: d.share } : {}), ...(d.note ? { note: d.note } : {}), ...(words ? { yoyWords: words } : {}) };
  };
  const others = drafts.others.map(d => row(d, 1));
  // a year-ago GAAP net income far above the adjusted one (both the release's reconciliation) carried one-time gains (MRVL Q3 FY26 sold
  // its automotive Ethernet business): the GAAP net income says so, so its −63.5% does not read as the quarter's result
  const gaapAgo = num(byKey.get("net-income")?.comparisons?.yearAgo), adjAgo = num(byKey.get("adjusted-net-income")?.comparisons?.yearAgo);
  const net = others.find(r => r.key === "net-income");
  if (net && gaapAgo && adjAgo && adjAgo.value > 0 && gaapAgo.value > adjAgo.value * 1.5)
    net.note = { ja: "前年同期は一時的な利益があったため大きく減っています", en: "The sharp decline reflects one-time gains in the year-ago quarter." };

  const NOT_IN: Text = { ja: "資料に記載なし", en: "Not in the release" };
  const absent = (key: string, label: Text): CardRow => ({ key, label, basis: null, actual: NOT_IN, consensus: null, yoy: null, yoyTone: null, dot: null, absent: true });
  const results = drafts.results.map(d => row(d, 0)), outlookRows = drafts.outlook.map(d => row(d, 0));
  // every figure the card must show is a row: one the release does not print says so, and so does a missing year-ago change
  for (const [i, metric] of ["eps", "gross-margin", "operating-income", "net-income"].entries()) {
    const keys = metric === "operating-income" ? ["operating-income", "adjusted-operating-income", "operating-margin", "adjusted-operating-margin"] : [metric, `adjusted-${metric}`];
    if (!results.some(r => keys.includes(r.key))) results.splice(Math.min(results.length, i + 1), 0, absent(`absent-${metric}`, LABEL[metric]));
  }
  for (const r of results) if (!r.absent && !r.yoy && !NO_YOY.has(r.key)) r.yoy = { ja: "記載なし", en: "Not reported" };
  if (!outlookRows.length) outlookRows.push(absent("absent-outlook", { ja: "会社見通し", en: "Company outlook" }));
  const chips: Chip[] = [];
  const chip = (r: CardRow | undefined, ja: string, en: string) => {
    if (!r?.dot) return;
    const word = r.dot === "up" ? ["予想超え", "beat"] : r.dot === "even" ? ["予想どおり", "in line"] : ["予想未達", "miss"];
    chips.push({ label: { ja: `${ja} ${word[0]}`, en: `${en} ${word[1]}` }, dot: r.dot });
  };
  if (mode === "consensus") {
    chip(results.find(r => r.key === "revenue"), "売上", "Revenue");
    chip(results.find(r => r.key === "adjusted-eps") ?? results.find(r => r.key === "eps"), "EPS", "EPS");
    chip(outlookRows.find(r => r.key === "guidance-revenue"), "見通し", "Outlook");
  }
  const segments = drafts.segments.map(d => row(d, 0));
  const missing = ["revenue", "eps", "gross-margin", "operating", "net-income"].filter(m =>
    !facts.some(f => m === "operating" ? /^(?:adjusted-)?operating-(?:income|margin)$/.test(f.key) : f.key === m || f.key === `adjusted-${m}`));
  return {
    mode, chips, results, segments, outlook: outlookRows, others, points: pointTexts(points, segments, byKey),
    legend: mode === "consensus" ? { ja: "予想超え|予想どおり|予想未達", en: "Beat|In line|Miss" } : { ja: "前年より良い|ほぼ同じ|前年より悪い", en: "Better than a year ago|About the same|Worse than a year ago" },
    copyReady: byKey.has("revenue") && byKey.has("adjusted-eps"), missing,
  };
}
const hasAdjusted = (byKey: Map<string, ResultFact>) => [...byKey.keys()].some(k => k.startsWith("adjusted-"));

/** 「決算資料のポイント」: sentences written only from what the release states (its segment table and an agreed acquisition). */
function pointTexts(points: ReleasePoint[], segments: CardRow[], byKey: Map<string, ResultFact>): Text[] {
  const out: Text[] = [];
  const top = segments.toSorted((a, b) => Number.parseInt(b.share ?? "0") - Number.parseInt(a.share ?? "0"))[0];
  const rev = num(byKey.get("revenue")?.comparisons?.yearAgo), segAgo = top ? num(byKey.get(top.key)?.comparisons?.yearAgo) : null;
  if (top?.share && rev && segAgo && rev.value > 0) {
    const before = Math.round(segAgo.value / rev.value * 100), now = Number.parseInt(top.share);
    if (now > before) out.push({ ja: `${top.label.ja}が売上の${now}%まで増えました。前年同期は${before}%でした。`, en: `${top.label.en} rose to ${now}% of revenue (${before}% a year ago).` });
  }
  for (const p of points) {
    if (p.kind !== "acquisition") continue;
    const agreed = p.agreedOn ? `${Number(p.agreedOn.slice(0, 4))}年${Number(p.agreedOn.slice(5, 7))}月${Number(p.agreedOn.slice(8, 10))}日に合意した` : "";
    out.push({ ja: `${agreed}${p.target}の買収は、${p.closeBy ? `${p.closeBy}年末までの完了を目指しています。` : "完了に向けて進めています。"}`,
      en: `The ${p.target} acquisition${p.agreedOn ? ` agreed on ${p.agreedOn}` : ""} ${p.closeBy ? `aims to close by the end of ${p.closeBy}` : "is pending"}.` });
  }
  return out.slice(0, 2);
}

/** The copy for X (earnings-card-1202 §5), from the same rows: 「売上高 5.402億ドル（予想 5.32億ドル）🟢 前年比+102%」. The expectation
 * and its colour only where one exists; no source is named. */
export function cardCopy(ticker: string, period: Text, card: EarningsCard): string {
  const mark = (d: Dot | null) => d === "up" ? "🟢" : d === "even" ? "🟡" : d === "down" ? "🔴" : "";
  const name = (r: CardRow) => `${r.label.ja}${r.basis ? `（${r.basis.ja}）` : ""}`;
  const est = (r: CardRow) => !r.consensus ? "" : `（予想 ${r.consensus.ja}${r.consensus.ja.endsWith("%") ? "" : "ドル"}）`;
  const line = (r: CardRow, withShare = false) => [`🔹 ${name(r)} ${r.actual.ja}${est(r)}`, card.mode === "consensus" && r.consensus ? mark(r.dot) : "",
    withShare && r.share ? `構成比${r.share}` : "", r.yoy && r.yoy.ja !== "記載なし" ? `前年比${(r.yoyWords ?? r.yoy).ja}` : ""].filter(Boolean).join(" ");
  const shown = (rows: CardRow[]) => rows.filter(r => !r.absent);
  const blocks = [`【$${ticker} ${period.ja} 決算速報】`, shown(card.results).map(r => line(r)).join("\n")];
  if (card.segments.length) blocks.push(["事業別の売上", ...card.segments.map(r => line(r, true))].join("\n"));
  if (shown(card.outlook).length) blocks.push(["次の四半期の見通し", ...shown(card.outlook).map(r => line(r))].join("\n"));
  const extra = card.others.filter(r => ["net-income", "eps", "operating-cash-flow", "free-cash-flow"].includes(r.key));
  if (extra.length) blocks.push(["その他", ...extra.map(r => line(r))].join("\n"));
  return blocks.join("\n\n");
}

/** "Q2 FY2027" -> 2027年度 第2四半期; "Q3 2026" -> 2026年 第3四半期. */
export function periodText(period: string): Text {
  const m = /^Q([1-4]) (FY)?\s?(20\d\d)$/.exec(period.trim());
  if (!m) return { ja: period, en: period };
  return m[2] ? { ja: `${m[3]}年度 第${m[1]}四半期`, en: `Q${m[1]} FY${m[3]}` } : { ja: `${m[3]}年 第${m[1]}四半期`, en: `Q${m[1]} ${m[3]}` };
}

/** §7-4: three or more required figures missing, within 30 minutes of the release: the card waits (「決算資料を読み込んでいます」). */
export const LOADING_MS = 30 * 60_000;
export const cardLoading = (card: EarningsCard, publishedAt: string, now = Date.now()) => card.missing.length >= 3 && now - Date.parse(publishedAt) < LOADING_MS;

/** TSMC's monthly revenue card (owner, Dec 2): this month with its change from a year earlier and from last month, and the year to date,
 * in the report's own currency. A card of its own (researchId ir-monthly-), never a quarter's results. */
export type MonthlyCard = { period: Text; rows: CardRow[] };
export function monthlyCard(period: string, facts: ResultFact[]): MonthlyCard | null {
  const m = /^(20\d\d)-(\d\d)$/.exec(period);
  const revenue = facts.find(f => f.key === "revenue");
  if (!m || !revenue) return null;
  const month = Number(m[2]);
  const mom = facts.find(f => f.key === "revenue-mom")?.value;
  const row = (fact: ResultFact | undefined, label: Text, extra?: Text): CardRow | null => {
    const n = num(fact?.value);
    if (!fact || !n) return null;
    const stated = (fact.comparisons as { growth?: string } | undefined)?.growth;
    const g = stated && /^[+-]\d/.test(stated) ? Number(stated.slice(0, -1)) : null;
    return { key: fact.key, label, basis: null, actual: money(n), consensus: null, yoy: g === null ? null : pct(g, 1), yoyTone: g === null ? null : g < 0 ? "down" : "up",
      dot: g === null ? null : Math.abs(g) <= 2 ? "even" : g > 0 ? "up" : "down", ...(extra ? { note: extra } : {}) };
  };
  const rows = [row(revenue, { ja: `売上高（${month}月）`, en: "Revenue" }, mom ? { ja: `前月比 ${mom.replace("-", "−")}`, en: `${mom} vs. last month` } : undefined),
    row(facts.find(f => f.key === "revenue-ytd"), { ja: `年初来（1〜${month}月）`, en: "Year to date" })].filter((r): r is CardRow => !!r);
  return { period: { ja: `${m[1]}年${month}月`, en: `${m[1]}-${m[2]}` }, rows };
}
