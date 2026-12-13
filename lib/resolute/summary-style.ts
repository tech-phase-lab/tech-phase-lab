// The Shock Gauge summary's style (owner, Dec 13, on 「アンソロピックとコアウィーブ、ナスダック100入替」: 「Bloombergは…報じました。
// Bloombergによると、指数の監督機関が「金曜日」に明らかにしました。」 plus the closing question inside 内容 — 「AIっぽい、お金を払う価値がない」).
// summaryStyleIssues finds: the same source attributed twice ('double-source'), two sentences that both end in a reporting verb
// ('repeated-ending'), a weekday or day word in quotes ('quoted-day') and untranslated katakana jargon ('jargon').
// repairSummaryStyle fixes what a rule can fix without changing a fact: the jargon (リコンスティテューション → 銘柄入れ替え), the quotes
// around a day word, and a second 「〜によると、」 for a source already named.

/** Katakana jargon and its plain Japanese. */
export const SUMMARY_JARGON: readonly (readonly [RegExp, string])[] = [
  [/リコンスティテューション/g, '銘柄入れ替え'],
  [/リコンスティチューション/g, '銘柄入れ替え'],
  [/コンスティチュエント|コンスティテュエント/g, '構成銘柄'],
  [/リシャッフル/g, '入れ替え'],
  [/ガイダンス・レンジ/g, '見通しの幅'],
  [/ヘッドカウント/g, '従業員数'],
];
const DAY_WORD = '(?:[月火水木金土日]曜日?|今日|昨日|明日|週末|今週|先週|来週)';
const QUOTED_DAY = new RegExp(`「(${DAY_WORD})」`, 'g');
const REPORT_END = /(?:報じ|伝え|明らかにし|発表し|報道し|述べ)ました$/;
const SENTENCES = (t: string) => t.split(/(?<=[。！？!?])|\n/u).map(s => s.trim()).filter(Boolean);
/** The source a sentence attributes to: 「Bloombergは、…報じました」「Bloombergによると、…」「ロイター通信が伝えた」. */
const SOURCE = /^(?:また、)?([A-Za-z][A-Za-z0-9&.' -]{1,40}?|[ァ-ヿ]{2,20}(?:通信|社)?|[一-龠]{2,8}(?:通信|新聞|社)?)(?:は、?|によると、?|によれば、?|が)/;

export function summaryStyleIssues(text: string): string[] {
  const t = typeof text === 'string' ? text.normalize('NFKC') : '';
  const codes: string[] = [];
  const sentences = SENTENCES(t);
  const sources = sentences.map(s => s.match(SOURCE)?.[1]?.trim() ?? null);
  const seen = new Set<string>();
  for (const s of sources) { if (!s) continue; if (seen.has(s)) { codes.push('double-source'); break; } seen.add(s); }
  for (let i = 1; i < sentences.length; i++) {
    const a = sentences[i - 1].replace(/[。！？!?]+$/u, ''), b = sentences[i].replace(/[。！？!?]+$/u, '');
    if (REPORT_END.test(a) && REPORT_END.test(b)) { codes.push('repeated-ending'); break; }
  }
  if (new RegExp(`「${DAY_WORD}」`).test(t)) codes.push('quoted-day');
  if (SUMMARY_JARGON.some(([re]) => new RegExp(re.source).test(t))) codes.push('jargon');
  return codes;
}

/** The fixes a rule can make (no fact changes): jargon, quoted day words, a repeated 「〜によると、」 of a source already named. */
export function repairSummaryStyle(text: string): string {
  if (typeof text !== 'string') return text;
  let t = text;
  for (const [re, to] of SUMMARY_JARGON) t = t.replace(re, to);
  t = t.replace(QUOTED_DAY, '$1');
  const sentences = SENTENCES(t);
  const named = new Set<string>();
  const out = sentences.map(s => {
    const m = s.match(SOURCE), src = m?.[1]?.trim();
    if (src && named.has(src) && /^(?:また、)?\S+?(?:によると|によれば)[、]?/.test(s)) return s.replace(/^(?:また、)?\S+?(?:によると|によれば)[、]?/, '');
    if (src) named.add(src);
    return s;
  });
  // 「Sは、…と報じました。Xが<いつ>に明らかにしました。」 (two reporting endings, the second only says who and when): one sentence,
  // 「Sによると、Xは<いつ>、…と明らかにしました。」 — the same facts, the reporting verb once.
  for (let i = out.length - 1; i > 0; i--) {
    const prev = out[i - 1].match(/^([^、。]{1,40}?)は、?(.+)と(?:報じ|伝え)ました。$/u), cur = out[i].match(/^([^、。]{1,30}?)が([^、。]{1,15}?)に(明らかにし|発表し|述べ)ました。$/u);
    if (prev && cur) { out.splice(i - 1, 2, `${prev[1]}によると、${cur[1]}は${cur[2]}、${prev[2]}と${cur[3]}ました。`); }
  }
  return out.join('');
}

/** The rule for the summary prompt (both models). */
export const SUMMARY_STYLE_RULE = ' Japanese style (owner): name the source once only (never 「Xは…と報じました。Xによると…」); do not end two sentences with'
  + ' a reporting verb (報じました / 伝えました / 明らかにしました / 発表しました) — say who reported it once and state the facts directly; never put a'
  + ' weekday or a date word in quotes (金曜日, not 「金曜日」); write plain Japanese instead of katakana jargon (index reconstitution ='
  + ' 銘柄入れ替え, never リコンスティテューション; constituents = 構成銘柄).';
