import type { RiskMarket } from './risk.ts';
import { namedCompanies } from './risk-companies.ts';
/** Shock Gauge: the move figure a story's copy states, checked against the measured reading on its card (owner, Dec 19: the 12/19
 * Micron story was titled 「マイクロン決算に失望売り、一時8%近く下落」 from a mid-day article, while the card's table read MU 終値 −6.2%,
 * 一番下げた時 −11.1%; 「会員さんも分かる」). Pure and browser-safe.
 *
 * What is compared: only a figure about the story's own subject, which is the company's own stock for single-company news (the MU row
 * of the table). A figure about something else — an index (ナスダック 1.9%高 is the Nasdaq Composite, not TP大型株100), another
 * company, revenue or margins, after-hours or premarket trading, a move over several days — is listed as information only. Market-wide
 * and chip-sector stories are never flagged: their headline figures are the Nasdaq or the S&P, not our TP indices.
 *
 * When a figure is flagged (FIGURE_TOLERANCE points, absolute values):
 * - an intraday claim (「一時」, "as much as") whose size is not the measured intraday extreme (一番下げた時 / 一番上げた時),
 * - a close claim (「終値」「で終えた」, "closed") whose size is not the measured close,
 * - a claim that says neither, whose size is neither of the two,
 * - a claim whose direction is the opposite of the measured move (both the close and the extreme for an intraday or unmarked claim).
 * 「10%超」 / "more than 10%" is a lower bound: only a smaller measured move contradicts it. */
export const FIGURE_TOLERANCE = 1.5;
export type FigureField = 'ja.title' | 'ja.content' | 'en.title';
export type FigureClaim = {
  field: FigureField; text: string; percent: number; direction: 'up' | 'down';
  /** intraday: 一時 / as much as; close: 終値 / closed; either: the copy does not say. */
  kind: 'intraday' | 'close' | 'either';
  /** atLeast: 「超」「以上」 / "more than"; the measured move may be larger. */
  bound: 'about' | 'atLeast';
  /** story: the story's own subject (the company's stock); other: another measure (information only). */
  about: 'story' | 'other';
};
export type FigureMismatch = FigureClaim & { reason: 'intraday' | 'close' | 'move' | 'direction' };
/** row: the table row compared (the ticker, or the deciding index for information); close / extreme: its measured moves in %. */
export type FigureCheck = { row: string | null; close: number | null; extreme: number | null; mismatches: FigureMismatch[]; info: FigureClaim[] };

const NUM = '(\\d+(?:\\.\\d+)?)\\s*(?:%|パーセント|percent\\b)';
// Regex literals, not strings: these words are never shown on a page (scripts/resolute/font-charset.mjs reads strings only).
const JA_DOWN = /安(?![いくけ値全心定])|下落|下げ(?!幅を縮)|急落|値下がり|反落|続落|暴落|下押し|落ち込み|下振れ/.source;
const JA_UP = /高(?![いくけ値水級額騰])|上昇|上げ(?!幅を縮)|急騰|値上がり|反発|続伸|高騰|上伸|暴騰/.source;
const JA_QUALIFIER = /近く|超|強|弱|程度|ほど|余り|あまり|前後|以上|未満/.source;
const JA_CLAIM = new RegExp(`${NUM}\\s*(${JA_QUALIFIER})?\\s*(?:の|も|と|に)?\\s*(?:(${JA_DOWN})|(${JA_UP}))`, 'g');
const EN_DOWN = 'falls?|fell|falling|drops?|dropped|dropping|slides?|slid|sliding|sinks?|sank|sinking|tumbl(?:e|es|ed|ing)|plung(?:e|es|ed|ing)|slump(?:s|ed|ing)?|declin(?:e|es|ed|ing)|loses?|lost|losing|tank(?:s|ed|ing)?|down|lower|shed(?:s|ding)?|retreat(?:s|ed|ing)?|skid(?:s|ded|ding)?|dive[sd]?|dove|diving|sell-?off';
const EN_UP = 'rises?|rose|rising|jump(?:s|ed|ing)?|soar(?:s|ed|ing)?|surg(?:e|es|ed|ing)|gain(?:s|ed|ing)?|climb(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|rebound(?:s|ed|ing)?|up|higher|add(?:s|ed|ing)?|spik(?:e|es|ed|ing)|leap(?:s|t|ed|ing)?|pop(?:s|ped|ping)?|advanc(?:e|es|ed|ing)';
const EN_FILL = '(?:\\s+(?:as much as|nearly|almost|about|around|roughly|approximately|more than|over|at least|some|by|just|another|close to|up to|an?|a further|further))*';
// "slides nearly 8%", "up 1.9%", "down as much as 11%"; then "an 8% drop".
const EN_VERB_FIRST = new RegExp(`\\b(?:(${EN_DOWN})|(${EN_UP}))\\b(${EN_FILL})\\s+${NUM}`, 'gi');
const EN_NUM_FIRST = new RegExp(`${NUM}\\s+(?:(drop|fall|decline|plunge|slump|loss|slide|tumble|selloff|sell-off|dive|retreat|lower)|(gain|rise|jump|rally|surge|rebound|climb|pop|advance|spike|higher))\\b`, 'gi');

