/** HQ's morning correction of the Shock Gauge BEFORE it is published (owner, Dec 16: 「6時のニュースが出た時点であなたが調べて訂正すれば
 * いい」「公開前に変えられないと意味なくない？」). After the 06:00 final plan and before the 08:20 publish, HQ checks the planned stories
 * against the U.S. session's news; when they are not the right ones, this job saves the stories to publish exactly as the owner's own
 * answer would (resolute.shock_candidates picks / added / picked_at, compare-and-set on revision, only while the day is unpublished:
 * risk-store.mjs saveOwnerPicks). The 08:20 publish then publishes them in that order (redoPublishedArticles: the picks, and the plan's
 * stories not picked are left out). Nothing else is written.
 * RESOLUTE_SHOCK_PRECORRECT_STORIES (JSON, 1 to 3 stories, in order): a candidate of the day {candidate:"<64-hex id>",stars:1-5}, a story of
 * the 06:00 plan by its place {planned:1-3,stars:1-5}, or a story
 * HQ wrote from its source {stars,url,publisher,ja:{title,summary},en:{title,summary}} (the source's facts only; checked by the same title,
 * summary-style, round-up, headline-only, Japanese and off-universe rules as the service's own copy).
 * Inert unless RESOLUTE_SHOCK_PRECORRECT is exactly dry-run or apply (DRY_RUN=1 always means dry-run); RESOLUTE_SHOCK_PRECORRECT_DAY must
 * be today's edition (JST). The connection comes from RESOLUTE_SHOCK_PRECORRECT_DB_URL (postgres.railway.internal, database resolute,
 * admin login). Never prints the URL or any credential. */
import pg from 'pg';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {riskDate} from '../lib/resolute/risk.ts';
import {parseAdded,parseCandidate,parsePicks} from '../lib/resolute/shock-picks.ts';
import {redoTitleIssues,roundupHeadline} from '../lib/resolute/shock-redo.ts';
import {summaryStyleIssues} from '../lib/resolute/summary-style.ts';
import {fallbackPick,headlineOnlySummary,offUniverse,redoPublishedArticles,publishedStoryLog} from '../services/resolute-api/shock-redo.mjs';
import {editionAt} from '../lib/resolute/risk-edition.ts';
import {parseRiskRizel} from '../lib/resolute/risk.ts';
import {saveRiskDay} from '../services/resolute-api/rizel-daily-review.mjs';
import {japaneseSummary} from '../services/resolute-api/shock-candidates.mjs';
import {withClosingQuestion} from '../services/resolute-api/risk-job.mjs';
import {parseRiskArticle,parseRiskMarket,formatReading} from '../lib/resolute/risk.ts';
import {redoLineIssues} from '../lib/resolute/shock-redo.ts';
import {storyFigureCheck} from '../lib/resolute/shock-figures.ts';
import {newsOf} from '../lib/resolute/today-plan-facts.ts';
import {todayDirection} from '../lib/resolute/today-plan.ts';

export const JOB='resolute-shock-precorrect';
/** Steps that only mean HQ's requested stories were refused by the copy and story checks. */
export const REFUSED_STEPS=new Set(['copy-rules','rizel-line','invalid-stories','invalid-picks','unexpected-edition','no-reading']);
export class FixError extends Error {
 constructor(step,code){super(step);this.step=step;this.code=typeof code==='string'&&/^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code)?code:undefined;}
}
export function fixMode(env=process.env){
 if(env.DRY_RUN==='1')return 'dry-run';
 return {'dry-run':'dry-run',apply:'apply'}[env.RESOLUTE_SHOCK_PRECORRECT??'']??null;
}
export function fixUrl(env=process.env){
 let url;
 try{url=new URL(env.RESOLUTE_SHOCK_PRECORRECT_DB_URL??'');}catch{throw new FixError('invalid-scope');}
 const user=decodeURIComponent(url.username);
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='postgres.railway.internal'||decodeURIComponent(url.pathname)!=='/resolute'||!user||!url.password||url.search||url.hash||user.startsWith('resolute_'))throw new FixError('invalid-scope');
 return url.toString();
}
/** Dec 18 (今日やること showed むやみに動かない on a +4% day): HQ's own stories were published without a market reading, so the edition's
 * direction (today-plan-facts.ts newsOf) read them as flat. A story HQ writes names its market: {index:"nas100"|"sox"} for market-wide
 * news, or {company:"MU",basket:"sox"|"nas100"} for one company's news, and gets the day's reading a candidate story gets. */
