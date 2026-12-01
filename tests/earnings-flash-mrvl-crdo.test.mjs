import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { earningsTable } from '../lib/research/earnings-table.ts';
import { parseResultBriefs } from '../lib/research/market-results.ts';
import { buildXPost } from '../lib/research/x-post-copy.ts';

// Dec 2 (owner, 06:24 JST: 「CRDOもMRVLも決算速報全然載ってないじゃん。数字少なすぎ。」, then 「毎回これぐらい出せるようにしてくれ」):
// the Dec 1, 2026 releases read by the monitor's own parsers (issuer_result_flash + release_extras + release_consensus), checked by the
// site's validator and shown by the results table.
const root = new URL('..', import.meta.url).pathname;
function flash(ticker, fixture, articles = []) {
  const script = `
import json, sqlite3, sys
sys.path.insert(0, ${JSON.stringify(root + 'scripts/research')})
import issuer_result_flash as f, release_extras as r, release_consensus as c
text = open(${JSON.stringify(root + 'tests/fixtures/')} + ${JSON.stringify(fixture)}).read()
parsed = r.supplement(text, f.PROFILES[${JSON.stringify(ticker)}]['parse'](text, None))
_k, payload = f.build(${JSON.stringify(ticker)}, 'https://www.sec.gov/Archives/edgar/data/1/2/release.htm', parsed, '2026-12-01T21:09:32.504+00:00')
db = sqlite3.connect(':memory:'); db.row_factory = sqlite3.Row
db.execute('CREATE TABLE company_wire(key,ticker,source,title,publisher,url,origin,published_at,first_seen_at,sentiment,article,summary_en)')
for i, a in enumerate(json.loads(${JSON.stringify(JSON.stringify(articles))})):
    db.execute('INSERT INTO company_wire VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', (str(i), ${JSON.stringify(ticker)}, a['source'], a['title'], a['publisher'], 'https://example.com/' + str(i), 'third-party', a['at'], a['at'], '', str(i), a.get('summary', '')))
payload = c.attach(db, payload)
payload.update(publicAt=payload['publishedAt'], processingMs=1, sourceToDetectionMs=None, detectionToPublicMs=None)
print(json.dumps(payload))`;
  const [brief] = parseResultBriefs([JSON.parse(execFileSync('python3', ['-c', script]).toString())]);
  return brief;
}
const rows = brief => { const t = earningsTable(brief.facts); return Object.fromEntries([...t.results, ...t.guidance].map(r => [r.label.ja, [r.actual.ja, r.yoy?.ja ?? null, r.note?.ja ?? null]])); };

test('MRVL Q3 FY27: GAAP and adjusted side by side, end markets with their share, cash flow and the full outlook', () => {
  const brief = flash('MRVL', 'marvell-results-q3fy27.txt');
  assert.ok(brief.facts.length <= 24 && brief.facts.length >= 20, `${brief.facts.length} figures`);
  const r = rows(brief);
  assert.deepEqual(r['売上高'], ['31.55億ドル', '+52%', null]);
  assert.deepEqual(r['データセンター売上高'], ['26.5億ドル', '+75%', '（売上構成比 84%）']);
  assert.deepEqual(r['通信・その他売上高'], ['5.05億ドル', '−9%', '（売上構成比 16%）']);
  assert.deepEqual(r['粗利益率（GAAP）'], ['52.8%', '+1.2pt', null]);
  assert.deepEqual(r['粗利益率（調整後）'], ['58.4%', '−1.3pt', null]);
  assert.deepEqual(r['営業利益（GAAP）'], ['6.44億ドル', '+80%', null]);
  assert.deepEqual(r['営業利益（調整後）'], ['11.83億ドル', '+57%', null]);
  assert.deepEqual(r['営業利益率（GAAP）'], ['20.4%', '+3.2pt', null]);
  assert.deepEqual(r['営業利益率（調整後）'], ['37.5%', '+1.2pt', null]);
  // The −66% was GAAP against GAAP and right; it read as the headline EPS. Named GAAP now, with the reason, next to the adjusted +46%.
  assert.deepEqual(r['純利益（GAAP）'], ['6.93億ドル', '−64%', '（前年同期は一時的な利益を含む。調整後の数字では除外）']);
  assert.deepEqual(r['EPS（GAAP）'], ['0.75ドル', '−66%', '（前年同期は一時的な利益を含む。調整後の数字では除外）']);
  assert.deepEqual(r['純利益（調整後）'], ['10.25億ドル', '+56%', null]);
  assert.deepEqual(r['EPS（調整後）'], ['1.11ドル', '+46%', null]);
  assert.deepEqual(r['営業CF'], ['7.76億ドル', '+33%', null]);
  assert.deepEqual(r['設備投資'], ['1.82億ドル', '+147%', null]);
  assert.deepEqual(r['フリーCF（営業CF−設備投資）'], ['5.94億ドル', '+17%', null]);
  assert.deepEqual(r['自社株買い'][0], '2億ドル');
  assert.deepEqual(r['期末現金・同等物'][0], '39.22億ドル');
  const outlook = earningsTable(brief.facts).guidance.map(g => [g.label.ja, g.actual.ja]);
  assert.deepEqual(outlook, [['次四半期売上', '39億ドル±5%'], ['次四半期粗利益率', '55.3〜56.3%'], ['次四半期粗利益率（調整後）', '59.0〜60.0%'],
    ['次四半期営業費用', '11.26億ドル'], ['次四半期営業費用（調整後）', '7.6億ドル'], ['次四半期EPS', '0.89ドル±0.09ドル'], ['次四半期EPS（調整後）', '1.47ドル±0.09ドル']]);
});

