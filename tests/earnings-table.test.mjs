import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { earningsTable, headline, moneyJa, postable } from '../lib/research/earnings-table.ts';
import { buildXPost } from '../lib/research/x-post-copy.ts';
import { parseResultBriefs } from '../lib/research/market-results.ts';

// CrowdStrike Q2 FY2027 as the issuer flash stores it (tests/fixtures/crwd-results-q2fy27.txt through issuer_result_flash + release_extras)
const f = (key, ja, en, value, comparisons) => ({ key, ja, en, value, ...(comparisons ? { comparisons } : {}) });
const crwd = [
  f('revenue', '売上高', 'Revenue', '$1.470897B', { yearAgo: '$1.168952B' }),
  f('eps', 'EPS（希薄化後）', 'Diluted EPS', '$0.01', { yearAgo: '$-0.07' }),
  f('net-income', '純損益', 'Net income / (loss)', '$5.306M', { yearAgo: '$-70.153M' }),
  f('operating-income', '営業損益', 'Operating income / (loss)', '$-33.232M', { yearAgo: '$-105.457M' }),
  f('adjusted-eps', '調整後EPS', 'Adjusted EPS', '$0.31', { yearAgo: '$0.23' }),
  f('adjusted-net-income', '調整後純利益', 'Adjusted net income', '$322.9M', { yearAgo: '$237.4M' }),
  f('free-cash-flow', 'フリーキャッシュフロー', 'Free cash flow', '$377.4M', { yearAgo: '$283.6M' }),
  f('operating-cash-flow', '営業キャッシュフロー', 'Operating cash flow', '$530.3M', { yearAgo: '$332.8M' }),
  f('arr', 'ARR', 'ARR', '$5.84B', { growth: '+25%' }),
  f('guidance-revenue', '会社予想 売上高（Q3 FY27）', 'Guidance revenue (Q3 FY27)', '$1.5232B-$1.5292B'),
  f('guidance-fy-revenue', '会社予想 通期売上高（FY27）', 'Full-year guidance revenue (FY27)', '$5.9911B-$6.0111B'),
  f('guidance-adjusted-eps', '会社予想 調整後EPS（Q3 FY27）', 'Guidance adjusted EPS (Q3 FY27)', '$0.31'),
  f('guidance-fy-adjusted-eps', '会社予想 通期調整後EPS（FY27）', 'Full-year guidance adjusted EPS (FY27)', '$1.25-$1.26'),
];

test('one unit rule: 億ドル from 1億, 万ドル below; the sign is in the label (純損失), never 純損益', () => {
  assert.equal(moneyJa(1.470897e9), '14.71億ドル');
  assert.equal(moneyJa(-2.49e7), '2,490万ドル');
  assert.equal(moneyJa(1.158e11), '1,158億ドル');
  const { results } = earningsTable([f('net-income', '純損益', 'Net income / (loss)', '$-24.9M')]);
  assert.deepEqual([results[0].label.ja, results[0].actual.ja, results[0].label.en, results[0].actual.en], ['純損失', '2,490万ドル', 'Net loss', '$24.9M']);
});

test('the CrowdStrike card: every figure with its change, and the company guidance apart', () => {
  const { results, guidance } = earningsTable(crwd);
  const rows = Object.fromEntries(results.map(r => [r.key, [r.label.ja, r.actual.ja, r.yoy?.ja ?? null]]));
  assert.deepEqual(rows.revenue, ['売上高', '14.71億ドル', '+26%']);
  // GAAP named as such when the adjusted figure is on the card too (owner, Dec 2)
  // a loss on either side: the year-ago figure, as the card's 前年比 cell (Dec 6)
  assert.deepEqual(rows['net-income'], ['純利益（GAAP）', '531万ドル', '−7,015万']);
  assert.deepEqual(rows['operating-income'], ['営業損失', '3,323万ドル', '−1.05億']);
  assert.deepEqual(rows['operating-margin'], ['営業利益率', '−2.3%', '+6.7pt'], 'Dec 2: the change in points from the year-ago operating income and revenue');
  assert.deepEqual(rows['adjusted-eps'], ['EPS（調整後）', '0.31ドル', '+35%'], 'owner, Nov 28: 「EPS」, and 「EPS（調整後）」 only for the adjusted figure');
  assert.deepEqual(rows.eps, ['EPS（GAAP）', '0.01ドル', '−0.07']);
  assert.deepEqual(rows.arr, ['ARR', '58.4億ドル', '+25%']);
  assert.deepEqual(rows['free-cash-flow'], ['フリーCF', '3.77億ドル', '+33%']);
  assert.deepEqual(guidance.map(r => [r.label.ja, r.actual.ja]), [
    ['売上高（Q3 FY27）', '15.23〜15.29億ドル'], ['調整後EPS（Q3 FY27）', '0.31ドル'],
    ['通期売上高（FY27）', '59.91〜60.11億ドル'], ['通期調整後EPS（FY27）', '1.25〜1.26ドル']]);
  assert.equal(guidance[0].label.en, 'Revenue (Q3 FY27)');
  assert.equal(guidance[2].label.en, 'Full-year revenue (FY27)');
  assert.equal(guidance[0].actual.en, '$1.52B–$1.53B');
});

