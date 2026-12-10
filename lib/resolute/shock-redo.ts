import { RISK_POLICY } from './risk-policy.ts';
import { readingParts, formatReading, type RiskMarket } from './risk.ts';
import { isJapaneseText, isJapaneseHeadline } from './ja-text.ts';
import { storyTerms, normalizeNote, RIZEL_CLICHES, rizelEcho, RIZEL_ECHO_MAX } from './shock-picks.ts';
import { sameEvent, storyScope, headlineDirection } from './risk-scope.ts';
import { priorityTopics, BIG_TECH_TICKERS } from './shock-priority.ts';
import { duringSession, newsInstant } from './risk-market.ts';
import { summaryIssues, rizelCopyIssues } from './risk-copy-check.ts';
import { namedCompanies, namedCompaniesAt, companyNameJa, otherCompanies, otherCompanyAliases } from './risk-companies.ts';
import { rubricStars, measuredCap } from './shock-rubric.ts';
import { isTeaserTitle } from './shock-macro.ts';
/** Shock Gauge redesign (owner, Dec 2: 「完璧なやつ作るぞ」; pack shock-gauge-redo-1202). Pure and browser-safe.
 *
 * What it publishes: the news that actually moved the U.S. market that day, 1–3 stories, confirmed by the day's market wrap
 * articles. ★ comes from the measured move (RISK_POLICY.stars.bands, the owner's table), given to a story only when the AI judged,
 * from the wraps, that THIS story caused the move; the AI may move it one step up or down, never to ★5 unless the table gives ★5.
 * Single-company news takes its stock's own close (★2 under 5%, ★3 from 5%, ★4 from 10%; owner, Dec 9) unless a mega-cap moved the index. Keyword types (shock-rubric.ts) never set ★: they are a
 * search hint only. Every published story carries an AI-drafted RIZEL line that says something only this story has; a bland line is
 * redrafted once, then the story is dropped. A pre-publish gate checks the Japanese summary, the numbers, the source URL and the line. */
/** RISK_POLICY's bands (the owner's table), used with the Dec 2 decision below. */
export const STAR_BANDS = RISK_POLICY.stars.bands;
/** Single-company news (owner, Dec 9): the stock's own close, ★2 under 5%, ★3 from 5%, ★4 from 10% (RISK_POLICY.stars.company). */
export const COMPANY_STARS = RISK_POLICY.stars.company;
export const REDO_POLICY = Object.freeze({
  maxStories: 3, minStories: 1,
  /** The owner's two mails (owner is up until 02:00–03:00 JST): the first draft, then the final version on the close. */
  /** Dec 10 (owner, shock-rebuild-1210 §5): the final version is built at 06:30 JST, after the U.S. close (06:00) and the night's big
   * events (FOMC 04:00), its mail (an announcement, no answer needed) goes out when it is built (about 06:45), and it is published at
   * 08:00. The 01:00 mail is a progress notice. */
  firstMailJst: '01:00', finalMailJst: '06:30', publishJst: '08:00',
  /** Single-company news (not a mega-cap that moved the index) is capped here (owner, Dec 9: ★4, and ★4 only when the stock's own
   * close moved 10% or more; ★3 otherwise, whatever the AI's adjust). */
  companyMaxStars: COMPANY_STARS.maxStars,
  /** A big-tech company's or an AI lab's news without a stock of its own, measured on the market-wide numbers: ★3 at most. */
  companyNoStockMaxStars: 3,
  /** How far the AI may move the table ★, after reading the article. */
  maxAdjust: 1,
});

