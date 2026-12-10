import test from 'node:test';
import assert from 'node:assert/strict';
import {pickBankLine,bankCandidates,bankGroup,lineMode} from '../services/resolute-api/rizel-bank-line.mjs';

// Owner pack rizel-bank-1211: RIZEL's line from the approved bank, no AI. A made-up bank only (ids, groups, kinds and placeholder
// text); never the real bank's text.
const copy=(id,group,kind='conclusion',o={})=>({id,group,kind,revision:1,approval:'approved',publication:'withheld',text:`テスト${id}`,textSha256:'x',english:{text:`Test ${id}`,approval:'approved',textSha256:'y'},...o});
const BANK=[copy('A-calm-01','A'),copy('A-calm-02','A'),copy('A-calm-03','A'),copy('A-reason-01','A','reason'),
 copy('B-steady-01','B'),copy('B-steady-02','B'),copy('C-big-01','C'),copy('C-big-02','C'),copy('C-big-03','C'),
 copy('D-executive-03','C'),copy('C-unapproved-01','C','conclusion',{approval:'pending'}),copy('C-noen-01','C','conclusion',{english:{text:'x',approval:'pending',textSha256:'y'}})];
const run=async(o)=>{const logs=[];const line=await pickBankLine({pool:null,day:'2026-12-11',usedToday:new Set(),bank:BANK,log:l=>logs.push(JSON.parse(l)),...o});return {line,logs};};
test('1. ★1–2 group A, ★3 B, ★4–5 C; 2. never a reason line; 7. never D-executive-03 or an unapproved line',async()=>{
 assert.deepEqual([1,2,3,4,5].map(bankGroup),['A','A','B','C','C']);
 for(const [stars,group] of [[1,'A'],[2,'A'],[3,'B'],[4,'C'],[5,'C']]){
  const ids=bankCandidates(BANK,{stars,day:'2026-12-11',articleId:'a'}).map(e=>e.id);
  assert.ok(ids.length&&ids.every(id=>id.startsWith(group)),`${stars} ${ids}`);
  assert.ok(!ids.includes('A-reason-01')&&!ids.includes('D-executive-03')&&!ids.includes('C-unapproved-01')&&!ids.includes('C-noen-01'));
 }
});
test('3. the same day and story give the same line; 8. the shape is {ja, en, by:\'owner\'}, both filled',async()=>{
 const a=await run({stars:4,articleId:'story-1'}),b=await run({stars:4,articleId:'story-1'});
 assert.deepEqual(a.line,b.line);assert.deepEqual(Object.keys(a.line).sort(),['by','en','ja']);assert.equal(a.line.by,'owner');assert.ok(a.line.ja&&a.line.en);
 const picked=a.logs.find(l=>l.event==='RIZEL_BANK_LINE');assert.equal(picked.state,'picked');assert.equal(picked.group,'C');assert.ok(!JSON.stringify(a.logs).includes('テスト'),'the log carries the id only');
});
test('4. a line used today is not used again the same day',async()=>{
 const usedToday=new Set(),ids=[];
 for(const articleId of ['s1','s2','s3']){const {line,logs}=await run({stars:5,articleId,usedToday});assert.ok(line);ids.push(logs[0].id);}
 assert.equal(new Set(ids).size,3);
 const {line,logs}=await run({stars:5,articleId:'s4',usedToday});assert.equal(line,null);assert.equal(logs[0].state,'none');
});
test('5. the last 10 days\' lines are avoided; when that leaves none, an approved line is still chosen',async()=>{
 const recentTexts=new Set(['テストB-steady-01']);
 const {line}=await run({stars:3,articleId:'x',recentTexts});assert.equal(line.ja,'テストB-steady-02');
 const all=new Set(['テストB-steady-01','テストB-steady-02']);
 const {line:again,logs}=await run({stars:3,articleId:'x',recentTexts:all});assert.ok(again);assert.equal(logs[0].recentRepeat,true);
});
test('6. a bank that cannot be read, or no line left: null, and the caller goes on',async()=>{
 const logs=[];const line=await pickBankLine({pool:null,stars:3,day:'2026-12-11',articleId:'x',usedToday:new Set(),read:async()=>{throw Error('DB_DOWN');},log:l=>logs.push(JSON.parse(l))});
 assert.equal(line,null);assert.equal(logs[0].state,'unavailable');assert.equal(logs[0].error,'DB_DOWN');
 assert.equal(lineMode({}),'none');assert.equal(lineMode({RESOLUTE_SHOCK_LINE_MODE:'bank'}),'bank');assert.equal(lineMode({RESOLUTE_SHOCK_LINE_MODE:'ai'}),'none');
});
