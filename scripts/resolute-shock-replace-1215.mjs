/** One-off operator job (owner, Dec 15, on the 12/15 edition: 「3つ目いらないな。じゃなくて、NVDAの件か、オラクルの決算に関して述べるべき
 * じゃない？ネットフリックスの記事結構出てくるけど別にハイテクでもないしな。」): replaces ONLY the third story of the 2026-12-15 Shock Gauge
 * edition (the Netflix story) with Oracle's fiscal Q2 2027 results (reported 2026-12-14 after the U.S. close, after the 21:00Z run had
 * built the plan). Stories 1 and 2 stay exactly as published: the update rewrites array element 2 only (jsonb_set) and checks, in the
 * same transaction, that elements 0 and 1 are byte-for-byte what they were. The Netflix story is marked ownerRemoved in the day's
 * candidates, as the owner's own removal is, so no later run of the day brings it back.
 * Never exposed through HTTP, API startup or any worker. Inert unless RESOLUTE_SHOCK_REPLACE_1215 (or the first argument) is exactly
 * `dry-run` / `--dry-run` or `apply` / `--apply`; DRY_RUN=1 always means dry-run.
 *
 * dry-run: read-only transaction (BEGIN READ ONLY, always rolled back). Prints what would change: the two kept stories' headlines, and
 *          the old and the new third story (headline, summary, ★, source, RIZEL line) with the rule checks of the new copy.
 * apply:   one transaction: the third story replaced (only when the edition has exactly 3 stories, the third is the Netflix story and
 *          the new copy passes every rule), then the mark in the candidates. Anything else rolls everything back. Repeatable: a second
 *          run finds the Oracle story in place and changes nothing.
 *
 * The connection comes from RESOLUTE_SHOCK_REPLACE_1215_DB_URL: host postgres.railway.internal, database resolute, an admin login (not a
 * resolute_ application login). Never prints the URL or any credential. */
import pg from 'pg';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoTitleIssues,roundupHeadline} from '../lib/resolute/shock-redo.ts';
import {summaryStyleIssues} from '../lib/resolute/summary-style.ts';
import {fallbackPick,headlineOnlySummary,offUniverse} from '../services/resolute-api/shock-redo.mjs';
import {japaneseSummary} from '../services/resolute-api/shock-candidates.mjs';

export const DAY='2026-12-15';
export const JOB='resolute-shock-replace-1215';
/** The new third story. Facts from Oracle's Q2 FY2027 release (2026-12-14, 4:15 p.m. ET) as reported by CNBC: revenue $22.1B (+38%,
 * estimate $21.32B), adjusted EPS $2.04 (estimate $1.89), cloud revenue $14.3B (+80%), cloud infrastructure +146% (no amount in CNBC), RPO $638B
 * (from $664B), free cash flow −$24.4B. */
export const NEW_STORY=Object.freeze({
 url:'https://www.cnbc.com/2026/12/14/oracle-orcl-q2-earnings-report-2027.html',
 publishedAt:'2026-12-14T21:15:00.000Z',
 company:{ticker:'ORCL',name:'オラクル'},
 ja:{title:'オラクル、クラウド売上80%増で市場予想を上回る',source:'CNBC',date:'2026年12月15日',
  content:'オラクルが14日の取引終了後に発表した9〜11月期決算は、売上高が前年同期比38%増の221億ドル、調整後1株利益が2.04ドルとなり、'
   +'ともに市場予想を上回りました。クラウド売上高は80%増の143億ドルで、このうちクラウド基盤は146%増でした。'
   +'一方、受注残高にあたる残存履行義務は6380億ドルと前の四半期の6640億ドルから減り、データセンター投資が膨らんでフリーキャッシュフローは244億ドルの赤字でした。'},
 en:{title:'Oracle beats on earnings and guidance as cloud revenue jumps 80%',source:'CNBC',date:'December 14, 2026',
  content:'Oracle\'s fiscal second-quarter revenue rose 38% to $22.1 billion and adjusted earnings were $2.04 a share, both above estimates. '
   +'Cloud revenue grew 80% to $14.3 billion, with cloud infrastructure up 146% to $10.0 billion. Remaining performance obligations fell to '
   +'$638 billion from $664 billion, and free cash flow was negative $24.4 billion as data center spending rose.'},
});
/** The ★ of a single company's story without a measured move of its own stock: ★3 at most (REDO_POLICY.companyMaxStars − 1), and never
 * more than the story it replaces. */
