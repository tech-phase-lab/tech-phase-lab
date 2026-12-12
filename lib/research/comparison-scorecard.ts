import { periodMaxAgeDays, twelveExtraFactors, twelveFactorMetric } from "./twelve-data-factors.ts";
import { valueFigureLine, valueFigureScore, valueFigureUsable } from "./comparison-value.ts";
import type { Financials } from "./comparison.ts";
import { ALTERNATIVE_SCALES, lossTrendPct, runway } from "./comparison-alternatives.ts";
import { ALTERNATIVE_LABELS } from "./comparison-labels.ts";
import { withoutPriceTalk } from "./comparison-price-talk.ts";
import { riskEventClause, riskEventText } from "./comparison-events.ts";
export type ScoreId = "valuation" | "growth" | "profitability" | "financial" | "cash" | "stability" | "momentum";
/** `kind`: which yardstick gave the value. Absent for the standard metric; "preRevenue" for a company with no revenue (runway, net-loss
 *  trend, dilution), "sector" for a bank, insurer, broker or BDC (capital ratio, ROE, net investment income margin). Scores of different
 *  kinds are never compared with each other (reviewer, Nov 26: a drug developer's runway "beat" NVIDIA's free cash flow). */
export type ScoreKind = "preRevenue" | "sector";
export type ComparisonScore = { id: ScoreId; label: {ja:string;en:string}; value: number | null; kind?: ScoreKind };
const clamp = (n:number) => Math.round(Math.max(0,Math.min(10,n))*10)/10;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** The latest period is current: a quarter, or for a foreign filer a half-year or fiscal year (`periodMonths`), each with its own age limit.
 * A foreign filer's fiscal year stands as its latest period only because no tagged interim report exists, so the notes saying so do not
 * block it; a check that could not be made still does. */
export function hasRecentQuarter(c: Financials, now = Date.now()): boolean {
  const annual = c.periodMonths === 12;
  return c.status === "ready" && !!c.quarterRevenue && now-Date.parse(c.quarterRevenue.end)>=0
    && now-Date.parse(c.quarterRevenue.end)<=periodMaxAgeDays(c.periodMonths)*86400000
    && !c.dataWarnings?.some(w=>(!annual && w.en.includes("quarterly filing")) || w.en.includes("earnings release") || w.en.includes("could not be checked"));
}
/** A company with no revenue yet whose latest balance sheet is current: the same age limit and filing checks as a quarter. Its financial
 *  strength is scored from that balance sheet (owner, Nov 26: requiring a revenue figure before reading the balance sheet was a bug). */
export function hasRecentBalance(c: Financials, now = Date.now()): boolean {
  return c.status === "ready" && !!c.preRevenue && !!c.balance && now-Date.parse(c.balance.end)>=0 && now-Date.parse(c.balance.end)<=periodMaxAgeDays(c.balanceMonths)*86400000
    && !c.dataWarnings?.some(w=>w.en.includes("quarterly filing") || w.en.includes("earnings release") || w.en.includes("could not be checked"));
}
/** Shared comparison conditions for both the conclusion and highlighted scores. */
export function comparableQuarters(companies: Financials[], now=Date.now()): boolean {
  if (companies.length < 2 || companies.some(c=>!hasRecentQuarter(c,now))) return false;
  const ends=companies.map(c=>Date.parse(c.quarterRevenue!.end));
  const bases=companies.map(c=>c.quarterRevenue!.basis);
  if(!bases.every(Boolean)) return false;
  const spread=Math.max(...ends)-Math.min(...ends);
  // Quarter ends up to 100 days apart, as before. The provider's standardized statements compare with an SEC filing (a foreign filer beside a
  // US one is ranked today); two different SEC accounting bases (US GAAP beside IFRS) still do not. Each company's source is shown beside its
  // numbers. On the 22 monitored companies' 231 pairs this rule loses no ranking that exists today (docs/SEC-FIRST-COMPARISON-VALIDATION-2026-11-13.md).
  const filingBases=new Set(bases.filter(b=>b!=="twelve-standardized"));
  // A half-year or a fiscal year beside a quarter is a different period, however close the end dates.
  return filingBases.size<=1 && spread<=100*86400000 && new Set(companies.map(c=>c.periodMonths ?? 3)).size===1;
}
export function comparisonLeaders(companies: Financials[], id: ScoreId, now=Date.now()): boolean[] {
  const none=companies.map(()=>false);
  if(!comparableQuarters(companies,now) || new Set(companies.map(c=>!!c.referenceEvaluation)).size>1) return none;
  const found=companies.map(c=>comparisonScores(c,now).find(s=>s.id===id));
  // A bank's ROE beside another company's free cash flow is not one yardstick: no leader is marked.
  if(new Set(found.map(s=>s?.kind ?? "standard")).size>1) return none;
  const values=found.map(s=>s?.value);
  if(!values.every(finite)) return none;
  const best=Math.max(...values);
  return values.map(value=>value===best && values.some(other=>other<best));
}
/** Data availability is a service state, never a company's strength or weakness. */
export function comparisonAvailability(c: Financials, lang: "ja"|"en", now=Date.now()): string | null {
  const ja=lang==="ja";
  if(c.busy) return ja ? "混み合っています。しばらくしてからもう一度お試しください。" : "The data service is busy right now. Please try again in a few minutes.";
  if(c.status==="unavailable") return ja ? "決算データを取得できませんでした。" : "Financial data could not be retrieved.";
  if(hasRecentBalance(c,now) && !hasRecentQuarter(c,now)) return (c.preRevenueMetrics ? (c.zeroQuarter ? ALTERNATIVE_LABELS.zeroQuarterNote : ALTERNATIVE_LABELS.preRevenueNote) : { ja: "売上がまだ無い会社です。財務と株価の項目で比べます。", en: "No revenue yet: compared on its balance sheet and share price." })[lang];
  if((c.status==="unsupported" || !c.quarterRevenue) && c.gapReason) return gapNote(c.gapReason)[lang];
  if(c.status==="unsupported" || !c.quarterRevenue) return ja ? "比較に使える四半期データが未取得です。" : "Comparable quarterly data is unavailable.";
  if(!hasRecentQuarter(c,now) && c.gapReason?.kind==="stale") return gapNote(c.gapReason)[lang];
  if(!hasRecentQuarter(c,now)) return ja ? "最新の四半期データを確認できていません。" : "The latest quarterly figures have not been verified.";
  if(!c.preparedAnalysis) return ja ? "長所・短所の要点は未作成です。" : "Strengths and weaknesses have not been prepared.";
  return null;
}
/** Reference scale, not an industry percentile or a buy recommendation.
 * A fiscal year's figure fills a missing quarterly cash or stability score only when the quarter's own is not filed, and is labelled as
 * annual on screen (fcfPeriod, marginPeriod; Nov 26). Quote/forecast
 * valuation stays unavailable until a licensed, timestamped feed is connected.
 */
