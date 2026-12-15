// Owner, Dec 15 23:30 JST: 「市場が開いたらまず反映させるのが当たり前じゃない？」 (SPY −1.11% at 23:30:29 was Monday's move) and
// 「プレが続いてる感じに見えるからプレ終わった瞬間に消すべき」 (the chart's プレ band once the session opened).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { openingQuote } from '../lib/research/market-quote.ts';

const open = Date.parse('2026-12-15T14:30:29Z'); // 09:30:29 New York, Tuesday
const monday = { price: 697.43, change: -7.86, percentChange: -1.11443, session: '2026-12-14', extended: { price: 701.2, change: 3.77, percentChange: 0.54, asOf: '2026-12-15T14:29:00Z', session: 'pre' } };

test('right after the open, the previous session\'s quote shows today\'s move from its close, never yesterday\'s change', () => {
  const q = openingQuote(monday, open);
  assert.equal(q.price, 701.2);
  assert.ok(Math.abs(q.percentChange - 0.5405) < 0.001, String(q.percentChange));
  assert.equal(q.extended, null);
  const none = openingQuote({ ...monday, extended: null }, open);
  assert.equal(none.percentChange, null);
  assert.equal(none.change, null);
});

test('today\'s quote, and any quote outside the regular session, is unchanged', () => {
  const today = { ...monday, session: '2026-12-15', percentChange: 0.56 };
  assert.equal(openingQuote(today, open), today);
  assert.equal(openingQuote(monday, Date.parse('2026-12-15T14:00:00Z')), monday, 'pre-market');
  assert.equal(openingQuote(monday, Date.parse('2026-12-15T21:30:00Z')), monday, 'after-hours');
});

test('the market board and the quote reads use it; the chart no longer draws the プレ band after pre-market', () => {
  const data = readFileSync(new URL('../lib/research/market-data.ts', import.meta.url), 'utf8');
  assert.match(data, /const quote = openingQuote\(read\);/);
  assert.match(data, /out\[t\] = openingQuote\(hit\.value\)/);
  const chart = readFileSync(new URL('../app/research/price/price-chart.tsx', import.meta.url), 'utf8');
  assert.ok(!/preBand\(bars/.test(chart));
});
