import type { CSSProperties, ReactNode } from "react";

const together: CSSProperties = { whiteSpace: "nowrap" };
const CLOSERS = /[。、．，！？」』）)]/u;

/**
 * The end of a paragraph never sits alone on its last line (wrap-fix-1208: 「…短くしな／い。」 in the rulebook at 375px). The last
 * phrase of at least five characters (at most ten; otherwise the last five), with the punctuation after it, or the last two English
 * words stay together, so when the text wraps the break comes a little earlier. The kept part is always the end of the last line,
 * so a line only gives a few characters to the next one and the text keeps its number of lines.
 */
export function keepTail(text: string, en: boolean): ReactNode {
  if (en) {
    const m = /^([\s\S]*\S)\s+(\S+\s+\S+)$/.exec(text);
    return m ? <>{m[1]} <span style={together}>{m[2]}</span></> : text;
  }
  const chars = Array.from(text);
  let end = chars.length;
  while (end > 0 && CLOSERS.test(chars[end - 1])) end--;
  // The tail starts where a phrase starts (「理由で／使い切らない。」 rather than 「使／い切らない。」) when that is ten characters at most.
  let cut = end - 5;
  const parts = phraseParts(text);
  if (parts) {
    let at = chars.length;
    for (let i = parts.length - 1; i >= 0 && at > end - 5; i--) at -= Array.from(parts[i]).length;
    if (end - at <= 10) cut = at;
  }
  if (cut < 8 || chars.slice(cut).some(c => /\s/.test(c))) return text;
  return <>{chars.slice(0, cut).join("")}<span style={together}>{chars.slice(cut).join("")}</span></>;
}

/** Intl.Segmenter's words joined into phrases: a word that starts with hiragana or a closing mark joins the one before it. */
function phraseParts(text: string): string[] | null {
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return null;
  const parts: string[] = [];
  for (const { segment } of new Intl.Segmenter("ja", { granularity: "word" }).segment(text)) {
    if (parts.length && /^[ぁ-ゟー、。」』）)！？]/u.test(segment)) parts[parts.length - 1] += segment;
    else parts.push(segment);
  }
  return parts;
}

/**
 * A short Japanese heading or note wraps only between phrases, and its last line is never 1–3 characters (「暮らしを／相場に預けない」,
 * not 「暮らしを相場に預けな／い」 at 1366px). The words from Intl.Segmenter are joined into phrases (a word that starts with hiragana
 * or a closing mark joins the one before it), the last phrases are joined until they make five characters, and each phrase is kept
 * whole. Plain wrapping then fills each line (no text-wrap: balance, owner pack pc-home-wrap-1204). English keeps its last two words
 * together (keepTail). For short text only: a phrase longer than its line would stick out.
 */
export function phrases(text: string, en: boolean): ReactNode {
  if (en) return keepTail(text, true);
  const parts = phraseParts(text);
  if (!parts || parts.length < 2) return text;
  const size = (part: string) => Array.from(part.replace(/[。、．，！？」』）)]/gu, "")).length;
  while (parts.length > 1 && size(parts[parts.length - 1]) < 5 && size(parts[parts.length - 2] + parts[parts.length - 1]) <= 10) parts.splice(-2, 2, parts[parts.length - 2] + parts[parts.length - 1]);
  return parts.length > 1 ? parts.map((part, i) => <span key={i} style={together}>{part}</span>) : text;
}
