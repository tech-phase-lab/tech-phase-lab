import test from 'node:test';
import assert from 'node:assert/strict';
import {storyFigureCheck,figureClaims,figureMismatchLineJa} from '../lib/resolute/shock-figures.ts';
import {figureMismatchEvents,saveRiskDay} from '../services/resolute-api/rizel-daily-review.mjs';
import {ownerShockMailText} from '../services/resolute-api/shock-owner-mail.mjs';

// Owner, Dec 19: the 12/19 Micron story was titled 「マイクロン決算に失望売り、一時8%近く下落」 (a mid-day article) while its table read
// MU 終値 −6.2%, 一番下げた時 −11.1%. A figure about the story's own stock that its measured reading contradicts is caught.
const MU={index:'company',session:'2026-12-18',company:{ticker:'MU',basket:'sox'},
 reading:{from:'2026-12-17',nas100:{changePercent:1.4,multiple:1.1,same:61,total:100},sox:{changePercent:-1.2,multiple:0.8,same:24,total:40,intraday:{changePercent:-2.6,multiple:1.2,same:6}},fearChange:null,company:{changePercent:-6.2,multiple:2.9,intraday:-11.1}}};
const NAS={index:'nas100',session:'2026-12-18',reading:{from:'2026-12-17',nas100:{changePercent:1.4,multiple:1.1,same:61,total:100,intraday:{changePercent:1.6,multiple:1,same:20}},sox:{changePercent:0.9,multiple:0.5,same:22,total:40},fearChange:-8}};
const story=(title,content,titleEn,market=MU)=>({ja:{title,content},en:{title:titleEn},market});

test('Dec 19 Micron: 「一時8%近く下落」 over 終値 −6.2% / 一番下げた時 −11.1% is flagged, with the measured numbers', () => {
 const c=storyFigureCheck(story('マイクロン決算に失望売り、一時8%近く下落','マイクロンの決算は売上高が前年同期比57%増えたものの、見通しが予想に届かず、株価は一時8%近く下落した。','Micron stock slides nearly 8% after earnings'));
 assert.equal(c.row,'MU');assert.equal(c.close,-6.2);assert.equal(c.extreme,-11.1);
 const title=c.mismatches.find(m=>m.field==='ja.title');
 assert.ok(title);assert.equal(title.kind,'intraday');assert.equal(title.percent,8);assert.equal(title.reason,'intraday');
 assert.ok(c.mismatches.some(m=>m.field==='en.title'));
 // The revenue growth (57%増) is not a stock move and is never compared.
 assert.ok(!c.mismatches.some(m=>m.percent===57));
 assert.match(figureMismatchLineJa(c),/「8%近く下落」（一時の動き）.*。表の数字は MU 終値 −6\.2%、一番下げた時 −11\.1%/);
});

test('the corrected Micron copy (「一時11%安」, 「一時11%下げ、6.2%安」) passes', () => {
 const c=storyFigureCheck(story('マイクロン決算に失望売り、一時11%安','株価は一時11%下げ、6.2%安で取引を終えた。','Micron falls as much as 11% after earnings'));
 assert.deepEqual(c.mismatches,[]);
 assert.equal(figureMismatchLineJa(c),null);
 // The two figures of the summary are read as the intraday extreme and the close.
 assert.deepEqual(figureClaims('株価は一時11%下げ、6.2%安で取引を終えた。','ja.content','MU').map(x=>[x.percent,x.kind]),[[11,'intraday'],[6.2,'close']]);
});

test('a market-wide story: 「ナスダック1.9%高」 is the Nasdaq Composite, reported, never flagged against TP大型株100 +1.4%', () => {
 const c=storyFigureCheck(story('米国株3日続伸、ナスダック1.9%高','ナスダック総合指数は1.9%高、S&P500種株価指数は1.2%高で取引を終えた。','Stocks rise for a third day, Nasdaq up 1.9%',NAS));
 assert.deepEqual(c.mismatches,[]);
 assert.ok(c.info.some(x=>x.percent===1.9));assert.equal(c.row,'nas100');assert.equal(c.close,1.4);
});

