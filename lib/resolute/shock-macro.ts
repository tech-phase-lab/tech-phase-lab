/** Major economic events in the Shock Gauge edition (owner, Dec 10: the 12/10 edition carried 「米連邦準備制度が利上げ方針を発表へ」, a
 * preview written before the FOMC decision, while the decision itself, a rate hike, was already out). Pure and browser-safe.
 *
 * - A major indicator or central-bank decision released inside the edition's window (FOMC, BOJ, CPI, the jobs report, PCE, GDP) is
 *   always in the edition, with the actual result: the site's own economic results (the feed's eventResults, read from the official
 *   pages by scripts/research/indicator_results.py, and the BLS / BEA official headlines the calendar files, economic_archive.py),
 *   and the newest article written after the event.
 * - Its headline states the facts plainly (the owner's example 「FOMCで0.25%利上げ。2027年も2回の利上げを示唆」; written 「…利上げ見通し」, a word RESOLUTE's font subset holds), never a preview or a teaser.
 * - A preview written before the result ("set to announce", 「発表へ」) is dropped once the result exists.
 * - ★: a central-bank policy change (a hike or a cut) is ★4 at least; a hold or another major indicator ★3 at least.
 * Fixed wording around numbers taken from the official result or from the article's own text; nothing is invented. */

export type MacroKind = 'fomc' | 'boj' | 'cpi' | 'jobs' | 'pce' | 'gdp';
export const MACRO_KINDS: readonly MacroKind[] = ['fomc', 'boj', 'cpi', 'jobs', 'pce', 'gdp'];
export type PolicyAction = 'raise' | 'lower' | 'maintain';
export type MacroPolicy = { action: PolicyAction; step: number | null; low: number | null; high: number | null };
export type MacroResult = {
  kind: MacroKind; id: string; releasedAt: string; url: string; source: string;
  /** The official result in Japanese and English (fixed wording around the official numbers). */
  resultJa: string; resultEn: string; detailJa: string;
  policy?: MacroPolicy;
};
const NFKC = (t: unknown) => typeof t === 'string' ? t.normalize('NFKC') : '';

// ---- Which event a headline is about. ----
/** Strict: the headline reports the event or its result (used to pick the article and to tell previews apart). */
const KIND_PATTERNS: [MacroKind, RegExp][] = [
  ['fomc', /\bFOMC\b|\b(?:Fed|Federal Reserve|Powell)\b.*\b(?:rates?|hikes?|hiking|cuts?|cutting|raises?|raising|lowers?|holds?|keeps?|leaves?|decision|policy|meeting|dot plot|projections?|outlook)\b|\b(?:rates?|hikes?|cuts?|decision|policy)\b.*\b(?:Fed|Federal Reserve)\b|連邦準備制度|FRB.*(?:金利|利上げ|利下げ|据え置)|FOMC/i],
  ['boj', /\b(?:BOJ|BoJ|Bank of Japan)\b.*\b(?:rates?|hikes?|cuts?|raises?|lowers?|holds?|keeps?|decision|policy|meeting)\b|日銀.*(?:金利|利上げ|利下げ|据え置|会合)/i],
  ['cpi', /\bCPI\b|\bconsumer prices?\b|\bconsumer price index\b|\binflation (?:report|data|reading|print)\b|消費者物価/i],
  ['jobs', /\bjobs report\b|\b(?:non-?farm )?payrolls?\b|\bemployment (?:report|situation)\b|\bunemployment rate\b|雇用統計|非農業部門/i],
  ['pce', /\bPCE\b|\bpersonal consumption expenditures?\b|個人消費支出/i],
  ['gdp', /\bGDP\b|\bgross domestic product\b|国内総生産/i],
];
export function macroKind(title: string): MacroKind | null {
  const t = NFKC(title);
  for (const [k, re] of KIND_PATTERNS) if (re.test(t)) return k;
  return null;
}
/** Loose: the headline names the event's body at all (「FRB、Nvidia、Micron？」 names the Fed): a pre-event article of this kind is a
 * preview once the result exists. */
