import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {isOwnerAccount,PRODUCTION_OWNER_ACCOUNT_ID} from '../../lib/membership/entitlements.ts';
import {riskDate} from '../../lib/resolute/risk.ts';
import {normalizeNote,RIZEL_LINES,RIZEL_MAX_CHARS} from '../../lib/resolute/shock-picks.ts';
import {respellPeople} from '../../lib/research/ja-text.ts';
import {serviceTokenMatches} from './auth.mjs';
import {createRateLimiter} from './rate-limit.mjs';
/** The owner's own RIZEL line for one Shock Gauge edition (owner, Dec 11: most days none; sometimes one line for the whole edition).
 * Stored on its own (db/resolute/040_owner_rizel_line.sql) and joined to the feed when it is read (risk-store.mjs dayFeed), so no
 * publish, retry or republish of the day can drop or overwrite it: the owner's line always wins, and a save shows at once.
 *
 * Written without signing in, from a link (owner, Dec 11):
 * - the Shock Gauge owner mail (01:00 / 06:00 JST) carries a link signed for that edition day and the owner account
 *   (HMAC-SHA256, RESOLUTE_OWNER_LINE_SECRET). It does not expire (the owner may write long after the publish), but after a delete the
 *   links issued before it stop working (revoked_before);
 * - one bookmark link (RESOLUTE_OWNER_LINE_LINK_TOKEN, a long random value): any day, the latest edition first. Rotating the variable
 *   revokes it.
 * POST /internal/v1/owner-line, behind the web app's service token as well; its own small rate limit; the text is never logged. */
export const OWNER_LINE_PATH='/internal/v1/owner-line';
export const OWNER_LINE_PAGE='https://techphase.app/resolute/rizel-line';
const PURPOSE='resolute-owner-rizel-line.v1';
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const validDay=d=>typeof d==='string'&&DAY.test(d)&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const b64=v=>Buffer.from(v).toString('base64url');
const secretOf=env=>typeof env.RESOLUTE_OWNER_LINE_SECRET==='string'&&env.RESOLUTE_OWNER_LINE_SECRET.length>=43?env.RESOLUTE_OWNER_LINE_SECRET:null;
const linkTokenOf=env=>typeof env.RESOLUTE_OWNER_LINE_LINK_TOKEN==='string'&&env.RESOLUTE_OWNER_LINE_LINK_TOKEN.length>=43?env.RESOLUTE_OWNER_LINE_LINK_TOKEN:null;
const mac=(secret,payload)=>createHmac('sha256',secret).update(PURPOSE+'.'+payload).digest();
/** The mail link's token: {d: edition day, s: owner account, i: issued (seconds), n: nonce}, then its HMAC. Null without the secret. */
export function mintOwnerLineToken(day,{env=process.env,now=new Date(),owner=PRODUCTION_OWNER_ACCOUNT_ID,nonce=createHash('sha256').update(String(Math.random())+now.getTime()).digest('hex').slice(0,16)}={}){
 const secret=secretOf(env);if(!secret||!validDay(day))return null;
 const payload=b64(JSON.stringify({d:day,s:owner,i:Math.floor(now.getTime()/1000),n:nonce}));
 return payload+'.'+mac(secret,payload).toString('base64url');
}
/** {day, issuedAt (ms)} for a mail token signed with the secret, for the owner account; null otherwise. */
export function readOwnerLineToken(token,env=process.env,now=new Date()){
 const secret=secretOf(env);
 if(!secret||typeof token!=='string'||token.length>400||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))return null;
 const [payload,sig]=token.split('.'),want=mac(secret,payload),got=Buffer.from(sig,'base64url');
 if(got.length!==want.length||!timingSafeEqual(got,want))return null;
 let x;try{x=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));}catch{return null;}
 if(!x||!validDay(x.d)||!isOwnerAccount(x.s)||!Number.isInteger(x.i)||x.i*1000>now.getTime()+300000)return null;
 return {day:x.d,issuedAt:x.i*1000};
}
const bookmarkMatches=(candidate,env)=>{const t=linkTokenOf(env);if(!t||typeof candidate!=='string'||candidate.length>400)return false;
 const a=createHash('sha256').update(candidate).digest(),b=createHash('sha256').update(t).digest();return timingSafeEqual(a,b);};
/** The lines the owner mail adds (empty when the secret is not set). The bookmark link is listed too when it is set. */
export function ownerLineMailLines(day,{env=process.env,now=new Date()}={}){
 const t=mintOwnerLineToken(day,{env,now});if(!t)return [];
 const k=linkTokenOf(env);
 return [`リゼルの一言を書く（${day}・ログイン不要）: ${OWNER_LINE_PAGE}#t=${t}`,...(k?[`いつでも書ける（ブックマーク用・どの日でも）: ${OWNER_LINE_PAGE}#k=${k}`]:[])];
}
/** The mail text with the owner-line link added (unchanged when the secret is not set). */
export const withOwnerLineLink=(text,day,opts)=>{const l=ownerLineMailLines(day,opts);return l.length?`${text}\n\n${l.join('\n')}`:text;};