test('the market forecast is written small under the EPS it matched, with no verdict word (owner, Nov 28)', () => {
  const { results } = earningsTable(crwd, { estimate: 0.29, date: '2026-08-26' }, 'adjusted-eps');
  const row = results.find(r => r.key === 'adjusted-eps');
  assert.deepEqual(row.note, { ja: '（市場予想 0.29ドル）', en: '(Consensus $0.29)' });
  assert.equal(results.find(r => r.key === 'eps').note, null);
  assert.ok(results.filter(r => r.key !== 'adjusted-eps').every(r => r.note === null), 'a figure without a forecast has nothing under it');
  assert.ok(earningsTable(crwd).results.every(r => r.note === null));
  assert.doesNotMatch(JSON.stringify(results), /上回る|下回る|Beat|Missed|範囲内/);
});

test('the company forecast under revenue is the outlook for this quarter from the previous release; an outlook says 上方修正 against its previous figure', () => {
  const { results, guidance } = earningsTable([f('revenue', '売上高', 'Revenue', '$54.937B', { yearAgo: '$27.005B' }), f('guidance-revenue', '通期見通し 売上高', 'Full-year guidance Revenue', '$202.0B', { priorGuidance: '$192.0B' })], null, null, '$54.0B-$56.0B');
  assert.deepEqual(results[0].note, { ja: '（会社予想 540〜560億ドル）', en: '(Guidance $54B–$56B)' });
  assert.deepEqual([guidance[0].label.ja, guidance[0].actual.ja, guidance[0].note.ja, guidance[0].tone], ['通期売上', '2,020億ドル', '従来予想を上方修正', 'up']);
  const lowered = earningsTable([f('guidance-revenue', '通期見通し 売上高', 'Full-year guidance Revenue', '$180.0B', { priorGuidance: '$192.0B' })]).guidance[0];
  assert.deepEqual([lowered.note.ja, lowered.tone], ['従来予想を下方修正', 'down']);
  assert.equal(earningsTable([f('guidance-revenue', '通期見通し 売上高', 'Full-year guidance Revenue', '$202.0B')]).guidance[0].note, null);
});

test('collapsed line and X post copy (only with revenue + EPS + guidance)', () => {
  assert.equal(headline(crwd, 'ja'), '売上高 14.71億ドル（+26%）・調整後EPS 0.31ドル（+35%）・純利益 531万ドル（−7,015万）');
  assert.equal(postable(crwd), true);
  assert.equal(postable(crwd.filter(x => !x.key.startsWith('guidance-'))), false);
  assert.equal(postable(crwd.filter(x => x.key !== 'revenue')), false);
  const text = buildXPost({ ticker: 'CRWD', period: 'Q2 FY2027', facts: crwd }, null, 'short');
  assert.match(text, /^【CRWD 決算速報】\n\n/);
  assert.match(text, /✅売上高 14\.71億ドル（前年比\+26%）/);
  assert.match(text, /✅EPS（調整後） 0\.31ドル（前年比\+35%）/);
  assert.match(text, /✅純利益（GAAP） 531万ドル/);  // Dec 2: GAAP named next to the adjusted figure
  assert.match(text, /✅ARR 58\.4億ドル（前年比\+25%）/);
  assert.match(text, /✅売上高見通し（Q3 FY27） 15\.23〜15\.29億ドル/);
  assert.match(text, /✅調整後EPS見通し（Q3 FY27） 0\.31ドル/);
  assert.doesNotMatch(text, /フリーキャッシュフロー|Twelve/);
  assert.ok(text.split('\n').slice(2).every(line => /^(⭕️|❌|⚠️|✅)/.test(line)), 'every line carries a mark');
});