const MENTION: Record<MacroKind, RegExp> = {
  fomc: /\b(?:FOMC|Fed|Federal Reserve|Powell)\b|連邦準備|FRB|パウエル/i,
  boj: /\b(?:BOJ|BoJ|Bank of Japan)\b|日銀|日本銀行/i,
  cpi: /\bCPI\b|\binflation\b|消費者物価|インフレ/i,
  jobs: /\bjobs\b|\bpayrolls?\b|雇用統計/i,
  pce: /\bPCE\b|個人消費支出/i,
  gdp: /\bGDP\b|国内総生産/i,
};
export const mentionsMacro = (title: string, kind: MacroKind) => MENTION[kind].test(NFKC(title));
/** A headline written before the event ("set to announce", "ahead of the Fed", 「発表へ」): never the edition's report of the result. */
export const PREVIEW = /\b(?:set to|poised to|expected to|likely to|seen (?:hiking|cutting|raising|holding|lowering)|will (?:announce|decide|hike|cut|raise|hold|lower|release|update|deliver)|ahead of|preview|what to (?:watch|expect)|looms?|awaits?|awaiting|braces? for|bracing for|week ahead|countdown to|on deck|in focus)\b|(?:発表|決定|公表|判断)へ|を控え|控える/i;
export const isPreviewHeadline = (title: string) => PREVIEW.test(NFKC(title));
/** The central bank's action as a post-event headline states it (BOJ, or the Fed without a stored result), else null. */
export function headlineAction(title: string): PolicyAction | null {
  const t = NFKC(title);
  if (isPreviewHeadline(t) || SPECULATIVE_ACTION.test(t)) return null;
  const bank = String.raw`(?:Fed|Federal Reserve|FOMC|BOJ|BoJ|Bank of Japan|ECB|European Central Bank|Bank of England|BOE)`;
  const verb = (v: string) => new RegExp(String.raw`\b${bank}\b[^.;:]{0,20}?\b(?:${v})\b[^.;:]{0,25}?\b(?:(?:interest|benchmark|policy|key) )?rates?\b`, 'i');
  if (verb('raises|raised|hikes|hiked|lifts|lifted|increases|increased').test(t) || /(?:日銀|FRB|FOMC)[^。]{0,10}利上げ(?:を決定|を決めた|に踏み切)/.test(t)) return 'raise';
  if (verb('cuts|cut|lowers|lowered|reduces|reduced|slashes|slashed').test(t) || /(?:日銀|FRB|FOMC)[^。]{0,10}利下げ(?:を決定|を決めた|に踏み切)/.test(t)) return 'lower';
  if (verb('holds|held|keeps|kept|leaves|left|pauses|paused').test(t) || /(?:日銀|FRB|FOMC)[^。]{0,10}(?:金利|政策金利)?を?据え置/.test(t)) return 'maintain';
  return null;
}
/** Words of a headline about what may happen, never a decision taken ("rate hike bets", "looming increase"). */
const SPECULATIVE_ACTION = /\b(?:bets?|odds|looming|could|may|might|seen|expected|likely|wagers?|pricing|priced|traders?|if)\b|観測|思惑|予想/i;