export const MAX_STARS=3;
export const newStoryId=()=>createHash('sha256').update(new URL(NEW_STORY.url).href).digest('hex');
const NETFLIX=/Netflix|ネットフリックス/i;

export class FixError extends Error {
 constructor(step,code){super(step);this.step=step;this.code=typeof code==='string'&&/^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code)?code:undefined;}
}
export function fixMode(env=process.env,argv=process.argv.slice(2)){
 if(env.DRY_RUN==='1'||argv.includes('--dry-run'))return 'dry-run';
 const raw=argv[0]??env.RESOLUTE_SHOCK_REPLACE_1215??'';
 return {'dry-run':'dry-run','--dry-run':'dry-run',apply:'apply','--apply':'apply'}[raw]??null;
}
export function fixUrl(env=process.env){
 let url;
 try{url=new URL(env.RESOLUTE_SHOCK_REPLACE_1215_DB_URL??'');}catch{throw new FixError('invalid-scope');}
 const user=decodeURIComponent(url.username);
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='postgres.railway.internal'||decodeURIComponent(url.pathname)!=='/resolute'||!user||!url.password||url.search||url.hash||user.startsWith('resolute_'))throw new FixError('invalid-scope');
 return url.toString();
}

/** The new article, built like an owner-added story (no measured move, the owner's pick) with a safe RIZEL line that repeats neither
 * of the two kept stories' lines. Throws when the copy breaks a rule. */
export function buildArticle({stars,others=[]}){
 const ja={...NEW_STORY.ja},en={...NEW_STORY.en};
 const checks={title:redoTitleIssues(ja.title,NEW_STORY.company),style:summaryStyleIssues(ja.content),roundup:roundupHeadline(en.title,ja.title),
  headlineOnly:headlineOnlySummary(ja),japanese:!!japaneseSummary(ja),offUniverse:offUniverse({title:en.title,tickers:['ORCL'],ja:ja.title})};
 if(checks.title.length||checks.style.length||checks.roundup||checks.headlineOnly||!checks.japanese||checks.offUniverse)throw new FixError('copy-rules');
 const pick=fallbackPick({title:ja.title,summary:ja.content,titleEn:en.title,measured:[],others,recent:[]});
 if(!pick||pick.tier==='repeat')throw new FixError('rizel-line');
 const article=parseRiskArticle({id:newStoryId(),url:NEW_STORY.url,publishedAt:NEW_STORY.publishedAt,market:{index:'nas100',session:null,reading:null},
  stars,ja,en,quoteId:null,pick:{source:'owner'},rizel:{ja:pick.line.ja,en:pick.line.en,by:pick.line.by}});
 return {article,checks,tier:pick.tier};
}
export const starsFor=old=>Math.max(1,Math.min(MAX_STARS,Number.isInteger(old)?old:MAX_STARS));

export const READ_SQL=`SELECT articles, md5((articles->0)::text) AS h0, md5((articles->1)::text) AS h1, jsonb_array_length(articles)::int AS n
 FROM resolute.risk_days WHERE day=$1::date AND state='ready' FOR UPDATE`;
export const READ_ONLY_SQL=READ_SQL.replace(' FOR UPDATE','');
export const REPLACE_SQL=`UPDATE resolute.risk_days SET articles=jsonb_set(articles,'{2}',$2::jsonb,false), updated_at=now()
 WHERE day=$1::date AND state='ready' AND jsonb_array_length(articles)=3 AND articles->2->>'id'=$3
  AND md5((articles->0)::text)=$4 AND md5((articles->1)::text)=$5`;
export const MARK_SQL=`UPDATE resolute.shock_candidates
 SET candidates=(SELECT jsonb_agg(CASE WHEN c->>'id'=$2 THEN c||'{"ownerRemoved":true}'::jsonb ELSE c END ORDER BY i)
                 FROM jsonb_array_elements(candidates) WITH ORDINALITY t(c,i))
 WHERE day=$1::date AND EXISTS (SELECT 1 FROM jsonb_array_elements(candidates) c WHERE c->>'id'=$2)`;

