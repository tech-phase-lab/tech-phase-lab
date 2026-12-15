import { cloneElement, Fragment, isValidElement, type CSSProperties, type ReactNode } from "react";

const together: CSSProperties = { whiteSpace: "nowrap" };
const CLOSERS = /[。、．，！？」』）)]/u;

/**
 * The end of a paragraph never sits alone on its last line (wrap-fix-1208: 「…短くしな／い。」 in the rulebook at 375px). The last
 * phrase of at least five characters (at most ten; otherwise the last five), with the punctuation after it, or the last two English
 * words stay together, so when the text wraps the break comes a little earlier. The kept part is always the end of the last line,
 * so a line only gives a few characters to the next one and the text keeps its number of lines.
 */
export function keepTail(text: string, en: boolean): ReactNode {
  const cut = tailCut(text, en);
  if (cut === null) return text;
  return en ? <>{text.slice(0, cut).trimEnd()} <span style={together}>{text.slice(cut)}</span></>
    : <>{Array.from(text).slice(0, cut).join("")}<span style={together}>{Array.from(text).slice(cut).join("")}</span></>;
}

/** Where keepTail's kept end starts (a string index in English, a character index in Japanese), or null when nothing is kept. */
function tailCut(text: string, en: boolean): number | null {
  if (en) {
    const m = /^([\s\S]*\S)\s+(\S+\s+\S+)$/.exec(text);
    return m ? text.length - m[2].length : null;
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
  if (cut < 8 || chars.slice(cut).some(c => /\s/.test(c))) return null;
  return cut;
}

/** A paragraph's end (audit-fixes-1214, made light on Dec 15 like the weekly PRO's, #1448): the text wraps where the line is full, and only
 * its last four characters and the punctuation after them stay together, so no line ends with one to three characters alone and no
 * earlier line is cut short. The kept end never starts just after 「（」 or on a closing mark. English keeps its last two words together. */
export function keepProse(text: string, en: boolean): ReactNode {
  if (en || !/[ぁ-ヿ㐀-鿿]/.test(text)) return en && !/\n/.test(text.slice(-40)) ? keepTail(text, true) : text;
  const chars = Array.from(text);
  let end = chars.length;
  while (end > 0 && CLOSERS.test(chars[end - 1])) end--;
  let cut = end - 4;
  while (cut > 0 && (/[（(「『]/u.test(chars[cut - 1]) || CLOSERS.test(chars[cut]))) cut--;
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

/** keepProse in the text's own language: Japanese when it has kana or kanji. */
export const prose = (text: string): ReactNode => keepProse(text, !/[ぁ-ヿ㐀-鿿]/.test(text));

/** The same light end on every plain-text <p>, <li> and <summary> of a server-drawn page (the RESOLUTE LP): it changes a line only where
 * the last one to three characters would otherwise stand alone. Lines broken by hand (<br />) and parts drawn by components stay as they are. */
export function keepEnds(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(keepEnds);
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  const { children } = node.props;
  if (children === undefined) return node;
  if (typeof node.type === "string" && TEXT_TAGS.has(node.type)) return typeof children === "string" && Array.from(children).length >= 12 ? cloneElement(node, undefined, prose(children)) : node;
  if (typeof node.type !== "string" && node.type !== Fragment) return node;
  return cloneElement(node, undefined, ...(Array.isArray(children) ? children.map(keepEnds) : [keepEnds(children)]));
}
const TEXT_TAGS = new Set(["p", "li", "summary"]);
