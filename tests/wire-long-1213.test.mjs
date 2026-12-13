import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WATCH_TICKERS, flashRows } from '../lib/research/flash-rows.ts';
import { freeFlashRows } from '../lib/research/free-flash.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const [ticker] = [...WATCH_TICKERS];
const longJa = '削除されたGitHubのバグ報告によると、バイドゥは6,144台の禁止されたエヌビディアB300 GPUでAIモデルをトレーニング ― 偽装された「B30Z」クラスターはDeepSeekのV3の3倍のチップを搭載';
const longEn = 'Baidu trained AI models on 6,144 banned Nvidia B300 GPUs, according to a deleted GitHub bug report';
const item = { id: 'w1', titleEn: longEn, titleJa: longJa, shortJa: 'バイドゥ、禁輸B300で学習か', shortEn: 'Baidu trained on banned B300s',
  summaryEn: 'A deleted bug report described a disguised cluster.', summaryJa: '削除されたバグ報告が偽装クラスターを記していた。',
  publisher: 'Tom\'s Hardware', origin: 'third-party', url: 'https://example.com/w1', publishedAt: '2026-12-13T01:00:00Z' };

test('a company headline row carries its one-line headline and summary in the shown language (wire-long-1213)', () => {
  const ja = flashRows({}, { [ticker]: [item] }, 'ja').find(row => row.id === 'wire:w1');
  assert.equal(ja.title, longJa);
  assert.equal(ja.short, item.shortJa);
  assert.equal(ja.summary, item.summaryJa);
  const en = flashRows({}, { [ticker]: [item] }, 'en').find(row => row.id === 'wire:w1');
  assert.equal(en.short, item.shortEn);
  assert.equal(en.summary, item.summaryEn);
  const bare = flashRows({}, { [ticker]: [{ ...item, shortJa: null, shortEn: undefined, summaryJa: undefined, summaryEn: undefined }] }, 'ja')[0];
  assert.equal('short' in bare, false);
  assert.equal('summary' in bare, false);
});

test('FREE keeps headlines only: the one-line headline stays, the summary goes', () => {
  const rows = flashRows({}, { [ticker]: [item] }, 'ja');
  const [free] = freeFlashRows(rows, Date.parse('2026-12-13T02:00:00Z'));
  assert.equal(free.short, item.shortJa);
  assert.equal(free.summary, undefined);
  assert.equal(free.body, undefined);
});

test('a headline folds at five lines or more, with the 注目トピック 「＋」, no "…" and no smaller text', () => {
  const component = read('../app/research/news/long-headline.tsx');
  const css = read('../app/research/news/long-headline.module.css');
  assert.match(component, /export const FOLD_LINES = 5;/);
  assert.match(component, /linesOf\(element\) >= FOLD_LINES/);
  assert.match(component, /summaryToggle\(open, ja\)/, "the topics page's toggle text and labels");
  assert.match(component, /className=\{styles\.topicMore\}/, "the topics page's button style");
  assert.match(component, /aria-expanded=\{open\}/);
  assert.doesNotMatch(component + css, /…|ellipsis|line-clamp|font-size/);
  assert.match(css, /\.cut\{[^}]*max-height:5\.25em[^}]*mask:/, 'three lines that fade out');
  assert.match(css, /\.short\{text-wrap:balance\}/, 'no orphan characters on the last line');
  const page = read('../app/research/news/flash-page.tsx');
  assert.match(page, /<LongHeadline lang=\{lang\} id=\{row\.id\} title=\{row\.title\} short=\{row\.short\} summary=\{full \? row\.summary : undefined\} \/>/);
});

test('a PRO row with story text folds too: one ＋ opens the full headline and the story text; four lines or fewer keep NewsStory', () => {
  const page = read('../app/research/news/flash-page.tsx');
  const branch = page.slice(page.indexOf(': full && row.body ?'), page.indexOf('</div>\n  </article>'));
  assert.match(branch, /^: full && row\.body \? <LongHeadline lang=\{lang\} id=\{row\.id\} title=\{row\.title\} short=\{row\.short\} summary=\{row\.summary\}/);
  assert.match(branch, /detail=\{storyOpening\(\{ label: "", title: row\.title, body: row\.body, publication: "", capDetail: true \}\)\}/, 'the same text the story ＋ opens');
  assert.match(branch, /fallback=\{<NewsStory lang=\{lang\} label="" title=\{row\.title\} body=\{row\.body\} publication="" capDetail \/>\}/, 'four lines or fewer: unchanged');
  const component = read('../app/research/news/long-headline.tsx');
  // Folded, NewsStory (and its ＋) is not drawn: the fold's own button is the row's only ＋.
  assert.match(component, /if \(!long\) return fallback !== undefined \? <div className=\{fold\.fold\}>\{measurer\}\{fallback\}<\/div>/);
  assert.equal((component.match(/<button /g) ?? []).length, 1);
  assert.match(component, /const copy = long \|\| fallback !== undefined;/, 'a row with a fallback is measured on the hidden full-width copy');
  assert.match(component, /\{detail && top !== null && <span className=\{`\$\{styles\.headline\} \$\{fold\.detail\}`\} lang=\{lang\}>\{detail\.opened\}<\/span>\}/);
  const story = read('../app/research/news/news-story.tsx');
  assert.match(story, /export function storyOpening\(/);
  assert.match(story, /const story = storyOpening\(\{ label, title, body, fullBody, publication, concise, capDetail \}\);\n  if \(!story\) return headlineOnly\(\);/, 'NewsStory opens exactly what storyOpening returns');
});
