/** One-off operator job (owner, Dec 16: 「差し替えていいですよ」): replaces BOTH stories of the 2026-12-16 Shock Gauge edition
 * (「EUがテスラ運転支援を承認」, a good-news story, and 「米国債利回りが方向感欠く」) with the session's two biggest downside stories:
 * the Dow and the Nasdaq turning negative for 2026 (CNBC's Dec 15 close report) and Nvidia's halt of export-compliant AI chip
 * shipments to China (Reuters, as reported by TrendForce). The copy states only what those pages say.
 * The market story keeps the replaced market story's `market` reading and ★ (the day's table, RISK_POLICY.stars.bands); the Nvidia
 * story is single-company news: NVDA closed −3.56% (123.62 → 119.22), under 5%, so ★2 (RISK_POLICY.stars.company).
 * The replaced stories are marked ownerRemoved in the day's candidates, as the owner's own removal is.
 * Never exposed through HTTP, API startup or any worker. Inert unless RESOLUTE_SHOCK_REPLACE_1216 (or the first argument) is exactly
 * `dry-run` / `--dry-run` or `apply` / `--apply`; DRY_RUN=1 always means dry-run.
 * dry-run: read-only transaction, always rolled back; prints the old and the new stories with the rule checks.
 * apply:   one transaction; only when the edition has exactly the two stories above. Repeatable: a second run changes nothing.
 * The connection comes from RESOLUTE_SHOCK_REPLACE_1216_DB_URL (postgres.railway.internal, database resolute, admin login). Never
 * prints the URL or any credential. */
import pg from 'pg';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoTitleIssues,roundupHeadline} from '../lib/resolute/shock-redo.ts';
import {summaryStyleIssues} from '../lib/resolute/summary-style.ts';
import {fallbackPick,headlineOnlySummary,offUniverse} from '../services/resolute-api/shock-redo.mjs';
import {japaneseSummary} from '../services/resolute-api/shock-candidates.mjs';

export const DAY='2026-12-16';
export const JOB='resolute-shock-replace-1216';
/** CNBC, "Stocks close lower" (updated Tue, Dec 15 2026 4:21 PM EST): Dow −786.04 (−1.62%) to 47,713.51, S&P 500 −1.3%, Nasdaq
 * −0.87%; the Dow and the Nasdaq in the red for the year (−0.7%, −0.6%); core PPI +0.4% in November; Williams: further tightening
 * will likely be appropriate next year; Nvidia at a new low for the year. */
export const MARKET_STORY=Object.freeze({
 url:'https://www.cnbc.com/2026/12/14/stock-market-today-live-updates.html',
 publishedAt:'2026-12-15T21:21:00.000Z',
 company:null,
 ja:{title:'ダウとナスダック、年初来マイナスに転落',source:'CNBC',date:'2026年12月16日',
  content:'15日の米国市場でダウ平均は786ドル（1.62%）下げて4万7713ドルで終え、ナスダック総合指数も0.87%下落し、ともに年初来でマイナスになりました。'
   +'11月の卸売物価は食品とエネルギーを除くコアが0.4%上がり、ニューヨーク連銀のウィリアムズ総裁が来年も追加の引き締めが適切になる可能性が高いと述べたことで、利上げへの警戒が強まりました。'
   +'エヌビディアは年初来安値を更新しました。'},
 en:{title:'Dow and Nasdaq turn negative for 2026',source:'CNBC',date:'December 15, 2026',
  content:'The Dow fell 786.04 points, or 1.62%, to 47,713.51 and the Nasdaq Composite lost 0.87%, putting both in the red for the year. '
   +'Core producer prices rose 0.4% in November, and New York Fed President John Williams said further tightening will likely be appropriate next year. '
   +'Nvidia hit a new low for the year.'},
});
/** TrendForce, Dec 15 2026, citing Reuters: Nvidia has notified Chinese customers of a shipment freeze on four AI chips designed to
 * comply with U.S. export restrictions, including the L20, RTX Pro 5000 and RTX Pro 6000D; NVIDIA's 10-Q says it had halted H200
 * shipments to China. */
