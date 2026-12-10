// RIZEL's line from the owner-approved bank (owner pack rizel-bank-1211; RESOLUTE_SHOCK_LINE_MODE=bank). No AI: the approved Japanese
// and English pair is published as it is (never edited). Logs carry the line's id only, never its text.
import {createHash} from 'node:crypto';
import {readApprovedBank} from './rizel-review-store.mjs';
import {eligibleCopies} from '../../lib/resolute/rizel-selection.ts';

/** The Shock Gauge's line mode (owner, Dec 10): 'none' (the default: no line) or 'bank' (a line of the approved bank). */
export const lineMode=(env=process.env)=>env?.RESOLUTE_SHOCK_LINE_MODE==='bank'?'bank':'none';
export const bankGroup=stars=>stars<=2?'A':stars===3?'B':'C';
const code=e=>typeof e?.message==='string'&&/^[A-Z_]{3,40}$/.test(e.message)?e.message:typeof e?.code==='string'&&/^[A-Z0-9_]{2,40}$/.test(e.code)?e.code:'UNLISTED';
const pick=(list,key)=>{const sorted=[...list].sort((a,b)=>a.id.localeCompare(b.id));return sorted[parseInt(createHash('sha256').update(key).digest('hex').slice(0,8),16)%sorted.length];};
/** The conclusion lines a story of this ★ may carry (eligibleCopies without evidence: approved in both languages, never D-executive-03
 * or a line waiting for re-approval; the conditional group D lines drop out). */
export function bankCandidates(bank,{stars,day,articleId}){
 return eligibleCopies(bank,{id:articleId,revision:day,stars,text:''},[]).filter(e=>e.kind==='conclusion'&&typeof e.text==='string'&&e.text.trim()&&typeof e.english?.text==='string'&&e.english.text.trim());
}
/** One line for one story: the conclusion lines of the story's ★ group, without the ones used today (`usedToday`, ids) and, when
 * possible, without the ones used in the last `recentDays` days (`recentTexts`: the published and planned lines' Japanese text,
 * compared for equality only); chosen by a stable hash of day + articleId. Null (the story keeps no line) when none is left or the
 * bank cannot be read. `bank` (optional) is the bank already read for this run. */
export async function pickBankLine({pool,stars,day,articleId,usedToday,recentDays=10,log=console.log,bank=null,recentTexts=new Set(),read=readApprovedBank}){
 let copies=bank;
 if(!copies){try{copies=await read(pool);}catch(e){log(JSON.stringify({event:'RIZEL_BANK_LINE',state:'unavailable',level:'warning',error:code(e)}));return null;}}
 if(!Number.isInteger(stars)||stars<1||stars>5)return null;
 const group=bankGroup(stars);
 let all;try{all=bankCandidates(copies,{stars,day,articleId});}catch(e){log(JSON.stringify({event:'RIZEL_BANK_LINE',state:'unavailable',level:'warning',error:code(e)}));return null;}
 const unusedToday=all.filter(e=>!usedToday.has(e.id));
 const fresh=unusedToday.filter(e=>!recentTexts.has(e.text));
 const list=fresh.length?fresh:unusedToday;
 if(!list.length){log(JSON.stringify({event:'RIZEL_BANK_LINE',state:'none',stars,group}));return null;}
 const e=pick(list,`${day}${articleId}`);
 usedToday.add(e.id);
 log(JSON.stringify({event:'RIZEL_BANK_LINE',state:'picked',id:e.id,group,stars,...(fresh.length?{}:{recentRepeat:true}),recentDays}));
 return {ja:e.text,en:e.english.text,by:'owner'};
}
