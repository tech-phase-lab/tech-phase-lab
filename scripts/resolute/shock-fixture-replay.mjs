// Offline replay of one past day of the Shock Gauge's 06:30 build from a RIZEL_SHOCK_FIXTURE dump (coordinator, Dec 10: prove the
// selection offline before any paid production test). No AI call: the cause judgement is the rule's reading (ruleCauses), summaries
// and lines are stubs, so this shows WHICH stories the data-first rules pick and why, not the wording the models would write.
// Usage: node --experimental-strip-types scripts/resolute/shock-fixture-replay.mjs <dump.jsonl> <day>
//   <dump.jsonl>: the RIZEL_SHOCK_FIXTURE log lines (one JSON object a line, the `attributes` of each log row).
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {buildRedoPlan,ruleCauses,previousSession} from '../../services/resolute-api/shock-redo.mjs';
import {SUMMARY_QUESTION,parseRiskArticle} from '../../lib/resolute/risk.ts';
import {companyNameJa,namedCompanies,otherCompanies} from '../../lib/resolute/risk-companies.ts';

/** The day's feed, wraps and moves from the dump lines. */
export function fixtureOf(lines,day){
 const rows=lines.filter(l=>l?.event==='RIZEL_SHOCK_FIXTURE'&&l.day===day);
 const head=rows.find(r=>r.part==='head');if(!head)throw Error('FIXTURE_MISSING');
 const stories=rows.filter(r=>r.part==='stories').sort((a,b)=>a.from-b.from).flatMap(r=>r.stories);
 const heads=rows.filter(r=>r.part==='headlines').flatMap(r=>r.headlines).filter(h=>h.url&&!stories.some(s=>s.url===h.url));
 const items=[...stories,...heads.map(h=>({...h,body:''}))].map(c=>({title:c.title,bodyEn:c.body||c.title,url:c.url,publishedAt:c.publishedAt,publisher:c.publisher,tickers:c.tickers,lane:c.group==='company'?'company':'market',sentiment:'negative'}));
 const m=head.moves,prev=previousSession(head.session);
 const moves=m?{[head.session]:{...(m.ndx!==null?{ndx:{changePercent:m.ndx}}:{}),...(m.spx!==null?{spx:{changePercent:m.spx}}:{}),
  ...(m.nas100!==null?{nas100:{previousDate:prev,changePercent:m.nas100,typicalPercent:0.9,up:50,down:50,total:100}}:{}),...(m.sox!==null?{sox:{previousDate:prev,changePercent:m.sox,typicalPercent:2,up:20,down:20,total:40}}:{}),fear:{level:20,previousLevel:20},
  stocks:Object.fromEntries(Object.entries(m.stocks??{}).filter(([,v])=>Number.isFinite(v)).map(([t,v])=>[t,{previousDate:prev,changePercent:v,typicalPercent:2.5}]))}}:null;
 return {feed:{ok:true,enabled:false,items:[],officialUpdates:head.officialUpdates??[],eventResults:head.eventResults??[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}},wraps:head.wraps.map(w=>({...w,url:'https://news.example/wrap'})),moves,now:new Date(`${day}T06:30:00+09:00`)};
}
const Q=SUMMARY_QUESTION.ja;
export {summarize as stubSummarize,strongCall as stubStrong};
/** A summary stub: a Japanese headline naming the story's companies and a marker (the model writes the real one). */
const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,
 ja:{title:`${[...new Set([...[...namedCompanies(c.title),...(c.tickers??[])].map(t=>companyNameJa(t)),...otherCompanies(c.title).map(o=>o.name)].filter(Boolean))].slice(0,2).join('と')||'米国株'}、記事${String(c.id).replace(/[^0-9a-f]/g,'').slice(0,4)}の件`,source:c.publisher??'報道機関',content:`記事の要約です。\n${Q}`,date:'2026年12月1日'},en:{title:c.title,source:c.publisher??'Source',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
/** A lines stub: a fixed valid line per story (the wording is the model's; this replay checks the selection). */
const strongCall=async args=>{const input=JSON.parse(args.input);if(args.name==='resolute_shock_lines')return {lines:input.stories.map((s,i)=>({key:s.key,title:s.title,ja:['見出しより大事な点は少し別の所にあります。この件で私が重く見るのは、市場がまだ値段に入れきれていない中身の方です。','似た局面は過去にもありましたが、今回は前提も規模もまるで違います。この件をあの時と同じ下げと見るのは早すぎます。','同じ業種でも受ける傷の深さは会社ごとに別物です。この件が一番効くのは利益の薄い会社で、稼ぐ大手とは立場が逆です。'][i%3]}))};throw Error('UNEXPECTED');};
const miniCall=async args=>{if(args.name==='resolute_shock_lines_en'){const input=JSON.parse(args.input);return {en:input.lines.map(()=>'x')};}throw Error('NO_AI_OFFLINE');};
/** The numbers version's line stub: three different fixed lines (the wording is gpt-5.4-mini's in production). */
const CARD_LINES=['数字の大きさを実感に直すと見え方がかなり変わってきます。一晩で変わる中身は見出しの印象よりずっと小さな話です。','似た局面は過去にもありましたが、今回は前提も規模もまるで違います。あの時と同じ下げの再来と見るのは早すぎます。','同じ業種でも受ける傷の深さは会社ごとに別物です。一番効くのは利益の薄い会社で、稼ぐ大手とは立場が逆と言えるほどです。'];
let cardLineAt=0;const cardDraft=async()=>({ja:CARD_LINES[cardLineAt++%3],en:'x',by:'ai'});
/** The market version's offline stand-in for the wraps' events (gpt-5.4-mini in production): each wrap sentence naming one of these
 * topics is an event of that topic; the quote is copied from the wrap, the Japanese title is a fixed label. It checks the code around
 * the model (quote check, the other-day and direction checks, the ranking by wraps, the fill), not the model's reading. */
const STUB_TOPICS=[[/stake in Nvidia|Nvidia stake/i,'米政府のエヌビディア株取得の検討が報道','market',['NVDA']],[/Huang[^.]{0,60}(?:Congress|Capitol|Senate|testi)/i,'エヌビディアCEOの議会証言','chip',['NVDA']],
 [/encryption/i,'大手テック各社がAIによる暗号の危険を警告','tech',[]],[/hawkish Federal Reserve|hawkish Fed/i,'FRBのタカ派姿勢への警戒','market',[]],[/jobs report/i,'雇用統計','market',[]],
 [/Tesla[^.]{0,40}SpaceX[^.]{0,40}merger|merger plans/i,'テスラとスペースXの合併計画が破談','tech',['TSLA']],[/Ukraine/i,'トランプ氏がウクライナ支援停止を示唆','market',[]],
 [/Morgan Stanley[^.]{0,60}top semiconductor pick/i,'モルガン・スタンレーが半導体の首位銘柄をブロードコムに','chip',['AVGO']],[/AI (?:rally|trade|stocks?)[^.]{0,30}(?:recover|rebound|extend|comeback|continue)/i,'AI関連株の買い戻しが続く','tech',[]]];
export const stubWrapEvents=input=>{
 const out=[];
 for(const [re,ja,scope,tickers] of STUB_TOPICS){
  const hits=input.wraps.filter(w=>re.test(`${w.title} ${w.text}`));if(!hits.length)continue;
  const w=hits[0],sent=[...w.title.split(/;\s*/),...String(w.text).split(/(?<=[.!?])\s+/)].find(x=>re.test(x))??w.title;
  const fut=/\b(?:ahead of|await|awaits|awaiting|prepares|heads to|will)\b/i.test(sent);
  const eff=/\b(?:fell|falls|weigh\w*|slide|slump\w*|lower|pressure|fears?|wariness)\b/i.test(sent)?'down':/\b(?:rise|rises|rose|gain\w*|higher|rall\w*|recover\w*|rebound\w*|extend\w*|lift\w*)\b/i.test(sent)?'up':'unclear';
  out.push({wraps:hits.map(h=>h.i),quote:sent,scope,tickers,effect:eff,causal:/\b(?:on|as|after)\b/i.test(sent),happened:!fut,titleJa:ja,titleEn:sent.slice(0,120)});
 }
 return {events:out};
};
const MARKET_LINES=['この数字が示すのは、一晩の値幅より出来事の重さの方が長く残るということです。長く持つ人ほど材料の中身を先に確かめておきたいと私は考えます。','指数の振れより、この出来事がどの会社の稼ぎに効くかを分けて見る方が大切です。値幅に慌てて持ち方を変える場面ではないと私は見ています。','見出しの強さと比べると実際の値動きはまだ落ち着いた範囲に収まっています。長期の持ち手にとっては中身が数字に表れるまで待てる話です。'];
export async function replayDay(lines,day,{verdict=null,strong=null,summary=null,exclude=new Set(),previous=[],recent=[],numbers=false,market=false}={}){
 const f=fixtureOf(lines,day);
 // `verdict`: 'all' / 'none' replace the rule's reading with every story causal / none (the selection must not hang on it).
 const judge=async({stories})=>verdict?{by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:verdict==='all',adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'確認',en:'x'}})),covered:stories.map((_,i)=>`s${i+1}`)}:{by:'rule',verdicts:ruleCauses(stories,f.wraps),covered:[]};
 cardLineAt=0;
 let marketAt=0;const marketDraft=async()=>({ja:MARKET_LINES[marketAt++%3],en:'x',by:'ai'});
 const mini=market?async a=>a.name==='resolute_wrap_events'?stubWrapEvents(JSON.parse(a.input)):miniCall(a):miniCall;
 const b=await buildRedoPlan({market,numbers:numbers||market,...(market?{draft:marketDraft}:numbers?{draft:cardDraft}:{}),exclude,previous,recent,feed:f.feed,extra:{stories:[],wraps:f.wraps},now:f.now,moves:f.moves,judge,summarize:summary??summarize,translate:async({titles})=>titles.map(t=>numbers||market?`見出しの訳（${String(t).slice(0,40)}）`:null),retitle:async({title})=>({title,by:'fallback'}),strong:true,strongCall:strong??strongCall,miniCall:mini,log:process.env.REPLAY_LOG?l=>console.log(l):()=>{},traceTitles:process.env.REPLAY_TRACE??null});
 if(numbers||market)return {day,...b.diagnostics.numbers};
 return {movers:b.diagnostics.dataFirst?.movers??[],items:(b.diagnostics.dataFirst?.items??[]).map(i=>`${i.mover??"fill"}: ${i.title}`),picks:b.planned.map(p=>{const c=b.candidates.find(k=>k.id===p.id);return {id:p.id,tickers:c?.source.tickers??[],source:c?.source.title??'',title:c?.ja.title??'',stars:p.stars,reason:c?.suggested.reason.ja??'',line:p.rizel?.ja??''};})};
}
/** Several days in order, as the backtest runs them: a story shown on an earlier day is not shown again, and the earlier picks are the
 * "published" stories of the next days. */
export async function replayDays(lines,days,opts={}){
 const out={},exclude=new Set(),previous=[],recent=[];
 for(const day of days){
  if(!lines.some(l=>l?.event==='RIZEL_SHOCK_FIXTURE'&&l.day===day&&l.part==='head')){out[day]=null;continue;}
  const r=await replayDay(lines,day,{...opts,exclude:new Set(exclude),previous:previous.slice(-15),recent:recent.slice(-15).reverse()});
  for(const p of r.picks){exclude.add(p.id);previous.push({title:p.source,tickers:p.tickers});if(p.line)recent.push(p.line);}
  out[day]=r;
 }
 return out;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file,day]=process.argv.slice(2);
 // A comma list of days replays them in order (replayDays).
 const lines=readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
 const numbers=process.argv.includes('--numbers'),market=process.argv.includes('--market');
 (day.includes(",")?replayDays(lines,day.split(","),{numbers,market}):replayDay(lines,day,{numbers,market})).then(r=>console.log(JSON.stringify(r,null,1))).catch(e=>{console.error(String(e?.message??e));process.exitCode=1;});
}
