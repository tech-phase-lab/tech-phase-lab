// Names and terms every translation keeps (owner, Dec 13: 「誤翻訳はマジで気をつけて…クレームは絶対にさけなきゃいけない」). The same list
// as the Python translators (scripts/research/translation_entities.py): lib/research/translation-glossary.json. The audited mistakes —
// Barclays as バンク・オブ・アメリカ (P01), Fei-Fei Li as 費飛 (P23), "CPA brief" as CPAブリーフ (F02), Treasuries as 財務省債 (F03) and
// 3四半期 for 第3四半期 — are rejected here and listed in every prompt as do / don't examples.
import { readFileSync } from 'node:fs';

export type GlossaryEntity = { key: string; en: string[]; ja: string[]; bad?: string[]; audit?: string };
export type GlossaryTerm = { key: string; en: string; ja: string[]; bad?: string[]; badPattern?: string; prompt?: string; audit?: string };
export type EntityIssue = { kind: 'wrong' | 'bad' | 'missing'; key: string; text: string };

let loaded: { entities: GlossaryEntity[]; glossary: GlossaryTerm[] } | null = null;
export function translationGlossary(): { entities: GlossaryEntity[]; glossary: GlossaryTerm[] } {
  if (loaded) return loaded;
  try {
    const data = JSON.parse(readFileSync(new URL('./translation-glossary.json', import.meta.url), 'utf8'));
    loaded = { entities: Array.isArray(data.entities) ? data.entities : [], glossary: Array.isArray(data.glossary) ? data.glossary : [] };
  } catch {
    loaded = { entities: [], glossary: [] };
  }
  return loaded;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KANA = 'ァ-ヿ';
const latin = (name: string, text: string) => new RegExp(`(?<![A-Za-z0-9])${esc(name)}(?![A-Za-z0-9])`).test(text);
const kana = (name: string, text: string) => new RegExp(`[${KANA}]`).test(name[0] ?? '') ? new RegExp(`(?<![${KANA}])${esc(name)}(?![${KANA}])`).test(text) : text.includes(name);
// Named in either script (a check of both spellings, not a language fallback).
const latinNamed = (e: GlossaryEntity, text: string) => e.en.some(n => latin(n, text));
const kanaNamed = (e: GlossaryEntity, text: string) => e.ja.some(n => kana(n, text));
// A person's surname alone counts as naming them (「フアン氏」 for Jensen Huang): the part after the last ・.
const surnameNamed = (e: GlossaryEntity, text: string) => e.ja.some(n => n.includes('・') && [...(n.split('・').pop() ?? '')].length >= 2 && kana(n.split('・').pop() as string, text));
const named = (e: GlossaryEntity, text: string) => latinNamed(e, text) || kanaNamed(e, text) || surnameNamed(e, text);
const jaNamed = (e: GlossaryEntity, text: string) => e.ja.some(n => /[^\x00-\x7f]/.test(n) && kana(n, text));

/** What is wrong with the Japanese ``ja`` for the English ``en`` (either may be the source): a listed name the other text does not
 * name ('wrong': Bank of America for Barclays), a listed wrong rendering ('bad': 費飛, 財務省債, CPAブリーフ, 3四半期) and, with
 * ``kept`` (a headline or a full translation), a listed entity the other text names that this one drops ('missing'). */
export function entityIssues(ja: string, en: string, { kept = false }: { kept?: boolean } = {}): EntityIssue[] {
  const j = typeof ja === 'string' ? ja : '', e = typeof en === 'string' ? en : '';
  const out: EntityIssue[] = [];
  const g = translationGlossary();
  for (const x of g.entities) {
    for (const b of x.bad ?? []) if (b && j.includes(b)) out.push({ kind: 'bad', key: x.key, text: b });
    if (jaNamed(x, j) && !named(x, e)) out.push({ kind: 'wrong', key: x.key, text: x.ja.find(n => kana(n, j)) ?? x.ja[0] });
    else if (kept && named(x, e) && !named(x, j)) out.push({ kind: 'missing', key: x.key, text: x.en.find(n => latin(n, e)) ?? x.en[0] });
  }
  for (const t of g.glossary) {
    for (const b of t.bad ?? []) if (b && j.includes(b)) out.push({ kind: 'bad', key: t.key, text: b });
    if (t.badPattern) { const m = j.match(new RegExp(t.badPattern, 'u')); if (m) out.push({ kind: 'bad', key: t.key, text: m[0] }); }
  }
  return out;
}

/** The fix for a retry, naming the entities (「Barclays = バークレイズ」「not バンク・オブ・アメリカ」「財務省債 → 米国債」). */
export function entityRetryInstruction(issues: readonly EntityIssue[]): string {
  const g = translationGlossary();
  const all: (GlossaryEntity | GlossaryTerm)[] = [...g.entities, ...g.glossary];
  const parts = issues.map(i => {
    const x = all.find(y => y.key === i.key), good = i.key === 'quarter' && i.kind === 'bad' ? `第${i.text.replace(/^第/, '')}` : x?.ja?.[0] ?? '';
    return i.kind === 'missing' ? `the source names ${i.text}: write it as ${good || i.text}` : i.kind === 'wrong' ? `${i.text} is not in the source: never write it` : `never write ${i.text}${good ? `; write ${good}` : ''}`;
  });
  return ` ENTITY RETRY (owner: a wrong name is the worst error): the previous translation got these names or terms wrong: ${[...new Set(parts)].join('; ')}. Keep every company, bank, person and institution exactly as the source names it.`;
}

/** The do / don't list every translation prompt carries (owner, Dec 13). */
export function entityPromptLine(): string {
  const g = translationGlossary();
  // Only the names with a known wrong rendering or an audit (the checks cover every listed name; AI cost, owner Nov 28).
  const taught = (e: GlossaryEntity) => Boolean(e.bad?.length) || Boolean(e.audit);
  const names = g.entities.filter(e => e.ja[0] && e.ja[0] !== e.en[0] && taught(e)).map(e => `${e.en[0]} = ${e.ja[0]}${e.bad?.length ? ` (never ${e.bad.join(' / ')})` : ''}`);
  const terms = g.glossary.filter(t => t.prompt).map(t => `${t.prompt}${t.bad?.length ? ` (never ${t.bad.join(' / ')})` : ''}`);
  return ` NAMES AND TERMS (a wrong name is the worst error: never swap one company, bank or person for another, never write a person in kanji from a romanised name, keep every company, bank, person and institution the source names): ${names.join('; ')}; Bank of America = バンク・オブ・アメリカ. TERMS: ${terms.join('; ')}. Examples of past mistakes: Barclays is never バンク・オブ・アメリカ; Fei-Fei Li is フェイフェイ・リー, never 費飛; a CPA is 公認会計士, never CPAブリーフ; Treasuries are 米国債, never 財務省債; Q3 is 第3四半期, never 3四半期.`;
}

/** TRANSLATION_ENTITY_MISMATCH: kinds and entity keys only (no copy). */
export function entityMismatchLog(issues: readonly EntityIssue[], lane: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ event: 'TRANSLATION_ENTITY_MISMATCH', lane, issues: issues.slice(0, 6).map(i => [i.kind, i.key]), ...extra });
}