export function comparisonScores(c: Financials, now = Date.now()): ComparisonScore[] {
  const recent = hasRecentQuarter(c, now), balanceOnly = !recent && hasRecentBalance(c, now);
  // No revenue a year earlier (a new product line, ACHR): growth against the previous quarter, labelled as such.
  const growth = recent && finite(c.quarterRevenueGrowth) ? clamp(5+c.quarterRevenueGrowth/10) : recent && finite(c.quarterRevenueQoq) ? clamp(5+c.quarterRevenueQoq/10) : null;
  // A margin above 100% (operating income above revenue) or free cash flow above revenue is no measure of the business: never scored,
  // whatever source gave it (the filing withholds them itself: marginWithheld, fcfWithheld; Nov 26 data-quality audit).
  const profitability = recent && finite(c.quarterOperatingMargin) && c.quarterOperatingMargin <= 100 ? clamp(c.quarterOperatingMargin/5) : null;
  const balance=c.balance;
  // Financial strength needs a current balance plus debt disclosures. Missing
  // debt is unknown, never zero; an annual snapshot cannot fill this score.
  const debt = balanceDebt(c);
  const balanced = (recent && balance && (balance.end===c.quarterRevenue?.end || balance.end===c.balanceFromQuarter) || balanceOnly) && balance?.cash && debt!==null;
  // Banks and brokers have no current assets or liabilities: cash against debt alone, on the full ten-point scale, labelled as such.
  const financial = balanced && finite(balance!.currentRatio) ? clamp(5*Math.min(balance!.currentRatio,2)/2 + 5*Math.min(balance!.cash!.value/Math.max(debt!,1),1))
    : balanced ? clamp(10*Math.min(balance!.cash!.value/Math.max(debt!,1),1)) : null;
  const cash = recent && finite(c.quarterFcfMargin) && c.quarterFcfMargin <= 100 ? clamp(5+c.quarterFcfMargin/5) : null;
  const extra=c.twelveData ? twelveExtraFactors(c.twelveData,now) : null;
  // Company-type metrics where the standard one has no meaning (comparison-alternatives.ts), each on its own fixed scale; a standard score
  // that exists is never replaced.
  const alt = alternativeScores(c, recent, balanceOnly);
  const altKind: ScoreKind = balanceOnly && c.preRevenueMetrics ? "preRevenue" : "sector";
  const pick = (standard: number | null | undefined, id: "financial" | "profitability" | "stability" | "growth" | "cash") =>
    standard !== null && standard !== undefined ? { value: standard } : finite(alt[id]) ? { value: alt[id]!, kind: altKind } : { value: null };
  const scores: ComparisonScore[] = [
    // A bank, lender, broker or insurer: its equity ratio, never cash against debt (sectorKind).
    {id:"financial",label:{ja:"財務健全性",en:"Financial strength"},...(recent ? pick(c.sectorKind ? null : extra?.financial ?? financial, "financial") : { value: balanceOnly && !c.sectorKind ? financial : null })},
    {id:"profitability",label:{ja:"収益性",en:"Profitability"},...pick(profitability, "profitability")},
    // Treasure Hunt's figure (comparison-value.ts): the price against the company's own history, independent of the latest quarter.
    {id:"valuation",label:{ja:"割安性",en:"Valuation"},value:c.valueCheck && valueFigureUsable(c.valueCheck,now) ? valueFigureScore(c.valueCheck) : null},
    {id:"stability",label:{ja:"安定性",en:"Stability"},...(recent ? { value: extra?.stability ?? null } : pick(null, "stability"))},
    {id:"momentum",label:{ja:"株価モメンタム",en:"Price momentum"},value:extra?.momentum ?? null},
    {id:"growth",label:{ja:"成長性",en:"Growth"},...pick(growth, "growth")},
    {id:"cash",label:{ja:"資金創出",en:"Cash generation"},...pick(cash, "cash")},
  ];
  if(c.referenceEvaluation) return scores.map(s=>({...s,value:recent ? c.referenceEvaluation!.factors.find(f=>f.id===s.id)?.value ?? null : null}));
  return scores;
}

function gapNote(g: NonNullable<Financials["gapReason"]>) {
  const L = ALTERNATIVE_LABELS.gap;
  return g.kind === "stale" ? L.stale.note(g.date ?? "") : L[g.kind].note;
}
/** The company-type scores: for a pre-revenue company with a current balance sheet, runway, net-loss trend, R&D intensity and dilution
 *  (growth, profitability, cash, stability); for a bank, insurer, broker or BDC with a current period, capital ratio, ROE and net investment
 *  income margin where the standard figure is missing. Only the company's own figures (partner-independent). */