// Words that make the figure about something other than the story's stock (an index, a sector, revenue, rates, a commodity, a period).
const JA_OTHER = /ナスダック|S&P|ダウ|SOX|フィラデルフィア|指数|日経|TOPIX|大型株|半導体株|ハイテク株|銘柄|業界|セクター|市場全体|相場全体|米国株|米株|原油|金価格|利回り|金利|ビットコイン|暗号資産|ドル|円相場|売上|売り上げ|収益|利益|営業益|純益|EPS|粗利|率/;
// Words that make the figure a move over another time (after hours, several days): looked for on both sides of the figure.
const JA_PERIOD = /前年|前期|前四半期|時間外|夜間|プレマーケット|取引開始前|寄り付き前|年初来|今年|昨年|週間|今週|先週|月間|今月|先月|カ月|か月|ヶ月|日間|営業日|連続|以来|高値から|安値から/;
const EN_OTHER = /\b(?:nasdaq|s&p|dow|sox|philadelphia|index|indexes|indices|benchmark|sector|chip stocks|semiconductor stocks|tech stocks|market|wall street|futures|treasur\w*|yields?|rates?|oil|crude|bitcoin|crypto\w*|dollar|gold|revenue|sales|earnings per share|eps|profit|income|margins?)\b/i;
const EN_PERIOD = /\b(?:year[- ]over[- ]year|from a year|quarter-over-quarter|after[- ]hours|extended trading|pre-?market|overnight|this (?:week|month|year)|last (?:week|month|year)|year[- ]to[- ]date|ytd|since|in (?:\w+ )?(?:days|sessions|weeks|months)|straight|consecutive|streak)\b/i;
const JA_INTRADAY = /一時|取引中|場中|日中|ザラ場|一番|最大で|最大|一時は/;
const JA_CLOSE = /終値|引け|終え|終わ|取引終了|大引け/;
const JA_CLOSE_AFTER = /^\s*(?:で|と|に)?\s*(?:なり|なって)?\s*(?:取引を?)?\s*(?:終え|終わ|引け|終了|大引け)/;
const EN_INTRADAY = /\b(?:as much as|at one point|intraday|briefly|earlier|in early trading|midday|mid-day|session (?:low|high)|up to)\b/i;
const EN_CLOSE = /\b(?:closed|closes|closing|close|ended|ends|finished|finishes|settled|settles|at the close)\b/i;
const JA_CLAUSE = /[、。，,；;：:！？!?\n「」『』（）()]|\s+[—–-]\s+/;
const EN_CLAUSE = /[,;:!?\n()]|\s+[—–-]\s+|\.(?:\s|$)|\b(?:while|as|after|but|and|amid|though|although|with)\b/i;