export function marketSpec(v){
 if(!v||typeof v!=='object')return null;
 if(typeof v.company==='string'){if(!/^[A-Z][A-Z0-9.]{0,9}$/.test(v.company)||!['nas100','sox'].includes(v.basket))return null;return {company:v.company,basket:v.basket};}
 return ['nas100','sox'].includes(v.index)?{index:v.index}:null;
}
/** The U.S. session the day's edition is measured on (the 08:20 JST publish). */
export function editionSession(day){return editionAt(new Date(`${day}T08:20:00+09:00`))?.session??null;}
/** The market a story of the day is shown with: a measured candidate of the same company (its own move too), else the day's index
 * and basket reading from the measured candidates of the edition's session (the company's own move then unknown: null). */
export function resolveMarket(spec,candidates,session){
 const measured=candidates.filter(c=>c?.market?.reading&&c.market.session===session);
 if(!session||!measured.length)throw new FixError('no-reading');
 const base=measured[0].market.reading,day={from:base.from,nas100:base.nas100,sox:base.sox,fearChange:base.fearChange};
 if(spec.company){
  const own=measured.find(c=>c.market.index==='company'&&c.market.company?.ticker===spec.company&&c.market.reading.company);
  return parseRiskMarket(own?{index:'company',session,reading:own.market.reading,company:{ticker:spec.company,basket:spec.basket}}
   :{index:'company',session,reading:{...day,company:null},company:{ticker:spec.company,basket:spec.basket}});
 }
 return parseRiskMarket({index:spec.index,session,reading:day});
}
/** Numbers only, for the log: the index, the session and the measured moves (%). */
export function marketBrief(m){
 if(!m)return null;const r=m.reading;
 return {index:m.index,...(m.company?{company:m.company.ticker,basket:m.company.basket}:{}),session:m.session,
  nas100:r?.nas100?.changePercent??null,sox:r?.sox?.changePercent??null,own:r?.company?.changePercent??null};
}
/** The checks HQ's copy passes (the same rules as readStories). */
function copyChecks(ja,en){
 const c={title:redoTitleIssues(ja.title,null),style:summaryStyleIssues(ja.summary),roundup:roundupHeadline(en.title,ja.title),
  headlineOnly:headlineOnlySummary({title:ja.title,content:ja.summary}),japanese:!!japaneseSummary({title:ja.title,content:ja.summary}),offUniverse:offUniverse({title:en.title,tickers:[],ja:ja.title})};
 return {...c,ok:!(c.title.length||c.style.length||c.roundup||c.headlineOnly||!c.japanese||c.offUniverse)};
}
/** The requested stories, checked: candidates by id, HQ's own stories as owner-added stories (id o + 20 hex of their URL and day). */
export function readStories(raw,day,now=new Date()){
 let list;try{list=JSON.parse(raw??'');}catch{throw new FixError('invalid-stories');}
 if(!Array.isArray(list)||list.length<1||list.length>3)throw new FixError('invalid-stories');
 const added=[],picks=[],checks=[],hints={};
 for(const s of list){
  if(!s||typeof s!=='object'||!Number.isInteger(s.stars)||s.stars<1||s.stars>5)throw new FixError('invalid-stories');
  if(typeof s.candidate==='string'){if(!/^[a-f0-9]{64}$/.test(s.candidate))throw new FixError('invalid-stories');picks.push({id:s.candidate,stars:s.stars});continue;}
  // Dec 17: a story of the 06:00 plan kept as it is, by its place in the plan (1-3; the log names the plan's stories, not their ids).
  if(s.planned!==undefined){if(!Number.isInteger(s.planned)||s.planned<1||s.planned>3)throw new FixError('invalid-stories');picks.push({planned:s.planned,stars:s.stars});continue;}
  let a;try{a=parseAdded({id:'o'+createHash('sha256').update(`${day}:${s.url}`).digest('hex').slice(0,20),url:s.url,publisher:s.publisher??null,ja:s.ja,en:s.en,stars:s.stars,addedAt:now.toISOString()});}
  catch{throw new FixError('invalid-stories');}
  const ja={title:a.ja.title,content:a.ja.summary},c={title:redoTitleIssues(a.ja.title,null),style:summaryStyleIssues(a.ja.summary),roundup:roundupHeadline(a.en.title,a.ja.title),
   headlineOnly:headlineOnlySummary(ja),japanese:!!japaneseSummary(ja),offUniverse:offUniverse({title:a.en.title,tickers:[],ja:a.ja.title})};
  checks.push({title:a.ja.title,...c});
  if(c.title.length||c.style.length||c.roundup||c.headlineOnly||!c.japanese||c.offUniverse)throw new FixError('copy-rules');
  // The RIZEL line: the service's safe line for the story, repeating none of the other stories' lines (as the replacement jobs did).
  const pick=fallbackPick({title:a.ja.title,summary:a.ja.summary,titleEn:a.en.title,measured:[],others:picks.map(p=>p.rizel?.ja).filter(Boolean),recent:[]});
  if(!pick||pick.tier==='repeat')throw new FixError('rizel-line');
  if(s.market!==undefined){if(!marketSpec(s.market))throw new FixError('invalid-stories');hints[a.id]=marketSpec(s.market);}
  added.push(a);picks.push({id:a.id,stars:a.stars,rizel:{ja:pick.line.ja,en:pick.line.en}});
 }
 return {added,picks,checks,hints};
}
export const READ_SQL='SELECT candidates,added,planned,revision,published_at FROM resolute.shock_candidates WHERE day=$1::date';
export const SAVE_SQL='UPDATE resolute.shock_candidates SET picks=$2::jsonb,added=$3::jsonb,picked_at=$4,revision=revision+1 WHERE day=$1::date AND revision=$5 AND published_at IS NULL RETURNING revision';
export async function runFix(client,mode,env=process.env,now=new Date(),log=()=>{}){
 let step='begin';
 try{
  const day=env.RESOLUTE_SHOCK_PRECORRECT_DAY;
  if(day!==riskDate(now))throw new FixError('not-today');
  const {added,picks,checks,hints}=readStories(env.RESOLUTE_SHOCK_PRECORRECT_STORIES,day,now);
  await client.query(mode==='apply'?'BEGIN':'BEGIN READ ONLY');
  await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '30s'");
  step='database';
  if((await client.query('SELECT current_database() AS name')).rows[0]?.name!=='resolute')throw new FixError('wrong-database');
  step='read';
  const row=(await client.query(READ_SQL,[day])).rows[0];
  if(!row)throw new FixError('no-plan');
  if(row.published_at)throw new FixError('already-published');
  const candidates=(Array.isArray(row.candidates)?row.candidates:[]).flatMap(c=>{try{return [parseCandidate(c)];}catch{return [];}});
  // Dec 18: HQ's story carries the day's reading, as a candidate story does (today's 今日やること read the +4% day as flat without it).
  const session=editionSession(day);
  for(const a of added)if(hints[a.id])a.market=resolveMarket(hints[a.id],candidates,session);
  const kept=(Array.isArray(row.added)?row.added:[]).flatMap(a=>{try{const x=parseAdded(a);return added.some(n=>n.id===x.id)?[]:[x];}catch{return [];}});
  const allAdded=[...kept,...added];
  for(const p of picks)if(p.planned!==undefined){const id=(Array.isArray(row.planned)?row.planned:[])[p.planned-1]?.id;if(typeof id!=='string')throw new FixError('invalid-picks');p.id=id;delete p.planned;}
  try{parsePicks(picks,[...candidates,...allAdded]);}catch{throw new FixError('invalid-picks');}
  const title=id=>candidates.find(c=>c.id===id)?.source?.title??allAdded.find(a=>a.id===id)?.ja?.title??null;
  const plan={day,planned:(Array.isArray(row.planned)?row.planned:[]).map(p=>({stars:p?.stars??null,title:title(p?.id)})),publish:picks.map(p=>({stars:p.stars,title:title(p.id),market:marketBrief(allAdded.find(a=>a.id===p.id)?.market??candidates.find(c=>c.id===p.id)?.market)})),checks};
  if(mode!=='apply'){await client.query('ROLLBACK');log(plan);return {state:'DRY_RUN',...plan};}
  step='save';
  const saved=(await client.query(SAVE_SQL,[day,JSON.stringify(picks),JSON.stringify(allAdded),now.toISOString(),row.revision])).rows[0];
  if(!saved)throw new FixError('conflict');
  await client.query('COMMIT');
  log(plan);
  return {state:'SAVED',...plan,revision:saved.revision};
 }catch(e){
  try{await client.query('ROLLBACK');}catch{/* not begun or gone */}
  throw e instanceof FixError?e:new FixError(step,e?.code);
 }
}
/** Owner, Dec 17 (「1回1回Railwayの許可がいる感じ？それじゃ意味ないよ」「私が起きてなかったら変えられない」): the correction can come from a file
 * in the image, data/resolute-shock-precorrect.json on the branch this service follows ({day, mode: "dry-run"|"apply"|"off", stories}).
 * HQ pushes the file; Railway builds and runs the job on the push. No Railway setting changes each morning. The variables still take
 * precedence when RESOLUTE_SHOCK_PRECORRECT is set. RESOLUTE_SHOCK_PRECORRECT_FILE=none turns the file off (the image's build check). */
