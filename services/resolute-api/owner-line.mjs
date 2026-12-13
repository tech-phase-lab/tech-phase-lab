import {normalizeNote,RIZEL_LINES,RIZEL_MAX_CHARS} from '../../lib/resolute/shock-picks.ts';
import {respellPeople} from '../../lib/research/ja-text.ts';
import {entityIssues,entityRetryInstruction,entityPromptLine,entityMismatchLog} from '../../lib/research/translation-entities.ts';
/** The owner's RIZEL line settings for one Shock Gauge edition (owner, Dec 11), set on the owner page (/resolute/news/owner):
 * - 「リゼルの一言を入れる」 per story: an unticked story's own line is not shown to members; its text stays in the picks, so ticking it
 *   again brings it back (hidden_ids);
 * - 「全体のリゼルの一言（任意）」: one line for the whole edition. When written, members see only this line (once, under the Shock
 *   Gauge) and no story's own line; emptying it brings the stories' lines back. English by gpt-5.4-mini on save, editable.
 * Stored on its own (db/resolute/040_owner_rizel_line.sql) and applied when the feed is read (risk-store.mjs dayFeed), so no publish,
 * retry or republish of the day can drop it and a save shows at once. The text is never logged. */
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store'}});
const STORY_ID=/^(?:[a-f0-9]{64}|o[a-f0-9]{20})$/;
export const OWNER_LINE_MAX_HIDDEN=10;
/** The Japanese as stored: the RIZEL note shape (up to RIZEL_LINES lines, RIZEL_MAX_CHARS characters) with the site's spellings. */
export function ownerLineJa(v){
 if(typeof v!=='string'||v.length>1000||/[<>\u0000]/.test(v))return null;
 const raw=v.split(/\r?\n/).filter(t=>t.trim()).length,ja=respellPeople(normalizeNote(v));
 return ja&&raw<=RIZEL_LINES&&[...ja.replace(/\n/g,'')].length<=RIZEL_MAX_CHARS?ja:null;
}
export const OWNER_LINE_EN_MAX=300;
export function ownerLineEn(v){if(v===undefined||v===null)return '';if(typeof v!=='string'||/[<>\u0000]/.test(v))return null;const en=normalizeNote(v);return en.length<=OWNER_LINE_EN_MAX?en:null;}
/** The hidden story ids as sent by the owner page; null when malformed. */
export function hiddenIds(v){
 if(v===undefined||v===null)return [];
 if(!Array.isArray(v)||v.length>OWNER_LINE_MAX_HIDDEN||!v.every(x=>typeof x==='string'&&STORY_ID.test(x)))return null;
 return [...new Set(v)];
}
/** Names as the site writes them in English (scripts/research/japanese_names.py PEOPLE and NAMES; owner, Dec 10: ウォーシュ = Warsh). */
export const OWNER_LINE_NAMES='ジェンセン・フアン = Jensen Huang, リサ・スー = Lisa Su, サティア・ナデラ = Satya Nadella, スンダー・ピチャイ = Sundar Pichai, ホック・タン = Hock Tan, アレックス・カープ = Alex Karp, サム・アルトマン = Sam Altman, イーロン・マスク = Elon Musk, ルネ・ハース = Rene Haas, ジェイシュリー・ウラル = Jayshree Ullal, ケビン・ウォーシュ / ウォーシュ = Kevin Warsh / Warsh, GEベルノバ = GE Vernova, エヌビディア = Nvidia, ブロードコム = Broadcom, マイクロン = Micron, SKハイニックス = SK hynix, サンディスク = SanDisk, ネビウス = Nebius, アーム = Arm, マーベル = Marvell, アリスタ = Arista Networks, コアウィーブ = CoreWeave, パランティア = Palantir';
export const OWNER_LINE_MODEL='gpt-5.4-mini';
/** English for the owner's Japanese: the owner-note translation rules (shock-candidates.mjs RIZEL_TRANSLATE) and the site's name
 * spellings, gpt-5.4-mini (owner, Dec 11). '' when it fails: the Japanese is saved and the page flags the missing English. */
