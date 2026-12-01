/** Is this Japanese copy really Japanese? (owner, Dec 2: 「なんで英語なん？」). The Dec 2 candidate mail carried an English summary in
 * the Japanese field ("Brent crude rose 4.7% to about 95ドル a barrel on Tuesday. …"): the summary checks looked at numbers, amounts
 * and wording only, and the amount conversion turned "$95" into 「95ドル」, so English text passed half-converted.
 * Pure and browser-safe: the worker, the owner page and the mail use the same rule. */
const HIRAGANA = /[぀-ゟ]/;
const JA_CHAR = /[぀-ヿ㐀-鿿ｦ-ﾟ]/gu;
const LATIN_CHAR = /[A-Za-z]/g;
/** An English run of this many words in a row is an English sentence, not a company or product name inside Japanese text
 * ("Taiwan Semiconductor Manufacturing Company" is four words). */
export const ENGLISH_RUN_WORDS = 5;
const ENGLISH_RUN = new RegExp(String.raw`[A-Za-z][A-Za-z'’.&-]*(?:[ \t,]+[A-Za-z][A-Za-z'’.&-]*){${ENGLISH_RUN_WORDS - 1},}`);
const count = (t: string, re: RegExp) => (t.match(re) ?? []).length;
/** A Japanese sentence (a summary): it has hiragana, its Latin letters are at most four times its Japanese characters (names such as
 * 「Example Wireが報じました。」 stay Japanese), and it carries no
 * English run of ENGLISH_RUN_WORDS words or more. */
export function isJapaneseText(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.normalize('NFKC').trim();
  if (!t || !HIRAGANA.test(t)) return false;
  if (count(t, LATIN_CHAR) > 4 * count(t, JA_CHAR)) return false;
  return !ENGLISH_RUN.test(t);
}
/** A Japanese headline (Dec 2 backtest: 「Nasdaq Set for Fresh Decline…」 was picked as a title): no English run of
 * ENGLISH_RUN_WORDS words or more, and a headline of three or more English words has Japanese in it. A short Latin name alone
 * (「GB300」) is accepted. */
export function isJapaneseHeadline(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.normalize('NFKC').trim();
  if (!t || ENGLISH_RUN.test(t)) return false;
  const words = t.match(/[A-Za-z][A-Za-z'’.&-]*/g) ?? [];
  return words.length < 3 || count(t, JA_CHAR) > 0;
}
/** True when a Japanese copy's summary (content) is Japanese (the summary step's check: the headline of a story is checked where
 * it is picked, isJapanesePick). The caller strips the fixed closing question. */
export function isJapaneseCopy(copy: { title?: unknown; content?: unknown } | null | undefined): boolean {
  return !!copy && isJapaneseText(copy.content);
}
/** Every pick path (planned, published, owner page): the headline and the summary are Japanese. */
export function isJapanesePick(copy: { title?: unknown; content?: unknown } | null | undefined): boolean {
  return !!copy && isJapaneseHeadline(copy.title) && isJapaneseText(copy.content);
}