export function alternativeScores(c: Financials, recent: boolean, balanceOnly: boolean): Partial<Record<ScoreId, number | null>> {
  const S = ALTERNATIVE_SCALES;
  if (balanceOnly && c.preRevenueMetrics) {
    const m = c.preRevenueMetrics, trend = lossTrendPct(m);
    // Profitability has no stand-in: with no revenue there is no margin (the line says so and shows the R&D share as a fact).
    return { cash: S.runway(runway(m)), growth: trend === null ? null : S.lossTrend(trend), profitability: null,
      stability: m.dilution ? S.dilution(m.dilution.pct) : null };
  }
  const s = c.sectorMetrics;
  if (!recent || !s) return {};
  return { financial: finite(s.capitalRatio) ? S.capitalRatio(s.capitalRatio, c.sectorKind === "bank") : null, cash: s.roe ? S.roe(s.roe.pct) : null,
    profitability: finite(s.niiMargin) ? S.niiMargin(s.niiMargin) : null };
}
/** The line beside a company-type score (comparison-labels.ts), or null when the standard figure is shown. */
function alternativeMetric(c: Financials, id: ScoreId, lang: "ja"|"en", recent: boolean, balanceOnly: boolean): string | null {
  const alt = alternativeScores(c, recent, balanceOnly)[id];
  const L = ALTERNATIVE_LABELS;
  if (balanceOnly && c.preRevenueMetrics && id === "profitability") return L.noMargin(c.preRevenueMetrics.rd?.share ?? null, c.preRevenueMetrics.rd?.of)[lang];
  if (alt === null && balanceOnly && c.preRevenueMetrics && (id === "cash" || id === "growth" || id === "stability")) return L.missing[id][lang];
  if (alt === null || alt === undefined) return null;
  if (balanceOnly && c.preRevenueMetrics) {
    const m = c.preRevenueMetrics;
    if (id === "cash") { const r = runway(m); return (r.cashPositive ? L.runway.positive : L.runway.months(r.months!))[lang]; }
    if (id === "growth") return L.lossTrend(m.netIncome!.now, m.netIncome!.before, m.netIncome!.basis)[lang];
    if (id === "stability") return L.dilution(m.dilution!.pct)[lang];
    return null;
  }
  const s = c.sectorMetrics!;
  if (id === "financial") return L.capitalRatio(s.capitalRatio!)[lang];
  if (id === "cash") return L.roe(s.roe!.pct, s.roe!.basis)[lang];
  if (id === "profitability") return L.niiMargin(s.niiMargin!)[lang];
  return null;
}
/** Interest-bearing debt from the filing's balance, in whatever complete form it was reported; null when unknown (never zero by default). */
export function balanceDebt(c: Financials): number | null {
  const b=c.balance;
  if(!b) return null;
  const own=b.debtTotal!==undefined ? (b.debtTotal ? b.debtTotal.value : null) : b.debtCurrent && b.debtNoncurrent ? b.debtCurrent.value+b.debtNoncurrent.value : null;
  if(own!==null) return own;
  // Debt tagged in a company's own way (ORCL): the provider's total debt for the very same quarter end, never another quarter's.
  const s=c.twelveData?.statistics;
  return s && s.quarterEnd===b.end && s.totalDebt!==null && s.totalDebt!==undefined && s.totalCash===null ? s.totalDebt : null;
}
/** Display actual measurements beside the reference bars, including unscored factors. */
export function comparisonMetric(c: Financials, id: ScoreId, lang: "ja"|"en", now=Date.now()): string {
  const reference=c.referenceEvaluation?.factors.find(f=>f.id===id);
  if(id==="valuation" && !reference) return c.valueCheck && valueFigureUsable(c.valueCheck,now) ? valueFigureLine(c.valueCheck,lang,now) : missingReason(c,id,lang==="ja");
  // A company with no revenue yet: its balance sheet scores financial strength; the revenue factors say "no revenue yet", not "unverified".
  const balanceOnly=!hasRecentQuarter(c,now) && hasRecentBalance(c,now);
  if(balanceOnly && id!=="financial" && id!=="momentum") return alternativeMetric(c,id,lang,false,true) ?? missingReason(c,id,lang==="ja");
  if(!hasRecentQuarter(c,now) && !balanceOnly && !(id==="momentum" && c.twelveData && twelveExtraFactors(c.twelveData,now).momentum!==null)) {
    // A company with no figures at all says why (no report yet, no XBRL, reports stopped, revenue not readable) rather than "unverified".
    if(id!=="momentum" && c.gapReason && ((c.status==="unsupported" || !c.quarterRevenue) || c.gapReason.kind==="stale")) return ALTERNATIVE_LABELS.gap[c.gapReason.kind].line[lang];
    return lang==="ja" ? "最新値未確認" : "Latest value unverified";
  }
  if(reference) return reference.metric[lang];
  const ja=lang==="ja";
  const providerMetric=c.twelveData && !(id==="financial" && c.sectorKind) ? twelveFactorMetric(c.twelveData,id,lang,now) : null;
  if(providerMetric)return providerMetric;
  if(id==="growth" && finite(c.quarterRevenueGrowth)) return `${ja?"売上前年比":"Revenue growth (YoY)"} ${c.quarterRevenueGrowth>0?"+":""}${c.quarterRevenueGrowth.toFixed(1)}%`;
  if(id==="growth" && finite(c.quarterRevenueQoq)) return `${ja?"売上前四半期比":"Revenue growth (QoQ)"} ${c.quarterRevenueQoq>0?"+":""}${c.quarterRevenueQoq.toFixed(1)}%`;
  if(id==="profitability" && finite(c.quarterOperatingMargin) && c.quarterOperatingMargin <= 100) return `${c.quarterOperatingIncome?.tag==="TechPhasePretaxIncome" ? (ja?"税引前利益率":"Pre-tax margin") : (ja?"営業利益率":"Operating margin")} ${c.quarterOperatingMargin.toFixed(1)}%`;
  if(id==="cash" && finite(c.quarterFcfMargin) && c.quarterFcfMargin <= 100) return c.fcfPeriod==="annual" ? ALTERNATIVE_LABELS.annualFcf(c.quarterFcfMargin)[lang] : `${ja?"簡易FCF率":"Simple FCF margin"} ${c.quarterFcfMargin.toFixed(1)}%`;
  const ownBalance=c.balance?.end===c.quarterRevenue?.end || (!!c.balance && c.balance.end===c.balanceFromQuarter) || balanceOnly;
  if(id==="financial" && !c.sectorKind && ownBalance && !finite(c.balance?.currentRatio) && c.balance?.cash && balanceDebt(c)!==null) {
    const debt=balanceDebt(c)!;
    return debt===0 ? (ja?"借入なし":"No borrowings") : `${ja?"現金÷有利子負債":"Cash ÷ debt"} ${(c.balance.cash.value/debt).toFixed(2)}${ja?"倍":"×"}`;
  }
  // The company-type metric whenever it is the one scored, i.e. the standard figure is missing (a bank without a debt figure: its capital
  // ratio, not a current ratio).
  if(comparisonScores({...c,sectorMetrics:undefined,preRevenueMetrics:undefined},now).find(s=>s.id===id)?.value===null) {
    const alternative=alternativeMetric(c,id,lang,hasRecentQuarter(c,now),false);
    if(alternative) return alternative;
  }
  // A current ratio is shown only beside a financial-strength score (reviewer, Nov 26: NVS showed 0.86 with no score, its debt unreadable).
  if(id==="financial" && ownBalance && finite(c.balance?.currentRatio) && comparisonScores(c,now).find(s=>s.id==="financial")?.value!==null) return `${ja?"流動比率":"Current ratio"} ${c.balance.currentRatio.toFixed(2)}${ja?"倍":"×"}${c.balance.debtTotal?.source==="none" ? (ja?"・借入なし":" · no debt") : ""}`;
  return missingReason(c,id,ja);
}

