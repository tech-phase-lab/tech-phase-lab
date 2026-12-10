import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRedoPlan,REDO_LINES,redoPublishedArticles,redoMailText} from '../services/resolute-api/shock-redo.mjs';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {pickBankLine} from '../services/resolute-api/rizel-bank-line.mjs';

// Owner, Dec 10 (after the 12/11 interim planned nothing): the Shock Gauge has no RIZEL line. The edition is the right news and its ★:
// no line call at 01:00 or 06:00, nothing dropped for lack of a line, published and mailed without one.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-10T21:30:00Z');
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,tickers,lane='company')=>({title,bodyEn:`${title}. The report described what happened and how the shares reacted during the day in detail, with the figures the release gave.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'CNBC',tickers,lane,sentiment:'neutral'});
const MOVES={'2026-12-10':{nas100:{previousDate:'2026-12-09',changePercent:-1.6,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:'2026-12-09',changePercent:-3.1,typicalPercent:2,up:8,down:32,total:40},fear:{level:26,previousLevel:20},
 stocks:{AVGO:{previousDate:'2026-12-09',changePercent:-6.2,typicalPercent:2.5},NVDA:{previousDate:'2026-12-09',changePercent:-3.5,typicalPercent:2.5}}}};
const JA={Broadcom:['ブロードコム、AI需要で売上高が増加','ブロードコムはAI向け半導体の需要で売上高が増えたと発表しました。'],Stocks:['米国11月の消費者物価が上昇','11月の米消費者物価指数は前月比で上昇しました。'],
 Fed:['FRB、0.25%利上げ','FRBは政策金利を0.25%引き上げました。'],Nvidia:['エヌビディア、台湾出荷を再点検','エヌビディアは台湾からの出荷を点検し直すと発表しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月11日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 10, 2026'}});};
const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
const feed=feedOf([
 row('Broadcom beats estimates as AI revenue rises','2026-12-09T22:10:00.000Z',['AVGO']),
 row('Broadcom shares fall after results as margin outlook disappoints','2026-12-10T15:00:00.000Z',['AVGO']),
 row('Broadcom forecasts AI chip revenue to double next year','2026-12-10T12:00:00.000Z',['AVGO']),
 row('Broadcom stock slides 6% on gross margin worries','2026-12-10T18:00:00.000Z',['AVGO']),
 row('Stocks fall as US consumer prices jump more than expected, CPI report shows','2026-12-10T13:45:00.000Z',[],'market'),
 row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:30:00.000Z',[],'market'),
 row('Nvidia re-inspects shipments in Taiwan','2026-12-10T16:00:00.000Z',['NVDA'])]);
test('12/11 without RIZEL lines: CPI, ONE Broadcom story and the rest by the selection; no FOMC; zero line calls',async()=>{
 assert.equal(REDO_LINES,false);
 let lineCalls=0;const logs=[];
 const b=await buildRedoPlan({withLines:REDO_LINES,feed,now:NOW,moves:MOVES,judge,summarize,draft:async()=>{lineCalls++;return null;},previous:[{title:'Fed raises rates by a quarter point',tickers:[]}],recent:[],log:l=>logs.push(JSON.parse(l))});
 const titles=b.planned.map(p=>b.candidates.find(c=>c.id===p.id)?.source.title??'');
 assert.equal(lineCalls,0);
 assert.equal(b.planned.length,3,JSON.stringify(titles));
 assert.equal(titles.filter(t=>/Broadcom/.test(t)).length,1,JSON.stringify(titles));
 assert.ok(titles.some(t=>/consumer prices/.test(t)));assert.ok(!titles.some(t=>/^Fed raises/.test(t)));
 assert.ok(b.planned.every(p=>p.rizel===null||p.rizel===undefined),'no line');
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_MACRO'&&l.kind==='cpi'&&['planned','in'].includes(l.state)));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_RESULTS'&&l.ticker==='AVGO'&&['planned','in'].includes(l.state)));
 // Published without a line (the gate accepts it; no safe line is put in), and mailed without the label.
 const pub=redoPublishedArticles({row:{candidates:b.candidates,planned:b.planned},moves:MOVES,day:'2026-12-11'});
 assert.equal(pub.articles.length,3,JSON.stringify(pub.skipped));
 assert.ok(pub.articles.every(a=>!a.rizel&&a.quoteId===null));
 const mail=redoMailText({mode:'final',day:'2026-12-11',candidates:b.candidates,planned:b.planned});
 assert.ok(!mail.includes('リゼルの一言'),mail);
});

// RESOLUTE_SHOCK_LINE_MODE=bank (owner pack rizel-bank-1211): each story takes a line of the approved bank (a made-up bank here),
// never an AI line; different lines in one edition; published as the owner's (approved) line.
const copy=(id,group)=>({id,group,kind:'conclusion',revision:1,approval:'approved',publication:'withheld',text:`テスト${id}`,textSha256:'x',english:{text:`Test ${id}`,approval:'approved',textSha256:'y'}});
const BANK=['A-1','A-2','B-1','B-2','C-1','C-2'].map(id=>copy(`${id[0]}-calm-0${id[2]}`,id[0]));
test('12/11 with the bank: 3 stories, each a different bank line, zero AI line calls; published as approved',async()=>{
 let lineCalls=0;const usedToday=new Set(),logs=[];
 const lineBank=({id,stars})=>pickBankLine({stars,day:'2026-12-11',articleId:id,usedToday,bank:BANK,log:l=>logs.push(JSON.parse(l))});
 const b=await buildRedoPlan({withLines:REDO_LINES,lineBank,feed,now:NOW,moves:MOVES,judge,summarize,draft:async()=>{lineCalls++;return null;},previous:[{title:'Fed raises rates by a quarter point',tickers:[]}],recent:[],log:()=>{}});
 assert.equal(lineCalls,0);assert.equal(b.planned.length,3);
 const ids=logs.filter(l=>l.state==='picked').map(l=>l.id);
 assert.equal(new Set(ids).size,ids.length);
 assert.ok(b.planned.every(p=>p.rizel?.by==='owner'&&p.rizel.ja.startsWith('テスト')));
 const pub=redoPublishedArticles({row:{candidates:b.candidates,planned:b.planned},moves:MOVES,day:'2026-12-11'});
 assert.equal(pub.articles.length,3,JSON.stringify(pub.skipped));
 assert.ok(pub.articles.every(a=>a.rizel?.by==='owner'&&a.rizel.ja.startsWith('テスト')),'the approved text as it is');
 assert.ok(redoMailText({mode:'final',day:'2026-12-11',candidates:b.candidates,planned:b.planned}).includes('リゼルの一言: テスト'));
});