/** The Japanese as stored: the RIZEL note shape (up to RIZEL_LINES lines, RIZEL_MAX_CHARS characters) with the site's spellings. */
export function ownerLineJa(v){
 if(typeof v!=='string'||v.length>1000||/[<>\u0000]/.test(v))return null;
 const raw=v.split(/\r?\n/).filter(t=>t.trim()).length,ja=respellPeople(normalizeNote(v));
 return ja&&raw<=RIZEL_LINES&&[...ja.replace(/\n/g,'')].length<=RIZEL_MAX_CHARS?ja:null;
}
export const OWNER_LINE_EN_MAX=300;
export function ownerLineEn(v){if(v===undefined||v===null)return '';if(typeof v!=='string'||/[<>\u0000]/.test(v))return null;const en=normalizeNote(v);return en.length<=OWNER_LINE_EN_MAX?en:null;}
/** Names as the site writes them in English (scripts/research/japanese_names.py PEOPLE and NAMES; owner, Dec 10: ウォーシュ = Warsh). */
export const OWNER_LINE_NAMES='ジェンセン・フアン = Jensen Huang, リサ・スー = Lisa Su, サティア・ナデラ = Satya Nadella, スンダー・ピチャイ = Sundar Pichai, ホック・タン = Hock Tan, アレックス・カープ = Alex Karp, サム・アルトマン = Sam Altman, イーロン・マスク = Elon Musk, ルネ・ハース = Rene Haas, ジェイシュリー・ウラル = Jayshree Ullal, ケビン・ウォーシュ / ウォーシュ = Kevin Warsh / Warsh, GEベルノバ = GE Vernova, エヌビディア = Nvidia, ブロードコム = Broadcom, マイクロン = Micron, SKハイニックス = SK hynix, サンディスク = SanDisk, ネビウス = Nebius, アーム = Arm, マーベル = Marvell, アリスタ = Arista Networks, コアウィーブ = CoreWeave, パランティア = Palantir';
export const OWNER_LINE_MODEL='gpt-5.4-mini';
/** English for the owner's Japanese: the owner-note translation rules (shock-candidates.mjs RIZEL_TRANSLATE) and the site's name
 * spellings, gpt-5.4-mini (owner, Dec 11). '' when it fails: the Japanese is saved and the form flags the missing English. */
export async function translateOwnerLine(ja,{pool,now=new Date(),fetcher=fetch,call=null,rules=null}={}){
 try{
  const {RIZEL_TRANSLATE,RIZEL_TRANSLATE_SCHEMA}=rules??await import('./shock-candidates.mjs');
  const model=call??(await import('./risk-job.mjs')).callJsonModel,lines=ja.split('\n');
  const out=await model({input:JSON.stringify({lines}),instructions:`${RIZEL_TRANSLATE} Write these names exactly as listed: ${OWNER_LINE_NAMES}.`,name:'resolute_owner_line',schema:RIZEL_TRANSLATE_SCHEMA,pool,now,fetcher,maxTokens:300,model:OWNER_LINE_MODEL});
  const en=Array.isArray(out?.lines)?out.lines.map(t=>typeof t==='string'?t.trim():''):[];
  const text=en.join('\n');
  return en.length===lines.length&&en.every(Boolean)&&text.length<=OWNER_LINE_EN_MAX&&!/[<>\u0000]/.test(text)?text:'';
 }catch{return '';}
}