export const NVIDIA_STORY=Object.freeze({
 url:'https://www.trendforce.com/news/2026/12/15/news-nvidia-reportedly-halts-shipments-of-export-compliant-ai-chips-to-china-including-rtx-pro-5000/',
 publishedAt:'2026-12-15T00:00:00.000Z',
 company:{ticker:'NVDA',name:'エヌビディア'},
 ja:{title:'エヌビディア、中国向けAIチップの出荷を停止',source:'TrendForce',date:'2026年12月15日',
  content:'ロイターの報道によると、エヌビディアは米国の輸出規制に合わせて作った中国向けのAIチップ4種類について、中国の顧客に出荷の停止を伝えました。'
   +'対象にはL20、RTX Pro 5000、RTX Pro 6000Dが含まれます。'
   +'同社は四半期報告書で、H200の中国向け出荷も止めていたことを明らかにしています。'},
 en:{title:'Nvidia halts China shipments of export-compliant AI chips',source:'TrendForce',date:'December 15, 2026',
  content:'Nvidia has notified Chinese customers of a shipment freeze on four AI chips designed to comply with U.S. export restrictions, '
   +'including the L20, RTX Pro 5000 and RTX Pro 6000D, Reuters reported. Nvidia\'s 10-Q also said it had halted H200 shipments to China.'},
});
export const NVIDIA_STARS=2;
const OLD=[/テスラ|Tesla/i,/利回り|yields?/i];
export const storyId=s=>createHash('sha256').update(new URL(s.url).href).digest('hex');

export class FixError extends Error {
 constructor(step,code){super(step);this.step=step;this.code=typeof code==='string'&&/^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code)?code:undefined;}
}
export function fixMode(env=process.env,argv=process.argv.slice(2)){
 if(env.DRY_RUN==='1'||argv.includes('--dry-run'))return 'dry-run';
 const raw=argv[0]??env.RESOLUTE_SHOCK_REPLACE_1216??'';
 return {'dry-run':'dry-run','--dry-run':'dry-run',apply:'apply','--apply':'apply'}[raw]??null;
}
export function fixUrl(env=process.env){
 let url;
 try{url=new URL(env.RESOLUTE_SHOCK_REPLACE_1216_DB_URL??'');}catch{throw new FixError('invalid-scope');}
 const user=decodeURIComponent(url.username);
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='postgres.railway.internal'||decodeURIComponent(url.pathname)!=='/resolute'||!user||!url.password||url.search||url.hash||user.startsWith('resolute_'))throw new FixError('invalid-scope');
 return url.toString();
}
const checksOf=(s,tickers)=>({title:redoTitleIssues(s.ja.title,s.company),style:summaryStyleIssues(s.ja.content),roundup:roundupHeadline(s.en.title,s.ja.title),
 headlineOnly:headlineOnlySummary(s.ja),japanese:!!japaneseSummary(s.ja),offUniverse:offUniverse({title:s.en.title,tickers,ja:s.ja.title})});
const broken=c=>c.title.length||c.style.length||c.roundup||c.headlineOnly||!c.japanese||c.offUniverse;
/** The two new articles (market first), each with a RIZEL line that repeats neither the other nor the replaced lines. */
export function buildArticles({market,marketStars,recent=[]}){
 const out=[],checks=[],lines=[];
 for(const [s,stars,tickers,mk] of [[MARKET_STORY,marketStars,[],market],[NVIDIA_STORY,NVIDIA_STARS,['NVDA'],{index:'nas100',session:null,reading:null}]]){
  const c=checksOf(s,tickers);checks.push(c);
  if(broken(c))throw new FixError('copy-rules');
  const pick=fallbackPick({title:s.ja.title,summary:s.ja.content,titleEn:s.en.title,measured:[],others:lines,recent});
  if(!pick||pick.tier==='repeat')throw new FixError('rizel-line');
  lines.push(pick.line.ja);
  out.push(parseRiskArticle({id:storyId(s),url:s.url,publishedAt:s.publishedAt,market:mk,stars,ja:{...s.ja},en:{...s.en},quoteId:null,pick:{source:'owner'},
   rizel:{ja:pick.line.ja,en:pick.line.en,by:pick.line.by}}));
 }
 return {articles:out,checks};
}
export const READ_SQL=`SELECT articles, jsonb_array_length(articles)::int AS n FROM resolute.risk_days WHERE day=$1::date AND state='ready' FOR UPDATE`;
export const READ_ONLY_SQL=READ_SQL.replace(' FOR UPDATE','');
export const REPLACE_SQL=`UPDATE resolute.risk_days SET articles=$2::jsonb, updated_at=now()
 WHERE day=$1::date AND state='ready' AND jsonb_array_length(articles)=2 AND articles->0->>'id'=$3 AND articles->1->>'id'=$4`;