// ---- The site's own results. ----
const BLS_PATH: [MacroKind, RegExp][] = [['jobs', /\/news\.release\/archives\/empsit_\d{8}\.htm$/], ['cpi', /\/news\.release\/archives\/cpi_\d{8}\.htm$/]];
const PCE_PATH = /\/news\/20\d{2}\/personal-income-and-outlays-[a-z]+-20\d{2}/;
/** The FOMC decision from the stored result's Japanese wording (indicator_results.py fomc_payload: 「政策金利を0.25ポイント引き上げ（3.75〜4.00%）」). */
export function parsePolicy(resultJa: string): MacroPolicy | null {
  const t = NFKC(resultJa);
  const range = /([\d.]+)[〜~]([\d.]+)%/.exec(t), low = range ? Number(range[1]) : null, high = range ? Number(range[2]) : null;
  const step = /([\d.]+)ポイント/.exec(t), n = step ? Number(step[1]) : null;
  if (/引き上げ/.test(t)) return { action: 'raise', step: n, low, high };
  if (/引き下げ/.test(t)) return { action: 'lower', step: n, low, high };
  if (/据え置/.test(t)) return { action: 'maintain', step: null, low, high };
  return null;
}
type FeedLike = { eventResults?: unknown; officialUpdates?: unknown };
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
/** The major results the site holds (the feed's eventResults, the official BLS / BEA headlines), newest first. */
export function macroResultsFromFeed(feed: FeedLike | null | undefined): MacroResult[] {
  const out: MacroResult[] = [];
  for (const raw of Array.isArray(feed?.eventResults) ? feed.eventResults as Record<string, unknown>[] : []) {
    const id = str(raw?.id), kind = (id.split('-')[0] as MacroKind), url = str(raw?.sourceUrl), at = str(raw?.releasedAt);
    if (!['fomc', 'gdp', 'cpi', 'jobs', 'pce', 'boj'].includes(kind) || !/^https:\/\//.test(url) || !Number.isFinite(Date.parse(at)) || !str(raw?.resultJa)) continue;
    const r: MacroResult = { kind, id, releasedAt: new Date(at).toISOString(), url, source: str(raw?.sourceName) || 'Official', resultJa: str(raw.resultJa), resultEn: str(raw.resultEn), detailJa: str(raw.detailJa) };
    if (kind === 'fomc' || kind === 'boj') { const p = parsePolicy(r.resultJa); if (!p) continue; r.policy = p; }
    out.push(r);
  }
  for (const raw of Array.isArray(feed?.officialUpdates) ? feed.officialUpdates as Record<string, unknown>[] : []) {
    const url = str(raw?.url), ja = str(raw?.translationJa), en = str(raw?.title), at = str(raw?.publishedAt), publisher = str(raw?.publisher);
    if (!ja || !Number.isFinite(Date.parse(at))) continue;
    let host = '', path = '';
    try { const u = new URL(url); if (u.protocol !== 'https:') continue; host = u.hostname; path = u.pathname; } catch { continue; }
    let kind: MacroKind | null = null;
    if (host === 'www.bls.gov' && publisher === 'BLS') kind = BLS_PATH.find(([, re]) => re.test(path))?.[0] ?? null;
    if (host === 'www.bea.gov' && publisher === 'BEA' && PCE_PATH.test(path)) kind = 'pce';
    if (!kind) continue;
    const id = `${kind}-${new Date(at).toISOString().slice(0, 10)}`;
    if (out.some(r => r.kind === kind && Math.abs(Date.parse(r.releasedAt) - Date.parse(at)) < 36 * 3600000)) continue;
    out.push({ kind, id, releasedAt: new Date(at).toISOString(), url, source: publisher, resultJa: ja, resultEn: en, detailJa: '' });
  }
  return out.sort((a, b) => Date.parse(b.releasedAt) - Date.parse(a.releasedAt));
}

// ---- The facts as a headline. ----
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, a: 1, an: 1, another: 1 };
/** The forward guidance an after-event article states ("signaled two more rate hikes in 2027" → 「2027年も2回の利上げを示唆」), read
 * from the article's own words only; null when it says nothing plainly. */
