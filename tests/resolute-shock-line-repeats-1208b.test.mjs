import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {lineBans,lineEndings} from '../lib/resolute/shock-redo.ts';

// Owner (Dec 8, follow-up to #1246): a RIZEL line that repeats the day's or the recent lines (ending or advice) may be published only
// as a last resort. A redraft that still repeats gets up to two more rewrites from other angles, with the lines and the banned endings
// and stance words given explicitly; the safe line itself varies and avoids the recent endings; how often a safe line or a repeat
// survives is logged.
const Q=SUMMARY_QUESTION.ja;
const article=(id,title,content)=>parseRiskArticle({id,url:`https://news.example/${id}`,publishedAt:'2026-12-07T16:00:00.000Z',market:{index:'nas100',session:'2026-12-07',reading:null},stars:null,quoteId:null,
 ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},en:{title:'x',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});
const MU=article('a'.repeat(64),'マイクロン、メモリー価格の下落を警告','マイクロンはメモリー価格の下落が続くと警告しました。');
// A line of today that ends 「〜ください」 and uses 比重 / 確かめ.
const today=['半導体株の重しになる話がエヌビディアの出荷点検です。半導体株の比重を一度確かめてください。'];
const REPEAT='値動きの大きい株ほど効く話がマイクロンの警告です。メモリー株の比重を一度確かめてください。';

test('lineBans: the day\'s endings and the shared stance words are listed for the rewrite',()=>{
 const bans=lineBans(REPEAT,{title:MU.ja.title,summary:'マイクロンはメモリー価格の下落が続くと警告しました。',others:today,recent:['決めた配分はそのままにします。']});
 assert.ok(bans.endings.includes('ださい'));assert.deepEqual(bans.endings,[...new Set(today.flatMap(lineEndings))]);
 assert.ok(bans.stances.some(s=>/比重|確かめ/.test(s)),JSON.stringify(bans));assert.ok(bans.stances.includes('配分'));
 assert.ok(bans.stances.every(s=>typeof s==='string'&&s.length));
});

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// a redraft that still repeats gets up to two more rewrites

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// the extra rewrites stop at the run\'s budget

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// a rewrite that breaks a hard rule is never taken over the repeat

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// the safe line varies

// ---- The plan: a repeat that survives is replaced by a safe line that repeats nothing, and both are counted. ----
// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// plan: Micron\'s line still repeats after all rewrites

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// plan: when no safe line can avoid the repeat

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// 08:20: a safe line swapped in at publish