/** Why a factor has no score, in a few words (owner, Nov 14: a "—" should say why, not just that data is missing). */
function missingReason(c: Financials, id: ScoreId, ja: boolean): string {
  const r=(jaText:string,en:string)=>ja?jaText:en;
  const noRevenue=!c.quarterRevenue || c.quarterRevenue.value<=0;
  if(noRevenue && (id==="growth"||id==="profitability"||id==="cash"||id==="stability")) return r("売上がまだ無い会社です","No revenue yet");
  if(id==="growth" && c.growthWithheld) return ALTERNATIVE_LABELS.growthWithheld[ja?"ja":"en"];
  if(id==="growth") return r("前年同期の売上が未開示","Year-ago revenue not available");
  if(id==="profitability" && c.marginSign) return ALTERNATIVE_LABELS.marginSign[ja?"ja":"en"];
  if((id==="profitability" || id==="stability") && c.marginPartial) return ALTERNATIVE_LABELS.marginPartial[ja?"ja":"en"];
  if(id==="profitability" && (c.marginWithheld || (finite(c.quarterOperatingMargin) && c.quarterOperatingMargin > 100))) return ALTERNATIVE_LABELS.marginWithheld[ja?"ja":"en"];
  if(id==="profitability") return r("営業利益の記載なし","No operating income reported");
  if(id==="cash" && (c.fcfWithheld==="aboveRevenue" || (finite(c.quarterFcfMargin) && c.quarterFcfMargin > 100))) return ALTERNATIVE_LABELS.fcfAboveRevenue[ja?"ja":"en"];
  if(id==="cash" && c.sectorMetrics && !c.sectorMetrics.roe && c.quarterFcfMargin===null) return ALTERNATIVE_LABELS.noRoe[ja?"ja":"en"];
  // The cash flow is filed but its capital spending is under a line the filing reader cannot use (HQ audit, Nov 29: VLO's is filed only per
  // entity, COP's together with investments): said as such, not as "cash flow not available".
  if(id==="cash" && c.operatingCash && !c.capex) return r("設備投資の記載を読み取れず算出せず","Capex line not readable: not scored");
  if(id==="cash") return r("キャッシュフロー未開示","Cash flow not available");
  if(id==="stability") return r("4四半期分の利益率がそろいません","Four quarters of margins not available");
  // A bank, lender, broker or insurer is scored on its equity ratio, never on its debt (Citigroup, Nov 29: its total assets were not read).
  if(id==="financial" && c.sectorKind) return r("自己資本比率の元データを読み取れず","Equity ratio inputs not readable");
  if(id==="financial") return r("借入の記載を読み取れません","Debt figures not readable");
  // Negative shareholders' equity and no revenue: no price multiple exists (P/B is negative), said as such rather than "unavailable".
  if(id==="valuation" && c.balance?.equity && c.balance.equity.value<0 && (!c.quarterRevenue || c.preRevenue)) return ALTERNATIVE_LABELS.negativeEquity[ja?"ja":"en"];
  if(id==="valuation") return r("未取得","Unavailable");
  if(id==="momentum" && c.priceSeries==="missing") return r("株価データを取得中です","Price data not loaded yet");
  if(id==="momentum") return r("株価の履歴が不足（上場直後など）","Not enough price history");
  return r("必要データ未取得","Data unavailable");
}

/** Missing factors must never improve the composite by being omitted. */
export function compositeScore(scores: ComparisonScore[]): number | null {
  if (!scores.length || scores.some(s => s.value === null)) return null;
  return Math.round(scores.reduce((sum,s) => sum + s.value!,0)/scores.length*10)/10;
}
/** The overall score on the factors every company in the comparison has (owner, Nov 15: "総合評価に必要なデータが揃っていません" made the
 *  comparison useless). A factor one company lacks is left out for all of them, so the totals stay on one yardstick; at least three factors
 *  are needed. `ids` says which factors were used. */
export function commonTotals(companies: Financials[], now=Date.now()): { ids: ScoreId[]; totals: (number|null)[] } {
  const sets=companies.map(c=>comparisonScores(c,now));
  // Only factors every company has on the same kind of metric (reviewer, Nov 26: NVDA's free cash flow against a drug developer's runway made
  // ALDX "lead" NVDA). Fewer than three such factors: no overall score.
  const ids=(sets[0] ?? []).map(s=>s.id).filter(id=>sets.every(scores=>scores.find(s=>s.id===id)?.value!=null)
    && new Set(sets.map(scores=>scores.find(s=>s.id===id)?.kind ?? "standard")).size===1);
  if(ids.length<3) return { ids, totals: companies.map(()=>null) };
  return { ids, totals: sets.map(scores=>compositeScore(scores.filter(s=>ids.includes(s.id)))) };
}
/** Null factors have no point, rather than a misleading zero at the center. */
export function radarPoint(value: number | null, index: number, count: number): string | null {
  if (value === null || !finite(value) || value < 0 || value > 10 || count < 3) return null;
  const angle=-Math.PI/2+index*2*Math.PI/count, radius=value*9;
  return `${(150+Math.cos(angle)*radius).toFixed(2)},${(150+Math.sin(angle)*radius).toFixed(2)}`;
}

