import {parseCandidate,parseAdded,parsePicks,pickLine,parseCopyEdit} from '../../lib/resolute/shock-picks.ts';
import {RISK_POLICY} from '../../lib/resolute/risk-policy.ts';

/** Shock Gauge edits of a day's edition (owner, Dec 10): the owner page and the operator (Claude at HQ, who has no owner login) fix any
 * story in place: its Japanese headline and summary, its RIZEL line (ja/en), its ★, its place in the order, or take it out, before or
 * after the publish. Every edit goes through the owner's own checks (parsePicks: plain text within bounds, ★1–5, only the day's
 * stories) and is recorded in resolute.shock_edit_audit (field names and story ids only, never the text). Logs carry fixed codes only. */

/** What changed between two pick lists, per story: field names only. */
export function editChanges(before,after){
 const out=[],old=new Map(before.map((p,i)=>[p.id,{p,i}])),now=new Map(after.map((p,i)=>[p.id,{p,i}]));
 for(const [id,{p,i}] of now){
  const was=old.get(id)?.p,fields=[];
  if(!was)fields.push('add');
  else{
   if(was.stars!==p.stars)fields.push('stars');
   if((pickLine(was.rizel)?.ja??'')!==(pickLine(p.rizel)?.ja??'')||(pickLine(was.rizel)?.en??'')!==(pickLine(p.rizel)?.en??''))fields.push('rizel');
   if((was.ja?.title??'')!==(p.ja?.title??''))fields.push('title');
   if((was.ja?.summary??'')!==(p.ja?.summary??''))fields.push('summary');
   if(old.get(id).i!==i)fields.push('order');
  }
  if(fields.length)out.push({id,fields});
 }
 for(const id of old.keys())if(!now.has(id))out.push({id,fields:['delete']});
 return out;
}
/** Records an edit (never throws: a database without the audit table, migration 038, still saves the edit; the miss is logged). */
export async function recordEdit(pool,{day,actor,revision,changes,log=console.log}){
 if(!changes.length)return 'none';
 try{await pool.query('INSERT INTO resolute.shock_edit_audit(day,actor,revision,changes) VALUES($1::date,$2,$3,$4::jsonb)',[day,actor,revision,JSON.stringify(changes)]);return 'recorded';}
 catch(e){log(JSON.stringify({event:'RIZEL_SHOCK_EDIT_AUDIT',level:'warning',day,actor,state:typeof e?.code==='string'&&/^[0-9A-Z]{5}$/.test(e.code)?e.code:'failed'}));return 'failed';}
}
/** The day's current picks as the edit's starting point: the saved answer, else the service's plan (with its lines). */
export function currentPicks(row){
 const src=Array.isArray(row?.picks)&&row.picks.length?row.picks:Array.isArray(row?.planned)?row.planned:[];
 return src.map(p=>{const line=pickLine(p.rizel);let ja=null;try{ja=parseCopyEdit(p.ja);}catch{ja=null;}return {id:p.id,stars:p.stars,...(line?{rizel:line}:{}),...(ja?{ja}:{})};});
}
/** Applies operator edits to a pick list. `edits`: [{id, stars?, title?, summary?, rizel?:{ja,en?}, delete?:true}], `order` (optional):
 * the story ids in their new order (any id of the day's stories may be added). Returns the new list (unchecked) or throws a code. */
export function applyEdits(picks,{edits=[],order=null}){
 if(!Array.isArray(edits)||edits.length>20||order!==null&&(!Array.isArray(order)||order.length>RISK_POLICY.ownerPicks.maxStories))throw Error('INVALID_EDIT');
 let list=picks.map(p=>({...p}));
 if(order){list=order.map(id=>list.find(p=>p.id===id)??{id,stars:3});}
 for(const e of edits){
  if(!e||typeof e.id!=='string')throw Error('INVALID_EDIT');
  if(e.delete===true){list=list.filter(p=>p.id!==e.id);continue;}
  let p=list.find(x=>x.id===e.id);
  if(!p){p={id:e.id,stars:Number.isInteger(e.stars)?e.stars:3};list.push(p);}
  if(e.stars!==undefined)p.stars=e.stars;
  if(e.rizel!==undefined){const line=e.rizel===null?null:pickLine(e.rizel);if(e.rizel!==null&&!line)throw Error('INVALID_EDIT');if(line)p.rizel=line;else delete p.rizel;}
  if(e.title!==undefined||e.summary!==undefined){const ja={...(p.ja??{}),...(e.title!==undefined?{title:e.title}:{}),...(e.summary!==undefined?{summary:e.summary}:{})};
   for(const k of ['title','summary'])if(ja[k]===null||ja[k]==='')delete ja[k];
   if(ja.title||ja.summary)p.ja=ja;else delete p.ja;}
 }
 return list;
}
/** The operator's edit of `day`: read, edit, check (the owner's checks), save compare-and-set on the row's revision, audit, and republish
 * at once when the day is already published. `dryRun` checks and reports the changes without writing. Returns codes and ids only. */
export async function operatorEdit({pool,day,edits=[],order=null,dryRun=false,listOnly=false,now=new Date(),log=console.log,republish=null}){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('INVALID_EDIT');
 const row=(await pool.query('SELECT candidates,planned,picks,added,revision,published_at FROM resolute.shock_candidates WHERE day=$1::date',[day])).rows[0];
 if(!row)return {state:'no-day',day};
 const candidates=(Array.isArray(row.candidates)?row.candidates:[]).flatMap(c=>{try{return [parseCandidate(c)];}catch{return [];}});
 const added=(Array.isArray(row.added)?row.added:[]).flatMap(a=>{try{return [parseAdded(a)];}catch{return [];}});
 const before=currentPicks(row);
 // A story may be named by its place in the edition ("at": 1 = the first story) instead of its id.
 const idOf=x=>typeof x==='string'?x:Number.isInteger(x?.at)?before[x.at-1]?.id:x?.id;
 edits=(Array.isArray(edits)?edits:[]).map(e=>e&&typeof e==='object'?{...e,id:idOf(e)}:e);
 order=Array.isArray(order)?order.map(x=>idOf(x)):order;
 if(listOnly)return {state:'listed',day,stories:before.map((p,i)=>({at:i+1,id:p.id,stars:p.stars,url:[...candidates,...added].find(c=>c.id===p.id)?.url??null})),published:!!row.published_at,revision:row.revision};
 let picks;try{picks=parsePicks(applyEdits(before,{edits,order}),[...candidates,...added]);}catch{return {state:'invalid',day};}
 const changes=editChanges(before,picks);
 if(!changes.length)return {state:'unchanged',day};
 if(dryRun)return {state:'dry-run',day,changes};
 const r=await pool.query('UPDATE resolute.shock_candidates SET picks=$2::jsonb,picked_at=$3,revision=revision+1 WHERE day=$1::date AND revision=$4 RETURNING revision',[day,JSON.stringify(picks),now.toISOString(),row.revision]);
 if(!r.rows.length)return {state:'conflict',day};
 const audit=await recordEdit(pool,{day,actor:'operator',revision:r.rows[0].revision,changes,log});
 let republished=null;
 if(row.published_at){const re=republish??(await import('./shock-redo.mjs')).republishOwnerEdit;republished=(await re({pool,day,now}).catch(()=>({state:'failed'}))).state;}
 log(JSON.stringify({event:'RIZEL_SHOCK_OPERATOR_EDIT',day,revision:r.rows[0].revision,changes,audit,...(republished?{republished}:{})}));
 return {state:'saved',day,revision:r.rows[0].revision,changes,audit,...(republished?{republished}:{})};
}
