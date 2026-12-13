import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cardCopy, cardLoading, earningsCard, periodText } from '../lib/research/earnings-card.ts';
import { parseResultBriefs } from '../lib/research/market-results.ts';

// Dec 2 (owner, 06:24 JST: 「CRDOもMRVLも決算速報全然載ってないじゃん。数字少なすぎ。」; earnings-card-1202 §8): the Dec 1, 2026 releases
// read by the monitor's own parsers (issuer_result_flash + release_extras + release_consensus), checked by the site's validator and laid
// out by the card (lib/research/earnings-card.ts). Expected values: お手本_MRVLのまとめ.png and お手本_XのCRDO速報.png.
const root = new URL('..', import.meta.url).pathname;
// Wall St Engine's CRDO post of Dec 1 as its text reads (the X intake stores it under x-wallstengine)
const CRDO_POST = `$CRDO Credo Q2 FY27 Highlights

🔹 Revenue: $540.2M (Est. $532.0M) 🟢; +101.5% YoY
🔹 Adj. EPS: $1.36 (Est. $1.29) 🟢; +103% YoY
🔹 Non-GAAP Gross Margin: 67.6% (Est. 67.8%) 🔴; -10bps YoY
🔹 Non-GAAP Net Income: $271.1M; +112% YoY

Q3 Guidance:
🔹 Revenue: $645M-$655M (Est. $647M) 🟡
🔹 Non-GAAP Gross Margin: 65%-67%
🔹 Non-GAAP Opex: $100M-$105M

Other Q2 Metrics:
🔹 Non-GAAP Operating Income: $262.4M (Est. $260.0M) 🟢
🔹 Cash & Investments: $872.6M`;

function flash(ticker, fixture, { posts = [], articles = [] } = {}) {
  const script = `
import json, sqlite3, sys
sys.path.insert(0, ${JSON.stringify(root + 'scripts/research')})
import issuer_result_flash as f, release_extras as r, release_consensus as c
text = open(${JSON.stringify(root + 'tests/fixtures/')} + ${JSON.stringify(fixture)}).read()
parsed = r.supplement(text, f.PROFILES[${JSON.stringify(ticker)}]['parse'](text, None))
_k, payload = f.build(${JSON.stringify(ticker)}, 'https://www.sec.gov/Archives/edgar/data/1/2/release.htm', parsed, '2026-12-01T21:09:32.504+00:00')
db = sqlite3.connect(':memory:'); db.row_factory = sqlite3.Row
db.execute('CREATE TABLE company_wire(key,ticker,source,title,publisher,url,origin,published_at,first_seen_at,sentiment,article,summary_en)')
db.execute('CREATE TABLE signal_documents(source_id,url,sha,title,text,first_seen_at,last_seen_at)')
for i, a in enumerate(json.loads(${JSON.stringify(JSON.stringify(articles))})):
    db.execute('INSERT INTO company_wire VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', (str(i), ${JSON.stringify(ticker)}, a['source'], a['title'], a['publisher'], 'https://example.com/' + str(i), 'third-party', a['at'], a['at'], '', str(i), a.get('summary', '')))
for i, p in enumerate(json.loads(${JSON.stringify(JSON.stringify(posts))})):
    db.execute('INSERT INTO signal_documents VALUES(?,?,?,?,?,?,?)', (p['source'], p['url'], str(i), p['text'][:80], p['text'], p['at'], p['at']))
payload = c.attach(db, payload)
payload.update(publicAt=payload['publishedAt'], processingMs=1, sourceToDetectionMs=None, detectionToPublicMs=None)
print(json.dumps(payload))`;
  const [brief] = parseResultBriefs([JSON.parse(execFileSync('python3', ['-c', script]).toString())]);
  return brief;
}
const wse = { source: 'x-wallstengine', url: 'https://x.com/wallstengine/status/2', at: '2026-12-01T21:12:00+00:00', text: CRDO_POST };
const table = rows => Object.fromEntries(rows.map(r => [`${r.label.ja}${r.basis ? `[${r.basis.ja}]` : ''}`, [r.actual.ja, r.consensus?.ja ?? null, r.yoy?.ja ?? '', r.dot, ...(r.share ? [r.share] : []), ...(r.note ? [r.note.ja] : [])]]));

