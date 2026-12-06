import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCopy, earningsCard, periodText } from '../lib/research/earnings-card.ts';

// Dec 6 (owner, on the SNOW Q3 FY2027 card: 「赤字縮小だけってどういうこと？数字は？」). The facts as production's
// /api/research/earnings-results?month=2026-12 stores them (SEC 8-K of Dec 2, 2026). A loss has no meaningful percentage change,
// so the card wrote only 赤字縮小; the year-ago figure, which the stored result already carries, now takes the percentage's place.
// Owner, same day: 「赤字縮小（前年−0.87ドル）これにしたら枠に収まらないだろ？行数が変わるかどうかも常に意識してくれ」: the cell holds the
// figure alone (前年−0.87, "vs −$0.87"), one line like a percentage; the words go to the copy for X and the cell's title.
const SNOW = [
  { key: 'revenue', ja: '売上高', en: 'Revenue', value: '$1.735375B', comparisons: { yearAgo: '$1.212909B', consensus: '$1.65B' } },
  { key: 'eps', ja: 'EPS', en: 'EPS', value: '$-0.65', comparisons: { yearAgo: '$-0.87' } },
  { key: 'net-income', ja: '純利益', en: 'Net income', value: '$-228.789M', comparisons: { yearAgo: '$-293.957M' } },
  { key: 'operating-income', ja: '営業利益', en: 'Operating income', value: '$-224.513M', comparisons: { yearAgo: '$-329.473M' } },
  { key: 'gross-margin', ja: '粗利益率', en: 'Gross margin', value: '65.9%', comparisons: { yearAgo: '67.8%' } },
];
const rowsOf = card => Object.fromEntries([...card.results, ...card.others].map(row => [row.key, row]));

test('SNOW Q3 FY2027: each loss row shows the year-ago figure where the percentage goes; the words stay in the copy for X', () => {
  const card = earningsCard(SNOW);
  const rows = rowsOf(card);
  assert.deepEqual(rows.eps.yoy, { ja: '前年−0.87', en: 'vs −$0.87' });
  assert.deepEqual(rows['operating-income'].yoy, { ja: '前年−3.295億', en: 'vs −$329.5M' });
  assert.deepEqual(rows['net-income'].yoy, { ja: '前年−2.940億', en: 'vs −$294.0M' });
  // narrowed is the colour of a better year, as a rising percentage is
  assert.equal(rows.eps.yoyTone, 'up');
  assert.deepEqual(rows.eps.yoyWords, { ja: '赤字縮小（前年−0.87ドル）', en: 'Loss narrowed (yr ago −$0.87)' });
  // the year-ago figure is written as the actual is (three decimals in 億 when the release prints thousands: −2.245億ドル)
  assert.equal(card.results.find(row => row.key === 'operating-income').actual.ja, '−2.245億ドル');
  // a profit keeps its percentage, as before, and has no words
  assert.equal(rows.revenue.yoy.ja, '+43%');
  assert.equal(rows.revenue.yoyWords, undefined);
  const copy = cardCopy('SNOW', periodText('Q3 FY2027'), card);
  assert.match(copy, /前年比赤字縮小（前年−0\.87ドル）/);
  assert.doesNotMatch(copy, /前年比前年/);
});

test('a swing shows the year-ago figure and keeps its word for the copy; a profit-to-profit change is unchanged', () => {
  const swing = earningsCard([{ key: 'revenue', ja: '', en: '', value: '$100M', comparisons: { yearAgo: '$90M' } },
    { key: 'eps', ja: '', en: '', value: '$0.05', comparisons: { yearAgo: '$-0.08' } },
    { key: 'net-income', ja: '', en: '', value: '$-5M', comparisons: { yearAgo: '$2M' } }]);
  const rows = rowsOf(swing);
  assert.deepEqual([rows.eps.yoy.ja, rows.eps.yoyWords.ja, rows.eps.yoyTone], ['前年−0.08', '黒字転換（前年−0.08ドル）', 'up']);
  assert.deepEqual([rows['net-income'].yoy.ja, rows['net-income'].yoyWords.ja, rows['net-income'].yoyTone], ['前年200万', '赤字転換（前年200万ドル）', 'down']);
  assert.equal(rows.revenue.yoy.ja, '+11%');
});

