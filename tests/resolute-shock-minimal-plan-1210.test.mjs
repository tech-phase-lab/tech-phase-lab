import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRedoPlan} from '../services/resolute-api/shock-redo.mjs';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';

// The minimal changes (owner, Dec 10) in the plan itself (buildRedoPlan): the CPI of 12/10 is in the edition although the judgement
// did not call it causal; a story of an event published in the previous editions is dropped and logged; the lines are checked for
// repeats and logged.
const Q=SUMMARY_QUESTION.ja;
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,tickers,lane='company')=>({title,bodyEn:`${title}. The report described what happened and how the shares reacted during the day in detail, with the figures the release gave.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'CNBC',tickers,lane,sentiment:'neutral'});
const NOW=new Date('2026-12-10T21:30:00Z');
const MOVES={'2026-12-10':{nas100:{previousDate:'2026-12-09',changePercent:-2.1,typicalPercent:0.9,up:12,down:88,total:100},sox:{previousDate:'2026-12-09',changePercent:-3.4,typicalPercent:2,up:6,down:34,total:40},fear:{level:26,previousLevel:20},
 stocks:{MU:{previousDate:'2026-12-09',changePercent:-7.5,typicalPercent:3},NVDA:{previousDate:'2026-12-09',changePercent:-5.8,typicalPercent:2.5}}}};
const JA={Nvidia:['エヌビディアが台湾出荷を再点検','エヌビディアは台湾からの出荷を点検し直すと発表しました。'],Micron:['マイクロンがメモリー価格の下落を警告','マイクロンはメモリー価格の下落が続くと警告しました。'],Stocks:['米国11月の消費者物価が上昇','11月の米消費者物価指数は前月比で上昇しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月11日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 10, 2026'}});};
const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:!/consumer prices/i.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
const feed=feedOf([row('Nvidia re-inspects shipments in Taiwan','2026-12-10T16:00:00.000Z',['NVDA']),row('Micron warns memory prices will keep falling','2026-12-10T17:00:00.000Z',['MU']),
 row('Stocks fall as US consumer prices jump more than expected, CPI report shows','2026-12-10T13:45:00.000Z',[],'market')]);
test('1 + 2 + 3 in the plan: the CPI is always in; a published event is dropped (logged); the lines repeat nothing (logged)',async()=>{
 const logs=[];
 const b=await buildRedoPlan({feed,now:NOW,moves:MOVES,judge,summarize,draft:async()=>null,previous:[{title:'Micron warns memory prices will keep falling',tickers:['MU']}],recent:[],log:l=>logs.push(JSON.parse(l))});
 const macro=logs.filter(l=>l.event==='RIZEL_SHOCK_MACRO');
 assert.ok(macro.some(l=>l.kind==='cpi'&&(l.state==='planned'||l.state==='in')),JSON.stringify(macro));
 const titles=b.planned.map(p=>b.candidates.find(c=>c.id===p.id)?.source.title);
 assert.ok(titles.some(t=>/consumer prices/.test(t)),JSON.stringify(titles));
 assert.ok(!titles.some(t=>/Micron/.test(t)),'published in an earlier edition');
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_DEDUPE'&&l.scope==='previous'&&l.state==='dropped'));
 const check=logs.find(l=>l.event==='RIZEL_SHOCK_LINE_CHECK');assert.equal(check.openingRepeats+check.phraseRepeats+check.exactRepeats,0,JSON.stringify(check));
});
