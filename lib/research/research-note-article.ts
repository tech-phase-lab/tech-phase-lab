import type { Copy, ResearchEvent, ResearchNote } from "./data";
import { metricNames } from "./data.ts";
import { valueLabel } from "./presentation.ts";

/**
 * The Research Note article (owner, Dec 2): 何が発表されたか / 数字 / 投資家にとって大事な点, nothing else.
 * Every sentence comes from the announcement as the monitor checked it, or from figures Tech Phase already holds; nothing is written here.
 */
const copy = (ja: string, en: string): Copy => ({ ja, en });
const PURPOSE_FALLBACK = "会社が示した狙いは、元の発表文でご確認ください。";

/** Notes for the hand-checked records of lib/research/content.ts, written only from their own verified facts and figures.
 *  A record without an entry here (outside research, a funding note, a pricing post) is not offered by the Research Note. */
export const curatedNotes: Record<string, ResearchNote & { headline: Copy }> = {
  "nbis-palantir-2026-09-08": {
    headline: copy("Nebius、PalantirのソブリンAI向け優先インフラパートナーに", "Palantir names Nebius its preferred sovereign AI infrastructure partner"),
    announced: copy("PalantirはNebiusを、ソブリンAIの優先インフラパートナーに指定しました。統合期間を経て、対象の顧客がPalantirの環境の中でNebiusを使う計画です。", "Palantir selected Nebius as its preferred sovereign AI infrastructure partner. After an integration period, eligible customers are expected to use Nebius within Palantir’s environment."),
    numbers: [],
    why: copy("Palantirの顧客にNebiusの計算基盤を届ける提携です。この発表では、契約金額、売上への寄与、利用開始日は明らかにされていません。", "The partnership brings Nebius infrastructure to Palantir customers. The announcement does not disclose the contract value, the revenue contribution or a start date."),
  },
  "nbis-q2-2026": {
    headline: copy("Nebius、4〜6月期のグループ売上は$582.3M。前年同期は$105.1M", "Nebius Q2 group revenue $582.3M, versus $105.1M a year earlier"),
    announced: copy("Nebiusが2026年4〜6月期の決算を発表しました。グループ売上は$582.3Mで、前年同期は$105.1Mでした。", "Nebius reported results for the April–June 2026 quarter. Group revenue was $582.3M, versus $105.1M a year earlier."),
    numbers: [],
    why: copy("売上は前年同期から大きく増えた一方、継続事業の純損失は$190.4Mです。AIクラウドのARRは四半期最終月の売上を12倍した指標で、年間の売上実績ではありません。", "Revenue grew sharply from a year earlier, while the net loss from continuing operations was $190.4M. AI cloud ARR is revenue from the quarter’s final month multiplied by 12, not actual revenue for a full year."),
  },
  "nbis-capacity-2026": {
    headline: copy("Nebius、2026年末の契約電力の目標を5GWに引き上げ", "Nebius raises its year-end 2026 contracted-power target to 5 GW"),
    announced: copy("Nebiusは、2026年末の契約電力の目標を5GWに引き上げました。", "Nebius raised its year-end 2026 contracted-power target to 5 GW."),
    numbers: [],
    why: copy("契約電力は確保する電力の目標で、5GWすべてが稼働しているという意味ではありません。稼働率や実際の売上は、この数字だけでは分かりません。", "The target is to secure 5 GW of power, not to have it all in operation. This figure alone does not show utilization or actual revenue."),
  },
  "nbis-q1-2026": {
    headline: copy("Nebius、1〜3月期のグループ売上は$399.0M。営業損失は$128.0M", "Nebius Q1 group revenue $399.0M; operating loss $128.0M"),
    announced: copy("Nebiusが2026年1〜3月期の決算を発表しました。グループ売上は$399.0M、営業損失は$128.0Mでした。", "Nebius reported results for the January–March 2026 quarter. Group revenue was $399.0M and the operating loss was $128.0M."),
    numbers: [{ label: copy("売上高", "Revenue"), value: copy("$399.0M", "$399.0M") }, { label: copy("営業損益", "Operating income / loss"), value: copy("-$128.0M", "-$128.0M") }],
    why: copy("継続事業の純利益$621.2Mには、投資有価証券の評価益$780.6Mが含まれます。本業の営業損益は$128.0Mの損失です。", "Net income from continuing operations of $621.2M included $780.6M of investment revaluation gains. The operating loss was $128.0M."),
  },
  "mu-q3-2026": {
    headline: copy("マイクロン、3〜5月期の売上高は前の四半期から73.7%増。粗利益率84.6%", "Micron: March–May quarter revenue up 73.7% from the prior quarter; gross margin 84.6%"),
    announced: copy("マイクロンが2026年度第3四半期（3〜5月）の決算を発表しました。売上高は414.56億ドルで、前の四半期の238.60億ドルから増えました。", "Micron reported results for its fiscal third quarter of 2026 (March–May). Revenue was $41.456B, up from $23.860B in the prior quarter."),
    numbers: [],
    why: copy("売上高は前の四半期から73.7%増えました。GAAPの粗利益率は84.6%で、前の四半期の74.4%から上がりました。", "Revenue rose 73.7% from the prior quarter. GAAP gross margin was 84.6%, up from 74.4% in the prior quarter."),
  },
  "mu-q4-2026": {
    headline: copy("マイクロン、6〜8月期の売上高は542.29億ドル。前の四半期は414.56億ドル", "Micron June–August quarter revenue $54.229B, versus $41.456B in the prior quarter"),
    announced: copy("マイクロンが2026年度第4四半期（6〜8月）の決算を発表しました。売上高は542.29億ドルで、前の四半期は414.56億ドルでした。", "Micron reported results for its fiscal fourth quarter of 2026 (June–August). Revenue was $54.229B, versus $41.456B in the prior quarter."),
    numbers: [
      { label: copy("売上高", "Revenue"), value: copy("542.29億ドル", "$54.229B") },
      { label: copy("調整後EPS", "Adjusted EPS"), value: copy("33.42ドル", "$33.42") },
      { label: copy("次の四半期の売上見通し", "Next-quarter revenue outlook"), value: copy("615億ドル±15億ドル", "$61.5B ± $1.5B") },
      { label: copy("調整後粗利益率", "Adjusted gross margin"), value: copy("87.0%", "87.0%") },
    ],
    why: copy("会社は次の四半期の売上を615億ドル±15億ドル、調整後EPSを38.15ドル±1ドルと見込んでいます。調整後粗利益率の見通しは86.25%で、今回の87.0%をやや下回ります。", "The company expects next-quarter revenue of $61.5B ± $1.5B and adjusted EPS of $38.15 ± $1.00. Its adjusted gross margin outlook of 86.25% is slightly below this quarter's 87.0%."),
  },
};