test('CRDO Q2 FY27 with the expectation from the results post: the 見本1 card, dots against the expectation', () => {
  const brief = flash('CRDO', 'credo-results-q2fy27-ir.txt', { posts: [wse] });
  const card = earningsCard(brief.facts, brief.points ?? []);
  assert.equal(card.mode, 'consensus');
  assert.deepEqual(card.chips.map(c => [c.label.ja, c.dot]), [['売上 予想超え', 'up'], ['EPS 予想超え', 'up'], ['見通し 予想どおり', 'even']]);
  const r = table(card.results);
  assert.deepEqual(r['売上高'], ['5.402億ドル', '5.32億', '+102%', 'up']);
  assert.deepEqual(r['EPS[調整後]'], ['1.36ドル', '1.29', '+103%', 'up']);
  assert.deepEqual(r['粗利益率[調整後]'], ['67.6%', '67.8%', '−0.1pt', 'down']);
  assert.deepEqual(r['営業利益[調整後]'], ['2.624億ドル', '2.60億', '+111%', 'even'], '+0.9% against the expectation: within ±1% (§3)');
  assert.deepEqual(r['純利益[調整後]'], ['2.711億ドル', null, '+112%', null], 'no expectation: no dot (§3)');
  const o = table(card.outlook);
  assert.deepEqual(Object.keys(o), ['売上高', '粗利益率[調整後]', '営業費用[調整後]']);
  assert.deepEqual(o['売上高'], ['6.45〜6.55億ドル', '6.47億', '', 'even'], 'the midpoint against the expectation: within ±1%');
  assert.deepEqual(o['粗利益率[調整後]'].slice(0, 2), ['65.0〜67.0%', null]);
  assert.deepEqual(o['営業費用[調整後]'].slice(0, 2), ['1.00〜1.05億ドル', null]);
  const others = table(card.others);
  assert.deepEqual(others['EPS[GAAP]'].slice(0, 3), ['0.80ドル', null, '+81.8%']);
  assert.deepEqual(others['純利益[GAAP]'].slice(0, 3), ['1.570億ドル', null, '+90.0%']);
  assert.equal(others['現金・短期投資'][0], '8.73億ドル');
  assert.equal(card.legend.ja, '予想超え|予想どおり|予想未達');
  assert.ok(card.copyReady);
  const copy = cardCopy('CRDO', periodText(brief.period), card);
  for (const line of ['【$CRDO 2027年度 第2四半期 決算速報】', '🔹 売上高 5.402億ドル（予想 5.32億ドル） 🟢 前年比+102%', '🔹 EPS（調整後） 1.36ドル（予想 1.29ドル） 🟢 前年比+103%',
    '🔹 粗利益率（調整後） 67.6%（予想 67.8%） 🔴 前年比−0.1pt', '🔹 純利益（調整後） 2.711億ドル 前年比+112%', '🔹 売上高 6.45〜6.55億ドル（予想 6.47億ドル） 🟡'])
    assert.ok(copy.includes(line), `${line}\n---\n${copy}`);
  assert.doesNotMatch(copy + JSON.stringify(card), /Wall St|wallstengine|X投稿|Benzinga|Twelve/i, 'no source of an expectation is named (§3)');
});