export function policyGuidance(text: string, action: PolicyAction | null = null): string | null {
  const t = NFKC(text);
  const m = /\b(?:signal(?:s|ed|led|ing)?|project(?:s|ed|ing)?|pencil(?:s|ed|led)? in|penciled in|see(?:s|ing)?|indicat(?:es|ed|ing)|forecast(?:s|ed|ing)?|expect(?:s|ed|ing)?|point(?:s|ed)? to)\s+(one|two|three|four|five|six|a|an|another|\d)\s+(?:more\s+|additional\s+|further\s+)?(?:quarter-point\s+)?(?:rate\s+|interest[- ]rate\s+)?(hikes?|increases?|cuts?|reductions?)\s+(?:in|for|during|next year,? in)\s+(20\d\d)\b/i.exec(t);
  if (!m) return null;
  const n = /^\d$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()];
  if (!n || n > 6) return null;
  const up = /hike|increase/i.test(m[2]), word = up ? '利上げ' : '利下げ';
  const same = action === (up ? 'raise' : 'lower');
  return `${m[3]}年${same ? 'も' : 'は'}${n}回の${word}見通し`;
}
const pct = (n: number | null) => n === null ? '' : String(Number(n.toFixed(2)));
/** The plain factual headline of a result (at most MACRO_TITLE_MAX characters). */
export const MACRO_TITLE_MAX = 40;
export function macroTitle(r: Pick<MacroResult, 'kind' | 'resultJa' | 'policy'>, guidance: string | null = null): string {
  const bank = r.kind === 'boj' ? '日銀' : 'FOMC';
  let head: string;
  if (r.policy) {
    const p = r.policy, range = p.low !== null && p.high !== null ? `${p.low.toFixed(2)}〜${p.high.toFixed(2)}%` : '';
    head = p.action === 'maintain' ? `${bank}で金利据え置き${range ? `、${range}を維持` : ''}`
      : `${bank}で${p.step ? `${pct(p.step)}%` : ''}${p.action === 'raise' ? '利上げ' : '利下げ'}`;
  } else {
    // 「米国11月CPI：総合 前月比+0.3%・前年比+2.9%／コア …」 → 「米国11月CPI、前月比+0.3%・前年比+2.9%」.
    const t = NFKC(r.resultJa), at = t.search(/[：:]/);
    const label = at > 0 ? t.slice(0, at) : t, rest = at > 0 ? t.slice(at + 1) : '';
    const parts = rest.split(/[／/]/).map(x => x.replace(/^\s*総合\s*/, '').replace(/\s+/g, '')).filter(Boolean);
    const first = parts[0] ?? '';
    head = [`${label}、${parts.slice(0, 2).join('・')}`, `${label}、${first}`, `${label}、${first.split('・')[0]}`, label].find(h => [...h].length <= MACRO_TITLE_MAX && !/[()（）]/.test(h)) ?? label;
    if (!first) head = label;
  }
  const full = guidance ? `${head}。${guidance}` : head;
  return [...full].length <= MACRO_TITLE_MAX ? full : head;
}
/** The plain summary of a result (official wording, the guidance read from the article, no evaluation). */
export function macroContent(r: MacroResult, guidance: string | null = null, when: string = ''): string {
  if (r.policy) {
    const p = r.policy, bank = r.kind === 'boj' ? '日銀は金融政策決定会合' : 'FRBはFOMC';
    const range = p.low !== null && p.high !== null ? `${p.low.toFixed(2)}〜${p.high.toFixed(2)}%` : '';
    const act = p.action === 'maintain' ? `政策金利を${range ? `${range}に` : ''}据え置きました`
      : `政策金利を${p.step ? `${pct(p.step)}%` : ''}${p.action === 'raise' ? '引き上げ' : '引き下げ'}${range ? `、${range}としました` : 'ました'}`;
    const vote = /賛成\d+・反対\d+の採決でした。/.exec(r.detailJa)?.[0] ?? '';
    return `${when ? `${when}、` : ''}${bank}で${act}。${vote}${guidance ? `${guidance}を示しました。` : ''}`;
  }
  return `${r.source}の発表によると、${NFKC(r.resultJa).replace(/[：:]\s*/, 'は').replace(/\s*[／/]\s*/g, '、').replace(/総合\s+/g, '総合').replace(/コア\s+/g, 'コア')}でした。`;
}

// ---- ★ (owner, Dec 10: never from the index move alone). ----
/** The least ★ of a major event: a central-bank policy change ★4, a hold or another major indicator ★3. */
export function macroMinStars(kind: MacroKind, action: PolicyAction | null = null): number {
  if ((kind === 'fomc' || kind === 'boj') && (action === 'raise' || action === 'lower')) return 4;
  return 3;
}