export async function translateOwnerLine(ja,{pool,now=new Date(),fetcher=fetch,call=null,rules=null}={}){
 try{
  const {RIZEL_TRANSLATE,RIZEL_TRANSLATE_SCHEMA}=rules??await import('./shock-candidates.mjs');
  const model=call??(await import('./risk-job.mjs')).callJsonModel,lines=ja.split('\n');
  const ask=extra=>model({input:JSON.stringify({lines}),instructions:`${RIZEL_TRANSLATE} Write these names exactly as listed: ${OWNER_LINE_NAMES}.${entityPromptLine()}${extra}`,name:'resolute_owner_line',schema:RIZEL_TRANSLATE_SCHEMA,pool,now,fetcher,maxTokens:300,model:OWNER_LINE_MODEL});
  const read=out=>{const en=Array.isArray(out?.lines)?out.lines.map(t=>typeof t==='string'?t.trim():''):[];const text=en.join('\n');
   return en.length===lines.length&&en.every(Boolean)&&text.length<=OWNER_LINE_EN_MAX&&!/[<>\u0000]/.test(text)?text:'';};
  let text=read(await ask(''));
  // Owner, Dec 13: a listed name or term changed is translated once more with the names spelled out; still wrong, '' (the Japanese is
  // saved and the page flags the missing English), logged.
  let issues=text?entityIssues(ja,text,{kept:true}):[];
  if(issues.length){text=read(await ask(entityRetryInstruction(issues)));const again=text?entityIssues(ja,text,{kept:true}):[];if(again.length||!text){console.log(entityMismatchLog(issues,'owner-line-en',{state:'japanese-kept'}));return '';}}
  return text;
 }catch{return '';}
}
/** 「リゼルの一言 オン／オフ」 (owner, Dec 11): true (on, the default) unless the owner turned it off. Kept for every edition. */
export async function readStoryLines(pool){
 try{const r=(await pool.query('SELECT story_lines FROM resolute.shock_owner_switch WHERE id'))?.rows?.[0];return r?.story_lines!==false;}catch{return true;}
}
/** The owner's switch (owner only, risk-store.mjs riskRequest action 'rizel-switch'): {on: boolean}. */
export async function saveStoryLines(pool,v,{now=new Date(),log=console.log}={}){
 if(typeof v.on!=='boolean')return json({error:'INVALID_INPUT'},400);
 await pool.query('INSERT INTO resolute.shock_owner_switch(id,story_lines,updated_at) VALUES(true,$1,$2) ON CONFLICT(id) DO UPDATE SET story_lines=$1,updated_at=$2',[v.on,now.toISOString()]);
 log(JSON.stringify({event:'RESOLUTE_OWNER_LINE_SWITCH',on:v.on}));
 return json({saved:true,storyLines:v.on});
}
/** The edition's settings: {line: {ja, en, enBy} | null, hidden: story ids, storyLines: the switch}. Nothing set (or the tables not
 * there yet): no line, none hidden, switch on, as before. */
export async function readOwnerLine(pool,day){
 const storyLines=await readStoryLines(pool);
 try{const r=(await pool.query('SELECT ja,en,en_by,hidden_ids FROM resolute.shock_owner_line WHERE day=$1::date',[day]))?.rows?.[0];
  const line=typeof r?.ja==='string'&&r.ja.trim()?{ja:r.ja,en:typeof r.en==='string'?r.en:'',enBy:r.en_by??null}:null;
  return {line,hidden:Array.isArray(r?.hidden_ids)?r.hidden_ids.filter(x=>typeof x==='string'):[],storyLines};}catch{return {line:null,hidden:[],storyLines};}
}
/** The feed's stories and lines with the settings applied: an edition line, or the switch off, hides every story's line; otherwise
 * the unticked stories' lines are dropped. A dropped line's text is not sent either (quoteId null, no rizel). */
export function applyOwnerLine(articles,{line,hidden,storyLines=true}){
 const off=a=>!!line||!storyLines||hidden.includes(a.id);
 return articles.map(a=>{if(!off(a))return a;const rest={...a,quoteId:null};delete rest.rizel;return rest;});
}
/** The owner page's save (owner only, risk-store.mjs riskRequest action 'line'): {day, hidden, ja?, en?, enEdited?}. `ja` omitted keeps
 * the stored edition line (the one-story page saves only its tick); '' removes it. A line whose Japanese did not change keeps its
 * English; the owner's typed English is kept as typed; otherwise it is translated again ('' when that fails: the Japanese is saved). */
export async function saveOwnerLine(pool,v,{now=new Date(),translate=translateOwnerLine,log=console.log}={}){
 const hidden=hiddenIds(v.hidden);
 if(!hidden)return json({error:'INVALID_INPUT'},400);
 const old=(await pool.query('SELECT ja,en,en_by FROM resolute.shock_owner_line WHERE day=$1::date',[v.day])).rows?.[0];
 let ja=old?.ja??null,en=old?.en??'',enBy=old?.en_by??null,translated='kept';
 if(v.ja!==undefined){
  const blank=v.ja===null||typeof v.ja==='string'&&!v.ja.trim();
  if(blank){ja=null;en='';enBy=null;}
  else{
   const next=ownerLineJa(v.ja),typed=ownerLineEn(v.en);
   if(!next||typed===null)return json({error:'INVALID_INPUT'},400);
   if(v.enEdited===true&&typed){en=typed;enBy='owner';}
   else if(old?.ja!==next||!old?.en){en=await translate(next,{pool,now});enBy=en?'ai':null;translated=en?'ok':'failed';}
   ja=next;
  }
 }
 await pool.query(`INSERT INTO resolute.shock_owner_line(day,ja,en,en_by,hidden_ids,updated_at) VALUES($1::date,$2,$3,$4,$5::text[],$6)
  ON CONFLICT(day) DO UPDATE SET ja=$2,en=$3,en_by=$4,hidden_ids=$5::text[],updated_at=$6`,[v.day,ja,en,enBy,hidden,now.toISOString()]);
 log(JSON.stringify({event:'RESOLUTE_OWNER_LINE',day:v.day,line:!!ja,english:!!en,hidden:hidden.length,translated}));
 return json({saved:true,translated,line:ja?{ja,en,enBy}:null,hidden});
}
