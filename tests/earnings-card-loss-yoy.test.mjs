import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCopy, earningsCard, periodText } from '../lib/research/earnings-card.ts';

// Dec 6 (owner, on the SNOW Q3 FY2027 card: 「赤字縮小だけってどういうこと？数字は？」). The facts as production's
// /api/research/earnings-results?month=2026-12 stores them (SEC 8-K of Dec 2, 2026). A loss has no meaningful percentage change,
// so the card wrote only 赤字縮小; the year-ago figure, which the stored result already carries, now takes the percentage's place.
// Owner, same day: 「赤字縮小（前年−0.87ドル）これにしたら枠に収まらないだろ？行数が変わるかどうかも常に意識してくれ」: the cell holds the
// figure alone, one line like a percentage; the words go to the copy for X and the cell's title. Owner, then: 「前年比なんだから前年なんて
// いらなくね？普通にさっきみたいに-3.300億みたいに書けばいいだけ」: the figure as the 実績 column writes it, without ドル, 前年 or "vs"
// (−3.295億, "−$329.5M"), and it must fit beside an expectation.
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
  assert.deepEqual(rows.eps.yoy, { ja: '−0.87', en: '−$0.87' });
  assert.deepEqual(rows['operating-income'].yoy, { ja: '−3.295億', en: '−$329.5M' });
  assert.deepEqual(rows['net-income'].yoy, { ja: '−2.940億', en: '−$294.0M' });
  // the words stay in the copy for X and the cell's title
  assert.deepEqual(rows['operating-income'].yoyWords, { ja: '赤字縮小（前年−3.295億ドル）', en: 'Loss narrowed (yr ago −$329.5M)' });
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
  assert.deepEqual([rows.eps.yoy.ja, rows.eps.yoyWords.ja, rows.eps.yoyTone], ['−0.08', '黒字転換（前年−0.08ドル）', 'up']);
  assert.deepEqual([rows['net-income'].yoy.ja, rows['net-income'].yoyWords.ja, rows['net-income'].yoyTone], ['200万', '赤字転換（前年200万ドル）', 'down']);
  assert.equal(rows.revenue.yoy.ja, '+11%');
});

// The one-line rule. Every cell but the item name is nowrap, so a wider 前年比 text widens its column, the item names wrap onto more
// lines and the table runs out of the card (the Dec 6 PR head at 360px: 赤字縮小（前年−3.295億ドル） past the card's edge, 売上高 on two
// lines). Measured Dec 6 at 360px, deviceScaleFactor 2, on the SNOW, NBIS, CRWV and CRDO cards with an expectation in every loss row
// (SNOW 営業損失 予想−2.10億, 純損失 −2.20億; NBIS 純利益 0.85億; CRWV 純損失 −6.50億): a loss row's 前年比 cell has 82px in Japanese
// before any cell gains a line, 67px in English (NBIS, beside its 予想). The cell's type is 12px Geist with tabular digits (−3.295億
// 51px, −$329.5M 57px), so 6.5em (78px) Japanese and 5.5em (66px) English are the most these texts may take; every English one is
// also narrower than the 79px "Loss widened" the cards showed before.
const YOY_CELL_EM = { ja: 6.5, en: 5.5 };
const textEm = text => [...text].reduce((em, ch) => em + (/[　-ヿ一-鿿＀-￯]/.test(ch) ? 1 : /[0-9−$+%]/.test(ch) ? 0.6
  : /[.,ijlt]/.test(ch) ? 0.3 : ch === ' ' ? 0.27 : /[MW]/.test(ch) ? 0.95 : /[A-Z]/.test(ch) ? 0.8 : /[mw]/.test(ch) ? 0.85 : 0.56), 0);

test('the width model matches what the browser measured', () => {
  for (const [text, px] of [['前年−0.87', 56], ['前年−3.295億', 75], ['前年−3,800万', 75], ['vs −$329M', 64], ['vs −$12.34', 63], ['vs −$329.5M', 74], ['赤字縮小', 48]])
    assert.ok(Math.abs(textEm(text) * 12 - px) <= 3, `${text}: ${textEm(text) * 12}px, measured ${px}px`);
  // the full form the owner turned down does not fit
  assert.ok(textEm('赤字縮小（前年−0.87ドル）') > YOY_CELL_EM.ja && textEm('Loss narrowed (yr ago −$0.87)') > YOY_CELL_EM.en);
});

