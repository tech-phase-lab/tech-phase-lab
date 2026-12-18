import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deepDiveView, parseDeepFacts } from '../lib/research/deep-dive.ts';
import { consensusFromBriefs } from '../lib/research/deep-dive-consensus.ts';

// Production, Dec 18: /api/research/news held two flashes of Micron FQ1 FY27 (both ir-flash, 4 minutes apart). The band took the first
// (the newer one, revenue estimate $62.28B, no EPS estimate) and showed only 「売上高 +2.1%」.
const fact = (key, value, consensus) => ({ key, ja: key, en: key, value, comparisons: consensus ? { yearAgo: '$1B', consensus } : { yearAgo: '$1B' } });
const newer = { id: '251798608768905', researchId: 'ir-flash-251798608768905', kind: 'earnings', ticker: 'MU', period: 'Q1 FY2027',
  publishedAt: '2026-12-17T21:10:57.295+00:00', facts: [fact('revenue', '$63.613B', '$62.28B'), fact('eps', '$41.19'), fact('adjusted-eps', '$39.93'),
    { key: 'guidance-revenue', ja: '', en: '', value: '$68.0B ± $1.5B' }] };
const first = { id: '481086341133', researchId: 'ir-flash-481086341133', kind: 'earnings', ticker: 'MU', period: 'Q1 FY2027',
  publishedAt: '2026-12-17T21:06:35.842+00:00', facts: [fact('revenue', '$63.613B', '$62.12B'), fact('eps', '$41.19'), fact('adjusted-eps', '$39.93', '$38.34'),
    { key: 'guidance-revenue', ja: '', en: '', value: '$68.0B ± $1.5B' }, { key: 'guidance-adjusted-eps', ja: '', en: '', value: '$43.50 ± $1.00', comparisons: { consensus: '$42.33' } }] };
const facts = parseDeepFacts(JSON.parse(fs.readFileSync(new URL('../lib/research/deep-dive/facts/MU.json', import.meta.url))));
const labels = { margin: { ja: '調整後粗利益率', en: 'Adj. gross margin' }, eps: { ja: '調整後EPS', en: 'Adjusted EPS' } };
const tags = consensus => deepDiveView({ ticker: 'MU', name: 'Micron', period: facts.period, releasedOn: '2026-12-17', facts, copy: null,
  band: { consensus, price: null }, labels }, 'ja').band?.consensus?.tags.map(t => `${t.label} ${t.value}`) ?? [];

test('MU FQ1 FY27: the band reads the complete flash whole (revenue +2.4%, EPS +4.1%), whatever the order', () => {
  for (const briefs of [[newer, first], [first, newer]]) {
    const c = consensusFromBriefs(briefs, 'MU', '2026-12-17', facts);
    assert.deepEqual(c, { revenue: 62120, eps: 38.34 });
    assert.deepEqual(tags(c), ['売上高 +2.4%', 'EPS +4.1%']);
  }
});

test('the outlook estimate joins the band when the flash stores it', () => {
  const withOutlook = { ...first, facts: [...first.facts.filter(f => f.key !== 'guidance-revenue'), { key: 'guidance-revenue', ja: '', en: '', value: '$68.0B ± $1.5B', comparisons: { consensus: '$67.64B' } }] };
  const c = consensusFromBriefs([newer, withOutlook], 'MU', '2026-12-17', facts);
  assert.deepEqual(c, { revenue: 62120, eps: 38.34, outlook: 67640 });
  assert.deepEqual(tags(c), ['売上高 +2.4%', 'EPS +4.1%', '次期見通し +0.5%']);
});

test('an estimate whose basis is not the page\'s is never shown', () => {
  // a GAAP EPS estimate is not compared with the adjusted EPS of the page
  const gaap = { ...first, facts: [fact('revenue', '$63.613B', '$62.12B'), fact('eps', '$41.19', '$40.00'), fact('adjusted-eps', '$39.93')] };
  assert.deepEqual(consensusFromBriefs([gaap], 'MU', '2026-12-17', facts), { revenue: 62120 });
  // a flash whose own adjusted EPS is not the page's figure: its EPS estimate is left out
  const other = { ...first, facts: [fact('revenue', '$63.613B', '$62.12B'), fact('adjusted-eps', '$39.50', '$38.34')] };
  assert.deepEqual(consensusFromBriefs([other], 'MU', '2026-12-17', facts), { revenue: 62120 });
  // a flash of another revenue (another quarter or release), another currency, another company or a far date: nothing
  assert.equal(consensusFromBriefs([{ ...first, facts: [fact('revenue', '$54.229B', '$53.0B'), fact('adjusted-eps', '$39.93', '$38.34')] }], 'MU', '2026-12-17', facts), null);
  assert.equal(consensusFromBriefs([{ ...first, facts: [fact('revenue', '$63.613B', '€62.12B')] }], 'MU', '2026-12-17', facts), null);
  assert.equal(consensusFromBriefs([{ ...first, ticker: 'SNDK' }], 'MU', '2026-12-17', facts), null);
  assert.equal(consensusFromBriefs([{ ...first, publishedAt: '2026-12-25T21:06:35Z' }], 'MU', '2026-12-17', facts), null);
  assert.equal(consensusFromBriefs(null, 'MU', '2026-12-17', facts), null);
});
