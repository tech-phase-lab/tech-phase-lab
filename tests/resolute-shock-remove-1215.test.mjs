// One-off removal of the law firm's AMD investor notice from the 2026-12-15 Shock Gauge edition (owner, Dec 15): inert by default,
// read-only dry run, removes only that story (Meta and Oracle unchanged, in order), marks it ownerRemoved, repeatable, refuses any
// other edition.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DAY,STORY_ID,STORY_TITLE,ORACLE_ID,fixMode,fixUrl,main,REMOVE_SQL,MARK_SQL} from '../scripts/resolute-shock-remove-1215.mjs';
import {newStoryId} from '../scripts/resolute-shock-replace-1215.mjs';

const URL_OK='postgresql://postgres:adminsecret@postgres.railway.internal:5432/resolute';
const ENV={RESOLUTE_SHOCK_REMOVE_1215_DB_URL:URL_OK};
const AMD={id:STORY_ID,stars:3,ja:{title:STORY_TITLE,content:'法律事務所が投資家に連絡を呼びかけています。'},en:{title:'AMD investors notified of securities law investigation'},rizel:{ja:'一本目の一言',en:'x',by:'ai'}};
const META={id:'d'.repeat(64),stars:3,market:{index:'company',session:'2026-12-14',reading:null,company:{ticker:'META',basket:'nas100'}},ja:{title:'メタ、大規模障害でサービス停止',content:'メタのサービスが停止しました。'},en:{title:'Meta suffers major outage'},rizel:{ja:'二本目の一言',en:'x',by:'ai'}};
const ORCL={id:ORACLE_ID,stars:3,ja:{title:'オラクル、クラウド売上80%増で市場予想を上回る',content:'…'},en:{title:'Oracle beats'},pick:{source:'owner'},rizel:{ja:'三本目の一言',en:'x',by:'ai'}};

async function database(articles=[AMD,META,ORCL]){
 const db=new PGlite();
 await db.exec(`CREATE SCHEMA resolute;
  CREATE TABLE resolute.risk_days (day date PRIMARY KEY, state text NOT NULL, articles jsonb NOT NULL DEFAULT '[]', updated_at timestamptz);
  CREATE TABLE resolute.shock_candidates (day date PRIMARY KEY, candidates jsonb NOT NULL DEFAULT '[]');`);
 await db.query(`INSERT INTO resolute.risk_days(day,state,articles) VALUES ($1,'ready',$2), ('2026-12-14','ready',$3)`,[DAY,JSON.stringify(articles),JSON.stringify([AMD])]);
 await db.query(`INSERT INTO resolute.shock_candidates VALUES ($1,$2), ('2026-12-14',$3)`,[DAY,JSON.stringify([{id:AMD.id,rank:1},{id:META.id},{id:'c'.repeat(64),ownerRemoved:true}]),JSON.stringify([{id:AMD.id}])]);
 return db;
}
const client=db=>({async connect(){},async end(){},async query(sql,params){
 if(/^SELECT current_database\(\)/.test(sql))return {rows:[{name:'resolute'}]};
 const r=await db.query(sql,params);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};
}});
const articlesOf=async(db,day=DAY)=>(await db.query('SELECT articles FROM resolute.risk_days WHERE day=$1',[day])).rows[0].articles;
const candidatesOf=async(db,day=DAY)=>(await db.query('SELECT candidates FROM resolute.shock_candidates WHERE day=$1',[day])).rows[0].candidates;

test('inert without the switch; DRY_RUN=1 always reads only; only the admin URL of database resolute on the private host',async()=>{
 assert.deepEqual(await main({},[]),{state:'DISABLED'});
 assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1215:'yes'},[]),null);
 assert.equal(fixMode({DRY_RUN:'1',RESOLUTE_SHOCK_REMOVE_1215:'apply'},[]),'dry-run');
 assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1215:'dry-run'},[]),'dry-run');
 assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1215:'apply'},[]),'apply');
 assert.equal(fixUrl(ENV),URL_OK);
 for(const bad of ['','postgresql://postgres:x@db.example.com/resolute','postgresql://resolute_notification_writer:x@postgres.railway.internal/resolute','postgresql://postgres@postgres.railway.internal/resolute'])
  assert.throws(()=>fixUrl({RESOLUTE_SHOCK_REMOVE_1215_DB_URL:bad}),/invalid-scope/);
});
test('the ids and the SQL are bound to the notice, the Oracle story and the day',()=>{
 assert.equal(DAY,'2026-12-15');assert.match(STORY_ID,/^a39726b3[a-f0-9]{56}$/);assert.equal(ORACLE_ID,newStoryId());
 assert.match(REMOVE_SQL,/jsonb_build_array\(articles->1, articles->2\)/);assert.match(REMOVE_SQL,/articles->0->>'id'=\$2 AND articles->0->'ja'->>'title'=\$3/);
 assert.match(REMOVE_SQL,/md5\(\(articles->1\)::text\)=\$5 AND md5\(\(articles->2\)::text\)=\$6/);assert.match(MARK_SQL,/WHERE day=\$1::date/);
});
test('dry run changes nothing and names what would stay',async()=>{
 const db=await database();
 const r=await main({...ENV,DRY_RUN:'1'},[],()=>client(db));
 assert.deepEqual(r,{state:'DRY_RUN',day:DAY,story:{position:1,id:STORY_ID,title:STORY_TITLE},kept:[{position:1,id:META.id,title:META.ja.title},{position:2,id:ORACLE_ID,title:ORCL.ja.title}]});
 assert.deepEqual(await articlesOf(db),[AMD,META,ORCL]);assert.ok(!(await candidatesOf(db))[0].ownerRemoved);
});
test('apply removes only the notice, keeps Meta and Oracle exactly and in order, marks it; a second run changes nothing',async()=>{
 const db=await database();
 const r=await main({...ENV,RESOLUTE_SHOCK_REMOVE_1215:'apply'},[],()=>client(db));
 assert.equal(r.state,'APPLIED');assert.equal(r.removed,1);assert.equal(r.marked,1);
 assert.deepEqual(await articlesOf(db),[META,ORCL]);
 assert.deepEqual((await candidatesOf(db)).map(c=>c.ownerRemoved===true),[true,false,true]);
 assert.deepEqual(await articlesOf(db,'2026-12-14'),[AMD],'another day is untouched');
 const again=await main({...ENV,RESOLUTE_SHOCK_REMOVE_1215:'apply'},[],()=>client(db));
 assert.equal(again.state,'NOTHING_TO_DO');assert.deepEqual(await articlesOf(db),[META,ORCL]);
});
test('refuses, changing nothing, when the edition is not exactly [notice, Meta, Oracle]',async()=>{
 const cases=[[[AMD,META],'not-three-stories'],[[META,AMD,ORCL],'first-not-the-notice'],[[{...AMD,ja:{...AMD.ja,title:'別の見出し'}},META,ORCL],'first-not-the-notice'],
  [[AMD,ORCL,META],'second-not-meta'],[[AMD,META,{...ORCL,id:'e'.repeat(64)}],'third-not-oracle'],[[AMD,META,ORCL,ORCL],'not-three-stories']];
 for(const [articles,step] of cases){
  const db=await database(articles);
  await assert.rejects(main({...ENV,RESOLUTE_SHOCK_REMOVE_1215:'apply'},[],()=>client(db)),e=>e.step===step,step);
  assert.deepEqual(await articlesOf(db),articles);
 }
});
