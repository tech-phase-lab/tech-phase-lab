import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {rizelVarietyIssues,sameRizelShape,rizelShape,rizelRecentShapes,recentRizelShape,RIZEL_STOCK} from '../lib/resolute/shock-picks.ts';
import {parseRiskArticle,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {varyRizelLines,recentRizelNotes,RIZEL_INSTRUCTIONS,RIZEL_VARY_INSTRUCTIONS,RIZEL_TONES,RIZEL_RECENT_DAYS} from '../services/resolute-api/shock-candidates.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

// Owner, Dec 1: 「リゼルの一言、できる限り語尾合わせないでね。『今のままでいい』『変えなくていい』。AIってワンパターンが多いからここは絶対に
// 意識したほうがいい、常に」. The two example notes of the first fix ended exactly that way.
const OLD=[
 {title:'米中貿易の合意に新関税が試練',ja:'関税案はまだ案の段階。米中の合意そのものが崩れたわけじゃないから、持ち株の計画は今のままでいい。'},
 {title:'テスラ株が急伸、スペースXとの合併協議が進展と報道',ja:'条件も時期もまだ出ていない協議の話。テスラを持っているなら、正式な発表が出るまで計画は変えなくていい。'},
];

test('Dec 1 (2): the stock endings and the stock advice are refused, at the end of any sentence',()=>{
 for(const n of OLD)assert.ok(rizelVarietyIssues({ja:n.ja},{title:n.title}).includes('stock'),n.ja);
 for(const ja of ['GB300の件はこれでいい。輸出の許可が焦点。','関税は気にしなくていい。','テスラは決算まで様子を見て、メモしておく。','米中の話、どこまで続くかな。','米中の話、計画は今のままで大丈夫。','テスラ、計画はそのままに。','関税の件は変えずにOK。'])
  assert.ok(RIZEL_STOCK.test(ja),ja);
 // Not a stock ending in the middle of a sentence, or another word ending in the same kana.
 for(const ja of ['これでいいのかは1月の会合で分かる。','米中の合意は残っている。','次の節目は正式な発表が出る日。'])assert.ok(!RIZEL_STOCK.test(ja),ja);
});

test('Dec 1 (2): two notes of one edition never share a sentence ending (any sentence, a closing particle left out)',()=>{
 assert.equal(sameRizelShape('関税案はまだ案の段階。次の会合で中身を確かめる。','テスラの協議は続く。決算で数字を確かめる。'),true,'same last ending');
 assert.equal(sameRizelShape('関税案はまだ案の段階だ。発表の日が節目。','テスラの協議はまだ案の段階だ。決算が先に来る。'),true,'same ending of the first sentence');
 assert.equal(sameRizelShape('関税の範囲は変わらないよ。','テスラの数字は変わらないね。'),true,'よ / ね are left out');
 assert.deepEqual(rizelShape('関税案はまだ案の段階。次の節目は正式な発表が出る日。').endings,['の段階','が出る日'.slice(-3)]);
 const edition=['関税案はまだ案の段階で、米中の合意そのものは残っている。次の節目は正式な発表が出る日。','条件も時期もまだ出ていない協議の話。テスラの持ち高を動かす理由にするには早すぎる。','金利が上がっても株高になった一日。次に見る数字は、利回りがこの水準で落ち着くかどうか。'];
 const titles=[OLD[0].title,OLD[1].title,'米国債利回り上昇、リスク選好改善で株高、原油も上昇'];
 edition.forEach((ja,i)=>assert.deepEqual(rizelVarietyIssues({ja},{title:titles[i]},edition.filter((_,j)=>j!==i)),[],ja));
});

test('Dec 1 (2): the instructions ask for varied endings and no reassurance by default',()=>{
 for(const s of ['語尾','Do not default to reassurance','「〜でいい。」「〜なくていい。」「〜しておく。」「〜かな。」','「計画は今のままでいい」「計画は変えなくていい」','never end the same way'])assert.ok(RIZEL_INSTRUCTIONS.includes(s),s);
 assert.match(RIZEL_TONES.calm,/never reassurance by default/);
 assert.ok(RIZEL_VARY_INSTRUCTIONS.includes('share a sentence ending')&&RIZEL_VARY_INSTRUCTIONS.includes('"recent"'));
});

test('Dec 1 (2): the last 7 published days\' notes are read from the stored editions; a failed read is no notes',async()=>{
 const seen=[];const pool={query:async(sql,args)=>{seen.push({sql,args});return {rows:[{articles:[{rizel:{ja:'米中の話は次の会合が節目。',by:'ai'}},{rizel:{ja:'自分で書いた一言。',by:'owner'}},{}]},{articles:'broken'}]};}};
 assert.deepEqual(await recentRizelNotes(pool,'2026-12-02'),['米中の話は次の会合が節目。','自分で書いた一言。']);
 assert.equal(RIZEL_RECENT_DAYS,7);assert.deepEqual(seen[0].args,['2026-12-02',7]);assert.match(seen[0].sql,/FROM resolute\.risk_days WHERE state='ready' AND day<\$1::date/);
 assert.deepEqual(await recentRizelNotes({query:async()=>{throw Error('db');}},'2026-12-02'),[]);
 const r=rizelRecentShapes(['米中の話は次の会合が節目。','テスラの決算で数字を確かめる。']);
 assert.ok(r.openers.includes('米中の')&&r.endings.includes('かめる'));
 assert.equal(recentRizelShape('関税の発表で中身を確かめる。',r),true);assert.equal(recentRizelShape('関税案は案の段階のまま。',r),false);
});

const art=(title,content)=>parseRiskArticle({id:hash(title),url:'https://news.example/'+hash(title).slice(0,8),publishedAt:'2026-11-30T12:00:00.000Z',stars:3,quoteId:null,market:{index:'nas100',session:null,reading:null},pick:{source:'auto'},
 ja:{title,source:'Example Wire',content:`${content}\n${SUMMARY_QUESTION.ja}`,date:'2026年11月30日'},en:{title,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'November 30, 2026'}});
const stories=[art(OLD[0].title,'米国の新たな関税案が米中の貿易合意を揺さぶっている。'),art(OLD[1].title,'テスラとスペースXの合併協議が進んでいると報じられた。')];
const entries=lines=>stories.map((article,i)=>({article,stars:3,rizel:{ja:lines[i],en:'x',by:'ai'},fixed:false}));

test('Dec 1 (2): cross-day variety is soft: it never makes a call, and joins the one call when there is one',async()=>{
 const good=['関税案はまだ案の段階で、米中の合意そのものは残っている。','条件も時期もまだ出ていない協議の話。テスラの決算で数字を確かめる。'];
 // Only a recent ending (確かめる): no call and no read.
 let reads=0;const quiet=await varyRizelLines({entries:entries(good),call:async()=>{throw Error('not called');},recent:async()=>{reads++;return ['テスラの決算で数字を確かめる。'];},log:()=>{}});
 assert.deepEqual(quiet.map(l=>l.ja),good);assert.equal(reads,0);
 // Story 0 breaks a hard rule (the owner's example): the call is made, story 1 joins it for its recent ending, the recent shapes go in.
 const calls=[],logs=[];
 const out=await varyRizelLines({entries:entries([OLD[0].ja,good[1]]),recent:async()=>['テスラの決算で数字を確かめる。'],log:l=>logs.push(JSON.parse(l)),
  call:async a=>{calls.push(JSON.parse(a.input));return {lines:[{key:'0',ja:'関税案はまだ案の段階で、米中の合意そのものは残っている。',en:'x'}]};}});
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].stories.map(s=>[s.key,s.codes]),[['0',['stock']],['1',['recent-pattern']]]);
 assert.ok(calls[0].recent.endings.includes('かめる'));
 assert.deepEqual(out.map(l=>l.ja),['関税案はまだ案の段階で、米中の合意そのものは残っている。',good[1]],'story 1 keeps its note when no rewrite comes back');
 assert.equal(logs[0].state,'rewritten');assert.equal(logs[0].recent,1);
 // A failed read of the recent editions changes nothing.
 const ok=await varyRizelLines({entries:entries([OLD[0].ja,good[1]]),recent:async()=>{throw Error('db');},log:()=>{},call:async a=>{assert.equal(JSON.parse(a.input).recent,undefined);return {lines:[]};}});
 assert.deepEqual(ok.map(l=>l.ja),[OLD[0].ja,good[1]]);
});

test('Dec 1 (2): both the candidate run and the publish run hand the stored editions to the edition check',async()=>{
 const src=await readFile(new URL('../services/resolute-api/shock-candidates.mjs',import.meta.url),'utf8');
 assert.equal(src.match(/recent:\(\)=>recentRizelNotes\(pool,day\)/g)?.length,2);
});
