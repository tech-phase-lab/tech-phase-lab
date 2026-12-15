/** One-off operator job (owner, Dec 15: 「外すでしょ。普通のニュースだと思ってたわ。まずいよ」): takes the law firm's investor notice
 * 「AMDを証券法違反の調査で投資家に注意喚起」 (story 1) out of the 2026-12-15 Shock Gauge edition, which is now [AMD notice, Meta outage,
 * Oracle results] after resolute-shock-replace-1215. The Meta and Oracle stories stay exactly as published (the same jsonb elements, in the
 * same order; guarded by md5 in the same transaction), and the notice is marked ownerRemoved in the day's candidates, as the owner's own
 * removal is, so no later run of the day brings it back.
 * Never exposed through HTTP, API startup or any worker. Inert unless RESOLUTE_SHOCK_REMOVE_1215 (or the first argument) is exactly
 * `dry-run` / `--dry-run` or `apply` / `--apply`; DRY_RUN=1 always means dry-run.
 *
 * dry-run: read-only transaction (BEGIN READ ONLY, always rolled back). Prints the headlines that would stay and the one removed.
 * apply:   one transaction: the edition without the notice, only when it is exactly [the notice (id and headline), a Meta story, the
 *          Oracle story]; then the mark in the candidates. Anything else rolls everything back. Repeatable: a second run finds the
 *          edition already [Meta, Oracle] and changes nothing.
 *
 * The connection comes from RESOLUTE_SHOCK_REMOVE_1215_DB_URL: host postgres.railway.internal, database resolute, an admin login (not a
 * resolute_ application login). Never prints the URL or any credential. */
import pg from 'pg';
import {pathToFileURL} from 'node:url';

export const DAY='2026-12-15';
export const JOB='resolute-shock-remove-1215';
export const STORY_ID='a39726b3ca2c806c4a7fe1a15504a27877a1b2a3852d9ec9169f54728a0aca62';
export const STORY_TITLE='AMDを証券法違反の調査で投資家に注意喚起';
/** The Oracle story put in by resolute-shock-replace-1215 (sha256 of its CNBC URL). */
export const ORACLE_ID='4f966dcd83cf6d080a29e86bbe5c951682b87fd88684ecc068a02f141b62094a';
const META=/\bMeta\b|メタ/;

export class FixError extends Error {
 constructor(step,code){super(step);this.step=step;this.code=typeof code==='string'&&/^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code)?code:undefined;}
}
export function fixMode(env=process.env,argv=process.argv.slice(2)){
 if(env.DRY_RUN==='1'||argv.includes('--dry-run'))return 'dry-run';
 const raw=argv[0]??env.RESOLUTE_SHOCK_REMOVE_1215??'';
 return {'dry-run':'dry-run','--dry-run':'dry-run',apply:'apply','--apply':'apply'}[raw]??null;
}
export function fixUrl(env=process.env){
 let url;
 try{url=new URL(env.RESOLUTE_SHOCK_REMOVE_1215_DB_URL??'');}catch{throw new FixError('invalid-scope');}
 const user=decodeURIComponent(url.username);
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='postgres.railway.internal'||decodeURIComponent(url.pathname)!=='/resolute'||!user||!url.password||url.search||url.hash||user.startsWith('resolute_'))throw new FixError('invalid-scope');
 return url.toString();
}

export const READ_SQL=`SELECT articles, jsonb_array_length(articles)::int AS n, md5((articles->0)::text) AS h0, md5((articles->1)::text) AS h1, md5((articles->2)::text) AS h2
 FROM resolute.risk_days WHERE day=$1::date AND state='ready'`;
export const REMOVE_SQL=`UPDATE resolute.risk_days SET articles=jsonb_build_array(articles->1, articles->2), updated_at=now()
 WHERE day=$1::date AND state='ready' AND jsonb_array_length(articles)=3 AND articles->0->>'id'=$2 AND articles->0->'ja'->>'title'=$3
  AND articles->2->>'id'=$4 AND md5((articles->1)::text)=$5 AND md5((articles->2)::text)=$6`;