const brief=a=>({id:a?.id,title:a?.ja?.title,titleEn:a?.en?.title,source:a?.ja?.source,url:a?.url,stars:a?.stars,summary:a?.ja?.content,rizel:a?.rizel?.ja??null});
export async function runFix(client,mode,log=()=>{}){
 let step='begin';
 try{
  await client.query(mode==='apply'?'BEGIN':'BEGIN READ ONLY');
  await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '30s'");
  step='database';
  if((await client.query('SELECT current_database() AS name')).rows[0]?.name!=='resolute')throw new FixError('wrong-database');
  step='read';
  const row=(await client.query(mode==='apply'?READ_SQL:READ_ONLY_SQL,[DAY])).rows[0];
  if(!row)throw new FixError('no-edition');
  const articles=Array.isArray(row.articles)?row.articles:[],newId=newStoryId();
  if(row.n!==3||articles.length!==3)throw new FixError('not-three-stories');
  const kept=articles.slice(0,2),old=articles[2];
  if(old?.id===newId){await client.query('ROLLBACK');return {state:'NOTHING_TO_DO',day:DAY,kept:kept.map(a=>a?.ja?.title)};}
  if(kept.some(a=>a?.id===newId))throw new FixError('already-in-edition');
  if(!NETFLIX.test(`${old?.ja?.title??''} ${old?.en?.title??''} ${old?.ja?.content??''}`))throw new FixError('third-not-netflix');
  step='build';
  const stars=starsFor(old?.stars);
  const {article,checks,tier}=buildArticle({stars,others:kept.map(a=>a?.rizel?.ja).filter(l=>typeof l==='string')});
  const plan={kept:kept.map((a,i)=>({position:i+1,id:a?.id,title:a?.ja?.title})),old:{position:3,...brief(old)},new:{position:3,...brief(article),rizelTier:tier},checks};
  if(mode!=='apply'){await client.query('ROLLBACK');log(plan);return {state:'DRY_RUN',day:DAY,...plan};}
  step='replace';
  const replaced=(await client.query(REPLACE_SQL,[DAY,JSON.stringify(article),old.id,row.h0,row.h1])).rowCount??0;
  if(replaced!==1)throw new FixError('replace-mismatch');
  step='mark';
  const marked=(await client.query(MARK_SQL,[DAY,old.id])).rowCount??0;
  step='finish';
  const after=(await client.query(READ_SQL,[DAY])).rows[0];
  if(after?.n!==3||after.h0!==row.h0||after.h1!==row.h1||after.articles?.[2]?.id!==newId)throw new FixError('after-mismatch');
  await client.query('COMMIT');
  log(plan);
  return {state:'APPLIED',day:DAY,replaced,marked,kept:plan.kept,old:{id:old.id,title:old?.ja?.title},new:{id:newId,title:article.ja.title}};
 }catch(e){
  try{await client.query('ROLLBACK');}catch{/* connection gone */}
  throw e instanceof FixError?e:new FixError(step,e?.code);
 }
}

export async function main(env=process.env,argv=process.argv.slice(2),makeClient=url=>new pg.Client({connectionString:url}),log=()=>{}){
 const mode=fixMode(env,argv);
 if(!mode)return {state:'DISABLED'};
 const client=makeClient(fixUrl(env));
 await client.connect();
 try{return await runFix(client,mode,log);}finally{await client.end().catch(()=>{});}
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const show=plan=>{
  for(const k of plan.kept)console.log(JSON.stringify({job:JOB,line:'kept',...k}));
  console.log(JSON.stringify({job:JOB,line:'old',...plan.old}));
  console.log(JSON.stringify({job:JOB,line:'new',...plan.new}));
  console.log(JSON.stringify({job:JOB,line:'checks',...plan.checks}));
 };
 main(process.env,process.argv.slice(2),undefined,show).then(result=>{const out=result.state==='DRY_RUN'?{state:result.state,day:result.day}:result;console.log(JSON.stringify({job:JOB,...out}));},
  e=>{console.log(JSON.stringify({job:JOB,state:'FAILED',step:e?.step??'unknown',...(e?.code?{code:e.code}:{})}));process.exitCode=1;});
}