export const DEFAULT_FILE='data/resolute-shock-precorrect.json';
export function fileRequest(env=process.env,read=path=>readFileSync(path,'utf8')){
 const path=env.RESOLUTE_SHOCK_PRECORRECT_FILE??DEFAULT_FILE;
 if(path==='none')return null;
 let x;try{x=JSON.parse(read(path));}catch{return null;}
 const mode={'dry-run':'dry-run',apply:'apply'}[x?.mode];
 if(!mode||typeof x.day!=='string'||!Array.isArray(x.stories))return null;
 return {mode,env:{...env,RESOLUTE_SHOCK_PRECORRECT_DAY:x.day,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify(x.stories)}};
}
/** Dec 17: read-only diagnosis of the day's publish (the 08:20 publish failed with UNLISTED:Error). Reads the row and the stored day,
 * builds the articles exactly as the publish does, and reports the error's message (fixed codes and the stack's file:line only). */
export async function diagnose(client,day){
 await client.query('BEGIN READ ONLY');
 try{
  const row=(await client.query('SELECT state,candidates,planned,picks,added,picked_at,built_at,published_at,published_source FROM resolute.shock_candidates WHERE day=$1::date',[day])).rows[0];
  const risk=(await client.query('SELECT state,updated_at,jsonb_array_length(COALESCE(articles,\'[]\'::jsonb)) AS n FROM resolute.risk_days WHERE day=$1::date',[day])).rows[0]??null;
  const out={day,row:row?{state:row.state,candidates:(row.candidates??[]).length,planned:(row.planned??[]).map(p=>({stars:p.stars,hasRizel:!!p.rizel,swapped:!!p.swappedIn})),picks:(row.picks??[]).map(p=>({stars:p.stars,hasRizel:!!p.rizel,added:/^o/.test(p.id)})),added:(row.added??[]).length,pickedAt:row.picked_at,publishedAt:row.published_at,publishedSource:row.published_source??null}:null,
   risk:risk?{state:risk.state,count:Number(risk.n),updatedAt:risk.updated_at}:null};
  if(row){try{const r=redoPublishedArticles({row,moves:null,edition:editionAt(new Date(`${day}T08:20:00+09:00`)),day});out.build={ok:true,stories:publishedStoryLog(r.articles),skipped:r.skipped};}
   catch(e){out.build={ok:false,message:typeof e?.message==='string'?e.message.slice(0,120):null,at:String(e?.stack??'').split('\n').slice(1,6).map(l=>(l.match(/([\w.-]+\.(?:mjs|ts):\d+:\d+)/)??[])[1]).filter(Boolean)};}}
  return {state:'DIAGNOSED',...out};
 }finally{await client.query('ROLLBACK').catch(()=>{});}
}
/** Dec 17: the 08:20 publish failed (INVALID_RIZEL): a plan story kept by its place carried the plan's line into the owner path, and
 * that line failed the article's line rule. `repair` gives each kept plan story whose line fails the rule the service's safe line
 * (fallbackPick, as for HQ's own story), then builds the edition exactly as the publish does and, in apply, saves the picks and the day
 * (saveRiskDay never overwrites a ready day). Only while the day has no stored edition. */
