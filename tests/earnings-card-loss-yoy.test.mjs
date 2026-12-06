import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCopy, earningsCard, periodText } from '../lib/research/earnings-card.ts';

// Dec 6 (owner, on the SNOW Q3 FY2027 card: 「赤字縮小だけってどういうこと？数字は？」). The facts as production's
// /api/research/earnings-results?month=2026-12 stores them (SEC 8-K of Dec 2, 2026). A loss has no meaningful percentage change,
// so the card wrote only 赤字縮小; the year-ago figure, which the stored result already carries, now follows the word.
const SNOW = [
  { key: 'revenue', ja: '売上高', en: 'Revenue', value: '$1.735375B', comparisons: { yearAgo: '$1.212909B', consensus: '$1.65B' } },
  { key: 'eps', ja: 'EPS', en: 'EPS', value: '$-0.65', comparisons: { yearAgo: '$-0.87' } },
  { key: 'net-income', ja: '純利益', en: 'Net income', value: '$-228.789M', comparisons: { yearAgo: '$-293.957M' } },
  { key: 'operating-income', ja: '営業利益', en: 'Operating income', value: '$-224.513M', comparisons: { yearAgo: '$-329.473M' } },
  { key: 'gross-margin', ja: '粗利益率', en: 'Gross margin', value: '65.9%', comparisons: { yearAgo: '67.8%' } },
];

test('SNOW Q3 FY2027: each loss row names the year-ago figure next to 赤字縮小', () => {
  const card = earningsCard(SNOW);
  const yoy = Object.fromEntries([...card.results, ...card.others].map(row => [row.key, row.yoy]));
  assert.deepEqual(yoy.eps, { ja: '赤字縮小（前年−0.87ドル）', en: 'Loss narrowed (yr ago −$0.87)' });
  assert.deepEqual(yoy['operating-income'], { ja: '赤字縮小（前年−3.295億ドル）', en: 'Loss narrowed (yr ago −$329.5M)' });
  assert.deepEqual(yoy['net-income'], { ja: '赤字縮小（前年−2.940億ドル）', en: 'Loss narrowed (yr ago −$294.0M)' });
  // the year-ago figure is written as the actual is (three decimals in 億 when the release prints thousands: −2.245億ドル)
  assert.equal(card.results.find(row => row.key === 'operating-income').actual.ja, '−2.245億ドル');
  // a profit keeps its percentage, as before
  assert.equal(yoy.revenue.ja, '+43%');
  assert.match(cardCopy('SNOW', periodText('Q3 FY2027'), card), /前年比赤字縮小（前年−0\.87ドル）/);
});

test('a swing keeps its word and names the year-ago figure; a profit-to-profit change is unchanged', () => {
  const swing = earningsCard([{ key: 'revenue', ja: '', en: '', value: '$100M', comparisons: { yearAgo: '$90M' } },
    { key: 'eps', ja: '', en: '', value: '$0.05', comparisons: { yearAgo: '$-0.08' } },
    { key: 'net-income', ja: '', en: '', value: '$-5M', comparisons: { yearAgo: '$2M' } }]);
  const rows = Object.fromEntries([...swing.results, ...swing.others].map(row => [row.key, row.yoy?.ja]));
  assert.equal(rows.eps, '黒字転換（前年−0.08ドル）');
  assert.equal(rows['net-income'], '赤字転換（前年200万ドル）');
  assert.equal(rows.revenue, '+11%');
});