test('MRVL Q3 FY27 without expectations: the 見本2 card, dots against a year ago, segments, その他の数字 and the release points', () => {
  const brief = flash('MRVL', 'marvell-results-q3fy27.txt');
  const card = earningsCard(brief.facts, brief.points ?? []);
  assert.equal(card.mode, 'yoy');
  assert.deepEqual(card.chips, []);
  const r = table(card.results);
  assert.deepEqual(r['売上高'], ['31.55億ドル', null, '+52%', 'up']);
  assert.deepEqual(r['EPS[調整後]'], ['1.11ドル', null, '+46%', 'up'], 'not the GAAP 0.75 / −66% (owner, Dec 2)');
  assert.deepEqual(r['粗利益率[調整後]'], ['58.4%', null, '−1.3pt', 'down']);
  assert.deepEqual(r['営業利益率[調整後]'], ['37.5%', null, '+1.2pt', 'up']);
  const s = table(card.segments);
  assert.deepEqual(s['データセンター'], ['26.50億ドル', null, '+75%', 'up', '84%']);
  assert.deepEqual(s['通信・その他'], ['5.05億ドル', null, '−9%', 'down', '16%']);
  const o = table(card.outlook);
  assert.deepEqual(o['売上高'].slice(0, 2), ['39.0億ドル ±5%', null]);
  assert.deepEqual(o['粗利益率[調整後]'].slice(0, 2), ['59.0〜60.0%', null]);
  assert.deepEqual(o['EPS[調整後]'].slice(0, 2), ['1.47ドル ±0.09', null]);
  assert.equal(o['売上高'][3], null, 'an outlook has no year-ago dot');
  const others = table(card.others);
  assert.deepEqual(others['純利益[GAAP]'], ['6.93億ドル', null, '−63.5%', 'down', '前年同期は一時的な利益があったため大きく減っています']);
  assert.deepEqual(others['EPS[GAAP]'].slice(0, 3), ['0.75ドル', null, '−65.9%']);
  assert.deepEqual(others['営業キャッシュフロー'], ['7.76億ドル', null, '+33.2%', 'up']);
  assert.deepEqual(others['フリーキャッシュフロー'], ['5.94億ドル', null, '+16.7%', 'up']);
  assert.deepEqual(others['自社株買い'], ['2.00億ドル', null, '', null], 'no change from a year ago for a buyback amount (§2)');
  assert.equal(others['設備投資'][3], 'down', 'a cost that grew is worse (reversed dot)');
  assert.equal(card.legend.ja, '前年より良い|ほぼ同じ|前年より悪い');
  assert.deepEqual(card.points.map(p => p.ja), ['データセンターが売上の84%まで増えました。前年同期は73%でした。', '2026年11月1日に合意したLumentumの買収は、2027年末までの完了を目指しています。']);
  const copy = cardCopy('MRVL', periodText(brief.period), card);
  for (const line of ['🔹 売上高 31.55億ドル 前年比+52%', '🔹 EPS（調整後） 1.11ドル 前年比+46%', '🔹 データセンター 26.50億ドル 構成比84% 前年比+75%',
    '🔹 売上高 39.0億ドル ±5%', '🔹 純利益（GAAP） 6.93億ドル 前年比−63.5%'])
    assert.ok(copy.includes(line), `${line}\n---\n${copy}`);
  assert.doesNotMatch(copy, /[🟢🟡🔴]/u, 'no colour without an expectation');
});