export const MARK_SQL=`UPDATE resolute.shock_candidates
 SET candidates=(SELECT jsonb_agg(CASE WHEN c->>'id'=ANY($2::text[]) THEN c||'{"ownerRemoved":true}'::jsonb ELSE c END ORDER BY i)
                 FROM jsonb_array_elements(candidates) WITH ORDINALITY t(c,i))
 WHERE day=$1::date AND EXISTS (SELECT 1 FROM jsonb_array_elements(candidates) c WHERE c->>'id'=ANY($2::text[]))`;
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
  const old=Array.isArray(row.articles)?row.articles:[],ids=[storyId(MARKET_STORY),storyId(NVIDIA_STORY)];
  if(old.length===2&&old[0]?.id===ids[0]&&old[1]?.id===ids[1]){await client.query('ROLLBACK');return {state:'NOTHING_TO_DO',day:DAY};}
  if(row.n!==2||old.length!==2)throw new FixError('not-two-stories');
  const text=a=>`${a?.ja?.title??''} ${a?.en?.title??''}`;
  const tesla=old.findIndex(a=>OLD[0].test(text(a))),yields=old.findIndex(a=>OLD[1].test(text(a)));
  if(tesla<0||yields<0||tesla===yields)throw new FixError('unexpected-edition');
  step='build';
  const marketOld=old[yields];
  const {articles,checks}=buildArticles({market:marketOld.market,marketStars:marketOld.stars,recent:old.map(a=>a?.rizel?.ja).filter(l=>typeof l==='string')});
  const plan={old:old.map(brief),new:articles.map(brief),checks};
  if(mode!=='apply'){await client.query('ROLLBACK');log(plan);return {state:'DRY_RUN',day:DAY,...plan};}
  step='replace';
  if(((await client.query(REPLACE_SQL,[DAY,JSON.stringify(articles),old[0].id,old[1].id])).rowCount??0)!==1)throw new FixError('replace-mismatch');
  step='mark';
  const marked=(await client.query(MARK_SQL,[DAY,old.map(a=>a.id)])).rowCount??0;
  step='finish';
  const after=(await client.query(READ_SQL,[DAY])).rows[0];
  if(after?.n!==2||after.articles?.[0]?.id!==ids[0]||after.articles?.[1]?.id!==ids[1])throw new FixError('after-mismatch');
  await client.query('COMMIT');
  log(plan);
  return {state:'APPLIED',day:DAY,marked,old:old.map(a=>a?.ja?.title),new:articles.map(a=>a.ja.title)};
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
 const show=plan=>{for(const a of plan.old)console.log(JSON.stringify({job:JOB,line:'old',...a}));for(const a of plan.new)console.log(JSON.stringify({job:JOB,line:'new',...a}));console.log(JSON.stringify({job:JOB,line:'checks',checks:plan.checks}));};
 main(process.env,process.argv.slice(2),undefined,show).then(result=>{const out=result.state==='DRY_RUN'?{state:result.state,day:result.day}:result;console.log(JSON.stringify({job:JOB,...out}));},
  e=>{console.log(JSON.stringify({job:JOB,state:'FAILED',step:e?.step??'unknown',...(e?.code?{code:e.code}:{})}));process.exitCode=1;});
}