function joined(parts: Copy[]): Copy {
  const ja = [...new Set(parts.map(part => part.ja.trim()).filter(Boolean))];
  const en = [...new Set(parts.map(part => part.en.trim()).filter(Boolean))];
  return { ja: ja.join(""), en: en.join(" ") };
}

/** "売上高：$1.2B" → label and value (the numbers of an issuer results table). */
function splitFact(text: Copy): { label: Copy; value: Copy } | null {
  const ja = /^(.{1,40})：(.{1,40})$/.exec(text.ja), en = /^(.{1,60}): (.{1,40})$/.exec(text.en);
  return ja && en ? { label: copy(ja[1], en[1]), value: copy(ja[2], en[2]) } : null;
}

const metricNumbers = (event: ResearchEvent) => event.metrics.slice(0, 4).map(metric => ({ label: metricNames[metric.name] ?? copy(metric.name, metric.name), value: copy(valueLabel(metric), valueLabel(metric)) }));

export function researchNoteArticle(event: ResearchEvent): ResearchNote {
  // Dec 6 (owner): the article written from the announcement's full text, when the monitor has one; only those are offered.
  if (event.noteArticle) return event.noteArticle;
  const curated = curatedNotes[event.id];
  if (curated) return { ...curated, numbers: curated.numbers.length ? curated.numbers : metricNumbers(event) };
  if (event.id.startsWith("ir-result-")) {
    const purpose = event.interpretation.ja.trim() && !event.interpretation.ja.startsWith(PURPOSE_FALLBACK) ? event.interpretation : null;
    const facts = event.facts.map(fact => fact.text);
    return {
      announced: joined([event.summary, ...facts.slice(0, 1)]),
      numbers: (event.keyNumbers ?? []).slice(0, 4),
      why: purpose ?? joined(facts.slice(1, 3)),
    };
  }
  // Issuer results tables (ir-flash-/ir-monthly-) and reported results: the figures as published.
  const numbers = event.facts.map(fact => splitFact(fact.text)).filter((item): item is NonNullable<typeof item> => Boolean(item)).slice(0, 6);
  return { announced: joined([event.change, event.summary]), numbers: numbers.length ? numbers : metricNumbers(event), why: event.interpretation };
}

/** The headline shown in the list and the article: the hand-checked note's own when it has one. */
export function researchNoteHeadline(event: ResearchEvent): Copy {
  return event.note?.headline ?? curatedNotes[event.id]?.headline ?? event.title;
}
