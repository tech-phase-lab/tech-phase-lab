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

/** A figure with its sign, unit and range end (「1,084億ドル」「1,290〜1,350」「+0.38%」「4.00–4.25%」「PER 14.6」) never splits across lines. */
const FIGURE = /(?:(?:PER|PSR|PBR|EPS|ROE) ?)?[+\-−±]?[$¥]?\d[\d,.]*(?: ?[〜~–-] ?[+\-−]?[$¥]?\d[\d,.]*)?(?:兆|億|万)?(?:ドル|円|%|％|倍|bp|[BMK](?![A-Za-z]))?/gu;
export function keepFigures(text: string): ReactNode {
  const out = figureNodes(text, "f");
  return out.length === 1 && typeof out[0] === "string" ? text : <>{out}</>;
}
function figureNodes(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(FIGURE)) {
    if (m[0].length < 3 || m.index === undefined) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(<span key={`${key}${m.index}`} style={together}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  if (at < text.length || !out.length) out.push(text.slice(at));
  return out;
}

/** A paragraph from data (audit-fixes-1214): figures stay whole (keepFigures) and the end of the text stays together. Japanese breaks only
 * between phrases (keep-all with a <wbr> where a hiragana run meets anything else, the rule of lib/research/phrase-breaks.ts, so the
 * server and the browser cut the same chunks), never 「過／去最高」 or 「デ／ータセンター」; a chunk wider than its line still breaks
 * anywhere rather than stick out. English keeps its figures and its last two words together (keepTail). */
export function keepProse(text: string, en: boolean): ReactNode {
  if (en || !/[ぁ-ヿ㐀-鿿]/.test(text)) {
    const cut = en && !/\n/.test(text.slice(-40)) ? tailCut(text, true) : null;
    return cut === null ? keepFigures(text) : <>{keepFigures(text.slice(0, cut).trimEnd())} <span style={together}>{text.slice(cut)}</span></>;
  }
  const chunks: string[] = [];
  let current = "";
  for (const ch of text) {
    // A one-kana run closes a phrase only when it is a particle (「売上は｜」); otherwise it is the end of a word (「思い出す」「増え方」).
    const kana = /[ぁ-ゟ]+$/.exec(current)?.[0] ?? "";
    const closes = kana.length > 1 ? !/[ぁぃぅぇぉっゃゅょゎ]$/.test(kana) : /^[をはがにでとのへもやか]$/.test(kana) && current.length > 1;
    if (closes && /[゠-ヿ㐀-鿿A-Za-z0-9+\-−$¥(（]/.test(ch)) { chunks.push(current); current = ch; }
    else current += ch;
  }
  if (current) chunks.push(current);
  while (chunks.length > 1 && Array.from(chunks.at(-1)!.replace(/[。、．，！？」』）)]/gu, "")).length < 5) { const tail = chunks.pop()!; chunks[chunks.length - 1] += tail; }
  const keepLast = Array.from(chunks.at(-1)!).length <= 12 && !chunks.at(-1)!.includes("\n");
  return <span style={phrased}>{chunks.flatMap((chunk, i) => [i ? <wbr key={`w${i}`} /> : null, ...(i === chunks.length - 1 && keepLast ? [<span key={i} style={together}>{chunk}</span>] : figureNodes(chunk, `${i}-`))])}</span>;
}
const phrased: CSSProperties = { wordBreak: "keep-all", overflowWrap: "anywhere" };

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

/** A server-drawn page's own words, broken by phrase (audit-fixes-1214, RESOLUTE LP): every plain-text <p>, <li> and <summary> inside
 * `node` gets keepProse (Japanese phrases, figures and the end kept together; English last two words). The text in the page's source
 * stays as written; elements drawn by components (buttons, samples) are left to their own code. Lines broken by hand (<br />) are
 * left as they are. */
export function phraseTree(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(phraseTree);
  if (!isValidElement<{ children?: ReactNode; className?: string }>(node)) return node;
  const { children } = node.props;
  if (children === undefined) return node;
  if (typeof node.type === "string" && TEXT_TAGS.has(node.type)) {
    if (typeof children === "string") return Array.from(children).length >= 12 ? cloneElement(node, undefined, prose(children)) : node;
    // Words beside a mark (「…を下方修正」 and its ★): the words alone; a line broken by hand stays as written.
    if (Array.isArray(children) && !children.some(child => isValidElement(child) && child.type === "br"))
      return cloneElement(node, undefined, ...children.map(child => typeof child === "string" && Array.from(child).length >= 12 ? prose(child) : phraseTree(child)));
  }
  if (typeof node.type !== "string" && node.type !== Fragment) return node;
  return cloneElement(node, undefined, ...(Array.isArray(children) ? children.map(phraseTree) : [phraseTree(children)]));
}
const TEXT_TAGS = new Set(["p", "li", "summary"]);
