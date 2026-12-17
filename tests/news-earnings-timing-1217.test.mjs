// Owner, Dec 17 (「マイクロンまだ決算じゃないけど？この翻訳ヤバくねーか？」): 「マイクロン決算を受けダウ平均先物上昇」 at 10:55 JST, before
// Micron's results (call 12/17 14:30 Denver). A headline saying a move followed results that are still ahead is hidden.
import test from 'node:test';
import assert from 'node:assert/strict';
import {prematureResults, wireStories} from '../lib/research/wire-stories.ts';

const WRONG = 'マイクロン決算を受けダウ平均先物上昇、ルトニック氏証言控え、新規買い7件';
test('before the results: hidden; after them: kept; other wording kept', () => {
  assert.equal(prematureResults('MU', WRONG, '2026-12-17T01:55:00Z'), true);
  assert.equal(prematureResults('MU', WRONG, '2026-12-17T23:30:00Z'), false, 'after the release the wording is right');
  assert.equal(prematureResults('MU', 'マイクロン決算を控えダウ平均先物上昇', '2026-12-17T01:55:00Z'), false);
  assert.equal(prematureResults('NVDA', WRONG, '2026-12-17T01:55:00Z'), false, 'only the company whose release is ahead');
  const wire = {MU: [{id: 'a', titleEn: 'Dow Jones Futures Rise Ahead Of Micron Earnings, Lutnick Testimony; 7 New Buys', titleJa: WRONG,
    publisher: 'Investor\u0027s Business Daily', origin: 'third-party', url: 'https://www.investors.com/a', publishedAt: '2026-12-17T01:55:00Z', source: 'yahoo'}]};
  assert.equal(wireStories(wire, 'ja').length, 0);
});