// ---- The edition's major events. ----
export type MacroStory = { id: string; title: string; publishedAt: string; body?: string };
export type MacroEvent<T extends MacroStory> = {
  kind: MacroKind; result: MacroResult | null; action: PolicyAction | null; article: T | null; guidance: string | null;
  /** The pre-event and same-event stories this event replaces (never picked on their own). */
  covered: T[]; minStars: number;
};
/** The major events released in [from, to]: each with its result (when the site holds it), the best after-event article (the newest
 * with the most text that reports the event and is not a preview), the guidance it states, and the stories it covers (the previews
 * of the event published before the result, and the other after-event reports of it). A central-bank decision the site holds no
 * result for is taken from an after-event headline that states the action (BOJ). */
export function macroEvents<T extends MacroStory>({ feed, stories, from, to }: { feed: FeedLike | null | undefined; stories: readonly T[]; from: number; to: number }): MacroEvent<T>[] {
  const results = macroResultsFromFeed(feed).filter(r => { const t = Date.parse(r.releasedAt); return t >= from && t <= to; });
  const out: MacroEvent<T>[] = [];
  for (const kind of MACRO_KINDS) {
    const result = results.find(r => r.kind === kind) ?? null;
    const at = result ? Date.parse(result.releasedAt) : null;
    const after = (c: T) => macroKind(c.title) === kind && !isPreviewHeadline(c.title) && (at === null || Date.parse(c.publishedAt) >= at);
    let reports = stories.filter(after);
    let action: PolicyAction | null = result?.policy?.action ?? null;
    if (!result) {
      if (kind !== 'fomc' && kind !== 'boj') continue;
      reports = reports.filter(c => headlineAction(c.title) !== null);
      if (!reports.length) continue;
      action = headlineAction(reports[0].title);
    }
    const article = [...reports].sort((a, b) => (Number(!!policyGuidance(`${b.title} ${b.body ?? ''}`)) - Number(!!policyGuidance(`${a.title} ${a.body ?? ''}`)))
      || ((b.body ?? '').length >= 400 ? 1 : 0) - ((a.body ?? '').length >= 400 ? 1 : 0) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0] ?? null;
    const guidance = action && action !== 'maintain' || kind === 'fomc' || kind === 'boj' ? reports.map(c => policyGuidance(`${c.title} ${c.body ?? ''}`, action)).find(Boolean) ?? null : null;
    const covered = stories.filter(c => c !== article && (reports.includes(c) || mentionsMacro(c.title, kind) && (at !== null ? Date.parse(c.publishedAt) < at : isPreviewHeadline(c.title))));
    out.push({ kind, result, action, article, guidance, covered, minStars: macroMinStars(kind, action) });
  }
  return out;
}

// ---- Teaser headlines (owner, Dec 10: 「FRB、Nvidia、Micron？株式市場は一波乱の様相」). ----
/** A headline that teases instead of stating what happened: a question, 「〜の様相」, 「〜か」, a preview 「発表へ」. */
export const TEASER_TITLE = /[？?]|様相|波乱|どうなる|行方|の思惑|か$|(?:発表|決定|公表|開始)へ/;
export const isTeaserTitle = (title: string) => TEASER_TITLE.test(NFKC(title).trim());

// ---- The ★ table (owner, Dec 10, shock-rebuild-1210 §3: by the kind of news and the measured move, never by the operator). ----
/** The proposal shown to the owner (decided by the owner before the switch):
 *  - a policy-rate change (hike or cut): ★4; ★5 when the NASDAQ-100 or the chip index moved ±2% or more that session;
 *  - a hold: ★3 when the projections (dots) changed plainly (the after-event article states the new path), else ★2;
 *  - CPI, the jobs report, PCE, GDP: ★3 when the market moved ±1% or more that session (the measured sign of a surprise: the site has
 *    no consensus numbers), else ★2;
 *  - a big company's results: the stock's move after the results (the after-hours move stated by the article for a report after the
 *    close, else the session's close) ±8% ★4, ±4% ★3, else ★2; +1 when the chip index moved ±2% or more, ★4 at most;
 *  - other single-company news: the owner-approved bands of Dec 9 (★2 under 5%, ★3 from 5%, ★4 from 10%), ★3 at most without a
 *    concrete event;
 *  - ★5 only on the rare days the market itself broke or surged (the NASDAQ-100 close ±5%, unchanged). */