// The one-line rule. Every cell but the item name is nowrap, so a wider 前年比 text widens its column, the item names wrap onto more
// lines and the table runs out of the card (the Dec 6 PR head at 360px: 赤字縮小（前年−3.295億ドル） past the card's edge, 売上高 on two
// lines). Measured Dec 6 at 360px, deviceScaleFactor 2, on the SNOW, NBIS, CRWV and CRDO cards: a loss row's 前年比 cell has 82px in
// Japanese before any cell gains a line, and English has no more than the 78px "Loss widened" it already shows (CRWV). The cell's type
// is 12px Geist with tabular digits (前年−0.87 56px, vs −$329.5M 74px), so 6.5em is the most any of these texts may take.
const YOY_CELL_EM = 6.5;
const textEm = text => [...text].reduce((em, ch) => em + (/[　-ヿ一-鿿＀-￯]/.test(ch) ? 1 : /[0-9−$+%]/.test(ch) ? 0.6
  : /[.,ijlt]/.test(ch) ? 0.3 : ch === ' ' ? 0.27 : /[MW]/.test(ch) ? 0.95 : /[A-Z]/.test(ch) ? 0.8 : /[mw]/.test(ch) ? 0.85 : 0.56), 0);

test('the width model matches what the browser measured', () => {
  for (const [text, px] of [['前年−0.87', 56], ['前年−3.295億', 75], ['vs −$329.5M', 74], ['赤字縮小', 48]])
    assert.ok(Math.abs(textEm(text) * 12 - px) <= 3, `${text}: ${textEm(text) * 12}px, measured ${px}px`);
  // the full form the owner turned down does not fit
  assert.ok(textEm('赤字縮小（前年−0.87ドル）') > YOY_CELL_EM && textEm('Loss narrowed (yr ago −$0.87)') > YOY_CELL_EM);
});

test('every loss 前年比 text fits the one line a percentage takes, at any size of figure', () => {
  // year-ago figures from a cent to the largest losses a card could show, as the releases print them (thousands, millions, billions);
  // each as a narrowed loss, a widened loss and a swing to a profit, and a profit a year ago as a swing to a loss
  const perShare = ['-0.01', '-0.87', '-9.99', '-12.34', '-99.99', '0.05', '12.34'];
  const amounts = ['-0.001M', '-0.756M', '-37.5M', '-119.6M', '-293.957M', '-998.765M', '-1.054955B', '-9.999B', '-12.345B', '-99.99B',
    '-123.4B', '-999.9B', '0.5M', '2M', '450.5M', '9.999B', '123.4B'];
  const cases = [...['eps', 'adjusted-eps'].flatMap(key => perShare.map(ago => [key, ago, ''])),
    ...['net-income', 'operating-income', 'adjusted-net-income'].flatMap(key => amounts.map(ago => [key, ago.slice(0, -1), ago.slice(-1)]))];
  for (const [key, ago, unit] of cases) {
    const before = Number(ago);
    for (const now of before < 0 ? [before / 2, before * 2, -before] : [-before]) {
      const value = `$${now.toFixed(unit ? 4 : 2)}${unit}`;
      const card = earningsCard([{ key: 'revenue', ja: '', en: '', value: '$1B', comparisons: { yearAgo: '$0.9B' } },
        { key, ja: '', en: '', value, comparisons: { yearAgo: `$${ago}${unit}` } }]);
      const row = [...card.results, ...card.others].find(r => r.key === key);
      assert.ok(row?.yoyWords, `${key} ${value} vs ${ago}${unit}: a loss row`);
      for (const lang of ['ja', 'en']) {
        const text = row.yoy[lang];
        assert.ok(textEm(text) <= YOY_CELL_EM, `${key} ${value} vs ${ago} (${lang}): "${text}" is ${textEm(text).toFixed(2)}em, more than the ${YOY_CELL_EM}em one line holds`);
        assert.doesNotMatch(text, /[（(]/, `${lang}: no bracketed second part`);
      }
    }
  }
});
