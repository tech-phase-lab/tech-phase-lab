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

// Owner, Dec 13 (「MarketWatch（report）」): the card shows the publisher as 出どころ, so the label carries no machine suffix such as
// （report） and 内容 does not open by naming the same publisher again. Each cleanup keeps the original text whenever its result would
// be empty, so an article is never dropped, emptied or hidden by it.
const MACHINE_SUFFIX = /\s*[（(]\s*(?:report|analysis|opinion|official|sns|commentary|editorial)\s*[）)]/gi;
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 出どころ without a machine suffix: 「MarketWatch（report）」 → 「MarketWatch」. */
export function cleanSourceLabel(source: string): string {
  if (typeof source !== 'string') return source;
  const t = source.replace(MACHINE_SUFFIX, '').trim();
  return t || source;
}
/** 内容 without a machine suffix and without a leading 「<source>（…）は、」「<source>は、」「<source>によると、」 that names the same
 * publisher as 出どころ. 「Xは、…と報じました。」 becomes 「…と報じられています。」 (the sentence keeps its reporting frame); a leading
 * 「Xによると、」 is dropped. Another publisher, or a result that would be empty, leaves the text as it is. */
export function stripSourceLead(content: string, source: string): string {
  if (typeof content !== 'string') return content;
  const t = content.replace(MACHINE_SUFFIX, '');
  if (!t.trim()) return content;
  const name = typeof source === 'string' ? cleanSourceLabel(source).trim() : '';
  if (!name) return t;
  const m = t.match(new RegExp(`^(\\s*(?:また、)?${escapeRe(name)}(?:\\s*[（(][^（）()]{1,20}[）)])?\\s*)(は、?|によると、?|によれば、?)`, 'i'));
  if (!m) return t;
  let rest = t.slice(m[0].length);
  if (m[2].startsWith('は')) {
    const end = rest.indexOf('。');
    if (end > 0) {
      const first = rest.slice(0, end).replace(/と(報じ|伝え)ました$/u, 'と$1られています').replace(/と報道しました$/u, 'と報道されています');
      rest = first + rest.slice(end);
    }
  }
  return rest.trim() ? rest : t;
}

/** The fixes a rule can make (no fact changes): jargon, quoted day words, a repeated 「〜によると、」 of a source already named, and
 * (given 出どころ) a leading mention of that same publisher (stripSourceLead). */
export function repairSummaryStyle(text: string, source?: string): string {
  if (typeof text !== 'string') return text;
  let t = typeof source === 'string' ? stripSourceLead(text, source) : text;
  for (const [re, to] of SUMMARY_JARGON) t = t.replace(re, to);
  t = t.replace(QUOTED_DAY, '$1');
  const sentences = SENTENCES(t);
  const named = new Set<string>(typeof source === 'string' && cleanSourceLabel(source).trim() ? [cleanSourceLabel(source).trim()] : []);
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
  const r = out.join('');
  return r.trim() ? r : text;
}

/** The rule for the summary prompt (both models). */
export const SUMMARY_STYLE_RULE = ' Japanese style (owner): name the source once only (never 「Xは…と報じました。Xによると…」); do not end two sentences with'
  + ' a reporting verb (報じました / 伝えました / 明らかにしました / 発表しました) — state the facts directly; the card shows the publisher separately,'
  + ' so the source field is the publisher\'s name only (never a suffix such as (report)) and the content never opens with the publisher\'s name'
  + ' (never 「MarketWatchは、…と報じました」 or 「MarketWatchによると、」); never put a'
  + ' weekday or a date word in quotes (金曜日, not 「金曜日」); write plain Japanese instead of katakana jargon (index reconstitution ='
  + ' 銘柄入れ替え, never リコンスティテューション; constituents = 構成銘柄).';
