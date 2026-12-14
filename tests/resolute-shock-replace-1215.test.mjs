// One-off replacement of the third story of the 2026-12-15 Shock Gauge edition (owner, Dec 15: the Netflix story out, Oracle's results
// in): inert by default, the dry run reads only and prints old and new, the apply replaces element 2 only (stories 1 and 2 unchanged,
// in order), marks the Netflix story ownerRemoved, and the new copy follows the headline and summary rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {SUMMARY_QUESTION,parseRiskArticle,isShownStory} from '../lib/resolute/risk.ts';
import {DAY,NEW_STORY,newStoryId,fixMode,fixUrl,main,buildArticle,starsFor,REPLACE_SQL,MARK_SQL} from '../scripts/resolute-shock-replace-1215.mjs';

const URL_OK='postgresql://postgres:adminsecret@postgres.railway.internal:5432/resolute';
const ENV={RESOLUTE_SHOCK_REPLACE_1215_DB_URL:URL_OK};
const A={id:'a'.repeat(64),url:'https://example.com/a',stars:4,market:{index:'nas100',session:'2026-12-14',reading:{from:'2026-12-11',nas100:{changePercent:-1.5,multiple:1.2,same:80,total:100}}},
 ja:{title:'一本目の見出し',source:'Bloomberg',content:'一本目の内容です。',date:'2026年12月15日'},en:{title:'First',source:'Bloomberg',content:'First.',date:'December 14, 2026'},
 rizel:{ja:'エヌビディアの調査拡大は規制の重さを映す話です。私は持ち株の比重を確かめるだけにします。',en:'x',by:'ai'},pick:{source:'auto'}};
const B={id:'b'.repeat(64),url:'https://example.com/b',stars:3,ja:{title:'二本目の見出し',source:'CNBC',content:'二本目の内容です。',date:'2026年12月15日'},en:{title:'Second',source:'CNBC',content:'Second.',date:'December 14, 2026'},
 rizel:{ja:'マイクロンの値下げ観測は半導体株の重しになる話です。決めた積立をそのまま続けます。',en:'x',by:'ai'},pick:{source:'auto'}};
const N={id:'c'.repeat(64),url:'https://example.com/n',stars:3,ja:{title:'ネットフリックス、W杯放映権で攻勢',source:'Reuters',content:'ネットフリックスはW杯の放映権を得ました。',date:'2026年12月15日'},
 en:{title:'Netflix set for biggest live sports push with World Cup rights deal',source:'Reuters',content:'x',date:'December 14, 2026'},rizel:{ja:'三本目の一言です。',en:'x',by:'ai'},pick:{source:'auto'}};

async function database(articles=[A,B,N]){
 const db=new PGlite();
 await db.exec(`CREATE SCHEMA resolute;
  CREATE TABLE resolute.risk_days (day date PRIMARY KEY, state text NOT NULL, articles jsonb NOT NULL DEFAULT '[]', updated_at timestamptz);
  CREATE TABLE resolute.shock_candidates (day date PRIMARY KEY, candidates jsonb NOT NULL DEFAULT '[]');`);
 await db.query(`INSERT INTO resolute.risk_days(day,state,articles) VALUES ($1,'ready',$2), ('2026-12-14','ready',$3)`,[DAY,JSON.stringify(articles),JSON.stringify([N])]);
 await db.query(`INSERT INTO resolute.shock_candidates VALUES ($1,$2), ('2026-12-14',$3)`,[DAY,JSON.stringify([{id:A.id},{id:B.id},{id:N.id,rank:3}]),JSON.stringify([{id:N.id}])]);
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
 assert.equal(fixMode({RESOLUTE_SHOCK_REPLACE_1215:'yes'},[]),null);
 assert.equal(fixMode({DRY_RUN:'1'},[]),'dry-run');
 assert.equal(fixMode({DRY_RUN:'1',RESOLUTE_SHOCK_REPLACE_1215:'apply'},[]),'dry-run');
 assert.equal(fixMode({RESOLUTE_SHOCK_REPLACE_1215:'apply'},[]),'apply');
 assert.equal(fixMode({},['--apply']),'apply');
 assert.equal(fixUrl(ENV),URL_OK);
 for(const bad of ['','postgresql://postgres:x@db.example.com/resolute','postgresql://resolute_notification_writer:x@postgres.railway.internal/resolute','postgresql://postgres@postgres.railway.internal/resolute'])
  assert.throws(()=>fixUrl({RESOLUTE_SHOCK_REPLACE_1215_DB_URL:bad}),/invalid-scope/);
});

