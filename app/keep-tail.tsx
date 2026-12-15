import { type CSSProperties, type ReactNode } from "react";

const together: CSSProperties = { whiteSpace: "nowrap" };
const CLOSERS = /[。、．，！？」』）)]/u;

/* Owner, Dec 15 (launch day): 「文章はただ繋げるだけ。途中で改行とかない」. Text simply flows: the browser wraps where a line is full,
 * in Japanese and English alike. These helpers used to keep a paragraph's end, its last words or its phrases together; they now return
 * the text unchanged, so every call site renders plain text. */

/** Plain text (was: the last phrase or last two words kept together). */
export function keepTail(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text (was: the last four characters kept together). */
export function keepProse(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text (was: breaks only between phrases). */
export function phrases(text: string, _en: boolean): ReactNode {
  void _en;
  return text;
}

/** Plain text. */
export const prose = (text: string): ReactNode => text;

/** The node as it is (was: keepProse on every plain-text <p>, <li> and <summary> of the RESOLUTE LP). */
export function keepEnds(node: ReactNode): ReactNode {
  return node;
}

/** A word that never splits in keepTitle: a figure with its sign and unit (「80%」「1,084億ドル」「11月」), a Latin word (「AI」「TSMC」),
 * a katakana word (「サービス」), or a kanji word of two to six characters with its okurigana up to the next particle (「上回り」「大きく」
 * 「障害」), each with an opening mark before it and the closing marks after it. Longer kanji runs may break anywhere. */
const TITLE_WORD = /[（(「『]?(?:[+\-−±]?[$¥]?\d[\d,.]*(?:兆|億|万)*(?:ドル|円|%|％|倍|bp|[年月日時分])?|[A-Za-z][A-Za-z0-9&.'’-]*|[ァ-ヺー]+|(?<![一-龥々])[一-龥々]{1,6}(?![一-龥々])(?:(?![をはがにでとのへもやか])[ぁ-ゖ]){0,3})[。、．，！？」』）)]*/gu;

/** A Shock Gauge story title (owner, Dec 15: 「衝撃度チェッカーのタイトルの改行」): plain wrapping that fills each line (no keep-all, no
 * phrase-only breaks, no <wbr>, no balance), words never split (TITLE_WORD), and the last four characters stay together as in keepProse,
 * so the last line is never one to three characters and a line never ends with 「（」. Text without Japanese is returned as it is. */
export function keepTitle(text: string): ReactNode {
  if (!/[ぁ-ヿ㐀-鿿]/.test(text) || /\n/.test(text)) return text;
  const chars = Array.from(text);
  let end = chars.length;
  while (end > 0 && CLOSERS.test(chars[end - 1])) end--;
  let cut = end - 4;
  while (cut > 0 && (/[（(「『]/u.test(chars[cut - 1]) || CLOSERS.test(chars[cut]))) cut--;
  const words: [number, number][] = [];
  for (const m of text.matchAll(TITLE_WORD)) {
    if (m.index === undefined || !m[0]) continue;
    const from = Array.from(text.slice(0, m.index)).length, to = from + Array.from(m[0]).length;
    if (to - from < 2) continue;
    if (from < cut && to > cut) cut = from;
    words.push([from, to]);
  }
  if (cut < 8 || chars.slice(cut).some(c => /\s/.test(c))) cut = chars.length;
  const out: ReactNode[] = [];
  let i = 0;
  for (const [from, to] of words) {
    if (from >= cut) break;
    if (from > i) out.push(chars.slice(i, from).join(""));
    out.push(<span key={from} style={together}>{chars.slice(from, to).join("")}</span>);
    i = to;
  }
  if (cut > i) out.push(chars.slice(i, cut).join(""));
  if (cut < chars.length) out.push(<span key="end" style={together}>{chars.slice(Math.max(cut, i)).join("")}</span>);
  return <>{out}</>;
}
