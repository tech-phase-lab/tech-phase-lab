import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {entityIssues,entityPromptLine,entityRetryInstruction,translationGlossary} from '../lib/research/translation-entities.ts';
import {translateTitles,TITLE_INSTRUCTIONS,ownerLine} from '../services/resolute-api/shock-candidates.mjs';
import {translateOwnerLine} from '../services/resolute-api/owner-line.mjs';
import {draftRizel} from '../services/resolute-api/shock-redo.mjs';

// Owner, Dec 13 (「誤翻訳はマジで気をつけて…クレームは絶対にさけなきゃいけない」): the audited mistranslations — P01 Barclays →
// バンク・オブ・アメリカ, P23 Fei-Fei Li → 費飛, F02 "CPA brief" → CPAブリーフ, F03 Treasuries → 財務省債, and 3四半期 for 第3四半期 —
// are rejected by every RESOLUTE translation (shock headlines, summaries, the RIZEL line's English, the owner's line) and taught in
// every prompt. The same list drives the Python translators (tests/test_translation_entities.py).

const AUDIT=[
 ['バンク・オブ・アメリカ、エヌビディアの目標株価を引き上げ','Barclays raises Nvidia price target','バークレイズ、エヌビディアの目標株価を引き上げ'],
 ['AIのゴッドマザー費飛、新会社を設立','AI godmother Fei-Fei Li launches new company','AIのゴッドマザー、フェイフェイ・リーが新会社を設立'],
 ['メタ最高会計責任者、CPAブリーフの拡大と雇用増を予見','Meta chief accounting officer sees CPA brief expanding, more hiring','メタの最高会計責任者、公認会計士の役割拡大と雇用増を見込む'],
 ['株売りから逃れる投資家で財務省債利回りが下落','Treasury yields fall as investors flee stock selloff','株売りを受けて米国債に資金流入、利回り低下'],
 ['エヌビディア、3四半期の売上高が過去最高','Nvidia third-quarter revenue hits record','エヌビディア、第3四半期の売上高が過去最高'],
];

test('the audited mistakes are found; the correct translations pass; ordinary Japanese is not refused',()=>{
 for(const [wrong,en,right] of AUDIT){assert.ok(entityIssues(wrong,en,{kept:true}).length,wrong);assert.deepEqual(entityIssues(right,en,{kept:true}),[],right);}
 assert.deepEqual(entityIssues(AUDIT[0][0],AUDIT[0][1],{kept:true}).map(i=>i.kind).sort(),['missing','wrong']);
 for(const [ja,en] of [['マイクロン、2四半期連続で増益','Micron posts profit growth for second straight quarter'],['米国債利回りが低下','Treasury yields fall'],['JPモルガン、エヌビディアを推奨','JPMorgan recommends Nvidia'],['Barclays、目標株価を引き上げ','Barclays raises price target']])
  assert.deepEqual(entityIssues(ja,en,{kept:true}),[],ja);
});

test('the prompts carry the do / don\'t examples, and the shared list keeps the audited entries',()=>{
 const line=entityPromptLine();
 for(const x of ['Barclays is never バンク・オブ・アメリカ','フェイフェイ・リー, never 費飛','公認会計士, never CPAブリーフ','米国債, never 財務省債','第3四半期, never 3四半期'])assert.ok(line.includes(x),x);
 assert.ok(TITLE_INSTRUCTIONS.endsWith(line));
 for(const f of ['services/resolute-api/risk-job.mjs','services/resolute-api/owner-line.mjs'])assert.match(readFileSync(new URL(`../${f}`,import.meta.url),'utf8'),/entityPromptLine\(\)/,f);
 const keys=new Set([...translationGlossary().entities,...translationGlossary().glossary].map(x=>x.key));
 for(const k of ['barclays','bank-of-america','fei-fei-li','cpa','treasuries','quarter'])assert.ok(keys.has(k),k);
 assert.match(entityRetryInstruction(entityIssues(AUDIT[0][0],AUDIT[0][1],{kept:true})),/Barclays: write it as バークレイズ/);
});

test('shock headlines: a wrong name is translated once more with the names spelled out; still wrong, the English stays and it is logged',async()=>{
 const calls=[],logs=[];
 const call=async({input,instructions})=>{calls.push({input:JSON.parse(input),instructions});
  const titles=JSON.parse(input).titles;return {titles:titles.map(t=>/ENTITY RETRY/.test(instructions)?(t.startsWith('Barclays')?'バークレイズ、エヌビディアの目標株価を引き上げ':'財務省債利回りが下落'):AUDIT.find(a=>a[1]===t)?.[0]??'見出し')};};
 const out=await translateTitles({titles:[AUDIT[0][1],AUDIT[3][1]],call,log:l=>logs.push(JSON.parse(l))});
 assert.equal(out[0],'バークレイズ、エヌビディアの目標株価を引き上げ','fixed by the retry');
 assert.equal(out[1],null,'still wrong: untranslated (the English headline is shown)');
 assert.equal(calls.length,2);assert.match(calls[1].instructions,/バンク・オブ・アメリカ is not in the source/);
 assert.deepEqual(logs.map(l=>[l.event,l.lane,l.state]),[['TRANSLATION_ENTITY_MISMATCH','shock-title','english-kept']]);
});

test('the RIZEL line\'s English and the owner\'s line keep the names (never Bank of America for バークレイズ)',async()=>{
 // The owner's line: a wrong English is asked once more; still wrong, '' (the Japanese is saved and the page flags it).
 const ja='バークレイズの引き上げは比重を確かめる材料です。';
 let n=0;const bad=async()=>({lines:['Bank of America\'s upgrade is a reason to check your weighting.']});
 assert.equal(await translateOwnerLine(ja,{call:async(...a)=>{n++;return bad(...a);},rules:{RIZEL_TRANSLATE:'x',RIZEL_TRANSLATE_SCHEMA:{}}}),'');assert.equal(n,2);
 const good=await translateOwnerLine(ja,{call:async()=>({lines:['Barclays\'s upgrade is a reason to check your weighting.']}),rules:{RIZEL_TRANSLATE:'x',RIZEL_TRANSLATE_SCHEMA:{}}});
 assert.match(good,/Barclays/);
 const kept=await ownerLine({own:{ja},call:bad});assert.equal(kept.en,ja,'the Japanese stands in');
});

test('the RIZEL line drafter treats an English line that changes a name as a broken line (redrafted, never kept)',async()=>{
 const asked=[];
 const article={id:'a'.repeat(64),url:'https://news.example/b',publishedAt:'2026-12-12T16:00:00.000Z',market:{index:'nas100',session:null,reading:null},stars:null,
  ja:{title:'バークレイズ、エヌビディアの目標株価を引き上げ',source:'CNBC',content:'バークレイズがエヌビディアの目標株価を引き上げました。',date:'2026年12月13日'},en:{title:'Barclays raises Nvidia price target',source:'CNBC',content:'Reported.',date:'December 12, 2026'}};
 await draftRizel({article,stars:2,call:async a=>{asked.push(a);return {ja:'目標株価の引き上げは一日の材料です。バークレイズの見方が変わっても決めた配分を一度確かめておきます。',en:asked.length===1?'Bank of America raised its target; check your allocation.':'Barclays raised its target; check your allocation.'};}}).catch(()=>null);
 assert.ok(asked.length>=2,'redrafted');assert.ok(JSON.parse(asked[1].input).codes?.includes('en-entity'));
});
