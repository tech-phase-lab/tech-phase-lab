// member-audit-1208 §4 RESOLUTE: AD01/R01/R02 (the PC rulebook), AD02/AD04/AD05 (rulebook copy), AD03 (diagnosis result),
// R03 (home 「あと○%」 from the current price), R05 (non-overlapping option labels), AD07 (morning preview note), R08 (tax label).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rulebookChapters} from '../lib/resolute/rulebook.ts';
import {notebookDocument} from '../lib/resolute/notebook.ts';
import {createReviewSamplePlan} from '../lib/resolute/review-sample.ts';
import {todayView} from '../lib/resolute/today-tasks.ts';
import {firstLineView} from '../lib/resolute/first-line.ts';
import {QUESTIONS_JA} from '../lib/resolute/diagnosis-questions-ja.ts';
import {EN_QUESTIONS} from '../lib/resolute/diagnosis-copy.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const plan=()=>({...createReviewSamplePlan(),updatedAt:'2026-12-08T00:00:00Z'});

test('AD02/AD04/AD05: chapter titles and lines, the same in the book, the contents and the saved copy',()=>{
 const ja=rulebookChapters(plan(),'ja'),en=rulebookChapters(plan(),'en');
 assert.ok(ja.some(c=>c.title==='手を止めるとき'));assert.ok(!ja.some(c=>c.title==='手を止めると決めたとき'));
 assert.equal(ja.find(c=>c.id==='rally').lead,'利益が出ても、ルールを緩めない');
 assert.equal(en.find(c=>c.id==='rally').lead,'My rules still matter when I’m ahead');
 const unset=ja.find(c=>c.id==='exit'),unsetEn=en.find(c=>c.id==='exit');
 assert.equal(unset.paragraphs[1],'損切りラインを決めたら、届いた時にこのページを開き、保有額と投資の前提を確かめる。');
 assert.equal(unsetEn.paragraphs[1],'Once you set an exit level, return to this page if it’s reached. Review your holdings and the reasons behind your investment.');
 const set=rulebookChapters({...plan(),stopLossPct:20},'ja').find(c=>c.id==='exit');
 assert.match(set.paragraphs[1],/^数字に触れたらこのルールを開いて/,'a set exit level keeps its sentence');
 const saved=notebookDocument(plan(),'ja');
 assert.ok(saved.includes('手を止めるとき')&&saved.includes('利益が出ても、ルールを緩めない'));
});

test('AD01/R01/R02: the PC book never draws old pages with new units, keeps the chapter on a language switch, and keeps short ends',()=>{
 const s=read('app/resolute/notebook/spread.tsx');
 assert.match(s,/const pages = measured\?\.units === units \? measured\.pages : unmeasured;/);
 assert.match(s,/relocate\.current = anchor\.current;/);
 assert.match(s,/chapterGroup\(chapters\[p\.chapter\]\) === group/);
 assert.match(s,/return fill\(\) < 0\.34;/);
 assert.match(read('app/resolute/notebook/book-pc.module.css'),/\.body\.tight2 p, \.body\.tight2 li \{ line-height: 1\.8; font-size: 12\.5px; \}/);
});

test('AD03: the investable amount is explained as what is left after the cash cushion and near-term money',()=>{
 const d=read('lib/resolute/diagnosis.ts');
 assert.match(d,/"生活費の備えと、3年以内に使うお金を取り分けた、投資に使える額です"/);
 assert.doesNotMatch(d,/貯金と、3年以内に使うお金を除いた/);
});

test('R03: 今日やること 「あと○%」 is the fall from the current price, the same number as the Shock Gauge',()=>{
 const base={lines:{buyDropPct:15,stopLossPct:null,surgeCapPct:null},rules:null,shares:{},thermometer:null,estimate:null};
 const view=todayView({...base,news:[{stars:4,changePercent:-2}],topStory:{id:'a1',stars:4},stocks:[{symbol:'NVDA',fromReferencePct:-8.2}]});
 const wait=view.tasks.find(t=>t.id==='wait');
 assert.equal(wait.value.ja,'あと7.4%');assert.equal(wait.value.en,'7.4% away');
 const gauge=firstLineView([{symbol:'NVDA',referencePrice:100}],[{dropPct:15}],{NVDA:{price:91.8,asOf:new Date().toISOString()}});
 assert.equal(gauge.awayPct,7.4);
});

test('R05: Q04 and Q23 labels no longer overlap; option ids and values stay. Q01 (owner, Dec 8): 1年未満 … 10年以上',()=>{
 const q=id=>QUESTIONS_JA.find(x=>x.id===id).o.map(o=>[o.id,o.label,o.val]);
 assert.deepEqual(q('q04').slice(0,5),[['m0','1か月未満',0],['m1','1〜3か月未満',1],['m3','3〜6か月未満',3],['m6','6〜12か月未満',6],['m12','12か月以上',12]]);
 assert.deepEqual(q('q23').map(x=>x.slice(0,2)),[['lt10','10%未満'],['p10to30','10〜30%未満'],['p30to50','30〜50%'],['gt50','50%超'],['none','まだ持っていない']]);
 assert.deepEqual(q('q01').map(x=>x.slice(0,2)),[['first','1年未満'],['1to3','1〜3年'],['3to5','3〜5年'],['5to10','5〜10年'],['10plus','10年以上']]);
 assert.deepEqual(EN_QUESTIONS.q01.options,['Less than 1 year','1–3 years','3–5 years','5–10 years','10+ years']);
 // Scoring: only "first" (now 1年未満) counts, +2 for the learner type, and it keeps its rulebook line.
 assert.match(read('lib/resolute/diagnosis.ts'),/p\(is\(i, "q01", "first"\), 2\)/);
 assert.match(read('lib/resolute/rulebook.ts'),/a\.q01==="first"\|\|a\.q10==="no_drop_yet"/);
 assert.doesNotMatch(read('lib/resolute/diagnosis.ts'),/"q01", "(?:1to3|3to5|5to10|10plus|5to7|7to10)"/);
});

test('AD07 and R08: the morning preview note and the account of 「ほかの利益」',()=>{
 assert.doesNotMatch(read('app/resolute/notifications-screen.tsx'),/送信されません/,'owner order Dec 13: the preview note is gone');
 const tax=read('app/resolute/tax/screen.tsx');
 assert.equal(tax.split('t("今年のほかの利益\\n（特定・一般口座）", "Other gains this year\\n(taxable accounts)")').length-1,2,'phone and PC');
});

test('B8: the quiz start screen says 急騰の夜も, as the landing page does',()=>{
 const s=read('app/resolute/screen.tsx');
 assert.match(s,/intro:"暴落の夜も、急騰の夜も、自分のルールに立ち戻るためのキット。"/);
 assert.match(s,/intro:"A kit to help you return to your own rules when markets crash and when they soar\."/);
 // The account page's RESOLUTE line says the same in both languages (#1250 changed its Japanese).
 assert.ok(read('app/research/account/account-view.tsx').includes('t("暴落の夜も、急騰の夜も、自分のルールに立ち戻るためのキット。", "A kit to help you return to your own rules when markets crash and when they soar.")'));
});