export const STAR_TABLE = Object.freeze({ policyChange: 4, policyChangeBigDay: 5, bigDayMove: 2, holdWithDots: 3, hold: 2, indicatorMoved: 3, indicator: 2, indicatorMove: 1,
  earnings: Object.freeze({ bands: Object.freeze([4, 8]), min: 2, max: 4, sectorBonusMove: 2 }) });
const absMax = (...v: (number | null | undefined)[]) => Math.max(0, ...v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).map(Math.abs));
/** The ★ of a major event from the table. `ndx` / `sox`: the session's closes in % (null when not measured: a weekend edition uses
 * the kind only). */
export function macroStars(kind: MacroKind, action: PolicyAction | null, { ndx = null, sox = null, guidance = null }: { ndx?: number | null; sox?: number | null; guidance?: string | null } = {}): number {
  const move = absMax(ndx, sox);
  if ((kind === 'fomc' || kind === 'boj') && (action === 'raise' || action === 'lower')) return move >= STAR_TABLE.bigDayMove ? STAR_TABLE.policyChangeBigDay : STAR_TABLE.policyChange;
  if (kind === 'fomc' || kind === 'boj') return guidance ? STAR_TABLE.holdWithDots : STAR_TABLE.hold;
  return move >= STAR_TABLE.indicatorMove ? STAR_TABLE.indicatorMoved : STAR_TABLE.indicator;
}
/** The ★ of a company's results: the move after the results (signed %, null when not known) and the chip index's close. */
export function earningsStars(move: number | null, { sox = null }: { sox?: number | null } = {}): number | null {
  if (typeof move !== 'number' || !Number.isFinite(move)) return null;
  const e = STAR_TABLE.earnings;
  let s = e.min;
  for (const b of e.bands) if (Math.abs(move) >= b) s++;
  if (absMax(sox) >= e.sectorBonusMove) s++;
  return Math.min(e.max, s);
}
/** A results story: the headline reports a company's results or guidance (not a preview). */
const RESULTS_WORDS = /\b(?:earnings|results|revenue|sales|guidance|forecasts?|outlook|quarter(?:ly)?|Q[1-4]|beats?|miss(?:es|ed)?|profit|EPS)\b|決算|売上高|業績|ガイダンス/i;
export const isResultsStory = (title: string) => RESULTS_WORDS.test(NFKC(title)) && !isPreviewHeadline(title) && !/\b(?:ahead of|preview|what to expect|before)\b|発表前/i.test(NFKC(title));
/** The after-hours / pre-market move an article states for the stock ("shares fell 9% after hours", "down 7.5% in extended trading"),
 * signed; null when it states none. */
export function statedAfterHoursMove(text: string): number | null {
  const t = NFKC(text);
  const re = /\b(?:shares?|stock)\b[^.]{0,40}?\b(fell|falls?|falling|dropped|drops?|dropping|slid|slides|sank|sinks?|sinking|tumbl\w*|plung\w*|lost|loses|losing|declin\w*|down|rose|rise|rises|rising|edged? (?:up|higher)|jump\w*|surg\w*|soar\w*|climb\w*|gain\w*|rall\w*|up)\b[^.]{0,20}?(\d{1,2}(?:\.\d+)?)\s*%[^.]{0,40}?\b(?:after[- ]hours|extended trading|after the (?:bell|close)|late trading|pre-?market)\b/i;
  const m = re.exec(t);
  if (!m) return null;
  const down = /fell|fall|drop|slid|sank|sink|tumbl|plung|lost|loses|losing|declin|down/i.test(m[1]);
  return (down ? -1 : 1) * Number(m[2]);
}
/** A results story that must be in the edition (owner, Dec 10 §2-2): the move after the results is ±8% or more, or ±5% or more for a
 * big company (`big`: the largest ~50 by market value; the mega-caps and big-tech list stand in for it). */
export function earningsPriority(move: number | null, big: boolean): boolean {
  if (typeof move !== 'number' || !Number.isFinite(move)) return false;
  return Math.abs(move) >= 8 || big && Math.abs(move) >= 5;
}
