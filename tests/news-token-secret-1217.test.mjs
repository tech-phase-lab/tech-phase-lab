// Owner, Dec 17 (「AVGOのニュースいらない」「これもいらない」): a crypto data site's page about a token that tracks a stock and
// "secret weapon" teasers are not company news.
import test from 'node:test';
import assert from 'node:assert/strict';
import {isNotNews} from '../lib/research/wire-stories.ts';

test('token pages and secret-weapon teasers are dropped; real news about tokenized securities and the companies stays', () => {
  for (const [ja, en] of [
    ['Wrapped Broadcom Tokenized Stock（xStock）：資金調達、投資家、チームと主要イベント', 'Wrapped Broadcom Tokenized Stock (xStock): Funding, Investors, Team and Key Events'],
    ['エヌビディアの秘密兵器ASML、突然トラブルに直面', "Nvidia's Secret Weapon ASML Suddenly Faces Trouble"],
  ]) { assert.equal(isNotNews(ja, en), true, ja); assert.equal(isNotNews(en), true, en); }
  for (const [ja, en] of [
    ['アルファベット社長ポラット、60万株を贈与', 'Alphabet President Porat gifts 600,000 shares'],
    ['ブロードリッジとスーパーステート、トークン化証券で協力合意', 'Broadridge and Superstate Agree to Collaborate on Tokenized Securities'],
    ['ASML、2026年の売上見通しを引き上げ', 'ASML raises its 2026 sales outlook'],
  ]) assert.equal(isNotNews(ja, en), false, ja);
});