export function quarterlyHighlights(c: Financials, lang: "ja"|"en", now=Date.now()) {
  const scores=comparisonScores(c,now);
  const valid=(id:ScoreId)=>scores.find(s=>s.id===id)?.value !== null;
  const strengths: string[]=[],weaknesses: string[]=[];
  if(valid("growth") && c.quarterRevenueGrowth!>0) strengths.push(lang==="ja" ? `売上成長 +${c.quarterRevenueGrowth!.toFixed(1)}%` : `Revenue growth +${c.quarterRevenueGrowth!.toFixed(1)}%`);
  if(valid("growth") && c.quarterRevenueGrowth!<0) weaknesses.push(lang==="ja" ? `売上減少 ${c.quarterRevenueGrowth!.toFixed(1)}%` : `Revenue decline ${c.quarterRevenueGrowth!.toFixed(1)}%`);
  const pretax=c.quarterOperatingIncome?.tag==="TechPhasePretaxIncome";
  if(valid("profitability") && c.quarterOperatingMargin!>=15) strengths.push(lang==="ja" ? `${pretax?"税引前利益率":"営業利益率"} ${c.quarterOperatingMargin!.toFixed(1)}%` : `${pretax?"Pre-tax margin":"Operating margin"} ${c.quarterOperatingMargin!.toFixed(1)}%`);
  if(valid("profitability") && c.quarterOperatingMargin!<0) weaknesses.push(lang==="ja" ? `${pretax?"税引前赤字":"営業赤字"} ${c.quarterOperatingMargin!.toFixed(1)}%` : `${pretax?"Pre-tax loss":"Operating loss"} ${c.quarterOperatingMargin!.toFixed(1)}%`);
  if(valid("growth") && finite(c.quarterDilutedSharesGrowth) && c.quarterDilutedSharesGrowth>5) weaknesses.push(lang==="ja" ? `平均株式数 +${c.quarterDilutedSharesGrowth!.toFixed(1)}%` : `Average shares +${c.quarterDilutedSharesGrowth!.toFixed(1)}%`);
  if(valid("cash") && c.quarterFcfMargin!<0) weaknesses.push(lang==="ja" ? "四半期の簡易FCFがマイナス" : "Negative quarterly simple FCF");
  return {strengths,weaknesses};
}
export function quarterlyTakeaway(companies: (Financials & {ticker:string})[], lang:"ja"|"en", now=Date.now()) {
  if(companies.length<2) return lang==="ja" ? "比較には2社以上のデータが必要です。" : "At least two companies are needed.";
  const usable=companies.filter(c=>comparisonScores(c,now).filter(s=>s.id==="growth" || s.id==="profitability").every(s=>s.value!==null) && finite(c.quarterRevenueGrowth) && finite(c.quarterOperatingMargin));
  if(usable.length!==companies.length) return lang==="ja" ? "選択した全社の直近四半期データが揃っていないため、優劣は判定できません。" : "Recent quarterly data is incomplete for the selected companies, so no leader can be determined.";
  if(!comparableQuarters(usable,now))
    return lang==="ja" ? "決算期間・会計基準が異なるため、数値を個別に確認してください。" : "Review figures individually: reporting periods or accounting bases differ.";
  const growth=[...usable].sort((a,b)=>b.quarterRevenueGrowth!-a.quarterRevenueGrowth!);
  const margins=[...usable].sort((a,b)=>b.quarterOperatingMargin!-a.quarterOperatingMargin!);
  const growthLead=growth.length>1 && growth[0].quarterRevenueGrowth!>growth[1].quarterRevenueGrowth!+.1;
  const marginLead=margins.length>1 && margins[0].quarterOperatingMargin!>margins[1].quarterOperatingMargin!+.1;
  if(!growthLead&&!marginLead) return lang==="ja" ? "売上成長率と営業利益率は近い水準です。" : "Revenue growth and operating margins are close.";
  const parts=[];
  if(growthLead)parts.push(lang==="ja" ? `売上成長率は${growth[0].ticker}` : `${growth[0].ticker} leads in revenue growth`);
  if(marginLead)parts.push(lang==="ja" ? `営業利益率は${margins[0].ticker}` : `${margins[0].ticker} leads in operating margin`);
  return lang==="ja" ? `${parts.join("、")}が上回っています。` : `${parts.join("; ")}.`;
}