// Dec 6: the SNOW Q3 FY2027 list line read 「EPS −0.65ドル（赤字縮小）・純損失 2.29億ドル（赤字縮小）」 while the opened card shows the
// year-ago figure (−0.87, −2.940億) where a percentage goes; the owner rejected word-only labels and the 「前年」 prefix.
const snow = [
  f('revenue', '売上高', 'Revenue', '$1.735375B', { yearAgo: '$1.212909B', consensus: '$1.65B' }),
  f('eps', 'EPS（希薄化後）', 'Diluted EPS', '$-0.65', { yearAgo: '$-0.87' }),
  f('net-income', '純損益', 'Net income / (loss)', '$-228.789M', { yearAgo: '$-293.957M' }),
  f('operating-income', '営業損益', 'Operating income / (loss)', '$-224.513M', { yearAgo: '$-329.473M' }),
  f('gross-margin', '粗利益率', 'Gross margin', '65.9%', { yearAgo: '67.8%' }),
];
test('a loss in the collapsed line shows the year-ago figure, as the card does, never a word', () => {
  assert.equal(headline(snow, 'ja'), '売上高 17.35億ドル（+43%）・EPS −0.65ドル（−0.87）・純損失 2.29億ドル（−2.94億）');
  assert.equal(headline(snow, 'en'), 'Revenue $1.74B (+43%) · EPS −$0.65 (−$0.87) · Net loss $228.8M (−$294M)');
  // after the re-read with the adjusted EPS (PR #1199's reader): the adjusted EPS takes the EPS place with its percentage
  const reread = [...snow, f('adjusted-eps', '調整後EPS', 'Adjusted EPS', '$0.57', { yearAgo: '$0.35' })];
  assert.equal(headline(reread, 'ja'), '売上高 17.35億ドル（+43%）・調整後EPS 0.57ドル（+63%）・純損失 2.29億ドル（−2.94億）');
  // a swing to a loss shows the (positive) year-ago figure
  assert.equal(headline([f('net-income', '純損益', 'Net income / (loss)', '$-5M', { yearAgo: '$12.3M' })], 'ja'), '純損失 500万ドル（1,230万）');
  assert.doesNotMatch(headline(snow, 'ja') + headline(snow, 'en'), /赤字|黒字|前年|Loss narrowed|Turned/);
});

test('a negative rate is written with the minus sign (U+2212), never an ASCII hyphen', () => {
  const { results } = earningsTable([f('gross-margin', '粗利益率', 'Gross margin', '-5.2%')]);
  assert.equal(results[0].actual.ja, '−5.2%');
  assert.deepEqual(earningsTable(snow).results.find(r => r.key === 'operating-margin').actual, { ja: '−12.9%', en: '−12.9%' });
});

test('the issuer flash may carry up to 16 figures, new keys and a stated growth rate', () => {
  const brief = { id: '1', researchId: 'ir-flash-1', kind: 'earnings', ticker: 'CRWD', period: 'Q2 FY2027', titleJa: 'CRWD Q2 FY2027決算', titleEn: 'CRWD Q2 FY2027 earnings',
    facts: crwd, url: 'https://www.sec.gov/Archives/edgar/data/1535527/000153552726000020/crwd-20260826xex991.htm', publisher: 'CrowdStrike IR (SEC 8-K)',
    publishedAt: '2026-08-26T20:05:00.000+00:00', observedAt: '2026-08-26T20:05:00.000+00:00', publicAt: '2026-08-26T20:05:01.000+00:00', processingMs: 10, sourceToDetectionMs: null, detectionToPublicMs: 1000 };
  const [parsed] = parseResultBriefs([brief]);
  assert.equal(parsed.facts.length, 13);
  assert.deepEqual(parsed.facts.find(x => x.key === 'arr').comparisons, { growth: '+25%' });
  assert.throws(() => parseResultBriefs([{ ...brief, facts: [...crwd, ...crwd, ...crwd, ...crwd] }]));  // over 40 (MAX_FACTS, Dec 15)
});

test('the results card has no per-card provider or disclaimer lines; the provider is credited once under the list', () => {
  const reaction = readFileSync(new URL('../app/research/calendar/earnings-reaction.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(reaction, /値動きの理由は断定しません|株価の提供/);
  const panel = readFileSync(new URL('../app/research/calendar/economic-results-panel.tsx', import.meta.url), 'utf8');
  assert.equal(panel.match(/Twelve Data/g).length, 2); // one credit line, both languages
  assert.doesNotMatch(panel, /会社の決算資料から数値を読み取りました/);
});
