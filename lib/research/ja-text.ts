const JOINER = "⁠";

/** Display clean-up for Japanese headlines (owner, Oct 18): no "、" right after a closing bracket, and a company
 * name with its ticker, "アルファベット（GOOGL）", is never split across lines. Safe to apply twice. */
/** One spelling per person (PRO audit, Nov 29: 「ジェンセン・ファン」 and 「ジェンセン・フアン」 both appeared). The same list is PEOPLE in
 * scripts/research/japanese_names.py, which the translators read; this rewrites headlines translated before it. Keep the two in step. */
export const PERSON_SPELLINGS: Record<string, string> = {
  "ジェンセン・ファン": "ジェンセン・フアン", "ジェンスン・フアン": "ジェンセン・フアン", "ジェンスン・ファン": "ジェンセン・フアン",
  "ジェンセン・ホアン": "ジェンセン・フアン", "ジェンセン・フワン": "ジェンセン・フアン",
  "サティヤ・ナデラ": "サティア・ナデラ", "サトヤ・ナデラ": "サティア・ナデラ",
  "サンダー・ピチャイ": "スンダー・ピチャイ", "スンダル・ピチャイ": "スンダー・ピチャイ",
  "サム・オルトマン": "サム・アルトマン", "レネ・ハース": "ルネ・ハース",
  "ジャイシュリー・ウラル": "ジェイシュリー・ウラル", "ジェイシュリー・ウラール": "ジェイシュリー・ウラル",
};
export function tidyJapanese(text: string): string {
  if (!/[぀-ヿ㐀-鿿]/.test(text)) return text;
  let plain = text.replaceAll(JOINER, "").replace(/）、/g, "）");
  for (const [variant, spelling] of Object.entries(PERSON_SPELLINGS)) plain = plain.replaceAll(variant, spelling);
  // A long name keeps only its last six characters bound to the ticker; binding a truncated tail left the front
  // two characters alone on a line ("ルメ" / "ンタム・ホールディングス（LITE）", owner, Oct 22).
  return plain.replace(/([ァ-ヶー・一-龠々]+)（([A-Za-z0-9.\-]{1,6})）/g, (_unit, name: string, ticker: string) => {
    const chars = [...name], free = chars.length > 12 ? chars.length - 6 : 0;
    return chars.slice(0, free).join("") + [...chars.slice(free).join("") + `（${ticker}）`].join(JOINER);
  });
}