const validRizel=r=>{try{return !!parseRiskRizel(r?.ja?{ja:r.ja,en:r.en||r.ja,by:r.by==='owner'?'owner':'ai'}:null);}catch{return false;}};
export async function repairPublish(client,day,apply,now=new Date()){
 await client.query(apply?'BEGIN':'BEGIN READ ONLY');
 try{
  await client.query("SET LOCAL lock_timeout = '5s'");
  const row=(await client.query('SELECT state,candidates,planned,picks,added,picked_at,built_at,published_at FROM resolute.shock_candidates WHERE day=$1::date'+(apply?' FOR UPDATE':''),[day])).rows[0];
  if(!row)throw new FixError('no-plan');
  const risk=(await client.query('SELECT state FROM resolute.risk_days WHERE day=$1::date',[day])).rows[0];
  if(risk?.state==='ready')throw new FixError('already-published');
  const candidates=(row.candidates??[]).flatMap(c=>{try{return [parseCandidate(c)];}catch{return [];}});
  const planned=Array.isArray(row.planned)?row.planned:[];
  const lines=(row.picks??[]).map(p=>p.rizel?.ja).filter(Boolean);
  const fixed=[];
  const picks=(row.picks??[]).map(p=>{
   if(p.rizel)return p;
   const was=planned.find(x=>x.id===p.id);
   if(!was||validRizel(was.rizel))return p;
   const c=candidates.find(x=>x.id===p.id);if(!c)throw new FixError('invalid-picks');
   const pick=fallbackPick({title:c.ja.title,summary:c.ja.content,titleEn:c.en.title,measured:[],others:lines,recent:[]});
   if(!pick||pick.tier==='repeat')throw new FixError('rizel-line');
   lines.push(pick.line.ja);fixed.push(c.ja.title);
   return {...p,rizel:{ja:pick.line.ja,en:pick.line.en}};
  });
  const r=redoPublishedArticles({row:{...row,picks},moves:null,edition:editionAt(new Date(`${day}T08:20:00+09:00`)),day});
  const out={day,fixedLines:fixed.length,stories:publishedStoryLog(r.articles),skipped:r.skipped};
  if(r.articles.length!==(row.picks??[]).length)throw Object.assign(new FixError('count'),{out});
  if(!apply){await client.query('ROLLBACK');return {state:'REPAIR_DRY_RUN',...out};}
  await client.query('UPDATE resolute.shock_candidates SET picks=$2::jsonb,published_source=$3 WHERE day=$1::date',[day,JSON.stringify(picks),'auto']);
  await saveRiskDay(client,day,r.articles,now);
  const back=(await client.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day=$1::date",[day])).rows[0];
  if(back?.state!=='ready'||Number(back.n)!==r.articles.length)throw new FixError('readback');
  await client.query('COMMIT');
  return {state:'REPUBLISHED',...out};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e instanceof FixError?e:new FixError('repair',e?.code);}
}
/** Dec 18 (owner: 「マイクロン決算、全て予想超えだが時間外-5%」 and the RIZEL line 「これが理想」): replaces the copy of an already
 * published day, from the file ({day, mode:"replace-dry-run"|"replace-apply", expect:[the published titles in order],
 * markets:[one market spec per story], replace:[{place, ja:{title,summary}, en:{title,summary}, rizel:{ja,en}}]}).
 * Every story keeps its id, URL, ★, source and date; each gets the day's reading (markets); a replaced story gets the new title and
 * summary (the closing question kept as the publish writes it) and the owner's RIZEL line as written (by owner). Only while the
 * published titles are exactly `expect` (a second run with the new titles in place changes nothing). One transaction,
 * compare-and-set on the stored articles. dry-run: read-only, always rolled back. */
export function replaceSpec(x){
 if(!x||typeof x!=='object'||typeof x.day!=='string'||!Array.isArray(x.expect)||!x.expect.length||x.expect.length>3||!x.expect.every(t=>typeof t==='string'&&t))throw new FixError('invalid-stories');
 if(!Array.isArray(x.markets)||x.markets.length!==x.expect.length||!x.markets.every(marketSpec))throw new FixError('invalid-stories');
 if(!Array.isArray(x.replace)||!x.replace.length)throw new FixError('invalid-stories');
 const places=new Set();
 for(const r of x.replace){
  if(!r||!Number.isInteger(r.place)||r.place<1||r.place>x.expect.length||places.has(r.place))throw new FixError('invalid-stories');places.add(r.place);
  for(const l of ['ja','en'])if(typeof r[l]?.title!=='string'||!r[l].title.trim()||typeof r[l]?.summary!=='string'||!r[l].summary.trim())throw new FixError('invalid-stories');
  if(typeof r.rizel?.en!=='string'||!r.rizel.en.trim()||!validRizel({ja:r.rizel?.ja,en:r.rizel.en,by:'owner'}))throw new FixError('rizel-line');
 }
 return {day:x.day,expect:x.expect,markets:x.markets.map(marketSpec),replace:x.replace};
}
/** The new articles from the published ones, with the checks (blocking: copy rules, the RIZEL parse, ★ and ids unchanged). */
export function replacedArticles(old,spec,candidates,session){
 const checks=[];
 const next=old.map((a,i)=>{
  let b={...a,market:resolveMarket(spec.markets[i],candidates,session)};
  const r=spec.replace.find(p=>p.place===i+1);
  if(r){
   const ja={title:r.ja.title.trim(),summary:r.ja.summary.trim()},en={title:r.en.title.trim(),summary:r.en.summary.trim()},rizel={ja:r.rizel.ja.trim(),en:r.rizel.en.trim(),by:'owner'};
   const c=copyChecks(ja,en);
   // The service's line rules (informational: an owner line is published as written, redoPublishedArticles never gates it).
   let measured=[];try{measured=formatReading(b.market,'ja');}catch{measured=[];}
   const lineRules=redoLineIssues(rizel,{title:ja.title,summary:ja.summary,measured,others:old.filter((_,j)=>j!==i).map(o=>o?.rizel?.ja).filter(Boolean)});
   // Owner, Dec 19 (「一時8%近く下落」 over MU 終値 −6.2% / 一番下げた時 −11.1%): a figure for the story's own stock that the day's reading
   // contradicts is refused like the copy rules, with the claimed and measured numbers in `checks` (shock-figures.ts).
   const f=storyFigureCheck({ja:{title:ja.title,content:ja.summary},en:{title:en.title},market:b.market});
   const figures={ok:!f.mismatches.length,row:f.row,close:f.close,extreme:f.extreme,
    mismatches:f.mismatches.map(m=>({field:m.field,text:m.text,percent:m.percent,direction:m.direction,kind:m.kind,reason:m.reason})),info:f.info.map(m=>({field:m.field,text:m.text}))};
   checks.push({place:i+1,...c,ok:c.ok&&figures.ok,figures,rizelParse:validRizel(rizel),lineRules,titleLength:[...ja.title].length});
   if(!c.ok||!figures.ok)throw Object.assign(new FixError('copy-rules'),{checks});
   if(!validRizel(rizel))throw Object.assign(new FixError('rizel-line'),{checks});
   b={...b,ja:withClosingQuestion({...a.ja,title:ja.title,content:ja.summary},'ja'),en:withClosingQuestion({...a.en,title:en.title,content:en.summary},'en'),rizel};
  }
  const p=parseRiskArticle(b);
  if(p.id!==a.id||p.stars!==a.stars||p.url!==a.url)throw new FixError('changed-identity');
  return p;
 });
 return {articles:next,checks};
}
const storyBrief=a=>({id:a?.id?.slice(0,12),stars:a?.stars??null,title:a?.ja?.title??null,titleEn:a?.en?.title??null,summary:a?.ja?.content??null,summaryEn:a?.en?.content??null,
 rizel:a?.rizel?.ja??null,rizelEn:a?.rizel?.en??null,rizelBy:a?.rizel?.by??null,market:marketBrief(a?.market)});
const directionOf=list=>{try{return todayDirection(newsOf(list.map(a=>parseRiskArticle(a))));}catch{return null;}};
export async function replacePublished(client,x,apply,now=new Date()){
 const spec=replaceSpec(x),day=spec.day;
 await client.query(apply?'BEGIN':'BEGIN READ ONLY');
 let step='begin';
 try{
  await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '30s'");
  step='database';
  if((await client.query('SELECT current_database() AS name')).rows[0]?.name!=='resolute')throw new FixError('wrong-database');
  step='read';
  const risk=(await client.query("SELECT articles FROM resolute.risk_days WHERE day=$1::date AND state='ready'"+(apply?' FOR UPDATE':''),[day])).rows[0];
  if(!risk||!Array.isArray(risk.articles))throw new FixError('no-edition');
  const old=risk.articles;
  const titles=old.map(a=>a?.ja?.title);
  const wanted=spec.expect.map((t,i)=>spec.replace.find(p=>p.place===i+1)?.ja.title.trim()??t);
  const row=(await client.query('SELECT candidates FROM resolute.shock_candidates WHERE day=$1::date',[day])).rows[0];
  const candidates=(Array.isArray(row?.candidates)?row.candidates:[]).flatMap(c=>{try{return [parseCandidate(c)];}catch{return [];}});
  const session=editionSession(day);
  step='build';
  const already=old.length===wanted.length&&titles.every((t,i)=>t===wanted[i]);
  if(!already&&(old.length!==spec.expect.length||!titles.every((t,i)=>t===spec.expect[i])))throw Object.assign(new FixError('unexpected-edition'),{titles});
  const {articles,checks}=replacedArticles(old,spec,candidates,session);
  if(already&&JSON.stringify(articles)===JSON.stringify(old.map(a=>parseRiskArticle(a)))){await client.query('ROLLBACK');return {state:'NOTHING_TO_DO',day};}
  // 今日やること: the home shows the fixed plan for the edition's direction and the stored AI plan only when its headline is that plan's
  // (today-tasks.ts todayViewWithAi), so the corrected readings change the home's headline without a new run. Counts only.
  let todayPlans=null;
  try{await client.query('SAVEPOINT tp');todayPlans=(await client.query("SELECT plan->'headline'->>'ja' AS headline,count(*)::int AS n FROM resolute.today_plans WHERE market_date=$1::date GROUP BY 1 ORDER BY 2 DESC",[session])).rows;await client.query('RELEASE SAVEPOINT tp');}
  catch{await client.query('ROLLBACK TO SAVEPOINT tp').catch(()=>{});todayPlans=null;}
  const out={day,session,before:old.map(storyBrief),after:articles.map(storyBrief),checks,
   direction:{before:directionOf(old),after:directionOf(articles)},todayPlans,candidatesMeasured:candidates.filter(c=>c.market?.reading&&c.market.session===session).length};
  if(!apply){await client.query('ROLLBACK');return {state:'REPLACE_DRY_RUN',...out};}
  step='save';
  const w=await client.query("UPDATE resolute.risk_days SET articles=$2::jsonb,updated_at=$3 WHERE day=$1::date AND state='ready' AND articles=$4::jsonb RETURNING day",[day,JSON.stringify(articles),now.toISOString(),JSON.stringify(old)]);
  if(w.rows.length!==1)throw new FixError('conflict');
  const back=(await client.query("SELECT articles FROM resolute.risk_days WHERE day=$1::date AND state='ready'",[day])).rows[0];
  if(!back||JSON.stringify(back.articles.map(a=>a?.ja?.title))!==JSON.stringify(wanted))throw new FixError('readback');
  await client.query('COMMIT');
  return {state:'REPLACED',...out};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e instanceof FixError)throw e;throw new FixError(step,e?.code);}
}
export async function main(env=process.env,makeClient=url=>new pg.Client({connectionString:url}),log=()=>{},read=undefined,now=new Date()){
 if(!fixMode(env)){
  let x=null;try{const path=env.RESOLUTE_SHOCK_PRECORRECT_FILE??DEFAULT_FILE;if(path!=='none')x=JSON.parse((read??(p=>readFileSync(p,'utf8')))(path));}catch{x=null;}
  if(['replace-dry-run','replace-apply'].includes(x?.mode)&&typeof x.day==='string'&&x.day===riskDate(now)){const client=makeClient(fixUrl(env));await client.connect();try{return await replacePublished(client,x,x.mode==='replace-apply',now);}finally{await client.end().catch(()=>{});}}
  if(['repair-dry-run','repair-apply'].includes(x?.mode)&&typeof x.day==='string'&&x.day===riskDate(now)){const client=makeClient(fixUrl(env));await client.connect();try{return await repairPublish(client,x.day,x.mode==='repair-apply',now);}finally{await client.end().catch(()=>{});}}
 }
 if(!fixMode(env)){
  let x=null;try{const path=env.RESOLUTE_SHOCK_PRECORRECT_FILE??DEFAULT_FILE;if(path!=='none')x=JSON.parse((read??(p=>readFileSync(p,'utf8')))(path));}catch{x=null;}
  if(x?.mode==='diagnose'&&typeof x.day==='string'){const client=makeClient(fixUrl(env));await client.connect();try{return await diagnose(client,x.day);}finally{await client.end().catch(()=>{});}}
 }
 let mode=fixMode(env),use=env,fromFile=false;
 if(!mode){const f=fileRequest(env,read);if(!f)return {state:'DISABLED'};({mode,env:use}=f);fromFile=true;}
 // A file left for another day, or a day already published, is not an error: the job only does nothing.
 if(fromFile&&use.RESOLUTE_SHOCK_PRECORRECT_DAY!==riskDate(now))return {state:'SKIPPED',reason:'not-today',day:use.RESOLUTE_SHOCK_PRECORRECT_DAY};
 const client=makeClient(fixUrl(env));
 await client.connect();
 try{return await runFix(client,mode,use,now,log);}
 catch(e){if(fromFile&&e?.step==='already-published')return {state:'SKIPPED',reason:'already-published'};throw e;}
 finally{await client.end().catch(()=>{});}
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 main(process.env).then(r=>console.log(JSON.stringify({job:JOB,...r})),
  // Owner, Dec 18 (crash mail at 06:18): a story HQ wrote that the copy rules turned down is a refused request, logged as FAILED with its
  // step, not a crashed service; only real failures (database, connection, unknown) end non-zero and send Railway's crash mail.
  e=>{console.log(JSON.stringify({job:JOB,state:'FAILED',step:e?.step??'unknown',...(e?.code?{code:e.code}:{}),...(e?.checks?{checks:e.checks}:{}),...(e?.titles?{titles:e.titles}:{})}));process.exitCode=REFUSED_STEPS.has(e?.step)&&e instanceof FixError?0:1;});
}
