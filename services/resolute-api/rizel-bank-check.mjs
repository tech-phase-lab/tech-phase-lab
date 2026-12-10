// Read-only check of RESOLUTE_SHOCK_LINE_MODE=bank on stored days (owner pack rizel-bank-1211): for each day, the stored plan's stories
// (resolute.shock_candidates planned: id and ★) and the bank line each would take (pickBankLine), printed as ids, groups and ★ only,
// never a line's text; and the number of eligible conclusion lines per ★ group. Writes nothing, calls no model.
// Usage (on a service with RESOLUTE_RIZEL_DB_URL): node --experimental-strip-types services/resolute-api/rizel-bank-check.mjs 2026-11-28,2026-12-02
import {pickBankLine,bankCandidates} from './rizel-bank-line.mjs';
import {readApprovedBank,rizelPool} from './rizel-review-store.mjs';
import {recentLineTexts,BANK_RECENT_DAYS} from './shock-redo.mjs';

const days=String(process.argv[2]??'').split(',').filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d));
if(!days.length){console.error(JSON.stringify({event:'RIZEL_BANK_CHECK',state:'failed',reason:'NO_DAYS'}));process.exit(1);}
let pool=null;
try{
 pool=rizelPool();const bank=await readApprovedBank(pool);
 const eligible=Object.fromEntries([['A',1],['B',3],['C',4]].map(([g,stars])=>[g,bankCandidates(bank,{stars,day:days[0],articleId:'check'}).length]));
 console.log(JSON.stringify({event:'RIZEL_BANK_CHECK',part:'eligible',approvedPairs:bank.length,eligibleConclusions:eligible}));
 for(const day of days){
  const row=(await pool.query('SELECT planned FROM resolute.shock_candidates WHERE day=$1::date',[day])).rows[0];
  const planned=Array.isArray(row?.planned)?row.planned:[];
  const recentTexts=new Set(await recentLineTexts(pool,day,BANK_RECENT_DAYS).catch(()=>[])),usedToday=new Set(),out=[];
  for(const p of planned){
   const logs=[];
   await pickBankLine({pool,stars:p.stars,day,articleId:p.id,usedToday,bank,recentTexts,recentDays:BANK_RECENT_DAYS,log:l=>logs.push(JSON.parse(l))});
   const l=logs.find(x=>x.event==='RIZEL_BANK_LINE')??{};
   out.push({article:String(p.id).slice(0,12),stars:p.stars,state:l.state??'none',id:l.id??null,group:l.group??null,...(l.recentRepeat?{recentRepeat:true}:{})});
  }
  const ids=out.map(o=>o.id).filter(Boolean);
  console.log(JSON.stringify({event:'RIZEL_BANK_CHECK',part:'day',day,stories:out.length,lines:out,repeatsInDay:ids.length-new Set(ids).size,aiLineCalls:0}));
 }
}catch(e){console.error(JSON.stringify({event:'RIZEL_BANK_CHECK',state:'failed',reason:typeof e?.message==='string'&&/^[A-Za-z_ ]{3,60}$/.test(e.message)?e.message:'UNLISTED'}));process.exitCode=1;}
finally{await pool?.end().catch(()=>{});}