/** The clause around [from, to) of `text`: the text since the last clause break before it, and up to the next one after it. */
function clause(text: string, from: number, to: number, breaks: RegExp) {
  let start = 0;
  const g = new RegExp(breaks.source, breaks.flags.includes('g') ? breaks.flags : breaks.flags + 'g');
  for (const m of text.matchAll(g)) { if (m.index + m[0].length <= from) start = m.index + m[0].length; else break; }
  const rest = text.slice(to), next = rest.search(breaks);
  return { before: text.slice(start, from), after: next < 0 ? rest : rest.slice(0, next) };
}
type Raw = { at: number; end: number; text: string; percent: number; direction: 'up' | 'down'; qualifier: string };
function jaClaims(text: string): Raw[] {
  return [...text.matchAll(JA_CLAIM)].map(m => ({ at: m.index, end: m.index + m[0].length, text: m[0], percent: Number(m[1]), direction: m[3] ? 'down' as const : 'up' as const, qualifier: m[2] ?? '' }));
}
function enClaims(text: string): Raw[] {
  const out: Raw[] = [];
  for (const m of text.matchAll(EN_VERB_FIRST)) out.push({ at: m.index, end: m.index + m[0].length, text: m[0], percent: Number(m[4]), direction: m[1] ? 'down' : 'up', qualifier: m[3] ?? '' });
  for (const m of text.matchAll(EN_NUM_FIRST)) if (!out.some(o => m.index >= o.at && m.index < o.end)) out.push({ at: m.index, end: m.index + m[0].length, text: m[0], percent: Number(m[1]), direction: m[2] ? 'down' : 'up', qualifier: '' });
  return out.sort((a, b) => a.at - b.at);
}
/** The move figures a text states, each with what it is about (the story's subject or another measure) and its kind. */
export function figureClaims(text: string, field: FigureField, ticker: string | null): FigureClaim[] {
  const t = typeof text === 'string' ? text.normalize('NFKC').replace(/[−–]/g, '-') : '';
  const ja = field !== 'en.title', raw = (ja ? jaClaims(t) : enClaims(t)).filter(r => Number.isFinite(r.percent) && r.percent > 0 && r.percent < 100);
  return raw.map((r, i) => {
    const { before: b0, after: a0 } = clause(t, r.at, r.end, ja ? JA_CLAUSE : EN_CLAUSE);
    // Another claim in the same clause ends this one's context (「一時11%下げた後6.2%安で引けた」).
    const prev = raw[i - 1], next = raw[i + 1];
    const before = prev && prev.end > r.at - b0.length ? t.slice(prev.end, r.at) : b0;
    const after = next && next.at < r.end + a0.length ? t.slice(r.end, next.at) : a0;
    const own = ja ? r.text : r.text.replace(new RegExp(`\\b(?:${EN_DOWN}|${EN_UP})\\b`, 'gi'), ' ');
    const near = ja ? after.slice(0, 12) : after;
    const named = namedCompanies(`${before} ${near}`);
    const other = (ja ? JA_OTHER : EN_OTHER).test(`${before} ${own}`) || (ja ? JA_PERIOD : EN_PERIOD).test(`${before} ${own} ${near}`) || named.some(n => n !== ticker)
      // 「サンディスクも10%安」: 「も」 right before the figure is another subject moving as well.
      || (ja && /も\s*(?:一時|終値で)?\s*$/.test(before));
    const intraday = ja ? JA_INTRADAY.test(before) : EN_INTRADAY.test(`${before} ${r.text}`);
    const close = ja ? JA_CLOSE.test(before) || JA_CLOSE_AFTER.test(after) : EN_CLOSE.test(before) || /^\s*(?:at the close|on the day|to close|to end)\b/i.test(after);
    const atLeast = ja ? /超|以上/.test(r.qualifier) : /\b(?:more than|over|at least)\b/i.test(r.qualifier);
    return { field, text: r.text.trim(), percent: r.percent, direction: r.direction, kind: intraday ? 'intraday' : close ? 'close' : 'either',
      bound: atLeast ? 'atLeast' : 'about', about: other ? 'other' : 'story' } satisfies FigureClaim;
  });
}
const sizeOff = (c: FigureClaim, measured: number) => c.bound === 'atLeast' ? Math.abs(measured) < c.percent - FIGURE_TOLERANCE : Math.abs(Math.abs(measured) - c.percent) > FIGURE_TOLERANCE;
const sideOf = (x: number) => x > 0 ? 'up' : x < 0 ? 'down' : null;
/** Why a claim about the story's stock contradicts the measured close and intraday extreme; null when it does not. */
export function claimMismatch(c: FigureClaim, close: number, extreme: number): FigureMismatch['reason'] | null {
  const sc = sideOf(close), se = sideOf(extreme);
  if (c.kind === 'close') return sc && sc !== c.direction ? 'direction' : sizeOff(c, close) ? 'close' : null;
  if (sc && se && sc !== c.direction && se !== c.direction) return 'direction';
  if (c.kind === 'intraday') {
    // The extreme is the deeper side; an intraday claim on the other side (close and extreme apart) cannot be checked for size.
    if (se && se !== c.direction) return null;
    return sizeOff(c, extreme) ? 'intraday' : null;
  }
  const same = [close, extreme].filter(x => sideOf(x) === c.direction || x === 0);
  return same.length && same.every(x => sizeOff(c, x)) ? 'move' : null;
}
/** The story's copy (ja title and summary, en title) checked against its measured reading. Never throws. */
export function storyFigureCheck(a: { ja?: { title?: string; content?: string } | null; en?: { title?: string } | null; market?: RiskMarket | null }): FigureCheck {
  const m = a?.market, r = m?.reading ?? null, company = m?.index === 'company' ? m.company ?? null : null;
  const ticker = company?.ticker ?? null;
  const claims = ([['ja.title', a?.ja?.title], ['ja.content', a?.ja?.content], ['en.title', a?.en?.title]] as const)
    .flatMap(([field, text]) => typeof text === 'string' ? figureClaims(text, field, ticker) : []);
  const stock = company && r?.company ? r.company : null;
  if (!stock) {
    // Market-wide and chip-sector stories (or an unmeasured stock): the figures are reported, never flagged.
    const idx = m && r && m.index !== 'company' ? r[m.index] : null;
    return { row: idx ? m!.index : ticker, close: idx?.changePercent ?? null, extreme: idx ? idx.intraday?.changePercent ?? idx.changePercent : null, mismatches: [], info: claims };
  }
  const close = stock.changePercent, extreme = typeof stock.intraday === 'number' ? stock.intraday : stock.changePercent;
  const mismatches: FigureMismatch[] = [], info: FigureClaim[] = [];
  for (const c of claims) {
    if (c.about !== 'story') { info.push(c); continue; }
    const reason = claimMismatch(c, close, extreme);
    if (reason) mismatches.push({ ...c, reason });
  }
  return { row: ticker, close, extreme, mismatches, info };
}
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;
const KIND_JA = { intraday: '一時の動き', close: '終値', either: '動き' } as const;
/** One plain Japanese line for the owner mail: what the copy says and what the table measured. */
export function figureMismatchLineJa(check: FigureCheck): string | null {
  if (!check.mismatches.length || check.close === null || check.extreme === null) return null;
  const said = check.mismatches.filter((x, i, l) => l.findIndex(y => y.text === x.text) === i).map(x => `「${x.text}」（${KIND_JA[x.kind]}${x.reason === 'direction' ? '・上げ下げが反対' : ''}）`).join('、');
  const ext = check.extreme > 0 ? '一番上げた時' : '一番下げた時';
  return `⚠ 見出し・要約の数字が表と合いません: ${said}。表の数字は ${check.row} 終値 ${signed(check.close)}、${ext} ${signed(check.extreme)}。事前修正（replace）で直してください。`;
}