test('CRDO Q2 FY27 from the IR page the monitor read: GAAP net income and EPS are back, with the adjusted figures and the outlook', () => {
  const r = rows(flash('CRDO', 'credo-results-q2fy27-ir.txt'));
  assert.deepEqual(r['売上高'], ['5.4億ドル', '+102%', null]);
  assert.deepEqual(r['粗利益率（GAAP）'], ['63.9%', '−3.6pt', null]);
  assert.deepEqual(r['粗利益率（調整後）'], ['67.6%', '−0.1pt', null]);
  assert.deepEqual(r['純利益（GAAP）'], ['1.57億ドル', '+90%', null]);
  assert.deepEqual(r['純利益（調整後）'], ['2.71億ドル', '+112%', null]);
  assert.deepEqual(r['EPS（GAAP）'], ['0.80ドル', '+82%', null]);
  assert.deepEqual(r['EPS（調整後）'], ['1.36ドル', '+103%', null]);
  assert.deepEqual(r['営業利益率（調整後）'], ['48.6%', '+2.3pt', null]);
  assert.deepEqual(r['現金・短期投資'][0], '8.73億ドル');
  assert.deepEqual(r['次四半期粗利益率（調整後）'][0], '65.0〜67.0%');
  assert.deepEqual(r['次四半期営業費用（調整後）'][0], '1〜1.05億ドル');
});

test('market expectations come only from a stored article that states the actual and the expectation together, cited by publisher', () => {
  const articles = [
    { source: 'stocknews', publisher: 'Benzinga', at: '2026-12-01T21:15:00+00:00',
      title: 'Credo Technology Q2 Adj. EPS $1.36 Beats $1.29 Estimate, Sales $540.20M Beat $532.00M Estimate',
      summary: 'Credo sees Q3 revenue $645M-$655M vs. $647M estimate. Non-GAAP gross margin of 67.6% versus 67.8% expected.' },
    // a year-ago figure is never read as the expectation; an article from before the window is ignored
    { source: 'stocknews', publisher: 'Other', at: '2026-12-01T21:20:00+00:00', title: 'Credo revenue of $540.2M compared with $268.0M a year ago; analysts expected more' },
    { source: 'stocknews', publisher: 'Old', at: '2026-11-20T21:20:00+00:00', title: 'Credo revenue $540.2M vs $500M expected' },
  ];
  const brief = flash('CRDO', 'credo-results-q2fy27-ir.txt', articles);
  const r = rows(brief);
  assert.equal(r['売上高'][2], '（市場予想 5.32億ドル・Benzinga）');
  assert.equal(r['EPS（調整後）'][2], '（市場予想 1.29ドル・Benzinga）');
  assert.equal(r['EPS（GAAP）'][2], null, 'the $1.29 belongs to the adjusted EPS only');
  assert.equal(r['粗利益率（調整後）'][2], '（市場予想 67.8%・Benzinga）');
  assert.equal(r['次四半期売上'][2], '（市場予想 6.47億ドル・Benzinga）');
  // the X copy carries the key lines with the expectation and its source
  const copy = buildXPost(brief, null, 'consensus', 'adjusted-eps');
  for (const line of ['⭕️売上高 5.4億ドル（市場予想5.32億ドル・Benzinga、前年比+102%）', '✅純利益（GAAP） 1.57億ドル（前年比+90%）', '⭕️EPS（調整後） 1.36ドル（市場予想1.29ドル・Benzinga、前年比+103%）',
    '❌粗利益率（調整後） 67.6%（市場予想67.8%・Benzinga、前年比−0.1pt）', '✅EPS（GAAP） 0.80ドル（前年比+82%）', '✅純利益（調整後） 2.71億ドル（前年比+112%）'])
    assert.ok(copy.includes(line), `${line}\n---\n${copy}`);
  assert.match(copy, /次四半期売上見通し 6\.45〜6\.55億ドル（市場予想6\.47億ドル・Benzinga）/);
  // no article, no expectation: the cells stay empty
  assert.equal(rows(flash('CRDO', 'credo-results-q2fy27-ir.txt'))['売上高'][2], null);
  // an X post is never a source
  const x = flash('CRDO', 'credo-results-q2fy27-ir.txt', [{ ...articles[0], source: 'x' }]);
  assert.equal(rows(x)['売上高'][2], null);
});

test('the release link sits right under the figures and the price line, before the copy for X', () => {
  const table = readFileSync(new URL('../app/research/calendar/earnings-result-table.tsx', import.meta.url), 'utf8');
  assert.ok(table.indexOf('{children}') < table.indexOf('sourceLine') && table.indexOf('sourceLine') < table.indexOf('{xPost?.('));
  const panel = readFileSync(new URL('../app/research/calendar/economic-results-panel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /source=\{links\.length \? links : null\}/);
  const css = readFileSync(new URL('../app/research/calendar/event-calendar.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.earningsDetails \.sourceLine a\{min-height:28px;margin-top:0\}/);
});

test('the short X copy of MRVL carries the key lines: both EPS named by basis, net income both ways, data center, the outlook', () => {
  const copy = buildXPost(flash('MRVL', 'marvell-results-q3fy27.txt'), null, 'short');
  for (const line of ['✅売上高 31.55億ドル（前年比+52%）', '✅EPS（GAAP） 0.75ドル（前年比-66%）', '✅EPS（調整後） 1.11ドル（前年比+46%）',
    '✅純利益（GAAP） 6.93億ドル（前年比-64%）', '✅純利益（調整後） 10.25億ドル（前年比+56%）', '✅データセンター売上高 26.5億ドル（前年比+75%）',
    '✅粗利益率（調整後） 58.4%（前年比−1.3pt）', '✅次四半期売上見通し 39億ドル±5%'])
    assert.ok(copy.includes(line), `${line}\n---\n${copy}`);
});