const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const LIST_DAYS=30;
/** The days the bookmark link may pick: today (JST) and the published editions of the last LIST_DAYS days, newest first. */
async function editionDays(pool,now){
 const rows=(await pool.query("SELECT day::text AS day FROM resolute.risk_days WHERE state='ready' AND day>=($1::date-$2::int) ORDER BY day DESC",[riskDate(now),LIST_DAYS])).rows??[];
 const published=rows.map(r=>r.day);
 return {days:[...new Set([riskDate(now),...published])].sort().reverse(),latest:published[0]??riskDate(now)};
}
async function dayView(pool,day){
 const days=(await pool.query("SELECT articles FROM resolute.risk_days WHERE day=$1::date AND state='ready'",[day])).rows??[];
 const titles=(Array.isArray(days[0]?.articles)?days[0].articles:[]).map(a=>typeof a?.ja?.title==='string'?a.ja.title:null).filter(Boolean).slice(0,3);
 const row=(await pool.query('SELECT ja,en,en_by,updated_at FROM resolute.shock_owner_line WHERE day=$1::date',[day])).rows?.[0];
 return {day,published:days.length>0,titles,line:row?.ja?{ja:row.ja,en:row.en??'',enBy:row.en_by??null,updatedAt:new Date(row.updated_at).toISOString()}:null};
}
/** One request: {link:{t}|{k}, action:'read'|'save'|'delete', day? (bookmark only), ja, en, enEdited}. */
export async function ownerLineRequest(v,{pool,env=process.env,now=new Date(),translate=translateOwnerLine,log=console.log}){
 const mail=v?.link?.t!==undefined?readOwnerLineToken(v.link.t,env,now):null,book=!mail&&bookmarkMatches(v?.link?.k,env);
 if(!mail&&!book)return json({error:'INVALID_LINK'},403);
 if(!['read','save','delete'].includes(v.action))return json({error:'INVALID_INPUT'},400);
 let day=mail?.day,days=null;
 // The bookmark opens the latest published edition; any listed day can be picked.
 if(book){const e=await editionDays(pool,now);days=e.days;day=v.day===undefined||v.day===null?e.latest:v.day;if(!days.includes(day))return json({error:'INVALID_DAY'},400);}
 const issued=mail?new Date(mail.issuedAt).toISOString():null;
 // A mail link used to delete is not used again (nor any mail link issued before the delete).
 if(mail){const r=(await pool.query('SELECT revoked_before FROM resolute.shock_owner_line WHERE day=$1::date',[day])).rows?.[0];if(r?.revoked_before&&new Date(r.revoked_before).getTime()>mail.issuedAt)return json({error:'LINK_USED'},410);}
 const done=async(extra={})=>{log(JSON.stringify({event:'RESOLUTE_OWNER_LINE',action:v.action,via:mail?'mail':'bookmark',day,...extra}));return json({...(await dayView(pool,day)),...(days?{days}:{}),...extra});};
 if(v.action==='read')return done();
 if(v.action==='delete'){
  await pool.query(`INSERT INTO resolute.shock_owner_line(day,ja,en,en_by,updated_at,revoked_before) VALUES($1::date,NULL,'',NULL,$2,$3)
   ON CONFLICT(day) DO UPDATE SET ja=NULL,en='',en_by=NULL,updated_at=$2,revoked_before=COALESCE($3,resolute.shock_owner_line.revoked_before)`,[day,now.toISOString(),mail?now.toISOString():null]);
  return done({deleted:true});
 }
 const ja=ownerLineJa(v.ja),typed=ownerLineEn(v.en);
 if(!ja||typed===null)return json({error:'INVALID_INPUT'},400);
 const old=(await pool.query('SELECT ja,en,en_by FROM resolute.shock_owner_line WHERE day=$1::date',[day])).rows?.[0];
 // The owner's English is kept as typed; a line whose Japanese did not change keeps its English; otherwise it is translated again.
 let en,enBy,translated='kept';
 if(v.enEdited===true&&typed){en=typed;enBy='owner';}
 else if(old?.ja===ja&&old?.en){en=old.en;enBy=old.en_by??'ai';}
 else{en=await translate(ja,{pool,now});enBy=en?'ai':null;translated=en?'ok':'failed';}
 const w=await pool.query(`INSERT INTO resolute.shock_owner_line(day,ja,en,en_by,updated_at) VALUES($1::date,$2,$3,$4,$5)
  ON CONFLICT(day) DO UPDATE SET ja=$2,en=$3,en_by=$4,updated_at=$5 WHERE resolute.shock_owner_line.revoked_before IS NULL OR $6::timestamptz IS NULL OR resolute.shock_owner_line.revoked_before<=$6::timestamptz RETURNING day`,[day,ja,en,enBy,now.toISOString(),issued]);
 if(!w.rows?.length)return json({error:'LINK_USED'},410);
 return done({saved:true,translated});
}
/** The route (index.mjs): null for any other path. Off (404) until RESOLUTE_OWNER_LINE_SECRET or the bookmark token is set. */
export function createOwnerLine(env,{config,pool,limiter=createRateLimiter({perMinute:20,burst:10,perUserActive:2,maxActive:4}),handle=ownerLineRequest}={}){
 return async request=>{
  const url=new URL(request.url);
  if(url.pathname!==OWNER_LINE_PATH)return null;
  if(!secretOf(env)&&!linkTokenOf(env))return json({error:'NOT_FOUND'},404);
  if(request.method!=='POST'||url.search)return json({error:'METHOD_NOT_ALLOWED'},405);
  const service=request.headers.get('x-resolute-service-token');
  if(!serviceTokenMatches(service,config?.serviceToken)&&!serviceTokenMatches(service,config?.production?.serviceToken))return json({error:'AUTH_REQUIRED'},401);
  const slot=limiter.enter('owner-line');
  if(!slot.ok)return Response.json({error:'RATE_LIMITED'},{status:429,headers:{'Retry-After':String(slot.retryAfter),'Cache-Control':'private, no-store'}});
  try{
   let v;try{const t=await request.text();if(t.length>8000)throw Error();v=JSON.parse(t);}catch{return json({error:'INVALID_INPUT'},400);}
   return await handle(v,{pool:pool(),env});
  }catch{return json({error:'LINE_UNAVAILABLE'},503);}finally{slot.leave();}
 };
}
