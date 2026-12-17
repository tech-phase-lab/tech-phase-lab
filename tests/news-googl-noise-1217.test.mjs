// Owner, Dec 17 (「またGoogleのニュース…いらない。」): a personal-wealth story about Bezos' old bets and a profile of who decides which AI
// projects survive at Google are not company news; real Alphabet news stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import {isNotNews} from '../lib/research/wire-stories.ts';

test('the wealth-bet story and the which-projects-live-or-die profile are dropped; real GOOGL news stays', () => {
  for (const [ja, en] of [
    ['家族に伝わる25万ドルの習慣：ジェフ・ベゾスの両親は1995年にアマゾンに賭け、彼は1998年にグーグルに賭け、その持ち分だけでメランダ・フレンチ・ゲイツより裕福に',
      "The $250,000 Family Habit: Jeff Bezos' Parents Bet On Amazon In 1995, He Bet On Google In 1998 — That Stake Alone Makes Him Richer Than Melinda French Gates"],
    ['サージェイ・ブリン、GoogleでどのAIプロジェクトを存続させるか決定中：FT', 'Sergey Brin Is Deciding Which AI Projects Live or Die at Google: FT'],
  ]) { assert.equal(isNotNews(ja, en), true, ja); assert.equal(isNotNews(en), true, en); }
  for (const [ja, en] of [
    ['アルファベット、Gemini 3を発表', 'Alphabet unveils Gemini 3'],
    ['グーグル、AIデータセンターに400億ドル投資へ', 'Google to invest $40 billion in AI data centers'],
    ['米司法省、グーグルの広告技術事業の分割を要求', 'DOJ seeks breakup of Google ad tech business'],
    ['グーグル、ウェイモの資金調達で160億ドルを確保', 'Waymo raises $16 billion in funding round led by Alphabet'],
    ['グーグル、Fitbit部門を閉鎖へ', 'Google to shut down Fitbit unit'],
    ['サージェイ・ブリン、Googleの新AIチームを率いる', 'Sergey Brin to lead new AI team at Google'],
  ]) assert.equal(isNotNews(ja, en), false, ja);
});