test('expectations: the results post first, then a news sentence; a year-ago figure is never an expectation; X posts of other accounts are not read', () => {
  const articles = [
    { source: 'stocknews', publisher: 'Benzinga', at: '2026-12-01T21:15:00+00:00', title: 'Credo Technology Q2 Adj. EPS $1.36 Beats $1.30 Estimate, Sales $540.20M Beat $530.00M Estimate' },
    { source: 'stocknews', publisher: 'Other', at: '2026-12-01T21:20:00+00:00', title: 'Credo revenue of $540.2M compared with $268.0M a year ago; analysts expected more' },
  ];
  const both = earningsCard(flash('CRDO', 'credo-results-q2fy27-ir.txt', { posts: [wse], articles }).facts);
  assert.equal(both.results.find(r => r.key === 'revenue').consensus.ja, '5.32億', 'the results post wins');
  const news = earningsCard(flash('CRDO', 'credo-results-q2fy27-ir.txt', { articles }).facts);
  assert.equal(news.results.find(r => r.key === 'revenue').consensus.ja, '5.30億');
  assert.equal(news.results.find(r => r.key === 'adjusted-eps').consensus.ja, '1.30');
  const none = earningsCard(flash('CRDO', 'credo-results-q2fy27-ir.txt', { articles: [articles[1]] }).facts);
  assert.equal(none.mode, 'yoy');
  const other = earningsCard(flash('CRDO', 'credo-results-q2fy27-ir.txt', { posts: [{ ...wse, url: 'https://x.com/someone/status/3' }] }).facts);
  assert.equal(other.mode, 'yoy');
  // Twelve Data's EPS consensus still fills the adjusted EPS when nothing else states one
  const twelve = earningsCard(flash('CRDO', 'credo-results-q2fy27-ir.txt').facts, [], { estimate: 1.29, date: '2026-12-01' }, 'adjusted-eps');
  assert.deepEqual([twelve.mode, twelve.results.find(r => r.key === 'adjusted-eps').dot], ['consensus', 'up']);
});

test('the copy waits for revenue and the adjusted EPS; a thin card waits up to 30 minutes', () => {
  const thin = earningsCard([{ key: 'revenue', ja: '売上高', en: 'Revenue', value: '$540.189M', comparisons: { yearAgo: '$268.027M' } }]);
  assert.equal(thin.copyReady, false);
  assert.deepEqual(thin.missing, ['eps', 'gross-margin', 'operating', 'net-income']);
  const at = '2026-12-01T21:09:32.504+00:00';
  assert.equal(cardLoading(thin, at, Date.parse(at) + 10 * 60_000), true);
  assert.equal(cardLoading(thin, at, Date.parse(at) + 31 * 60_000), false, 'after 30 minutes the figures that exist are shown');
});