// ---- ★ from the measured move (owner decision, Dec 2). ----
/** A mega-cap: its own move can move the large-cap index (by ticker). */
export const MEGACAPS: ReadonlySet<string> = new Set(['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'GOOG', 'AMZN', 'META', 'TSLA', 'AVGO', 'TSM']);
export type CauseVerdict = {
  /** The AI's judgement from the wraps and the article: this story caused (a clear part of) the measured move. */
  causal: boolean;
  /** −1, 0 or +1 against the table stars, after reading the article. */
  adjust: number;
  /** For a mega-cap's own news: the story moved the index (the index row may be used). */
  movedIndex?: boolean;
};
/** The owner's decision (Dec 2):
 *   ★5 and ★4 come only from the large-cap index's CLOSE: ★5 at |close| ≥ 5%, ★4 at ≥ 3.5% (RISK_POLICY.stars.bands.nas100).
 *   ★3: the large-cap index's close ≥ 2%, or a clear sector move on the close (TP半導体40 ≥ 3.2%: the ★3 bound of the same band).
 *       That row never gives more than ★3.
 *   Intraday extremes (the largest move against the previous close during the session) may lift a story to ★3 at most, never to
 *   ★4 or ★5 (decided here: a recovered intraday fall is a real shock, but not a crash day).
 *   ★2 / ★1 follow the same bands below ★3.
 * Owner, Dec 9 (「ほとんど★3で★2がない」「1社が10%、15%動いたら★4でいい」): single-company news takes its stock's own CLOSE move
 *   (absolute %): ★2 under 5% (the force-picked 4–5% moves included), ★3 from 5%, ★4 from 10% (COMPANY_STARS). ★5 stays the
 *   NASDAQ-100 close's alone. The AI's adjust (±1) still applies, but a company story is never above ★4, and ★4 only when its stock
 *   closed 10% or more. Its intraday extreme does not count (a stock at −12% intraday that closed −4.5% is ★2). The force-pick
 *   (companyShock: the stock's ≥4% move at the close or intraday) is unchanged. A mega-cap whose news moved the index keeps the
 *   index row.
 * With Yahoo's closes as a check: Nov 20 (−5.6%) and Nov 23 (+6.9%) are ★5, Nov 24 (−2.0%, SOX −7.9%) is ★3. */
export const MAX_FROM_SECTOR = 3, MAX_FROM_INTRADAY = 3;
const band = (move: number, bands: readonly number[]) => { let s = 1; for (const b of bands) if (Math.abs(move) >= b) s++; return Math.min(5, s); };
const intradayOf = (x: { intraday?: { changePercent: number } | number } | null | undefined) => x ? (typeof x.intraday === 'number' ? x.intraday : x.intraday?.changePercent) : undefined;
/** The ★ basis for ★4 / ★5 (backtest, Dec 2: Nov 20's TP大型株100 close was −4.6% while the NASDAQ-100 itself closed −5.6%, and the
 * owner expects ★5): the NASDAQ-100's own close when it is known (`ndxClose`, read with the moves), else TP大型株100's close. */
export type StarBasis = { ndxClose?: number | null };
const closeOf = (market: RiskMarket, basis?: StarBasis) => typeof basis?.ndxClose === 'number' && Number.isFinite(basis.ndxClose) ? basis.ndxClose : market?.reading?.nas100?.changePercent;
/** The large-cap row alone: the close on the full table, the intraday extreme up to ★3. Null when not measured. */
export function indexRowStars(market: RiskMarket, basis?: StarBasis): number | null {
  const n = market?.reading?.nas100, close = closeOf(market, basis);
  if (typeof close !== 'number' || !Number.isFinite(close)) return null;
  const intra = intradayOf(n);
  return Math.max(band(close, STAR_BANDS.nas100), typeof intra === 'number' ? Math.min(MAX_FROM_INTRADAY, band(intra, STAR_BANDS.nas100)) : 1);
}
/** Single-company news (owner, Dec 9): the stock's own close move → ★2 / ★3 / ★4 (COMPANY_STARS). Null when not measured. */
export function companyRowStars(close: number | null | undefined): number | null {
  if (typeof close !== 'number' || !Number.isFinite(close)) return null;
  let s = COMPANY_STARS.minStars;
  for (const b of COMPANY_STARS.bands) if (Math.abs(close) >= b) s++;
  return Math.min(COMPANY_STARS.maxStars, s);
}
/** The highest ★ a single-company story may take (owner, Dec 9): ★4 only when the stock's own close moved 10% or more, else ★3. */
export function companyCeiling(market: RiskMarket): number {
  const close = market?.reading?.company?.changePercent;
  const top = COMPANY_STARS.bands[COMPANY_STARS.bands.length - 1];
  return typeof close === 'number' && Number.isFinite(close) && Math.abs(close) >= top ? REDO_POLICY.companyMaxStars : REDO_POLICY.companyMaxStars - 1;
}
/** The table stars of a story (null without a measured move). Market-wide and chip-sector news: the large-cap row, or the chip row
 * up to ★3. Single-company news: the stock's own close (companyRowStars; its index rows do not count: the story is about the stock). */
export function tableStars(market: RiskMarket, basis?: StarBasis): number | null {
  const r = market?.reading;
  if (!r) return null;
  const capped = (x: { changePercent: number; intraday?: { changePercent: number } | number } | null | undefined, bands: readonly number[]) => {
    if (!x || !Number.isFinite(x.changePercent)) return null;
    const intra = intradayOf(x);
    return Math.min(MAX_FROM_SECTOR, Math.max(band(x.changePercent, bands), typeof intra === 'number' ? band(intra, bands) : 1));
  };
  if (market.index === 'company') return market.company ? companyRowStars(r.company?.changePercent) : null;
  const rows = [r.nas100 ? indexRowStars(market, basis) : null, capped(r.sox, STAR_BANDS.sox)].filter((x): x is number => x !== null);
  return rows.length ? Math.max(...rows) : null;
}
/** The highest ★ the large-cap close allows: 5 at ≥5%, 4 at ≥3.5%, else 3. */
export function closeCeiling(market: RiskMarket, basis?: StarBasis): number {
  const c = closeOf(market, basis);
  if (typeof c !== 'number' || !Number.isFinite(c)) return 3;
  const s = band(c, STAR_BANDS.nas100);
  return s >= 4 ? s : 3;
}
/** The story's ★ (null: not published). No measured move → null. Not causal → null (it did not move the market; it never takes the
 * move's ★). Otherwise the table ★ moved by the AI's adjust (one step at most), never above what the large-cap close allows (★4 and
 * ★5 only from the close). Single-company news is ★4 at most, ★4 only when its stock closed 10% or more (companyCeiling), unless a
 * mega-cap's news moved the index (then the index row). */
export function redoStars(market: RiskMarket, verdict: CauseVerdict, tickers: readonly string[] = [], basis?: StarBasis): number | null {
  if (!verdict || verdict.causal !== true) return null;
  const company = market?.index === 'company';
  const mega = company && (tickers.some(t => MEGACAPS.has(t)) || (!!market.company && MEGACAPS.has(market.company.ticker)));
  const indexBase = mega && verdict.movedIndex === true ? indexRowStars(market, basis) : null;
  const base = indexBase ?? tableStars(market, basis);
  if (base === null) return null;
  const adjust = Math.max(-REDO_POLICY.maxAdjust, Math.min(REDO_POLICY.maxAdjust, Math.round(Number(verdict.adjust) || 0)));
  let stars = Math.max(1, Math.min(5, base + adjust));
  stars = Math.min(stars, company && indexBase === null ? companyCeiling(market) : closeCeiling(market, basis));
  return stars;
}

// ---- The RIZEL line (owner: 「無難なことを書いても意味がない」). ----
/** Bland lines that fit any story (the pack's banned examples and their rewordings). */
export const BLAND_PHRASES = /ルールを守|ルール通り|いつも通り|冷静に(?!対処)|普段(?:と同じ|通り)|慌て(?:ず|ない)|焦ら(?:ず|ない)|様子を?見(?:ましょう|る|よう)|長期(?:目線|的な視点|で見)|一喜一憂|落ち着いて|淡々と|気にしすぎ|振り回され|気を引き締め|油断(?:せず|しない)|備えましょう|注視しましょう|見守りましょう|大切です|重要です/;
/** Hedging (the pack: 「〜とは限りません」 is not a stance). */
const HEDGE = /とは限りません|とは限らない|かもしれません|かもしれない|可能性もあります|わかりません|分かりません/;
/** Other first-person words (the voice is 「私」). */
const OTHER_FIRST_PERSON = /僕|俺|わたし|あたし|ワタシ|自分は|自分も/;
/** Buy / sell recommendations. */
/** Closings the owner rejected (Dec 3: 「『次は〜です』でどっちも終わってる」): 「次は雇用統計です」「〜が焦点です」「〜に注目です」 and the
 * same "what comes next" closing in other words. */
export const NEXT_CLOSING = /次は[^。！？!?\n]*|次の[^。！？!?\n]{0,15}(?:で分かります|で見えます|が焦点|に注目|を待ちます|待ち)|焦点(?:です|だ|になります|は)|注目(?:です|だ|しています|したい|は)|に注目|が焦点|で分かります|で見えてきます|で見えてくる|待ちです|を待つ(?:だけ|しかない)?(?:です|。|$)/;
/** RESOLUTE is a crash-preparedness kit (owner, Dec 3: 「どういう立ち回りがいいのか、どう行動したらいいのか、本来の目的が書かれてない」):
 * every line says what a long-term holder does (or does not do) about this news: their stance and their own rules, never a trade. */
export const STANCE = /ルールを見返|ルールを確かめ|ルールを見直|冷静に対処|何もしない|何もしません|動かない|動きません|手を出さない|手を出しません|追いかけ(?:ない|ません)|追わない|追いません|飛びつ(?:かない|きません)|慌てて(?:手放さ|売ら)(?:ない|ず|ません)|手放さ(?:ない|ず|ません)|やることは(?:ない|ありません|特に)|やることはありません|決めた(?:配分|金額|積立|ルール|手順|比率|上限)|積立(?:を|は)(?:続け|止め(?:ない|ません)|そのまま)|余力|現金の(?:比率|割合|手元)|配分を(?:変えない|変えません|確かめ|見直さない)|想定(?:内|の範囲)|備え(?:て|た|る|は)|守りを|急いで(?:動か|買わ|売ら)|そのまま(?:持|続け)|持ち続け|保有を続け|見送|(?:持ち株|保有株|保有銘柄|保有比率|手持ち|ポートフォリオ|自分の持ち分)[^。]{0,24}(?:確かめ|確認|点検|見直|比べ)|(?:比重|偏り)(?:を|が)[^。]{0,16}(?:確かめ|確認|点検|見直)|売り急が|買い急が|(?:売ら|手放さ)(?:ない|ず|ません)|(?:比率|割合|上限|金額|配分)(?:を|は)[^。]{0,12}(?:確かめ|確認|守り|守る|守ります|変えない|変えません)/;
const ADVICE = /買い(?:時|場|です|ましょう|増し)|売り(?:時|場|です|ましょう)|買うべき|売るべき|仕込|利確|損切り/;
export type RedoLineFacts = { title: string; summary: string; titleEn?: string; measured?: readonly string[]; wraps?: readonly string[]; others?: readonly string[];
  /** The lines of the recent editions (the last REDO_RECENT_DAYS days): their advice is not repeated (stanceRepeats). */
  recent?: readonly string[];
  /** Example lines the model was shown (never published as they are: 'copy-example'). */
  examples?: readonly string[] };
/** The good examples' own phrases (owner, Dec 3: 「意識しすぎて同じ内容にならないように」): a drafted line must not copy them word for word. */
export const EXAMPLE_COPY = /自分のルールを見返して|冷静に対処しましょう/;
/** A restrictive or absolute limit on what the reader does (owner, Dec 6: 「保有比率と現金の余力だけ確認してください」 reads as too
 * absolute; the owner writes 「…余力を確認してください」): 〜だけ確認 / 〜だけ続け / 〜のみ / 〜しかない. A line suggests, it never limits. */
export const RESTRICTIVE = /(?:だけ|のみ)(?:を|は)?(?:確認|確かめ|点検|見直|見返|続け|守|持ち続け|買|売|見て|見れ|やれ|して|すれ|にして|に絞|考え|意識)|(?:だけ|のみ)で(?:十分|いい|よい|足り|大丈夫|OK)|ことだけ(?:です|が|を|に)?|しか(?:ない|ありません|しない|しません|できない|できません|やらない|やりません)|ほかに(?:は)?(?:ない|ありません)/;
// ---- The same advice every day (owner, Dec 5 mail: 「決めた配分と積立」 in both stories today and yesterday; 「毎回変えないと話にならん」). ----
/** How many days back the published and mailed lines are read (the day's own other lines are `others`). */
export const REDO_RECENT_DAYS = 3;
/** The core stance words: a line that uses one of them is refused when a line of the same edition or of the recent days used it. */
export const STANCE_KEYS: readonly string[] = ['配分', '積立', '崩さ', '淡々', 'ルール', 'やることは'];
/** Subject phrases every stance shares (「長く持つ人は」): never counted as the same advice. */
const STANCE_FILLER = /長く持つ人|長期で持つ人|長く持つ|私の答え/g;
const JA_SENT = (x: string) => x.normalize('NFKC').split(/(?<=[。！？!?])|\n/u).map(y => y.trim()).filter(Boolean);
/** The sentences of a line that carry its stance (STANCE), with the filler subject, digits and punctuation taken out. */
function stanceText(line: string): string {
  return JA_SENT(line).filter(x => STANCE.test(x)).join('').replace(STANCE_FILLER, '').replace(/[0-9.,%+\-−、。！？!?\s]/g, '');
}
/** 4-character Japanese n-grams with at least one kanji or katakana (a stance phrase: 「決めた配」「慌てて手」「追いかけ」). */
function stanceGrams(text: string): Set<string> {
  const chars = [...text], out = new Set<string>();
  for (let i = 0; i + 4 <= chars.length; i++) { const g = chars.slice(i, i + 4).join(''); if (/[\p{Script=Han}\p{Script=Katakana}]/u.test(g) && /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]+$/u.test(g)) out.add(g); }
  return out;
}
/** What a drafted line's stance shares with earlier lines: the core stance words both use, and the 4-character stance phrases both
 * use (a phrase that is also in this story's own headline or summary, such as 「半導体株」, does not count). Empty: new advice. */
export function stanceRepeats(ja: string, prior: readonly string[], news = ''): string[] {
  const mine = stanceText(ja);
  if (!mine) return [];
  const own = news.normalize('NFKC'), hits = new Set<string>();
  const grams = [...stanceGrams(mine)].filter(g => !own.includes(g));
  for (const p of prior) {
    if (typeof p !== 'string' || !p.trim()) continue;
    const theirs = p.normalize('NFKC');
    for (const k of STANCE_KEYS) if (ja.normalize('NFKC').includes(k) && theirs.includes(k)) hits.add(k);
    const other = stanceText(p);
    for (const g of grams) if (other.includes(g)) hits.add(g);
  }
  return [...hits];
}
/** The sentence endings of a line (the last three characters before 。), as the ending-repeat rule compares them. */
export function lineEndings(x: string): string[] {
  return x.split(/(?<=[。！？!?])|\n/u).map(y => y.trim().replace(/[。！？!?]+$/u, '')).filter(Boolean).map(y => y.slice(-3));
}
/** What a rewrite must avoid (owner, Dec 8 follow-up: work hard so a repeated line is not published): the endings the day's other
 * lines use, and the stance words and phrases this line shares with the day's and the recent lines, plus every core stance word
 * (STANCE_KEYS) those lines already use. Given to the model explicitly, as lists. */
/** The opening of a line: its first sentence without the story's subject at its start (the run of katakana, kanji, Latin letters
 * and digits it begins with), its next six characters. 「エヌビディアの件は持ち株への…」 and 「メガマージャーの件は持ち株への…」 share
 * 「の件は持ち株」. Empty for a line too short to tell. */
export function lineOpening(x: string): string {
  const first = (x ?? '').normalize('NFKC').split(/(?<=[。！？!?])|\n/u).map(y => y.trim()).find(Boolean) ?? '';
  const run = "[\\p{Script=Katakana}ー\\p{Script=Han}A-Za-z0-9・&.\\-]+";
  // Two names joined by と (「テスラとスペースX」) are one subject.
  const rest = first.replace(new RegExp(`^${run}(?:と${run})?`, "u"), "");
  return [...rest].length >= 3 ? [...rest].slice(0, 6).join('') : '';
}
/** The first clause of a line (owner, Dec 9: 「テスラとスペースXの統合白紙は〜」「テスラをめぐる値動きは〜」): its first sentence up to the
 * first 「、」「は」「が」, at most LINE_CLAUSE_CHARS characters. */
export const LINE_CLAUSE_CHARS = 20;
export function lineFirstClause(x: string): string {
  const first = (x ?? '').normalize('NFKC').split(/(?<=[。！？!?])|\n/u).map(y => y.trim()).find(Boolean) ?? '';
  const at = first.search(/[、,はが]/u);
  return [...(at > 0 ? first.slice(0, at) : first)].slice(0, LINE_CLAUSE_CHARS).join('');
}
/** The subject phrase a headline begins with (the run of katakana, kanji, Latin letters and digits, two names joined by と as one). */
export function titleSubject(title: string): string {
  const t = (title ?? '').normalize('NFKC').trim();
  const run = "[\\p{Script=Katakana}ー\\p{Script=Han}A-Za-z0-9・&.\\-]+";
  const m = new RegExp(`^${run}(?:と${run})?`, 'u').exec(t);
  return m && [...m[0]].length >= 2 ? m[0] : '';
}
/** The company names a story's headlines use (the Japanese names of the rostered companies the Japanese or English headline names,
 * and the well-known unlisted ones with all their names). */
function titleNames(facts: { title: string; titleEn?: string }): string[] {
  const both = `${facts.title ?? ''} ${facts.titleEn ?? ''}`;
  const rostered = namedCompanies(both).flatMap(t => [companyNameJa(t) ?? '', t]);
  const other = otherCompanies(both).flatMap(o => otherCompanyAliases(o.key));
  // A name written with its ticker, 「クレド・テクノロジー（CRDO）」 (the numbers cards' titles, Dec 10), is a name too.
  const withTicker = [...both.normalize('NFKC').matchAll(/([^\s(),\u3001]+)\(([A-Z]{1,5})\)/g)].flatMap(m => [m[1], m[2]]);
  return [...new Set([...rostered, ...other, ...withTicker].map(n => n.normalize('NFKC')).filter(n => [...n].length >= 2))];
}
/** A line that opens by restating the headline (owner, Dec 9: 「AIが書いたのが見え見え。全部同じ書き出しでタイトルを繰り返している」):
 * its first clause begins with the headline's subject, a company the headline names or one of the headline's own words, contains the
 * headline's subject phrase or a company it names, or shares two or more of the headline's words. A hard rule: such a line is never
 * published (redrafted, then replaced by a safe line, which never opens with the story's name). */
export function titleEcho(ja: string, facts: { title: string; titleEn?: string }): boolean {
  const clause = lineFirstClause(ja);
  if (!clause) return false;
  const subject = titleSubject(facts.title ?? ''), names = titleNames(facts);
  const terms = storyTerms(facts.title ?? '').map(w => w.normalize('NFKC'));
  const lower = clause.toLowerCase();
  if ([subject, ...names, ...terms].some(w => w && lower.startsWith(w.toLowerCase()))) return true;
  if (subject && clause.includes(subject)) return true;
  if (names.some(n => lower.includes(n.toLowerCase()))) return true;
  // Shared words: a word of the headline, or for a kanji compound of three or more characters any two-character part (「統合計画」 and
  // 「統合白紙」 share 「統合」).
  let shared = 0;
  for (const w of terms) {
    const chars = [...w];
    const parts = /^\p{Script=Han}+$/u.test(w) && chars.length >= 3 ? chars.slice(0, -1).map((c, i) => c + chars[i + 1]) : [w];
    if (parts.some(p => lower.includes(p.toLowerCase()))) shared++;
  }
  return shared >= 2;
}
/** The first four characters of a line (two lines of an edition, or a line and a recent day's line, never share them). */
export function openingKey(x: string): string {
  const first = (x ?? '').normalize('NFKC').split(/(?<=[。！？!?])|\n/u).map(y => y.trim()).find(Boolean) ?? '';
  const c = [...first.replace(/\s+/g, '')];
  return c.length >= 4 ? c.slice(0, 4).join('') : '';
}
/** The opening shape of a line: 「〇〇をめぐる」, 「〇〇の件」, 「〇〇は、」 (the topic opening). Empty for any other opening. */
export function openingShape(x: string): string {
  const first = (x ?? '').normalize('NFKC').split(/(?<=[。！？!?])|\n/u).map(y => y.trim()).find(Boolean) ?? '';
  if (/^[^、。]{1,24}?をめぐる/u.test(first)) return 'をめぐる';
  if (/^[^、。]{1,16}?の件/u.test(first)) return 'の件';
  if (/^[^、。は]{1,24}は、/u.test(first)) return 'は、';
  return '';
}
/** The words that make a line about this story (the 'generic' rule): the story's own terms, plus the usual Japanese names of the
 * companies its English headline names (owner, Dec 8 follow-up: a line naming 「テスラ」 for "Tesla, SpaceX call off merger talks"
 * under the headline 「メガマージャー交渉が決裂」 was refused as generic). */
export function lineTerms(facts: Pick<RedoLineFacts, 'title' | 'summary' | 'titleEn'>): string[] {
  const en = facts.titleEn ?? '';
  const names = [...namedCompanies(en).map(t => companyNameJa(t)), ...otherCompanies(en).map(o => o.name)].filter((n): n is string => !!n);
  return [...new Set([...names.map(n => n.normalize('NFKC')), ...storyTerms(facts.title, facts.summary, en)])];
}
export function lineBans(ja: string, facts: RedoLineFacts): { endings: string[]; stances: string[] } {
  const prior = [...(facts.others ?? []), ...(facts.recent ?? [])].filter((p): p is string => typeof p === 'string' && !!p.trim());
  const endings = [...new Set((facts.others ?? []).flatMap(lineEndings))];
  const keys = STANCE_KEYS.filter(k => prior.some(p => p.normalize('NFKC').includes(k)));
  const stances = [...new Set([...stanceRepeats(ja, prior, `${facts.title} ${facts.summary}`), ...keys])];
  return { endings: endings.slice(0, 20), stances: stances.slice(0, 20) };
}
/** News outlets (owner, Dec 10: 「Reutersの値動きに乗る場面ではありません」: an outlet has no price move). A line never names one. */
export const OUTLET_NAMES = /\b(?:Reuters|Bloomberg|Barron'?s|CNBC|CNN|Seeking Alpha|MarketWatch|Wall Street Journal|WSJ|Financial Times|FT|Yahoo(?: Finance)?|Benzinga|Motley Fool|Investopedia|AP|Associated Press|Nikkei|Fox Business|Forbes|Fortune|Axios|Business Insider|Insider Monkey|Investor'?s Business Daily|Zacks|TipRanks|Invezz|Proactive(?: Investors)?|TechXplore|FXEmpire|FX Empire|Stock ?Analysis|Investing\.com|Kiplinger|TheStreet|NY ?Post|New York Post|New York Times|NYT|Washington Post|Guardian|BBC|Politico|The Information|Electrek|TechCrunch|Verge|Engadget|Teslarati|CoinDesk|Decrypt|The Block|Cointelegraph|Business Wire|PR Newswire|GlobeNewswire|Globe Newswire)\b|ロイター|ブルームバーグ|バロンズ|ウォール・ストリート・ジャーナル|日経|シーキング・アルファ|マーケットウォッチ|ヤフー/i;
/** A line that cites who reported the news (owner, Dec 10 backtest: 「Invezzが伝えた好調な決算」): never, whatever the outlet. */
export const REPORTED_BY = /(?:が|の)(?:伝え|報じ)|報道によると|報道では|によると/;
/** The headline copied into the line (owner, Dec 10: 「米連邦準備制度の利上げ方針と政策見通し更新を見て」 under the headline
 * 「米連邦準備制度が利上げ方針を発表へ、政策見通し更新」): a run of 8 or more characters of the headline, or two runs of 5 or more,
 * company names aside. */
export function titleCopy(ja: string, facts: { title: string; titleEn?: string }): boolean {
  const names = titleNames(facts);
  let line = (ja ?? '').normalize('NFKC'), title = (facts.title ?? '').normalize('NFKC');
  for (const n of names) { line = line.split(n).join('\u0001'); title = title.split(n).join('\u0002'); }
  const a = [...line], runs: number[] = [];
  for (let i = 0; i < a.length;) {
    let best = 0;
    for (let len = Math.min(30, a.length - i); len >= 5; len--) if (title.includes(a.slice(i, i + len).join(''))) { best = len; break; }
    // A run counts by its Japanese letters only: the story's own figures (「2027年も2回」) may be quoted, its wording may not.
    if (best) { runs.push(a.slice(i, i + best).filter(ch => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(ch)).length); i += best; } else i++;
  }
  return runs.some(r => r >= 8) || runs.filter(r => r >= 5).length >= 2;
}
/** How alike two lines are (0–1): the Dice coefficient of their character pairs, punctuation aside. */
export function lineSimilarity(a: string, b: string): number {
  const pairs = (x: string) => { const c = [...(x ?? '').normalize('NFKC').replace(/[\s。、！？!?,.]/g, '')], m = new Map<string, number>(); for (let i = 0; i + 1 < c.length; i++) { const k = c[i] + c[i + 1]; m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const x = pairs(a), y = pairs(b);
  let n = 0, tx = 0, ty = 0;
  for (const v of x.values()) tx += v;
  for (const v of y.values()) ty += v;
  for (const [k, v] of x) n += Math.min(v, y.get(k) ?? 0);
  return tx + ty ? 2 * n / (tx + ty) : 0;
}
/** Two lines of one edition never read alike (owner, Dec 10: the 12/10 edition carried one safe line twice). */
export const NEAR_REPEAT = 0.6;
export const nearRepeat = (ja: string, others: readonly string[] = []) => others.some(o => typeof o === 'string' && o.trim() && (o.trim() === ja.trim() || lineSimilarity(ja, o) >= NEAR_REPEAT));
/** Fixed codes for a drafted line that breaks the rules (owner-written lines are never checked). */
/** The RIZEL line rules of Dec 10 (owner, shock-rebuild-1210 §7: 「比重を点検しておきます」 fits any story and is weak; like the
 * owner's own posts the line goes into the day's substance and says it plainly):
 *  - 1 to 2 sentences, RIZEL_MIN_CHARS to RIZEL_LINE_MAX_CHARS characters in all ('shape'); the first person is 「私」;
 *  - one number or one fact that belongs to this story at least ('generic'); only numbers from the input ('number');
 *  - said plainly: no hedge ('hedge'); few 「、」 ('commas'); never the same ending twice in a row ('same-ending'); no inversion
 *    ('inversion': a sentence that ends on a particle);
 *  - 「ルール」 once at most ('rule-word'); none of the stock phrases 「配分を確かめる」「比重を点検」「守りを固める」 ('bland');
 *  - no call to buy or sell, no price target ('advice', 'number-target'); a view, the weight of the facts and what to watch next are
 *    allowed (the 'no-stance' and 'next-closing' rules of Dec 3–8 are retired: type 3 is 「次に見る所」);
 *  - never the headline restated ('title-echo', 'title-copy', 'echo'), never a news outlet named ('source-name'), never a copy of
 *    an example ('copy-example');
 *  - unlike the day's other lines and the recent 15 ('near-repeat', 'opening-repeat', 'ending-repeat', 'stance-repeat'). */
export const RIZEL_MIN_CHARS = 60, RIZEL_LINE_MAX_CHARS = 100;
/** The owner's stock phrases that fit any story (Dec 10). */
export const STOCK_LINE_PHRASES = /配分を(?:一度)?(?:確かめ|確認|点検|見直)|比重を(?:一度)?(?:確かめ|確認|点検|見直)|偏りを(?:一度)?(?:確かめ|確認|点検)|守りを固め|持ち株の比重|余力を確かめ/;
/** A sentence that ends on a particle (「〜が大事です、今日は。」 style inversion: 「…見ています、私は。」). */
const INVERSION = /(?:は|が|を|に|で|と|から|より|も|へ)[。！？!?]?$/u;
export function redoLineIssues(line: { ja?: unknown } | null | undefined, facts: RedoLineFacts): string[] {
  const raw = typeof line?.ja === 'string' ? line.ja : '';
  const ja = normalizeNote(raw);
  if (!ja) return ['empty'];
  const codes: string[] = [];
  const t = ja.normalize('NFKC');
  const sentences = ja.split(/(?<=[。！？!?])|\n/u).map(x => x.trim()).filter(Boolean);
  const chars = [...ja.replace(/\n/g, '')].length;
  if (sentences.length > 2 || chars > RIZEL_LINE_MAX_CHARS || chars < RIZEL_MIN_CHARS || /[<>\u0000]/.test(ja)) codes.push('shape');
  if (!isJapaneseText(ja)) codes.push('not-japanese');
  if (BLAND_PHRASES.test(ja) || RIZEL_CLICHES.test(ja) || STOCK_LINE_PHRASES.test(t)) codes.push('bland');
  if (HEDGE.test(ja)) codes.push('hedge');
  if (OTHER_FIRST_PERSON.test(ja)) codes.push('first-person');
  if (ADVICE.test(ja) || rizelCopyIssues(ja).length || summaryIssues(ja).length) codes.push('advice');
  if (/[（(「『]/.test(ja)) codes.push('brackets');
  if ((ja.match(/、/g) ?? []).length > 2) codes.push('commas');
  const ends = sentences.map(s => s.replace(/[。！？!?]+$/u, '')).map(s => s.slice(-3));
  if (ends.some((e, i) => i > 0 && e === ends[i - 1])) codes.push('same-ending');
  if (sentences.some(s => INVERSION.test(s.replace(/[。！？!?]+$/u, '')))) codes.push('inversion');
  if ((t.match(/ルール/g) ?? []).length > 1) codes.push('rule-word');
  // Only fetched facts: every number in the line is in the title, the summary, the measured lines or the wraps.
  // Owner, Dec 10 (production backtest: 「0.25%の話ではなく…」 under a Tesla story took the Fed's 0.25% from a market wrap): the
  // story's own facts only (title, summary, measured lines), never the wraps.
  const source = [facts.title, facts.summary, facts.titleEn ?? '', ...(facts.measured ?? [])].join(' ').normalize('NFKC');
  if ((t.match(/\d+(?:[.,]\d+)*/g) ?? []).some(n => !source.includes(n))) codes.push('number');
  // A number or a fact of this story (a company, a product, a place, the event, a figure of the title or summary).
  const terms = lineTerms(facts);
  const ownNumber = (t.match(/\d+(?:\.\d+)?/g) ?? []).some(n => source.includes(n));
  if (!terms.some(w => t.includes(w)) && !ownNumber) codes.push('generic');
  // The owner's type examples (shock-redo.mjs RIZEL_TYPE_EXAMPLES; kept out of this browser module, whose strings set RESOLUTE's font
  // subset) are passed in `examples`.
  if (EXAMPLE_COPY.test(t) || (facts.examples ?? []).some(x => lineSimilarity(ja, x) >= NEAR_REPEAT)) codes.push('copy-example');
  if (RESTRICTIVE.test(t)) codes.push('restrictive');
  if (/\d+(?:\.\d+)?\s*[%％](?:高|安|上昇|下落|の上げ|の下げ)?(?:のまま|を保|を維持|が続く|を超え|を割|まで戻|を守|を取り戻)/.test(t)) codes.push('number-target');
  if (rizelEcho(ja, { title: facts.title, summary: facts.summary }) >= RIZEL_ECHO_MAX) codes.push('echo');
  const used = new Set((facts.others ?? []).flatMap(lineEndings));
  if (lineEndings(ja).some(e => used.has(e))) codes.push('ending-repeat');
  const opening = lineOpening(ja), key = openingKey(ja), shape = openingShape(ja);
  if (opening && (facts.others ?? []).some(o => typeof o === 'string' && lineOpening(o) === opening)) codes.push('opening-repeat');
  if ([...(facts.others ?? []), ...(facts.recent ?? [])].some(o => typeof o === 'string' && o.trim() && (key && openingKey(o) === key || shape && openingShape(o) === shape))) codes.push('opening-repeat');
  if (titleEcho(ja, facts)) codes.push('title-echo');
  if (titleCopy(ja, facts)) codes.push('title-copy');
  if (OUTLET_NAMES.test(t) || REPORTED_BY.test(t)) codes.push('source-name');
  // 「Xではなく」 whose X is not in this story's title or summary (owner, Dec 10: 「4.0%高ではなく…5歳の娘」).
  if (contrastIssue(t, facts)) codes.push('contrast-foreign');
  // A private person (owner, Dec 10: 「元幹部のAlice」「5歳の娘」): never named or described in a line.
  if (privatePerson(t, facts)) codes.push('private-person');
  // A price level as a verdict (owner, Dec 10: 「1BTC＝52,853ドルが重いです」).
  if (PRICE_LEVEL.test(t)) codes.push('price-level');
  // Natural Japanese counting in the line too (backtest of 0c59aa4: 「約2.2百万台」), and no English words the story's Japanese copy does
  // not carry (「Wall Streetの見方」): tickers and short capitals (AI, SOX, CPI) are fine.
  if (UNNATURAL_JA.test(t)) codes.push('unnatural');
  if (englishWords(t, facts).length) codes.push('english-word');
  // Never like another line of the day or of the recent 15 (owner, Dec 10).
  if (nearRepeat(ja, [...(facts.others ?? []), ...(facts.recent ?? [])])) codes.push('near-repeat');
  if (stanceRepeats(ja, [...(facts.others ?? []), ...(facts.recent ?? [])], `${facts.title} ${facts.summary}`).length) codes.push('stance-repeat');
  return [...new Set(codes)];
}

/** The X of 「Xではなく」 (back to the sentence start or the last 、), when that X is not in the story: a number of X absent from the
 * title and summary (a measured move alone is not the story's subject), or no word of X in them. */
export function contrastIssue(t: string, facts: { title: string; summary: string; titleEn?: string }): boolean {
  const own = `${facts.title} ${facts.summary} ${facts.titleEn ?? ''}`.normalize('NFKC');
  for (const m of t.matchAll(/([^。、！？!?]{1,30}?)(?:の話|という話|のこと)?ではなく/gu)) {
    const x = m[1].replace(/^(?:本当の|今日の|この日の|問題は|焦点は|争点は|驚きは)/u, '');
    const nums = x.match(/\d+(?:[.,]\d+)*/g) ?? [];
    if (nums.length) { if (nums.some(n => !own.includes(n))) return true; continue; }
    const words = x.match(/[\p{Script=Han}\p{Script=Katakana}ー]{2,}|[A-Za-z]{2,}/gu) ?? [];
    if (words.length && !words.some(w => own.includes(w) || [...w].length >= 3 && own.includes(w.slice(0, 2)))) return true;
  }
  return false;
}
/** Family words and a person's role followed by a personal name (owner, Dec 10). A public figure the headline names is allowed. */
const FAMILY = /\d+\s*歳の|娘|息子|妻|家族|子ども|子供|母親|父親|遺族/u;
const ROLE_NAME = /(?:幹部|社員|従業員|職員|女性|男性|技術者)の?([A-Z][a-z]+|[\p{Script=Katakana}ー]{2,}・[\p{Script=Katakana}ー]{2,})/u;
const PERSON_NAME_HINT = /の$|氏$|さん$|元$/u;
export function privatePerson(t: string, facts: { title: string; titleEn?: string }): boolean {
  if (FAMILY.test(t)) return true;
  const m = ROLE_NAME.exec(t);
  if (m && !`${facts.title} ${facts.titleEn ?? ''}`.normalize('NFKC').includes(m[1])) return true;
  // A Latin given name (capitalised, lower-case after) after 「の」「元」 that the Japanese headline does not carry.
  const title = (facts.title ?? '').normalize('NFKC');
  return (t.match(/\b[A-Z][a-z]{2,}\b/g) ?? []).some(w => !title.includes(w) && PERSON_NAME_HINT.test(t.slice(Math.max(0, t.indexOf(w) - 6), t.indexOf(w))));
}
/** Latin words of a line (with a lower-case letter) that the story's Japanese title and summary do not carry. */
export function englishWords(t: string, facts: { title: string; summary: string }): string[] {
  const own = `${facts.title} ${facts.summary}`.normalize('NFKC').toLowerCase();
  return (t.match(/[A-Za-z][A-Za-z.&'-]*/g) ?? []).filter(w => /[a-z]/.test(w) && !own.includes(w.toLowerCase()));
}
export const PRICE_LEVEL = /1\s*BTC\s*[=＝]|[\d,]+(?:\.\d+)?\s*ドル(?:が|は)(?:重|軽|壁|節目|支え|天井|底)/u;


// ---- The headline (owner, Dec 5: 「Nvidia、AMD、Intelの株が下落　OpenAIの売上減速報道でAI投資懸念」 should be only the cause). ----
/** A headline is one short plain-Japanese line that says the cause or the point. */
export const REDO_TITLE_MAX = 25;
const JA_CHAR = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]/u;
/** A colon that is not part of a time (「ブライアン・サリバン：」「〜：」). */
const TITLE_COLON = /(?<!\d)[:：]|[:：](?!\d)/;
/** The 「〜の理由」「〜のわけ」「なぜ〜か」 headline style. */
const TITLE_WHY = /理由(?:とは)?[？?]?$|わけ[？?]?$|ワケ[？?]?$|^なぜ|なぜ[^。]*[？?]$/;
/** A run of three or more names joined by 、 or , (「Nvidia、AMD、Intelの株」). */
const NAME = '(?:[A-Za-z][A-Za-z0-9.&\'-]*|[\\p{Script=Katakana}ー]{2,}(?:[・･][\\p{Script=Katakana}ー]{2,})?)';
const NAME_LIST = new RegExp(`${NAME}\\s*[、,]\\s*${NAME}\\s*(?:[、,]|と|や)\\s*${NAME}`, 'u');
/** A space between Japanese words: a full-width space, or an ASCII space next to a Japanese character (two clauses joined). */
const TITLE_SPACE = /\u3000|[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー] +\S|\S +[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]/u;
/** Fixed codes for a headline that breaks the rule: 'long' (over REDO_TITLE_MAX), 'space' (two clauses joined by a space), 'speaker'
 * (「人名：」 or another 「〜：」 prefix), 'why' (the 「〜の理由」 style), 'ticker-list' (three or more tickers or companies). */
/** The one company a story is about (owner, Dec 8 §A5: its Japanese headline must name it): a single-company story (its group or
 * tickers), or a headline that names exactly one rostered company. Null for market-wide stories and unrostered companies. */
export function titleCompany(story: { title: string; tickers?: readonly string[]; group?: string }): { ticker: string; name: string } | null {
  const named = namedCompanies(story.title);
  const ticker = story.group === 'company' ? named[0] ?? (story.tickers ?? []).find(t => companyNameJa(t)) : named.length === 1 ? named[0] : undefined;
  const name = ticker ? companyNameJa(ticker) : null;
  return ticker && name ? { ticker, name } : null;
}
export type TitleCompany = { ticker: string; name: string };
/** The companies a story is about (owner, Dec 8 follow-up: 「メガマージャー交渉が決裂」 should be 「テスラとスペースX、合併交渉が決裂」):
 * the rostered companies and the few well-known unlisted ones (otherCompanies: SpaceX, OpenAI…) its English headline names, in
 * order. Two named: both. One named (or a single-company story): that one, as titleCompany. Three or more: none (a list of names is
 * never a headline, 'ticker-list'). */
export function titleCompanies(story: { title: string; tickers?: readonly string[]; group?: string }): TitleCompany[] {
  const t = typeof story.title === 'string' ? story.title.normalize('NFKC') : '';
  const found: [number, TitleCompany][] = [];
  for (const [at, ticker] of namedCompaniesAt(t)) { const name = companyNameJa(ticker); if (name) found.push([at, { ticker, name }]); }
  for (const o of otherCompanies(t)) found.push([o.at, { ticker: o.key, name: o.name }]);
  const all = found.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  if (all.length === 2) return all;
  if (all.length >= 3) return [];
  const one = titleCompany(story);
  if (one) return [one];
  return all.length === 1 && story.group !== 'company' ? all : [];
}
/** True when a Japanese headline names the company (by any of its names or its ticker). */
export function namesCompany(title: string, company: { ticker: string; name: string }): boolean {
  const t = title.normalize('NFKC');
  if (t.includes(company.name.normalize('NFKC')) || namedCompanies(t).includes(company.ticker)) return true;
  return otherCompanyAliases(company.ticker).some(a => t.toLowerCase().includes(a.toLowerCase()));
}
/** Vague coined words that stand in for the companies' names (owner, Dec 8: 「メガマージャー」 says nothing about who). */
export const COINED_TITLE_WORDS = /メガ(?:マージャー|ディール|合併|再編)|ビッグディール|超大型(?:合併|買収|案件)|大型案件/;
const COINED_PLAIN: [RegExp, string][] = [[/メガ(?:マージャー|合併)|超大型合併/g, '合併'], [/メガディール|ビッグディール|超大型案件|大型案件/g, '取引'], [/超大型買収/g, '買収'], [/メガ再編/g, '再編']];
export function redoTitleIssues(title: unknown, company: TitleCompany | readonly TitleCompany[] | null = null): string[] {
  if (typeof title !== 'string' || !title.trim()) return ['empty'];
  const raw = title.trim(), t = raw.normalize('NFKC'), codes: string[] = [];
  const companies = Array.isArray(company) ? company : company ? [company as TitleCompany] : [];
  if (companies.some(c => !namesCompany(t, c))) codes.push('no-company');
  if (COINED_TITLE_WORDS.test(t)) codes.push('coined');
  if ([...t].length > REDO_TITLE_MAX) codes.push('long');
  if (TITLE_SPACE.test(raw)) codes.push('space');
  if (TITLE_COLON.test(t)) codes.push('speaker');
  if (TITLE_WHY.test(t)) codes.push('why');
  if (namedCompanies(t).length >= 3 || NAME_LIST.test(t)) codes.push('ticker-list');
  // A teaser or a preview instead of the facts (owner, Dec 10: 「FRB、Nvidia、Micron？株式市場は一波乱の様相」).
  if (isTeaserTitle(t)) codes.push('teaser');
  // Owner, Dec 10 (production backtest): our own indexes are never the news (「TP大型株100とTP半導体40上昇」), and the headline is
  // natural Japanese (the 12/6 Tesla recall headline used the Chinese word for recall and "2.2 hyaku-man dai").
  // A headline that only restates a move (「エヌビディア一時−4.8%」): it must name the cause or the event (coordinator, Dec 10).
  if (MOVE_ONLY_TITLE.test(t.replace(/^(?:SOX|S&P500|ナスダック100|米ハイテク株)\s*[+\-−]\d+(?:\.\d+)?%\s*/u, ''))) codes.push('move-only');
  if (OWN_INDEX.test(t)) codes.push('own-index');
  if (UNNATURAL_JA.test(t)) codes.push('unnatural');
  return codes;
}
/** A headline that is a company and a move only. */
export const MOVE_ONLY_TITLE = /^[^、。]{0,20}?[、 ]?(?:株価?|株)?(?:が|は)?(?:一時|終値|時間外で?)?[+\-−]?\d+(?:\.\d+)?\s*[%％](?:安|高|下落|上昇|の下げ|の上げ)?$/u;
/** RESOLUTE's own indexes (TP大型株100, TP半導体40, TP…). */
export const OWN_INDEX = /TP\s*(?:大型株|半導体|[\p{Script=Han}\p{Script=Katakana}ー]{2,})\s*\d+/u;
/** Chinese words and number forms that are not Japanese in a headline: the Chinese words for recall, share price, revenue, earnings report, chip, and "2.2 hyaku-man". */
// Built from code points: these characters are not in RESOLUTE's font subset and are never shown (tests/resolute-font-coverage).
const cp = (...c: number[]) => String.fromCharCode(...c);
const HYAKU = cp(0x767e), SEN = cp(0x5343), RECALL_ZH = cp(0x53ec, 0x56de);
export const UNNATURAL_JA = new RegExp(`${RECALL_ZH}|${cp(0x80a1, 0x4ef7)}|${cp(0x8425, 0x6536)}|${cp(0x8d22, 0x62a5)}|${cp(0x82af, 0x7247)}|\\d+\\.\\d+\\s*(?:${HYAKU}|${SEN})万|\\d+\\s*${HYAKU}万(?!円|ドル)`, 'u');
/** The fixes that can be made by rule: the Chinese recall word becomes リコール, "2.2 hyaku-man dai" becomes 「220万台」. */
export function naturalJaTitle(title: string): string {
  if (typeof title !== 'string') return title;
  return title.replace(new RegExp(RECALL_ZH, 'gu'), 'リコール').replace(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${HYAKU}万|${SEN}万)`, 'gu'), (all, n: string, unit: string) => {
    const v = Number(n) * (unit === `${HYAKU}万` ? 100 : 1000);
    return Number.isFinite(v) && Math.abs(v - Math.round(v)) < 1e-9 ? `${Math.round(v)}万` : all;
  });
}
/** The deterministic fallback when the redraft still breaks the rule: the clause after the last space, without a 「〜：」 prefix and
 * without a closing 「の理由」. Returns the original when nothing Japanese would be left. */
export function redoTitleFallback(title: string, company: TitleCompany | readonly TitleCompany[] | null = null): string {
  if (typeof title !== 'string') return title;
  const companies = Array.isArray(company) ? company : company ? [company as TitleCompany] : [];
  if (companies.length) {
    let f = redoTitleFallback(title);
    for (const [re, plain] of COINED_PLAIN) f = f.replace(re, plain);
    const missing = companies.filter(c => !namesCompany(f, c));
    return missing.length ? `${missing.map(c => c.name).join('と')}、${f}` : f;
  }
  let t = title.trim();
  const parts = t.split(/\u3000+| +(?=[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー])|(?<=[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー]) +/u).map(x => x.trim()).filter(Boolean);
  if (parts.length > 1 && JA_CHAR.test(parts[parts.length - 1])) t = parts[parts.length - 1];
  const colon = t.search(/(?<!\d)[:：]|[:：](?!\d)/);
  if (colon >= 0 && JA_CHAR.test(t.slice(colon + 1))) t = t.slice(colon + 1).trim();
  t = t.replace(/の?(?:理由(?:とは)?|わけ|ワケ)[？?]?$/u, '').trim();
  for (const [re, plain] of COINED_PLAIN) t = t.replace(re, plain);
  return t && JA_CHAR.test(t) ? t : title.trim();
}

// ---- The pre-publish gate. ----
export type RedoItem = {
  id: string; url: string | null; stars: number | null;
  ja: { title: string; content: string }; market: RiskMarket;
  rizel?: { ja: string; by?: string } | null;
  /** An owner-written line or an owner-added story: the owner's text is never checked. */
  owner?: boolean;
  /** A story the rescue pass planned on an edition without measured numbers (a weekend or holiday edition): published without
   * numbers, like an owner-added story (owner, Dec 7: 「毎日公開」). */
  unmeasured?: boolean;
};
export const GATE_CODES = ['english', 'no-numbers', 'no-url', 'no-stars', 'bland-line'] as const;
const stripQuestion = (t: string, q?: string) => { const s = t.trim(); return q && s.endsWith(q) ? s.slice(0, -q.length).trim() : s; };
/** Why a story must not be published (empty when it passes): English left in the Japanese summary, no measured numbers behind the
 * ★, no source URL, no ★, an empty or bland RIZEL line. */
export function gateIssues(item: RedoItem, { question, facts }: { question?: string; facts?: RedoLineFacts } = {}): string[] {
  const codes: string[] = [];
  if (!isJapaneseText(stripQuestion(item.ja?.content ?? '', question)) || !isJapaneseHeadline(item.ja?.title)) codes.push('english');
  let parts: unknown[] = [];
  try { parts = readingParts(item.market, 'ja'); } catch { parts = []; }
  if (!parts.length && !item.owner && !item.unmeasured) codes.push('no-numbers');
  if (!item.url || !/^https:\/\//.test(item.url) || badSourceUrl(item.url)) codes.push('no-url');
  if (!Number.isInteger(item.stars)) codes.push('no-stars');
  if (!item.owner) {
    let measured: string[] = [];
    try { measured = formatReading(item.market, 'ja'); } catch { measured = []; }
    const issues = redoLineIssues(item.rizel ?? null, facts ?? { title: item.ja?.title ?? '', summary: stripQuestion(item.ja?.content ?? '', question), measured });
    if (issues.length) codes.push('bland-line');
  } else if (!item.rizel?.ja?.trim()) codes.push('bland-line');
  return codes;
}
/** The published list: the ranked stories in order, each one that fails the gate swapped for the next, at most maxStories; fewer
 * (even none) when there is nothing else. Returns the chosen and the skipped with their codes. */
export function choosePublished<T extends RedoItem>(ranked: readonly T[], gate: (x: T) => string[], max: number = REDO_POLICY.maxStories): { chosen: T[]; skipped: { id: string; codes: string[] }[] } {
  const chosen: T[] = [], skipped: { id: string; codes: string[] }[] = [];
  for (const x of ranked) {
    if (chosen.length >= max) break;
    const codes = gate(x);
    if (codes.length) skipped.push({ id: x.id, codes }); else chosen.push(x);
  }
  return { chosen, skipped };
}

// ---- Every edition publishes (owner, Dec 7: the 12/7 edition published nothing). ----
/** The line codes that only say the line repeats another line (of the day or of the recent days). When the strict pass planned
 * nothing, the rescue pass accepts a line that breaks only these; every other RIZEL rule still applies. */
export const SOFT_LINE_CODES: readonly string[] = ['stance-repeat', 'ending-repeat', 'opening-repeat'];
/** The repeat codes that compare a line with the edition's own other lines: never published twice in one edition (owner, Dec 8
 * follow-up: 「同じ版で書き出しも語尾も同じ一言を出さない」). */
export const EDITION_REPEAT_CODES: readonly string[] = ['ending-repeat', 'opening-repeat', 'near-repeat'];
export const onlySoftCodes = (codes: readonly string[]) => codes.length > 0 && codes.every(c => SOFT_LINE_CODES.includes(c));
/** A rescued story was not confirmed as the cause of a measured move: ★3 at most (★4 / ★5 only from the large-cap close). */
export const RESCUE_MAX_STARS = 3;
/** The ★ of a rescued story that has none from the cause judgement: the keyword rubric's usual ★, moved to the measured move's
 * table ★ when there is one, capped by measuredCap (★3 without numbers) and RESCUE_MAX_STARS. */
export function rescueStars(c: { title: string; tickers?: readonly string[]; market: RiskMarket }, basis?: StarBasis): number {
  const t = tableStars(c.market, basis);
  return Math.max(1, Math.min(RESCUE_MAX_STARS, measuredCap(rubricStars(c.title, c.tickers ?? [], t), t)));
}

// ---- Same news, same result (owner, Dec 8: the 12/8 edition gave 5 causal / 2 causal / 0 causal on three runs over the same news). ----
/** The move (%) from which a single-company story's own stock is a shock (STAR_BANDS.stock's ★3 bound: 4% at the close or intraday;
 * unchanged by the Dec 9 ★ rule, which reads the close only). */
export const COMPANY_SHOCK_MOVE = STAR_BANDS.stock[1];
/** A measured company shock: single-company news about a must-capture topic (priorityTopics), or about a big-tech company
 * (BIG_TECH_TICKERS, MEGACAPS), whose own stock, measured on this
 * session, moved COMPANY_SHOCK_MOVE (4%) or more at the close or intraday, the headline not saying the other direction. Returns the size of
 * the stock's strongest move in % (close or intraday), 0 when it is not a shock. Pure numbers and headline rules: the same story on
 * the same session always gives the same answer (12/8: Tesla −11%, NVDA −5.8% / −8.8% intraday, Micron). */
export function companyShock(c: { title: string; market?: RiskMarket | null }): number {
  const m = c?.market;
  if (!m || m.index !== 'company' || !m.company || !m.reading?.company) return 0;
  // Dec 9 (audit): a big-tech company's own ≥4% move is a shock when the headline itself reports that move, whatever its other words
  // (「Nvidia slides as investors weigh China demand」 named no must-capture topic, so a −6% NVDA day still depended on the model's first
  // read). Without a must-capture topic the headline must state the move's direction (never 「Apple opens new store」 on a −5% day).
  const priority = priorityTopics(c.title).length > 0, bigTech = BIG_TECH_TICKERS.has(m.company.ticker) || MEGACAPS.has(m.company.ticker);
  if (!priority && !bigTech) return 0;
  const x = m.reading.company, close = Number(x.changePercent), intra = intradayOf(x);
  const strongest = typeof intra === 'number' && Number.isFinite(intra) && Math.abs(intra) > Math.abs(close) ? intra : close;
  if (!Number.isFinite(strongest) || Math.abs(strongest) < COMPANY_SHOCK_MOVE) return 0;
  const dir = headlineDirection(c.title);
  if (dir && dir !== (strongest > 0 ? 'up' : 'down')) return 0;
  if (!priority && !dir) return 0;
  return Math.abs(strongest);
}
/** The measured numbers a cached cause verdict was given for (session, table ★, closes to 0.1%): a verdict is reused only for the
 * same article text on the same day with the same numbers (the 01:00 run reads a session still trading, so 06:00 asks again). */
export function causeMeasureKey(market: RiskMarket | null | undefined): string {
  const r = market?.reading;
  const f = (x: { changePercent: number } | null | undefined) => x && Number.isFinite(x.changePercent) ? x.changePercent.toFixed(1) : '-';
  return [market?.index ?? '-', market?.session ?? '-', tableStars(market as RiskMarket) ?? '-', f(r?.nas100), f(r?.sox), f(r?.company ?? null), market?.company?.ticker ?? '-'].join('|');
}
/** The reason shown with a measured company shock the cause judgement did not confirm (its own stock's move is the evidence). */
export const OWN_MOVE_REASON = { ja: 'この会社の株価がこの日のニュースで大きく動きました', en: 'The company\'s own stock moved sharply on this news that session.' };

// ---- The two mails and the publish (owner is a night owl). ----
export type RedoRun = 'first' | 'final' | 'publish';
const jstMinutes = (now: Date) => { const t = new Date(now.getTime() + 9 * 3600000); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
/** Which run a scheduler tick at `now` is (within `windowMinutes` after the run's time), or null. */
export function redoRunAt(now: Date, windowMinutes = 30): RedoRun | null {
  const m = jstMinutes(now);
  for (const [run, at] of [['first', REDO_POLICY.firstMailJst], ['final', REDO_POLICY.finalMailJst], ['publish', REDO_POLICY.publishJst]] as const)
    if (m >= hm(at) && m < hm(at) + windowMinutes) return run;
  return null;
}
/** `kept`: a story of a plan that was already published (a retry or a replacement of the same day): it stays, with the fresh ★ when
 * there is one, else its published ★ (Dec 8: the same day's own published stories are never dropped by a second read). */
export type PlanEntry = { id: string; stars: number; rizel?: { ja: string; en?: string; by?: string }; owner?: { picked?: boolean; stars?: boolean; rizel?: boolean; copy?: boolean }; edit?: { title?: string; summary?: string }; swappedIn?: { replaced: string | null }; kept?: boolean };
/** The final plan at 06:00 (pack §6.2): the owner's picks and edits from the first mail are kept (the owner's ★ when the owner set it,
 * else the ★ of the close); the service's own stories are re-starred on the close, dropped when they no longer qualify (null ★), and a
 * bigger story that came out between 01:00 and 06:00 replaces the smallest of the service's own stories (marked swappedIn). */
export function finalPlan(first: readonly PlanEntry[], fresh: readonly { id: string; stars: number | null; rizel?: PlanEntry['rizel'] }[], max: number = REDO_POLICY.maxStories): PlanEntry[] {
  // No first plan (the 01:00 run did not run): the final plan is the fresh one, nothing is marked as swapped in.
  if (!first.length) return fresh.filter(f => f.stars !== null).slice(0, max).map(f => ({ id: f.id, stars: f.stars as number, ...(f.rizel ? { rizel: f.rizel } : {}) }));
  const byId = new Map(fresh.map(f => [f.id, f]));
  const kept: PlanEntry[] = [];
  for (const e of first) {
    const f = byId.get(e.id), ownerStars = e.owner?.stars === true;
    if (e.owner?.picked || ownerStars || e.owner?.rizel || e.owner?.copy) { kept.push({ ...e, stars: ownerStars ? e.stars : (f?.stars ?? e.stars) }); continue; }
    if (f && f.stars !== null) kept.push({ ...e, stars: f.stars, rizel: e.rizel ?? f.rizel });
    else if (e.kept) kept.push({ ...e });
  }
  const taken = new Set(kept.map(e => e.id));
  const newer = fresh.filter(f => !taken.has(f.id) && f.stars !== null && !first.some(e => e.id === f.id)).sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0));
  const firstIds = new Set(first.map(e => e.id));
  // Stories of the first plan that no longer qualify leave room; fresh stories of the first candidates can fill it too.
  const refill = fresh.filter(f => !taken.has(f.id) && f.stars !== null && firstIds.has(f.id));
  for (const f of [...newer, ...refill]) {
    if (kept.length < max) { kept.push({ id: f.id, stars: f.stars as number, ...(f.rizel ? { rizel: f.rizel } : {}), ...(firstIds.has(f.id) ? {} : { swappedIn: { replaced: null } }) }); taken.add(f.id); continue; }
    if (firstIds.has(f.id)) continue;
    // Full: replace the smallest service story (never an owner's) when the new one is bigger.
    let at = -1;
    kept.forEach((e, i) => { if (!e.owner && !e.swappedIn && (at < 0 || e.stars < kept[at].stars)) at = i; });
    if (at >= 0 && (f.stars as number) > kept[at].stars) { const replaced = kept[at].id; kept[at] = { id: f.id, stars: f.stars as number, ...(f.rizel ? { rizel: f.rizel } : {}), swappedIn: { replaced } }; taken.add(f.id); }
  }
  return kept.slice(0, max).map(e => { if (!e.kept) return e; const rest = { ...e }; delete rest.kept; return rest; });
}

// ---- Wraps: what moved the market. ----
/** A market-close wrap headline (CNBC 「Stock market today」, AP 「How major US stock indexes fared」, Reuters 「Wall St」 closes,
 * MarketWatch / Yahoo Finance close wraps). */
export const WRAP_TITLE = /\b(?:stock market today|markets wrap|how major us stock indexes fared|wall st(?:reet)?\b.*\b(?:clos\w*|ends?|ended|finish\w*|rall\w*|fall\w*|fell|slid\w*|rise\w*|rose|gain\w*|drops?|dropped|record)|stocks? (?:close|closed|end|ended|finish|finished|settle|settled|rally|rallied|fall|fell|slide|slid|rise|rose|jump|jumped|drop|dropped|sink|sank)|dow,? s&p(?: 500)?,? (?:and |& )?nasdaq|s&p 500,? (?:dow|nasdaq)|nasdaq,? (?:dow|s&p)|(?:dow|s&p 500|nasdaq)(?: composite)? (?:closes|closed|ends|ended|finishes|finished|rallies|rallied|falls|fell|jumps|jumped|slides|slid|sinks|sank|rises|rose|gains|gained))\b/i;
/** Two index names and a move in one headline (「Dow clinches 6th straight day of gains as tech rally boosts Nasdaq, S&P 500」). */
const TWO_INDEXES = /\b(?:Dow|S&P(?: 500)?|Nasdaq)\b.*\b(?:Dow|S&P(?: 500)?|Nasdaq)\b/i;
const MOVE_WORD = /\b(?:gain\w*|ris\w*|rose|climb\w*|rall\w*|fall\w*|fell|drop\w*|slid\w*|sink\w*|sank|tumbl\w*|jump\w*|record|ends?|ended|close\w*|boost\w*|weigh\w*)\b/i;
/** A U.S. market wrap (another country's market wrap is neither evidence nor a story here). */
export const isWrapTitle = (t: string) => typeof t === 'string' && (WRAP_TITLE.test(t.normalize('NFKC')) || TWO_INDEXES.test(t) && MOVE_WORD.test(t)) && !isForeignMarketStory(t);
/** How strongly the wraps name a story (0–1): the share of the story's concrete words (companies, products, places, events) that the
 * wraps mention, with a named company counted twice. A search hint and the AI fallback, never a ★. */
export function wrapMention(title: string, wraps: readonly string[]): number {
  const text = wraps.join(' ').normalize('NFKC').toLowerCase();
  if (!text) return 0;
  const terms = storyTerms(title).filter(w => w.length >= 3).map(w => w.toLowerCase());
  const companies = namedCompanies(title);
  if (!terms.length && !companies.length) return 0;
  let hit = 0, all = 0;
  for (const w of terms) { all++; if (text.includes(w)) hit++; }
  for (const c of companies) { all += 2; if (text.includes(c.toLowerCase()) || namedCompanies(wraps.join(' ')).includes(c)) hit += 2; }
  return all ? Math.round(hit / all * 100) / 100 : 0;
}
/** The owner's answer window with the redesign (pack §6): from the first mail (01:00 JST) to the end of the JST day, also after the
 * publish (an edit then replaces the published day at once). */
export function redoAnswerOpen(day: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = now.getTime(), from = Date.parse(`${day}T${REDO_POLICY.firstMailJst}:00+09:00`), to = Date.parse(`${day}T00:00:00+09:00`) + 86400000;
  return t >= from && t < to;
}
/** The schedules to set on the Railway services at the switch (UTC; owner approval needed, not applied by this change):
 * the candidate service runs at 01:00 and (Dec 10) 06:30 JST, the publish service at 08:00 JST. */
export const REDO_CRON = Object.freeze({ candidates: '0 16 * * *', final: '30 21 * * *', publish: '0 23 * * *' });

// ---- What may be picked (backtest, Dec 2). ----
/** Sources that are not articles (YouTube videos were picked on Nov 19, Dec 1 and Dec 2). */
export function badSourceUrl(url: unknown): boolean {
  if (typeof url !== 'string') return true;
  try { const h = new URL(url).hostname.toLowerCase(); return /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(h); } catch { return true; }
}
/** Futures-only items (Dec 1): a headline about futures is not the session's news. */
export const FUTURES = /\bfutures?\b|先物/i;
const STOP = new Set(['the', 'and', 'for', 'its', 'new', 'but', 'are', 'was', 'has', 'not', 'all', 'out', 'off', 'per', 'now', 'set', 'say', 'see', 'sees', 'top', 'big', 'next', 'stock', 'stocks', 'shares', 'share', 'market', 'markets', 'after', 'amid', 'says', 'said', 'with', 'from', 'into', 'over', 'what', 'this', 'that', 'will', 'more', 'than', 'their', 'about', 'report', 'reports', 'news', 'today', 'week', 'investors', 'wall', 'street', 'rises', 'falls', 'rally', 'drop', 'gains', 'higher', 'lower', 'record', 'year', 'could', 'would', 'should', 'here', 'why', 'how']);
const keyWords = (t: string) => new Set((t.normalize('NFKC').toLowerCase().match(/[a-z][a-z'’-]{2,}/g) ?? []).map(w => w.replace(/['’]s$/, '')).filter(w => !STOP.has(w)));
/** Topics where every story is "the same event" for one day's edition (Nov 20: three Fed speakers were three picks). */
const ONE_PER_TOPIC = new Set(['rates', 'oil', 'tariff', 'retaliation', 'hormuz', 'recession', 'index', 'crash', 'crypto']);
/** Two stories about the same event or topic (one pick each day): the same event (risk-scope sameEvent), the same named company,
 * the same must-capture topic of the macro kind (rates, oil, tariffs…), or two or more shared key words of the headlines. */
export function sameTopic(a: { title: string; tickers?: readonly string[] }, b: { title: string; tickers?: readonly string[] }): boolean {
  if (sameEvent(a, b)) return true;
  const ca = new Set([...namedCompanies(a.title), ...(a.tickers ?? [])]), cb = [...namedCompanies(b.title), ...(b.tickers ?? [])];
  if (cb.some(x => ca.has(x))) return true;
  // Dec 8 (owner: Tesla −11%, NVDA −5.8% and Micron on one day): two DIFFERENT companies' own falls are two stories; the 'crash'
  // topic is one per day only for market-wide falls (a company story's plunge took the other companies' places).
  const companies = ca.size > 0 && cb.length > 0;
  const ta = new Set(priorityTopics(a.title).map(t => t.key).filter(k => ONE_PER_TOPIC.has(k) && !(companies && k === 'crash')));
  if (priorityTopics(b.title).some(t => ta.has(t.key))) return true;
  // Dec 9 (audit): two different named companies are never one topic by shared headline words (「Marvell raises outlook as AI data
  // center demand surges」 and 「Credo revenue jumps as AI connectivity demand surges」 shared "demand" and "surges", so only one of
  // the two measured results could be published on 12/2).
  if (companies) return false;
  const ka = keyWords(a.title); let shared = 0;
  for (const w of keyWords(b.title)) if (ka.has(w)) shared++;
  return shared >= 2;
}
const RESULTS = /\b(?:earnings|results|revenue|sales|guidance|forecast|outlook|quarter(?:ly)?|Q[1-4]|beats?|miss(?:es|ed)?|profit|EPS)\b|決算|売上高|業績|見通し/i;
/** A story is scored only against the session it reports (backtest, Dec 2: on Nov 26 three after-close stories about the previous
 * day's fall were scored against a +0.2% session). Published during the session: yes. Published outside it (after the previous close
 * or before the open): not when its headline states a market move (that move is the previous session's, or a pre-market one); and
 * from before the edition's own window (the carry-over) only a company's results. */
export function scoredOnOwnSession(c: { title: string; publishedAt: string }, session: string | null, editionFrom: number): boolean {
  if (!session) return false;
  const at = newsInstant(c.publishedAt);
  if (duringSession(at) === session) return true;
  if (headlineDirection(c.title) && storyScope(c.title) !== 'company') return false;
  if (at.getTime() < editionFrom) return storyScope(c.title) === 'company' && RESULTS.test(c.title.normalize('NFKC'));
  return true;
}

/** Other countries' markets (Dec 2 rerun: an Asia-market story took the NASDAQ-100's ★5): the gauge is about the U.S. market. */
/** Dec 9 (audit): the country had to be followed ANYWHERE later by a market word, so a U.S. company's own news that names a country
 * ("Nvidia halts H20 sales to China, shares drop", "Nvidia falls as China probe widens; chip stocks slide") was taken for another
 * country's market and dropped before the judgement. The country (or region) must now name the market itself: directly followed by
 * the market word, at most one sector word between ("Asian stocks", "Hong Kong tech shares", "China's equities", "Asia markets"). */
export const FOREIGN_MARKET = /\b(?:Nikkei|Topix|Hang Seng|Kospi|Sensex|Nifty|FTSE|DAX|CAC 40|Stoxx|Shanghai Composite)\b|\b(?:Asia(?:n)?|Asia-Pacific|Europe(?:an)?|Japan(?:ese)?|China|Chinese|Hong Kong|Shanghai|Shenzhen|Korea(?:n)?|Taiwan(?:ese)?|India(?:n)?|Australia(?:n)?|ASX|Emerging[- ]market)(?:['’]s)?\s+(?:(?:tech|chip|bank|property|auto|blue-chip|benchmark|stock|equity|technology|developed)\s+)?(?:stocks?|shares|markets?|equities|index|indices|indexes|bourses?|trading)\b|(?:アジア|欧州|日本|中国|香港|韓国|台湾|インド)(?:株|市場)|日経平均|ハンセン|上海総合/i;
export const isForeignMarketStory = (title: string) => typeof title === 'string' && FOREIGN_MARKET.test(title.normalize('NFKC'));
/** One Japanese form per name (Dec 2 rerun: 「黄仁勲」「黄氏」「Huang」「Jensen Huang」 in one edition). */
export const JA_NAMES: readonly [RegExp, string][] = [
  [/ジェン[セス]ン[・･ ]?フアン|黄仁勲|Jensen Huang|ジェンセン[・･ ]?ファン|ジェンスン[・･ ]?ファン/g, 'ジェンセン・フアン'],
  [/(?<!ジェンセン・)フアン(?=氏|CEO|最高経営責任者|は|が|の|と|、|。)|黄氏|Huang/g, 'ジェンセン・フアン'],
];
export function normalizeJaNames(text: string): string {
  if (typeof text !== 'string') return text;
  let t = text;
  for (const [re, to] of JA_NAMES) t = t.replace(re, to);
  return t;
}
