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

export const JOB='resolute-shock-precorrect';
/** Steps that only mean HQ's requested stories were refused by the copy and story checks. */
export const REFUSED_STEPS=new Set(['copy-rules','rizel-line','invalid-stories','invalid-picks']);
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
/** The requested stories, checked: candidates by id, HQ's own stories as owner-added stories (id o + 20 hex of their URL and day). */
export function readStories(raw,day,now=new Date()){
 let list;try{list=JSON.parse(raw??'');}catch{throw new FixError('invalid-stories');}
 if(!Array.isArray(list)||list.length<1||list.length>3)throw new FixError('invalid-stories');
 const added=[],picks=[],checks=[];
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
  added.push(a);picks.push({id:a.id,stars:a.stars,rizel:{ja:pick.line.ja,en:pick.line.en}});
 }
 return {added,picks,checks};
}
export const READ_SQL='SELECT candidates,added,planned,revision,published_at FROM resolute.shock_candidates WHERE day=$1::date';
export const SAVE_SQL='UPDATE resolute.shock_candidates SET picks=$2::jsonb,added=$3::jsonb,picked_at=$4,revision=revision+1 WHERE day=$1::date AND revision=$5 AND published_at IS NULL RETURNING revision';
export async function runFix(client,mode,env=process.env,now=new Date(),log=()=>{}){
 let step='begin';
 try{
  const day=env.RESOLUTE_SHOCK_PRECORRECT_DAY;
  if(day!==riskDate(now))throw new FixError('not-today');
  const {added,picks,checks}=readStories(env.RESOLUTE_SHOCK_PRECORRECT_STORIES,day,now);
  await client.query(mode==='apply'?'BEGIN':'BEGIN READ ONLY');
  await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '30s'");
  step='database';
  if((await client.query('SELECT current_database() AS name')).rows[0]?.name!=='resolute')throw new FixError('wrong-database');
  step='read';
  const row=(await client.query(READ_SQL,[day])).rows[0];
  if(!row)throw new FixError('no-plan');
  if(row.published_at)throw new FixError('already-published');
  const candidates=(Array.isArray(row.candidates)?row.candidates:[]).flatMap(c=>{try{return [parseCandidate(c)];}catch{return [];}});
  const kept=(Array.isArray(row.added)?row.added:[]).flatMap(a=>{try{const x=parseAdded(a);return added.some(n=>n.id===x.id)?[]:[x];}catch{return [];}});
  const allAdded=[...kept,...added];
  for(const p of picks)if(p.planned!==undefined){const id=(Array.isArray(row.planned)?row.planned:[])[p.planned-1]?.id;if(typeof id!=='string')throw new FixError('invalid-picks');p.id=id;delete p.planned;}
  try{parsePicks(picks,[...candidates,...allAdded]);}catch{throw new FixError('invalid-picks');}
  const title=id=>candidates.find(c=>c.id===id)?.source?.title??allAdded.find(a=>a.id===id)?.ja?.title??null;
  const plan={day,planned:(Array.isArray(row.planned)?row.planned:[]).map(p=>({stars:p?.stars??null,title:title(p?.id)})),publish:picks.map(p=>({stars:p.stars,title:title(p.id)})),checks};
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
export async function main(env=process.env,makeClient=url=>new pg.Client({connectionString:url}),log=()=>{},read=undefined,now=new Date()){
 if(!fixMode(env)){
  let x=null;try{const path=env.RESOLUTE_SHOCK_PRECORRECT_FILE??DEFAULT_FILE;if(path!=='none')x=JSON.parse((read??(p=>readFileSync(p,'utf8')))(path));}catch{x=null;}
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
  e=>{console.log(JSON.stringify({job:JOB,state:'FAILED',step:e?.step??'unknown',...(e?.code?{code:e.code}:{})}));process.exitCode=REFUSED_STEPS.has(e?.step)&&e instanceof FixError?0:1;});
}
