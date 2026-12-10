import test from 'node:test';
import assert from 'node:assert/strict';
import {redoTitleIssues,naturalJaTitle,newDevelopment,NO_REPEAT_CODES,REDO_TITLE_MAX} from '../lib/resolute/shock-redo.ts';
import {macroResultsFromFeed,macroTitle,macroKind,isPreviewHeadline} from '../lib/resolute/shock-macro.ts';
import {scheduledReleases,noRepeatSafeLine,editionTitles,checkEditionTitle,TITLE_STRONG_MODEL,TITLE_MINI_MODEL,redoMailText,draftTitle,TITLE_REDRAFT_MODEL} from '../services/resolute-api/shock-redo.mjs';
import {MODEL_PRICES,REASONING_MODELS,requestCostBound,serializeBudgetedRequest} from '../services/resolute-api/ai-budget.mjs';

// The minimal changes on the production version 3d1fc30 (owner, Dec 10): scheduled releases always in, no duplicate news, no repeated
// RIZEL lines, stronger headlines (gpt-5.4, gpt-5.4-mini beside it for the comparison).
test('1. the calendar\'s FOMC / CPI / jobs / PCE releases of the window, one per kind',()=>{
 const r=scheduledReleases(Date.parse('2026-12-09T12:00:00Z'),Date.parse('2026-12-10T21:30:00Z'));
 assert.deepEqual(r.map(e=>e.kind).sort(),['cpi','fomc']);
 assert.deepEqual(scheduledReleases(Date.parse('2026-12-01T00:00:00Z'),Date.parse('2026-12-02T00:00:00Z')),[]);
 const feed={eventResults:[{id:'fomc-2026-12-09',sourceUrl:'https://www.federalreserve.gov/x',releasedAt:'2026-12-09T19:00:00Z',sourceName:'FRB',resultJa:'政策金利を0.25ポイント引き上げ（4.00〜4.25%）',resultEn:'Raised by 0.25 point'}]};
 const res=macroResultsFromFeed(feed);assert.equal(res[0].kind,'fomc');assert.match(macroTitle(res[0]),/FOMCで0.25%利上げ/);
 assert.equal(macroKind('Fed raises rates by a quarter point'),'fomc');assert.equal(isPreviewHeadline('Fed set to announce rate decision'),true);
});
test('2. an event published in the previous 3 editions comes back only with a material new development',()=>{
 assert.equal(newDevelopment('Tesla and SpaceX call off merger talks','Tesla and SpaceX in merger talks'),'ended');
 assert.equal(newDevelopment('Nvidia shares rise again on AI demand','Nvidia shares rise on AI demand'),null);
 assert.equal(newDevelopment('Micron reports record quarterly revenue','Micron shares jump'),'results');
});
test('3. a safe line never repeats an opening or a characteristic phrase of the edition or the previous 3 days',()=>{
 assert.deepEqual([...NO_REPEAT_CODES],['opening-repeat','phrase-repeat']);
 const full={title:'マイクロン、記録的な売上高',summary:'マイクロンが記録的な売上高を発表しました。',titleEn:'Micron reports record revenue',measured:['マイクロン　終値 −3.4%'],others:[],recent:[]};
 const a=noRepeatSafeLine(full);assert.ok(a);
 const b=noRepeatSafeLine({...full,recent:[a.ja]});assert.ok(b);assert.notEqual(a.ja,b.ja);
});
test('4. headlines: the event as a fact; own index names, Chinese wording, a move only and outlets are refused; fixed by rule first',()=>{
 assert.equal(REDO_TITLE_MAX,32);
 for(const t of ['FRB、0.25%利上げ　2027年も2回の利上げを見込む','エヌビディア、10-Qを提出　ファンCEOの基本給1ドルに','米国、半導体の輸出規制を強化'])assert.deepEqual(redoTitleIssues(t),[],t);
 assert.deepEqual(redoTitleIssues('TP大型株100とTP半導体40が上昇'),['own-index']);
 assert.ok(redoTitleIssues('エヌビディア一時−4.8%').includes('move-only'));
 assert.ok(redoTitleIssues('ロイターによるとテスラが合併を断念').includes('source-name'));
 const c=String.fromCharCode;
 assert.ok(redoTitleIssues('テスラ、220万台を'+c(0x53ec,0x56de)).includes('unnatural'));
 assert.equal(naturalJaTitle('テスラ、2.2'+c(0x767e)+'万台を'+c(0x53ec,0x56de)),'テスラ、220万台をリコール');
 assert.equal(TITLE_REDRAFT_MODEL,'gpt-5.4-mini');
});
test('4. the mini redraft of a failing headline is gpt-5.4-mini; a headline fixed by rule needs no call',async()=>{
 const calls=[];
 const got=await draftTitle({title:'TP半導体40が上昇',titleEn:'US imposes new chip export curbs',summary:'米国が半導体の輸出規制を強化しました。',call:async a=>{calls.push(a);return {title:'米国、半導体の輸出規制を強化'};}});
 assert.equal(got.title,'米国、半導体の輸出規制を強化');assert.equal(calls[0].model,'gpt-5.4-mini');
 const c=String.fromCharCode,none=[];
 const fixed=await draftTitle({title:'テスラ、2.2'+c(0x767e)+'万台を'+c(0x53ec,0x56de),titleEn:'Tesla recalls 2.2 million vehicles',call:async a=>{none.push(a);return {title:'x'};}});
 assert.equal(fixed.title,'テスラ、220万台をリコール');assert.equal(none.length,0);
});
test('4. gpt-5.4 writes the edition\'s headlines in one call (reasoning low), gpt-5.4-mini beside it; one gpt-5.4 redraft; else the current one',async()=>{
 const calls=[];
 const stories=[{key:'s1',id:'a',titleEn:'Fed raises rates by 0.25 point, signals two more hikes in 2027',summary:'FRBは0.25%の利上げを決め、2027年も2回の利上げを見込みました。',current:'FRBが利上げ',company:[],source:'Fed raises rates by 0.25 point, signals two more hikes in 2027 FRBは0.25%の利上げを決め、2027年も2回の利上げを見込みました。'},
  {key:'s2',id:'b',titleEn:'US tightens chip export curbs',summary:'米国が半導体の輸出規制を強化しました。',current:'半導体の規制',company:[],source:'US tightens chip export curbs 米国が半導体の輸出規制を強化しました。'}];
 let strongCalls=0;
 const call=async a=>{calls.push(a);const input=JSON.parse(a.input);
  if(a.model===TITLE_STRONG_MODEL){strongCalls++;return {titles:input.stories.map(s=>({key:s.key,title:s.key==='s1'?'FRB、0.25%利上げ　2027年も2回の利上げを見込む':strongCalls===1?'TP半導体40が上昇':'米国、半導体の輸出規制を強化'}))};}
  return {titles:input.stories.map(s=>({key:s.key,title:s.key==='s1'?'FRBが0.25%利上げ':'米国が輸出規制を強化'}))};};
 const out=await editionTitles({stories,call,day:'2026-12-11'});
 assert.equal(out[0].strong,'FRB、0.25%利上げ　2027年も2回の利上げを見込む');assert.equal(out[0].mini,'FRBが0.25%利上げ');
 assert.equal(out[1].strong,'米国、半導体の輸出規制を強化');assert.equal(out[1].redraft,true);
 const strong=calls.filter(a=>a.model===TITLE_STRONG_MODEL);assert.equal(strong.length,2,'one call for the edition, one redraft');
 assert.ok(strong.every(a=>a.reasoning==='low'));assert.equal(calls.filter(a=>a.model===TITLE_MINI_MODEL).length,1);
 assert.deepEqual(JSON.parse(strong[1].input).stories.map(s=>s.key),['s2']);assert.deepEqual(JSON.parse(strong[1].input).stories[0].codes,['numbers'],'TP半導体40: a number not in the input');
 // A number not in the input is refused.
 assert.equal(checkEditionTitle('FRB、0.5%利上げ',{source:stories[0].source,company:[]}).title,null);
});
test('4. the mail shows the gpt-5.4-mini headline beside the published gpt-5.4 one',()=>{
 const c={id:'a'.repeat(64),url:'https://news.example/a',publishedAt:'2026-12-10T19:00:00Z',group:'market',rank:1,source:{title:'Fed raises',tickers:[],publisher:'Reuters'},ja:{title:'FRB、0.25%利上げ',source:'Reuters',content:'FRBが利上げしました。',date:'2026年12月11日'},en:{title:'x',source:'Reuters',content:'x',date:'x'},market:{index:'nas100',session:null,reading:null},suggested:{stars:4,reason:{ja:'理由',en:'x'},by:'rule'}};
 const t=redoMailText({mode:'final',day:'2026-12-11',candidates:[c],planned:[{id:c.id,stars:4,rizel:{ja:'一言',by:'ai'},titleMini:'FRBが0.25%利上げ'}]});
 assert.match(t,/1\. FRB、0.25%利上げ\n（見出しの比較 gpt-5.4-mini案：FRBが0.25%利上げ）/);
});
test('the budget prices gpt-5.4 with reasoning (ported from the rebuild branch)',()=>{
 assert.deepEqual({...MODEL_PRICES['gpt-5.4']},{input:2.5,cachedInput:0.25,output:15});assert.equal(REASONING_MODELS['gpt-5.4'],'low');
 assert.ok(requestCostBound('x'.repeat(4000),'gpt-5.4',3000)>0);
 assert.doesNotThrow(()=>serializeBudgetedRequest({model:'gpt-5.4',max_output_tokens:3000,input:'x'}));
 assert.throws(()=>serializeBudgetedRequest({model:'gpt-5.4-mini',max_output_tokens:5000,input:'x'}));
});