test('a claim in the opposite direction is flagged', () => {
 const c=storyFigureCheck(story('マイクロン決算で一時8%高','株価は一時8%上昇した。','Micron jumps 8% after earnings'));
 assert.ok(c.mismatches.length>=2);
 assert.ok(c.mismatches.every(m=>m.reason==='direction'));
 assert.match(figureMismatchLineJa(c),/上げ下げが反対/);
});

test('a close claim far from the measured close is flagged; another subject in the clause is information only', () => {
 assert.equal(storyFigureCheck(story('マイクロン、11%安で取引終える','株価は11%安で取引を終えた。','Micron closes down 11%')).mismatches.find(m=>m.field==='ja.title')?.reason,'close');
 const other=storyFigureCheck(story('マイクロン決算、サンディスクも10%安','マイクロン株は6.2%安。時間外で一時3%高となった場面もあった。','Micron results; SanDisk drops 10%'));
 assert.deepEqual(other.mismatches,[]);assert.ok(other.info.length>=2);
 // 「10%超」 is a lower bound: a larger measured move does not contradict it.
 assert.deepEqual(storyFigureCheck(story('マイクロン、一時10%超下落','株価は一時10%超下落した。','Micron falls more than 10%')).mismatches,[]);
});

test('the publish logs RIZEL_SHOCK_FIGURE_MISMATCH (never blocks) and the owner mail names the story', async () => {
 const id='a'.repeat(64);
 const bad={id,url:'https://example.com/mu',publishedAt:'2026-12-18T17:00:00Z',market:MU,stars:3,quoteId:null,
  ja:{title:'マイクロン決算に失望売り、一時8%近く下落',source:'Yahoo',content:'株価は一時8%近く下落した。',date:'2026-12-19'},en:{title:'Micron stock slides nearly 8%',source:'Yahoo',content:'Shares slid nearly 8%.',date:'2026-12-19'},
  rizel:{ja:'決算の数字より、見通しへの反応が大きかった一日です。',en:'The reaction was to the outlook more than to the results.',by:'ai'}};
 const events=figureMismatchEvents('2026-12-19',[bad]);
 assert.equal(events.length,1);assert.equal(events[0].event,'RIZEL_SHOCK_FIGURE_MISMATCH');assert.equal(events[0].articleId,id);
 assert.deepEqual(events[0].measured,{row:'MU',close:-6.2,extreme:-11.1});assert.ok(events[0].claimed.some(x=>x.percent===8&&x.kind==='intraday'));
 const rows=[],lines=[];
 await saveRiskDay({async query(sql,args){rows.push(args);return {rows:[]};}},'2026-12-19',[bad],new Date('2026-12-18T23:20:00Z'),l=>lines.push(JSON.parse(l)));
 assert.equal(rows.length,1);assert.equal(JSON.parse(rows[0][2]).length,1);
 assert.deepEqual(lines.map(l=>l.event),['RIZEL_SHOCK_FIGURE_MISMATCH']);
 const text=ownerShockMailText({day:'2026-12-19',articles:[bad],quotes:[],fallback:false});
 assert.match(text,/⚠ 見出し・要約の数字が表と合いません: 「8%近く下落」/);
 const good={...bad,ja:{...bad.ja,title:'マイクロン決算に失望売り、一時11%安',content:'株価は一時11%下げ、6.2%安で取引を終えた。'},en:{...bad.en,title:'Micron falls as much as 11%'}};
 assert.deepEqual(figureMismatchEvents('2026-12-19',[good]),[]);
 assert.doesNotMatch(ownerShockMailText({day:'2026-12-19',articles:[good],quotes:[],fallback:false}),/⚠/);
});
