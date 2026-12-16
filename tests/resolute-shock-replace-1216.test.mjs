import test from 'node:test';
import assert from 'node:assert/strict';
import {DAY,MARKET_STORY,NVIDIA_STORY,storyId,buildArticles,fixMode,fixUrl,runFix} from '../scripts/resolute-shock-replace-1216.mjs';

const old=[{id:'a'.repeat(64),stars:3,ja:{title:'EUがテスラ運転支援を承認'},en:{title:'EU allows Tesla driver-assistance subscription'},rizel:{ja:'線1'}},
 {id:'b'.repeat(64),stars:3,market:{index:'nas100',session:null,reading:null},ja:{title:'米国債利回りが方向感欠く'},en:{title:'U.S. yields trade mixed'},rizel:{ja:'線2'}}];
function client(articles,mode){
  const seen=[];
  return {seen,query:async(sql,args)=>{seen.push(sql.trim().split(/\s+/)[0]);
    if(/current_database/.test(sql))return {rows:[{name:'resolute'}]};
    if(/FROM resolute\.risk_days/.test(sql)&&/^SELECT/.test(sql.trim()))return {rows:[{articles,n:articles.length}]};
    if(/^UPDATE resolute\.risk_days/.test(sql.trim())){articles.splice(0,2,...JSON.parse(args[1]));return {rowCount:1};}
    if(/^UPDATE resolute\.shock_candidates/.test(sql.trim()))return {rowCount:1};
    return {rows:[]};}};
}
test('inert by default; the URL must be the internal admin database', () => {
  assert.equal(fixMode({},[]),null);
  assert.equal(fixMode({DRY_RUN:'1',RESOLUTE_SHOCK_REPLACE_1216:'apply'},[]),'dry-run');
  assert.throws(()=>fixUrl({RESOLUTE_SHOCK_REPLACE_1216_DB_URL:'postgresql://resolute_app:x@postgres.railway.internal:5432/resolute'}));
});
test('the new copy passes every rule; Nvidia is ★2 (−3.56%), the market story keeps the day\'s ★', () => {
  const {articles,checks}=buildArticles({market:old[1].market,marketStars:3});
  assert.deepEqual(articles.map(a=>[a.ja.title,a.stars]),[['ダウとナスダック、年初来マイナスに転落',3],['エヌビディア、中国向けAIチップの出荷を停止',2]]);
  assert.ok(checks.every(c=>!c.title.length&&!c.style.length&&c.japanese&&!c.offUniverse));
  assert.notEqual(articles[0].rizel.ja,articles[1].rizel.ja);
});
test('dry-run changes nothing; apply replaces both and is repeatable', async () => {
  const a=structuredClone(old),dry=client(a);
  assert.equal((await runFix(dry,'dry-run')).state,'DRY_RUN');
  assert.ok(!dry.seen.includes('UPDATE'));
  const b=structuredClone(old),c=client(b);
  const r=await runFix(c,'apply');
  assert.equal(r.state,'APPLIED');assert.equal(r.day,DAY);
  assert.deepEqual(b.map(x=>x.id),[storyId(MARKET_STORY),storyId(NVIDIA_STORY)]);
  assert.equal((await runFix(client(b),'apply')).state,'NOTHING_TO_DO');
  await assert.rejects(runFix(client([old[1],old[1]]),'apply'),e=>e.step==='unexpected-edition');
});