test('the SQL rewrites element 2 of that day only, guarded by the two kept stories',()=>{
 assert.match(REPLACE_SQL,/jsonb_set\(articles,'\{2\}',\$2::jsonb,false\)/);assert.match(REPLACE_SQL,/WHERE day=\$1::date/);
 assert.match(REPLACE_SQL,/jsonb_array_length\(articles\)=3/);assert.match(REPLACE_SQL,/md5\(\(articles->0\)::text\)=\$4/);assert.match(REPLACE_SQL,/md5\(\(articles->1\)::text\)=\$5/);
 assert.match(MARK_SQL,/WHERE day=\$1::date/);assert.equal(DAY,'2026-12-15');
});

test('the new story follows the rules: a natural headline naming Oracle, a real summary (no headline quote, no roundup), shown, ★3 at most',()=>{
 const {article,checks}=buildArticle({stars:3,others:[A.rizel.ja,B.rizel.ja]});
 assert.deepEqual(checks,{title:[],style:[],roundup:false,headlineOnly:false,japanese:true,offUniverse:false});
 assert.equal(article.ja.title,'オラクル、クラウド売上80%増で市場予想を上回る');
 assert.match(article.ja.content,/このうちクラウド基盤は146%増でした。/);assert.ok(!article.ja.content.includes('100億ドル'),'no amount the source does not give');
 assert.match(article.en.content,/with cloud infrastructure up 146%\./);assert.ok(!article.en.content.includes('$10.0'),'no amount the source does not give');
 assert.ok(!article.ja.content.includes('「'),'no quoted headline');assert.ok(!article.ja.content.endsWith(SUMMARY_QUESTION.ja));
 assert.deepEqual(parseRiskArticle(article),article);assert.ok(isShownStory(article));
 assert.equal(article.id,newStoryId());assert.equal(article.pick.source,'owner');assert.equal(article.rizel.by,'ai');
 assert.ok(![A.rizel.ja,B.rizel.ja].includes(article.rizel.ja));
 assert.equal(starsFor(4),3);assert.equal(starsFor(2),2);assert.equal(starsFor(null),3);
 assert.match(NEW_STORY.url,/^https:\/\/www\.cnbc\.com\//);
});

test('dry run changes nothing and prints the kept headlines and the old and the new third story',async()=>{
 const db=await database();const printed=[];
 const r=await main({...ENV,DRY_RUN:'1',RESOLUTE_SHOCK_REPLACE_1215:'apply'},[],()=>client(db),p=>printed.push(p));
 assert.equal(r.state,'DRY_RUN');
 assert.deepEqual(r.kept,[{position:1,id:A.id,title:'一本目の見出し'},{position:2,id:B.id,title:'二本目の見出し'}]);
 assert.equal(r.old.title,N.ja.title);assert.equal(r.old.summary,N.ja.content);
 assert.equal(r.new.title,NEW_STORY.ja.title);assert.equal(r.new.summary,NEW_STORY.ja.content);assert.equal(r.new.stars,3);
 assert.equal(printed.length,1);
 assert.deepEqual(await articlesOf(db),[A,B,N]);assert.ok((await candidatesOf(db)).every(c=>!c.ownerRemoved));
});

test('apply replaces only the third story, keeps stories 1 and 2 exactly, marks Netflix removed; a second run changes nothing',async()=>{
 const db=await database();
 const r=await main({...ENV,RESOLUTE_SHOCK_REPLACE_1215:'apply'},[],()=>client(db));
 assert.equal(r.state,'APPLIED');assert.equal(r.replaced,1);assert.equal(r.marked,1);
 const after=await articlesOf(db);
 assert.equal(after.length,3);assert.deepEqual(after[0],A);assert.deepEqual(after[1],B);
 assert.equal(after[2].id,newStoryId());assert.equal(after[2].ja.title,NEW_STORY.ja.title);
 assert.deepEqual((await candidatesOf(db)).map(c=>!!c.ownerRemoved),[false,false,true]);
 assert.deepEqual(await articlesOf(db,'2026-12-14'),[N],'another day is untouched');
 const again=await main({...ENV,RESOLUTE_SHOCK_REPLACE_1215:'apply'},[],()=>client(db));
 assert.equal(again.state,'NOTHING_TO_DO');assert.deepEqual(await articlesOf(db),after);
});

test('refuses (and changes nothing) when the edition is not the expected one',async()=>{
 for(const articles of [[A,B],[A,N,B],[A,B,{...N,ja:{...N.ja,title:'別の見出し',content:'別の内容です。'},en:{...N.en,title:'Other'}}]]){
  const db=await database(articles);
  await assert.rejects(main({...ENV,RESOLUTE_SHOCK_REPLACE_1215:'apply'},[],()=>client(db)),e=>['not-three-stories','third-not-netflix'].includes(e.step));
  assert.deepEqual(await articlesOf(db),articles);
 }
});