// Plain words for each factor in the summary sentence (owner, Nov 15: "読みやすく、簡潔に").
const factorWords: Record<ScoreId,{ja:string;en:string}> = {
  financial:{ja:"財務の余力",en:"financial strength"}, profitability:{ja:"収益性",en:"profitability"}, valuation:{ja:"割安さ",en:"valuation"},
  stability:{ja:"安定性",en:"stability"}, momentum:{ja:"株価の勢い",en:"price momentum"}, growth:{ja:"成長性",en:"growth"}, cash:{ja:"資金を生む力",en:"cash generation"},
};
/** The words for a factor scored on a company-type metric: a runway is not "cash generation" (reviewer, Nov 26). */
const kindWords: Record<ScoreKind, Partial<Record<ScoreId,{ja:string;en:string}>>> = {
  preRevenue: { cash:{ja:"資金の持ち期間",en:"cash runway"}, growth:{ja:"赤字の推移",en:"net-loss trend"}, stability:{ja:"株数の増え方の小ささ",en:"lower dilution"} },
  sector: { financial:{ja:"自己資本比率",en:"equity-to-assets ratio"}, cash:{ja:"ROE",en:"return on equity"}, profitability:{ja:"純投資利益率",en:"net investment income margin"} },
};
type AnalysisItem = NonNullable<Financials["preparedAnalysis"]>["items"][number];
/** The score at or below which a factor counts as weak (0-10 scale): the same cut the market factors use for a weakness (appendMarketItems). */
export const WEAK_SCORE = 3;
/** The score from which the strongest business factor is a strength in its own words (a filled-in strength, listedTraits). */
export const STRONG_SCORE = 7;
/** A simple free cash flow margin is a strength only from here (5 + margin/5 >= 7 on the cash score), as comparison-analysis.ts writes it. */
export const FCF_STRENGTH_PCT = 10;
/** The fundamental factors a missing weakness may be filled from; never valuation or price momentum. */
const FUNDAMENTAL_IDS: ScoreId[] = ["growth", "profitability", "cash", "financial", "stability"];
const ITEM_FACTOR: Record<string, ScoreId> = {
  "revenue-growth":"growth","revenue-qoq":"growth","operating-margin":"profitability","margin-decline":"profitability","margin-qoq":"profitability",
  "cash-generation":"cash","financial":"financial","debt-cash":"financial","negative-equity":"financial","equity":"financial","stability":"stability",
};
const FILLED = /^(?:weak|strong)-(\w+)$/;
const factorOf=(i:{id:string})=>ITEM_FACTOR[i.id] ?? (FILLED.exec(i.id)?.[1] as ScoreId | undefined);
/** The plain words for a factor on the yardstick that scored it (a bank's financial strength is its equity-to-assets ratio). */
const factorName=(id:ScoreId,kind:ScoreKind|undefined,lang:"ja"|"en")=>((kind && kindWords[kind][id]) || factorWords[id])[lang];
const capital=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1);
/** The 長所 / 短所 a company card lists and the overall summary cautions from (owner, Nov 27). They never talk about the share price
 *  (owner, Nov 29): neither the three-month price move nor the stock's valuation against its own average becomes a bullet, and an
 *  explanation sentence that mentions the price is removed (comparison-price-talk.ts); both stay in the score and the radar only. A simple
 *  FCF margin under 10% is never a strength, whatever an older saved analysis says (a 4.1% margin was listed).
 *
 *  Weaknesses (owner, Nov 29): first the company's own risk facts from its SEC filings (comparison-events.ts: a cybersecurity incident, a
 *  restatement, controls not effective, going-concern doubt, a late filing, an auditor change, a sudden CEO or CFO exit, a large customer),
 *  each with its form, date and link; then the financial points prepared from the latest period. With neither, two facts of the same
 *  figures may still be one: the weakest business factor when weak on the standard yardstick (score <= WEAK_SCORE), or the operating margin
 *  down from the quarter before. Otherwise the list is empty: never padded with a relative or meaningless point (a "weakest factor in this
 *  comparison" is already in the chart).
 *  Strengths: the prepared points; with none, the strongest business factor when it is strong (score >= STRONG_SCORE), with its figure.
 *  A filled point never names a factor the other list already speaks about. */
