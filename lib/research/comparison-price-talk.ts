/** The Stock Comparison's 長所 / 短所 never talk about the share price (owner, Nov 29): no price move, no valuation of the stock (cheap or
 *  expensive against its own average, P/E, P/S, P/B, market value), no target and no buy or sell advice. The valuation and price-momentum
 *  scores stay in the scorecard and the radar; they are never turned into a strength or weakness. This is the last filter every listed
 *  bullet passes (listedTraits), whatever prepared it: a saved analysis from before this rule, the provider path or a future rule. */
type Copy = { ja: string; en: string };
type Trait = { id: string; kind: "strength" | "weakness"; short: Copy; detail: Copy };

/** Factor ids that are about the share price: never a strength or weakness. */
export const PRICE_TRAIT_IDS: readonly string[] = ["valuation", "momentum", "weak-valuation", "weak-momentum"];

// 「自社株買い」 (a buyback) and 「売上」 are business words, not advice; 「買い」 and 「売り」 count only as trading words.
const JA = /株価|株式の価格|終値|騰落|値上がり|値下がり|上昇余地|下落余地|目標株価|目標価格|(?<!自社株)買い(?:時|場|推奨|増し|候補)|売り(?:時|場|推奨|候補)|割安|割高|PER|PSR|PBR|時価総額|バリュエーション|モメンタム|5年平均より|上場後の平均より|期間の平均より|平均と同じ水準/;
const EN = /\b(?:share|stock)[- ]prices?\b|\bprice (?:return|move|momentum|target)|\bprice[- ]to[- ]|\bP\/[ESB]\b|\bcheap(?:er|ly)?\b|\bexpensive\b|\bunder-?valued\b|\bover-?valued\b|\bvaluation\b|\bmomentum\b|\bprice target|\btarget price|\bupside\b|\bdownside\b|\b(?:buy|sell)(?:ing)? (?:signal|rating|recommendation|the stock|shares)\b|\bmarket (?:cap|value)\b|\b\d+% (?:below|above) its\b|\bin line with its (?:5-year )?average\b/i;

/** True when the text talks about the share price, its moves or the stock's valuation. */
export function mentionsSharePrice(text: string): boolean {
  return JA.test(text) || EN.test(text);
}

/** The text without its sentences that mention the share price (a disclaimer such as 「株価の安定を保証する指標ではありません」 included). */
function withoutPriceSentences(text: string, ja: boolean): string {
  const sentences = ja ? text.split(/(?<=。)/) : text.split(/(?<=\.)\s+/);
  return sentences.filter(s => !mentionsSharePrice(s)).join(ja ? "" : " ").trim();
}

/** The bullets a card or the detail panel may list: a price bullet (by id or by its headline) is dropped; an explanation sentence that
 *  mentions the price is removed from an otherwise sound bullet. */
export function withoutPriceTalk<T extends Trait>(items: readonly T[]): T[] {
  return items.filter(i => !PRICE_TRAIT_IDS.includes(i.id) && !mentionsSharePrice(i.short.ja) && !mentionsSharePrice(i.short.en)).map(i => {
    if (!mentionsSharePrice(i.detail.ja) && !mentionsSharePrice(i.detail.en)) return i;
    const ja = withoutPriceSentences(i.detail.ja, true), en = withoutPriceSentences(i.detail.en, false);
    return { ...i, detail: { ja: ja || i.short.ja, en: en || i.short.en } };
  });
}