export const MARK_SQL=`UPDATE resolute.shock_candidates
 SET candidates=(SELECT jsonb_agg(CASE WHEN c->>'id'=$2 THEN c||'{"ownerRemoved":true}'::jsonb ELSE c END ORDER BY i)
                 FROM jsonb_array_elements(candidates) WITH ORDINALITY t(c,i))
 WHERE day=$1::date AND EXISTS (SELECT 1 FROM jsonb_array_elements(candidates) c WHERE c->>'id'=$2 AND NOT (c ? 'ownerRemoved'))`;

const titles=a=>a.map((x,i)=>({position:i+1,id:x?.id,title:x?.ja?.title}));
const isMeta=a=>META.test(`${a?.ja?.title??''} ${a?.en?.title??''}`);
export async function runFix(client,mode){
 let step='begin';
 try{
  await client.query(mode==='apply'?'BEGIN':'BEGIN READ ONLY');
  await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '30s'");
  step='database';
  if((await client.query('SELECT current_database() AS name')).rows[0]?.name!=='resolute')throw new FixError('wrong-database');
  step='read';
  const row=(await client.query(READ_SQL+(mode==='apply'?' FOR UPDATE':''),[DAY])).rows[0];
  if(!row)throw new FixError('no-edition');
  const a=Array.isArray(row.articles)?row.articles:[];
  // Already done: exactly [Meta, Oracle] and no notice.
  if(a.length===2&&isMeta(a[0])&&a[1]?.id===ORACLE_ID&&!a.some(x=>x?.id===STORY_ID)){await client.query('ROLLBACK');return {state:'NOTHING_TO_DO',day:DAY,edition:titles(a)};}
  if(row.n!==3||a.length!==3)throw new FixError('not-three-stories');
  if(a[0]?.id!==STORY_ID||a[0]?.ja?.title!==STORY_TITLE)throw new FixError('first-not-the-notice');
  if(!isMeta(a[1]))throw new FixError('second-not-meta');
  if(a[2]?.id!==ORACLE_ID)throw new FixError('third-not-oracle');
  const plan={story:{position:1,id:a[0].id,title:a[0].ja.title},kept:titles(a.slice(1))};
  if(mode!=='apply'){await client.query('ROLLBACK');return {state:'DRY_RUN',day:DAY,...plan};}
  step='remove';
  const removed=(await client.query(REMOVE_SQL,[DAY,STORY_ID,STORY_TITLE,ORACLE_ID,row.h1,row.h2])).rowCount??0;
  if(removed!==1)throw new FixError('remove-mismatch');
  step='mark';
  const marked=(await client.query(MARK_SQL,[DAY,STORY_ID])).rowCount??0;
  step='finish';
  const after=(await client.query(READ_SQL,[DAY])).rows[0];
  if(after?.n!==2||after.h0!==row.h1||after.h1!==row.h2)throw new FixError('after-mismatch');
  await client.query('COMMIT');
  return {state:'APPLIED',day:DAY,...plan,removed,marked};
 }catch(e){
  try{await client.query('ROLLBACK');}catch{/* connection gone */}
  throw e instanceof FixError?e:new FixError(step,e?.code);
 }
}

export async function main(env=process.env,argv=process.argv.slice(2),makeClient=url=>new pg.Client({connectionString:url})){
 const mode=fixMode(env,argv);
 if(!mode)return {state:'DISABLED'};
 const client=makeClient(fixUrl(env));
 await client.connect();
 try{return await runFix(client,mode);}finally{await client.end().catch(()=>{});}
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 main().then(result=>{console.log(JSON.stringify({job:JOB,...result}));},
  e=>{console.log(JSON.stringify({job:JOB,state:'FAILED',step:e?.step??'unknown',...(e?.code?{code:e.code}:{})}));process.exitCode=1;});
}