test('every loss 前年比 text fits the one line a percentage takes beside an expectation, at any size of figure', () => {
  // year-ago figures from a cent to the largest losses a card could show, as the releases print them (thousands, millions, billions);
  // each as a narrowed loss, a widened loss and a swing to a profit, and a profit a year ago as a swing to a loss
  const perShare = ['-0.01', '-0.87', '-9.99', '-12.34', '-99.99', '0.05', '12.34'];
  const amounts = ['-0.001M', '-0.756M', '-9.996M', '-37.5M', '-119.6M', '-293.957M', '-998.765M', '-999.6M', '-1.054955B', '-9.999B', '-12.345B', '-99.99B',
    '-123.4B', '-499.9B', '0.5M', '2M', '450.5M', '9.999B', '123.4B'];
  const cases = [...['eps', 'adjusted-eps'].flatMap(key => perShare.map(ago => [key, ago, ''])),
    ...['net-income', 'operating-income', 'adjusted-net-income'].flatMap(key => amounts.map(ago => [key, ago.slice(0, -1), ago.slice(-1)]))];
  for (const [key, ago, unit] of cases) {
    const before = Number(ago);
    for (const now of before < 0 ? [before / 2, before * 2, -before] : [-before]) {
      const value = `$${now.toFixed(unit ? 4 : 2)}${unit}`;
      const card = earningsCard([{ key: 'revenue', ja: '', en: '', value: '$1B', comparisons: { yearAgo: '$0.9B' } },
        // an expectation in the same row (the 予想 column filled, the owner's worst case)
        { key, ja: '', en: '', value, comparisons: { yearAgo: `$${ago}${unit}`, consensus: `$${(now * 1.1).toFixed(unit ? 3 : 2)}${unit}` } }]);
      const row = [...card.results, ...card.others].find(r => r.key === key);
      assert.ok(row?.yoyWords, `${key} ${value} vs ${ago}${unit}: a loss row`);
      assert.ok(row.consensus, `${key}: the 予想 column is filled`);
      for (const lang of ['ja', 'en']) {
        const text = row.yoy[lang];
        assert.ok(textEm(text) <= YOY_CELL_EM[lang], `${key} ${value} vs ${ago}${unit} (${lang}): "${text}" is ${textEm(text).toFixed(2)}em, more than the ${YOY_CELL_EM[lang]}em one line holds`);
        assert.doesNotMatch(text, /[（(]|^(前年|vs )/, `${lang}: the figure alone, no bracketed second part, no 前年 / vs`);
      }
    }
  }
});

test('year-ago amounts as the 実績 column writes them, without ドル', () => {
  const ago = yearAgo => rowsOf(earningsCard([{ key: 'revenue', ja: '', en: '', value: '$1B', comparisons: { yearAgo: '$0.9B' } },
    { key: 'net-income', ja: '', en: '', value: '$-1M', comparisons: { yearAgo } }]))['net-income'].yoy;
  assert.deepEqual(ago('$-119.6M'), { ja: '−1.20億', en: '−$119.6M' });
  assert.deepEqual(ago('$-37.5M'), { ja: '−3,750万', en: '−$37.5M' });
  // under $1M in thousands in English (the 実績 formatter would write −$756000.0)
  assert.deepEqual(ago('$-0.756M'), { ja: '−76万', en: '−$756K' });
  assert.deepEqual(ago('$-1.054955B'), { ja: '−10.55億', en: '−$1.05B' });
  assert.deepEqual(ago('$-12.345B'), { ja: '−123.5億', en: '−$12.3B' });
  assert.deepEqual(ago('$2M'), { ja: '200万', en: '$2.00M' });
});

test('a negative rate on the card is written with the minus sign (U+2212) like every other figure', () => {
  // Dec 6 (production, SNOW Q3 FY2027): 営業利益率 read "-12.9%" with an ASCII hyphen beside −0.65 and −2.288億
  const rows = rowsOf(earningsCard(SNOW));
  assert.deepEqual(rows['operating-margin'].actual, { ja: '−12.9%', en: '−12.9%' });
  const card = earningsCard([...SNOW, { key: 'adjusted-gross-margin', ja: '', en: '', value: '-3.4%', comparisons: { consensus: '-2.0%' } }]);
  const adjusted = rowsOf(card)['adjusted-gross-margin'];
  assert.deepEqual([adjusted.actual.ja, adjusted.consensus.ja], ['−3.4%', '−2.0%']);
  assert.doesNotMatch(JSON.stringify(card), /"-\d/);
});