export function listedTraits(c: Financials, items: readonly AnalysisItem[], now = Date.now()): AnalysisItem[] {
  const listed = withoutPriceTalk(items).filter(i =>
    !(i.id === "cash-generation" && i.kind === "strength" && finite(c.quarterFcfMargin) && c.quarterFcfMargin < FCF_STRENGTH_PCT));
  const events: AnalysisItem[] = (c.riskEvents ?? []).filter(e => typeof e?.url === "string" && /^https:\/\/www\.sec\.gov\//.test(e.url))
    .map(e => ({ id: `risk-${e.kind}`, kind: "weakness" as const, short: riskEventText(e), detail: riskEventClause(e), source: { url: e.url, form: e.form, date: e.filed } }));
  const out = [...events, ...listed];
  const scores = comparisonScores(c, now).filter(s => FUNDAMENTAL_IDS.includes(s.id) && s.value !== null);
  if (!scores.length) return out;
  const metric = (id: ScoreId) => ({ ja: comparisonMetric(c, id, "ja", now), en: comparisonMetric(c, id, "en", now) });
  const used = (kind: "strength"|"weakness") => new Set(out.filter(i => i.kind === kind).map(factorOf).filter((id): id is ScoreId => !!id));
  if (!out.some(i => i.kind === "weakness")) {
    const taken = used("strength");
    const weakest = scores.filter(s => !taken.has(s.id)).sort((a, b) => a.value! - b.value!)[0];
    const margins = c.marginPeriod ? null : c.quarterMargins;
    const pretax = c.quarterOperatingIncome?.tag === "TechPhasePretaxIncome";
    if (weakest && !weakest.kind && weakest.value! <= WEAK_SCORE) {
      const short = metric(weakest.id);
      out.push({ id: `weak-${weakest.id}`, kind: "weakness", short, detail: { ja: `${factorName(weakest.id, undefined, "ja")}が低い水準です（${short.ja}）`, en: `its ${factorName(weakest.id, undefined, "en")} is weak (${short.en})` } });
    } else if (!taken.has("profitability") && scores.some(s => s.id === "profitability" && !s.kind) && margins && margins.length >= 2
      && finite(margins[0].value) && finite(margins[1].value) && margins[1].value - margins[0].value >= 0.5) {
      const latest = margins[0].value.toFixed(1), before = margins[1].value.toFixed(1), label = pretax ? ["税引前利益率", "pre-tax margin"] : ["営業利益率", "operating margin"];
      out.push({ id: "margin-qoq", kind: "weakness", short: { ja: `${label[0]} 前四半期 ${before}→${latest}%`, en: `${capital(label[1])} ${before}→${latest}% vs prior quarter` },
        detail: { ja: `${label[0]}が前の四半期の${before}%から${latest}%に下がっています`, en: `its ${label[1]} fell from ${before}% to ${latest}% against the quarter before` } });
    }
  }
  if (!out.some(i => i.kind === "strength")) {
    const taken = used("weakness");
    const strongest = scores.filter(s => !taken.has(s.id)).sort((a, b) => b.value! - a.value!)[0];
    if (strongest && strongest.value! >= STRONG_SCORE) {
      const short = metric(strongest.id);
      out.push({ id: `strong-${strongest.id}`, kind: "strength", short, detail: { ja: `${factorName(strongest.id, strongest.kind, "ja")}が高い水準です（${short.ja}）`, en: `its ${factorName(strongest.id, strongest.kind, "en")} is strong (${short.en})` } });
    }
  }
  return out;
}
/** A point filled in by listedTraits (above) or a filing event, not a prepared one: the summary uses its own clause. */
export const filledTrait = (i: { id: string }) => FILLED.test(i.id) || i.id === "margin-qoq" || i.id.startsWith("risk-");
/** The prepared bullets the detail panel explains: the listed ones that were prepared (a filled-in point has no prepared explanation). */
export const detailTraits = (c: Financials, now = Date.now()) => {
  const prepared = c.preparedAnalysis?.items ?? [];
  return listedTraits(c, prepared, now).filter(i => prepared.some(p => p.id === i.id && p.kind === i.kind));
};
/** One weakness bullet as a plain clause ("売上が43.5%減っています"), using only the figures in the bullet itself. */
export function cautionClause(item: AnalysisItem, lang: "ja"|"en"): string {
  if(filledTrait(item)) return item.detail[lang];
  const ja=lang==="ja", text=item.short[lang], numbers=[...text.matchAll(/[-+]?\d[\d,]*(?:\.\d+)?/g)].map(m=>m[0].replace(/^\+/,""));
  const abs=(n:string|undefined)=>n?.replace(/^-/,"");
  if(item.id==="revenue-growth" && numbers[0]) return ja ? `売上が${abs(numbers[0])}%減っています` : `its revenue fell ${abs(numbers[0])}%`;
  if(item.id==="margin-decline" && numbers.length>=2) { const pre=/税引前|Pre-tax/.test(text); return ja ? `${pre?"税引前利益率":"営業利益率"}が${numbers[0]}%から${numbers[1]}%に下がっています` : `its ${pre?"pre-tax":"operating"} margin fell from ${numbers[0]}% to ${numbers[1]}%`; }
  if(item.id==="operating-margin" && numbers[0] && /税引前|Pre-tax/.test(text)) return ja ? `税引前で赤字（利益率 ${numbers[0]}%）です` : `its pre-tax margin was ${numbers[0]}%`;
  if(item.id==="operating-margin" && numbers[0]) return ja ? `営業赤字（営業利益率 ${numbers[0]}%）です` : `its operating margin was ${numbers[0]}%`;
  if(item.id==="share-count" && numbers[0]) return ja ? `平均株式数が${abs(numbers[0])}%増えています` : `its average share count rose ${abs(numbers[0])}%`;
  if(item.id==="debt-cash") return ja ? "有利子負債が現金を上回っています" : "its debt exceeds its cash";
  if(item.id==="revenue-qoq" && numbers[0]) return ja ? `売上が前の四半期より${abs(numbers[0])}%減っています` : `its revenue fell ${abs(numbers[0])}% from the previous quarter`;
  if(item.id==="negative-equity") return ja ? "株主資本がマイナスです" : "its shareholders' equity is negative";
  if(item.id==="cash-generation" && numbers[0]) return ja ? `簡易FCFがマイナス（売上比 ${numbers[0]}%）です` : `its simple free cash flow is negative (${numbers[0]}% of revenue)`;
  return ja ? `${text}には注意が必要です` : `watch ${text}`;
}
const joinWords=(words:string[],ja:boolean)=>ja ? words.join("と") : words.join(" and ");
/** Equal-weight summary on the factors every company has. The scores are shown above it, so the sentence says who leads and why in plain words,
 * then one caution at most. Incomplete or incompatible evidence cannot produce a winner. `note` is the yardstick, for the caveats list.
 * The title is the big verdict under the small 「総合評価」/"Overall" label (owner, Nov 15), so it no longer starts with 「総合評価は」;
 * `leader` is the winner's ticker, set only when there is one. */
export function overallComparison(companies: (Financials & {ticker:string})[],lang:"ja"|"en",now=Date.now()): {title:string;description:string;note?:string;leader?:string} {
  const ja=lang==="ja",common=commonTotals(companies,now);
  const ranked=companies.map((c,i)=>({c,scores:comparisonScores(c,now).filter(s=>common.ids.includes(s.id)),total:common.totals[i]}));
  if(new Set(companies.map(c=>!!c.referenceEvaluation)).size>1 || ranked.some(r=>r.total===null))
    return {title:ja?"必要なデータが揃っていません":"There isn't enough data for an overall score",description:ja?`${companies.length}社を同じ物差しで比べられる項目が3つ未満のため、総合順位は出していません。`:"Fewer than three factors measure every company on the same yardstick, so no overall ranking is given."};
  // A company scored on company-type metrics (no revenue yet; a bank, insurer or broker) is never named the leader over, or level with, a
  // company scored on the standard ones (reviewer, Nov 26: 「ALDX が優位」 over NVDA, 「拮抗」 for NVDA and SPRO).
  const alternative=(c:Financials)=>comparisonScores(c,now).some(s=>s.kind && s.value!==null);
  const mixed=new Set(companies.map(alternative)).size>1;
  const count=common.ids.length;
  const note=count<7 ? (ja?`総合点は、全社にそろう${count}項目の平均です。`:`Overall scores average the ${count} factors every company has.`) : undefined;
  const periods=comparableQuarters(companies,now) ? "" : companies.some(c=>!hasRecentQuarter(c,now) && hasRecentBalance(c,now))
    ? (ja?"売上がまだ無い会社を含みます。":"Includes a company with no revenue yet. ") : (ja?"決算期間が異なる会社を含みます。":"Reporting periods differ. ");
  ranked.sort((a,b)=>b.total!-a.total!);
  const best=ranked[0],next=ranked[1],gap=best.total!-next.total!;
  // The sentence speaks only of the business factors (owner, Nov 29): never valuation or the share price, which stay in the scores, the
  // radar and the title's total. Each factor is said with the company's own figure, so the sentence carries the facts, not a bare ranking.
  // External audit A3-3 (Dec 12): a negative simple FCF or operating margin is never said as the factor a company "is ahead in" or its
  // strongest point (AEHR was "ahead" at −9.4% and then warned about the same negative figure); its weakness line says it instead.
  const negativeFigure=(c:Financials,id:ScoreId)=>(id==="cash" && finite(c.quarterFcfMargin) && c.quarterFcfMargin<0) || (id==="profitability" && finite(c.quarterOperatingMargin) && c.quarterOperatingMargin<0);
  const business=(r:typeof best)=>r.scores.filter(s=>FUNDAMENTAL_IDS.includes(s.id) && s.value!==null && !negativeFigure(r.c,s.id));
  const score=(r:typeof best,id:ScoreId)=>r.scores.find(s=>s.id===id);
  // The business factors where `r` is ahead of every company in `others` on the same yardstick, largest lead first.
  const edges=(r:typeof best,others:typeof ranked)=>business(r).flatMap(s=>{
    const rivals=others.map(o=>score(o,s.id)).filter((o):o is ComparisonScore=>!!o && o.value!==null && o.kind===s.kind);
    return rivals.length===others.length ? [{id:s.id,kind:s.kind,lead:s.value!-Math.max(...rivals.map(o=>o.value!))}] : [];
  }).filter(s=>s.lead>0).sort((a,b)=>b.lead-a.lead).slice(0,2);
  const strongest=(r:typeof best)=>[...business(r)].sort((a,b)=>b.value!-a.value!).slice(0,1).map(s=>({id:s.id,kind:s.kind,lead:0}));
  const phrase=(r:typeof best,list:{id:ScoreId;kind?:ScoreKind}[])=>joinWords(list.map(s=>{
    const raw=comparisonMetric(r.c,s.id,lang,now);
    // Inside the sentence the English figure starts in lower case ("operating margin 40.0%"), an acronym kept (ROE, FCF).
    const m=ja || /^[A-Z]{2}/.test(raw) ? raw : raw.charAt(0).toLowerCase()+raw.slice(1);
    // A figure that already names its factor is said once (「自己資本比率 7.8%」, not 「自己資本比率（自己資本比率 7.8%）」).
    const name=factorName(s.id,s.kind,lang);
    // Owner pack fix-1213 §5-4: in Japanese no brackets, 「流動比率 7.15倍・借入なしの財務の余力」 (the figure, then 「の」 and the factor).
    return ja?(m.startsWith(name) ? m : `${m}の${name}`):`${name} (${m})`;
  }),ja);
  if(mixed && (gap<0.3 || alternative(best.c))) {
    const alt=companies.filter(alternative).map(c=>c.ticker), std=companies.filter(c=>!alternative(c)).map(c=>c.ticker);
    return {title:ja?"総合の優劣はつけていません":"No overall leader is named",
      description:ja?`${alt.join("・")}は売上がまだ無い会社や金融機関向けの項目で採点しており、${std.join("・")}と同じ物差しの項目が限られるため、総合の優劣は出していません。各項目を個別に確認してください。`
        :`${alt.join(" and ")} ${alt.length>1?"are":"is"} scored on company-type metrics (no revenue yet, or a financial firm), so few factors measure ${std.join(" and ")} on the same yardstick and no overall leader is named. Compare the factors one by one.`,note};
  }
  const traits=(r:typeof best)=>listedTraits(r.c,r.c.preparedAnalysis?.items ?? [],now);
  const weakness=(r:typeof best)=>traits(r).find(i=>i.kind==="weakness");
  // One company's own best point when it leads nowhere: its strongest business factor, with its figure.
  const ownBest=(r:typeof best)=>{const top=strongest(r);return top.length ? (ja?`${r.c.ticker}は${phrase(r,top)}が最も高い項目です。`:`${r.c.ticker}'s strongest factor is ${phrase(r,top)}.`) : "";};
  if(gap<0.3) {
    const a=edges(best,[next]).slice(0,1),b=edges(next,[best]).slice(0,1);
    const split=a.length && b.length ? (ja?`${best.c.ticker}は${phrase(best,a)}、${next.c.ticker}は${phrase(next,b)}で上回ります。`:`${best.c.ticker} is ahead in ${phrase(best,a)}, ${next.c.ticker} in ${phrase(next,b)}.`)
      : a.length ? (ja?`${best.c.ticker}は${phrase(best,a)}で${next.c.ticker}を上回ります。`:`${best.c.ticker} is ahead of ${next.c.ticker} in ${phrase(best,a)}.`) + (ja?ownBest(next):` ${ownBest(next)}`)
      : b.length ? (ja?`${next.c.ticker}は${phrase(next,b)}で${best.c.ticker}を上回ります。`:`${next.c.ticker} is ahead of ${best.c.ticker} in ${phrase(next,b)}.`) + (ja?ownBest(best):` ${ownBest(best)}`)
      : (ja?`${ownBest(best)}${ownBest(next)}`:`${ownBest(best)} ${ownBest(next)}`);
    return {title:ja?"拮抗":"Too close to call",description:ja?`${periods}総合点の差は0.3点未満で、はっきりした優劣はありません。${split}`:`${periods}The overall scores are within 0.3 points, so there is no clear leader. ${split}`.trim(),note};
  }
  const lead=edges(best,ranked.slice(1));
  const strongly=lead.length>0 && Math.min(...lead.map(s=>s.lead))>=3;
  // Ahead of every other company on some business factor; else ahead of the runner-up; else its own strongest business factor.
  const overNext=lead.length ? [] : edges(best,[next]);
  const first=lead.length ? (ja?`${best.c.ticker}は${phrase(best,lead)}で${strongly?"大きく":""}上回ります。`:`${best.c.ticker} is ${strongly?"well ":""}ahead in ${phrase(best,lead)}.`)
    : overNext.length ? (ja?`${best.c.ticker}は${phrase(best,overNext)}で${next.c.ticker}を上回ります。`:`${best.c.ticker} is ahead of ${next.c.ticker} in ${phrase(best,overNext)}.`)
    : ownBest(best);
  // The runner-up: its own strength against the leader, and its weakness as the one caution; otherwise the leader's weakness.
  const counter=edges(next,[best]).slice(0,1), nextWeak=weakness(next), bestWeak=weakness(best);
  let second="";
  if(counter.length && nextWeak) second=ja?`${next.c.ticker}は${phrase(next,counter)}が強みですが、${cautionClause(nextWeak,lang)}。`:`${next.c.ticker} scores higher on ${phrase(next,counter)}, but ${cautionClause(nextWeak,lang)}.`;
  else if(bestWeak) second=ja?`ただし、${best.c.ticker}は${cautionClause(bestWeak,lang)}。`:`However, ${cautionClause(bestWeak,lang).replace(/^its /,`${best.c.ticker}'s `).replace(/^watch /,`watch ${best.c.ticker}'s `)}.`;
  else if(counter.length) second=ja?`${next.c.ticker}は${phrase(next,counter)}で上回ります。`:`${next.c.ticker} is ahead in ${phrase(next,counter)}.`;
  return {title:ja?`${best.c.ticker} が優位`:`${best.c.ticker} leads`,leader:best.c.ticker,description:ja?`${periods}${first}${second}`:`${periods}${first} ${second}`.trim(),note};
}