test('the card: source at its foot next to the copy button, その他の数字 closed, no gold', () => {
  const card = readFileSync(new URL('../app/research/calendar/earnings-result-table.tsx', import.meta.url), 'utf8');
  assert.ok(card.indexOf('<details className={calendarStyles.others}>') > 0 && !/<details className=\{calendarStyles\.others\} open/.test(card));
  assert.match(card, /disabled=\{!ready\}/);
  const css = readFileSync(new URL('../app/research/calendar/event-calendar.module.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css.slice(css.indexOf('.card{')), /#d4af37|#ffd700|#c9a227|#e6b800|goldenrod/i);
});

test('TSMC (6-K, NT$): EPS per share and per ADR unit, the gross margin a year earlier and the margin outlook, all in the release currency', () => {
  const f = (key, value, yearAgo) => ({ key, ja: key, en: key, value, ...(yearAgo ? { comparisons: { yearAgo } } : {}) });
  const card = earningsCard([f('revenue', 'NT$1494.243B', 'NT$989.918B'), f('gross-margin', '66.4%', '59.5%'), f('eps', 'NT$29.43', 'NT$17.44'),
    f('net-income', 'NT$763.064B', 'NT$452.302B'), f('operating-income', 'NT$876.445B', 'NT$500.685B'), f('adr-eps', '$4.60'),
    f('guidance-revenue', '$52.3B-$54.3B'), f('guidance-gross-margin', '65%-67%'), f('guidance-operating-margin', '56.5%-58.5%')]);
  const r = Object.fromEntries(card.results.map(x => [x.label.ja, [x.actual.ja, x.yoy?.ja ?? '']]));
  assert.deepEqual(r['売上高'], ['14,942億台湾ドル', '+51%']);
  assert.deepEqual(r['EPS'], ['29.43台湾ドル', '+69%']);
  assert.deepEqual(r['EPS（ADR1単位）'], ['4.60ドル', '記載なし'], 'the release prints no year-ago figure per ADR unit');
  assert.deepEqual(r['粗利益率'], ['66.4%', '+6.9pt']);
  assert.deepEqual(card.outlook.map(x => [x.label.ja, x.actual.ja]), [['売上高', '523〜543億ドル'], ['粗利益率', '65〜67%'], ['営業利益率', '56.5〜58.5%']]);
});

test('TSMC monthly revenue: its own card (ir-monthly-), this month with its changes and the year to date, never grouped with a quarter', async () => {
  const { monthlyCard } = await import('../lib/research/earnings-card.ts');
  const { oneResultPerQuarter } = await import('../lib/research/earnings-results-history.ts');
  const { earningsResults } = await import('../lib/research/earnings-results.ts');
  const payload = JSON.parse(execFileSync('python3', ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(root + 'scripts/research')})
import monthly_revenue as m
p = m.parse(open(${JSON.stringify(root + 'tests/fixtures/tsmc-revenue-2026-10.txt')}).read())
_k, payload = m.build('TSM', 'https://www.sec.gov/Archives/edgar/data/1046179/000104617926000796/tsm-revenue20261110.htm', p, '2026-11-10T08:31:00+00:00')
payload.update(publicAt=payload['publishedAt'], processingMs=0, sourceToDetectionMs=None, detectionToPublicMs=None)
print(json.dumps(payload))`]).toString());
  const [brief] = parseResultBriefs([payload]);
  assert.ok(brief && brief.researchId.startsWith('ir-monthly-'));
  const card = monthlyCard(brief.period, brief.facts);
  assert.equal(card.period.ja, '2026年10月');
  assert.deepEqual(card.rows.map(r => [r.label.ja, r.actual.ja, r.yoy.ja, r.note?.ja ?? null]),
    [['売上高（10月）', '5,869億台湾ドル', '+59.7%', '前月比 +14.7%'], ['年初来（1〜10月）', '44,856億台湾ドル', '+43.3%', null]]);
  const quarter = { ...brief, id: '9', researchId: 'ir-flash-9', period: 'Q3 2026', publishedAt: '2026-11-11T05:00:00.000+00:00' };
  assert.equal(oneResultPerQuarter([brief, quarter]).length, 2, 'never merged with a quarterly result');
  // owner pack fix-1213 §6: a monthly sales report is never a row of 「決算の結果」; the quarter stays
  assert.equal(earningsResults([], [brief]).length, 0);
  assert.deepEqual(earningsResults([], [brief, quarter]).map(row => row.id), ['flash-9'], 'only the quarter in the calendar');
});

test('a figure the release does not print reads 「資料に記載なし」 (Alphabet: no gross margin, no quarterly outlook), and stays out of the copy', () => {
  const f = (key, value, yearAgo) => ({ key, ja: key, en: key, value, ...(yearAgo ? { comparisons: { yearAgo } } : {}) });
  const card = earningsCard([f('revenue', '$102.3B', '$88.3B'), f('eps', '$3.10', '$2.12'), f('net-income', '$38.0B', '$26.3B'), f('operating-income', '$34.0B', '$28.5B')]);
  assert.deepEqual(card.results.map(r => [r.label.ja, r.actual.ja, r.absent ?? false]),
    [['売上高', '1,023億ドル', false], ['EPS', '3.10ドル', false], ['粗利益率', '資料に記載なし', true], ['営業利益', '340.0億ドル', false], ['営業利益率', '33.2%', false], ['純利益', '380.0億ドル', false]]);
  assert.deepEqual(card.outlook.map(r => [r.label.ja, r.actual.ja]), [['会社見通し', '資料に記載なし']]);
  assert.doesNotMatch(cardCopy('GOOGL', periodText('Q3 2026'), card), /記載なし/);
});
