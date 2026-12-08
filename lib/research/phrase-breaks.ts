/** Where a short Japanese line may break (owner pack audit-fixes-1208 §C1): never inside a word (「株／価急落」), and never so that the
 * last line holds only the final one to three characters (「か？」「る」「戻る」). Owner rule: no ellipsis, no white-space:nowrap,
 * no shrinking, and no balance/pretty/auto-phrase wrapping (pack pc-home-wrap-1204), so the text itself carries the break points.
 *
 * A chunk ends where hiragana is followed by anything else (「スマホと｜パソコンの｜両方で｜利用できますか？」): a particle or an
 * inflection closes a phrase, a kanji, katakana or Latin run opens the next one. Punctuation stays with the chunk before it. The last
 * chunk is joined to the one before it until it is at least MIN_LAST characters long, so the final line is never a stub.
 * Text without Japanese (English) is one chunk: it already breaks between words. Deterministic (no Intl.Segmenter), so the server
 * and the browser render the same markup. */
export const MIN_LAST = 4;
const HIRA = /[ぁ-ゟ]/;
const JA = /[ぁ-ヿ㐀-鿿]/;
const OPENS = /[゠-ヿ㐀-鿿A-Za-z0-9]/;
export function phraseChunks(text: string): string[] {
  if (!JA.test(text)) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const ch of text) {
    const last = current.at(-1);
    if (last !== undefined && HIRA.test(last) && !HIRA.test(ch) && OPENS.test(ch)) {
      chunks.push(current); current = ch;
    } else current += ch;
  }
  if (current) chunks.push(current);
  while (chunks.length > 1 && [...chunks.at(-1)!].length < MIN_LAST) { const tail = chunks.pop()!; chunks[chunks.length - 1] += tail; }
  return chunks;
}
