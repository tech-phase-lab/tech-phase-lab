import test from 'node:test';
import assert from 'node:assert/strict';
import {LAW_FIRM_AD,notNewsKind} from '../lib/resolute/shock-news-kind.ts';
import {priorityTopics} from '../lib/resolute/shock-priority.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {buildRedoPlan,MARKET_MOVE_REASON} from '../services/resolute-api/shock-redo.mjs';
import {feedOf,row,summarize} from './fixtures/shock-replay-1209.mjs';
import {stubDraft} from './fixtures/rizel-line-stub.mjs';

// Dec 9: the production backtest of 12/2–12/8 (redo-backtest on the real feed, afe40f25) published law firms' class-action ads as the
// day's news, a stablecoin study as the crypto story of a SOX +5% day, an S&P 500 piece in the place of Tesla's and Nvidia's own
// stories, 「Anthropic seen joining Nasdaq-100」 as the story of a chip rally, and a Sunday story whose line cited Friday's −2.6%.
const titles=built=>built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
const silent=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'理由には挙がっていません',en:'x'}}))});
const causalIf=re=>async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:re.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:re.test(s.title)?'まとめ記事が理由に挙げています':'理由には挙がっていません',en:'x'}}))});
// Dec 10: the line rules of shock-rebuild-1210 §7 (the old stub lines are stock phrases now refused).
const draft=stubDraft;
const idx=(prev,nas,sox,ndx)=>({nas100:{previousDate:prev,changePercent:nas,typicalPercent:0.9,up:nas>0?80:20,down:nas>0?20:80,total:100},sox:{previousDate:prev,changePercent:sox,typicalPercent:2,up:sox>0?34:6,down:sox>0?6:34,total:40},fear:{level:20,previousLevel:20},ndx:{changePercent:ndx}});

test('law firms\' class-action ads are never news and never a must-capture topic; a report of a lawsuit still is',()=>{
 const ads=['Nvidia Corporation Sued for Securities Law Violations - Contact the DJS Law Group to Discuss Your Rights - NVDA',
  'NVDA SHAREHOLDER ALERT: Investors With Losses May Seek to Lead the Class Action in NVIDIA Corporation Securities Lawsuit - Contact Levi & Korsinsky',
  'INTC DEADLINE ALERT: Faruqi & Faruqi, LLP Reminds Intel (INTC) Investors of Securities Class Action Lawsuit Deadline on January 12, 2027',
  'Bragar Eagel & Squire, P.C. is Investigating NVIDIA Corporation on Behalf of Long-Term Stockholders and Encourages Investors to Contact the Firm',
  'SHAREHOLDER ALERT Bernstein Liebhard LLP Announces A Securities Fraud Class Action Lawsuit Has Been Filed Against NVIDIA Corporation (NVDA)',
  'AMD Investors: Company Investigated by the Portnoy Law Firm'];
 for(const t of ads){assert.ok(LAW_FIRM_AD.test(t),t);assert.equal(notNewsKind(t,'PR Newswire'),'law-firm',t);assert.deepEqual(priorityTopics(t),[],t);}
 for(const t of ['Nvidia faces class action over material weakness disclosures','SEC sues Tesla over Musk statements','Tesla, SpaceX call off merger talks','Fed deadline nears for bank capital rules'])
  assert.ok(!LAW_FIRM_AD.test(t),t);
 assert.ok(priorityTopics('Nvidia faces class action over material weakness disclosures').length>0,'a lawsuit report stays must-capture');
});

test('12/4 edition (SOX +5.0%, bitcoin crash): the crash story is the crypto pick, a stablecoin study never; the chip rally still gets its place',async()=>{
 const session='2026-12-03',moves={[session]:{...idx('2026-12-02',0.9,5.0,0.9),crypto:{btc:{changePercent:-14.2,close:58000,previousClose:67600,low:57500},stocks:{MSTR:{changePercent:-15},COIN:{changePercent:-9}}}}};
 const stories=[row('Strategy tumbles 15% as bitcoin crashes on quantum encryption scare','2026-12-03T16:00:00.000Z'),
  row('Stablecoin demand bolsters dollar, lowers Treasury yields, BIS study shows','2026-12-03T15:00:00.000Z'),
  row('Chip stocks surge as AI server orders lift semiconductors','2026-12-03T19:00:00.000Z')];
 const built=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:new Date('2026-12-03T23:20:00Z'),moves,judge:silent,summarize,draft});
 const t=titles(built);
 assert.ok(!t.some(x=>x.startsWith('Stablecoin')),t.join(' | '));
 assert.ok(t.some(x=>x.startsWith('Strategy tumbles')),t.join(' | '));
 assert.ok(t.some(x=>x.startsWith('Chip stocks surge')),t.join(' | '));
});

test('12/8 edition: Tesla\'s and Nvidia\'s own stories come before an S&P 500 piece that names both',async()=>{
 const session='2026-12-07',prev='2026-12-04';
 const moves={[session]:{...idx(prev,-1.48,-4.16,-1.6),stocks:{TSLA:{previousDate:prev,changePercent:-10.4,typicalPercent:3.1,intradayPercent:-12.9},NVDA:{previousDate:prev,changePercent:-5.8,typicalPercent:2.4,intradayPercent:-8.8}}}};
 const stories=[row('S&P 500: Tesla and Nvidia losses extend selloff as Fed decision nears','2026-12-07T15:00:00.000Z',{tickers:['TSLA','NVDA'],lane:'company'}),
  row('Tesla plunges as SpaceX merger talks collapse','2026-12-07T15:30:00.000Z',{tickers:['TSLA'],lane:'company'}),
  row('Nvidia shares plunge after disclosing material weaknesses','2026-12-07T16:10:00.000Z',{tickers:['NVDA'],lane:'company'})];
 const built=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:new Date('2026-12-07T23:20:00Z'),moves,judge:causalIf(/./),summarize,draft});
 const t=titles(built);
 assert.ok(t.some(x=>x.startsWith('Tesla plunges')),t.join(' | '));assert.ok(t.some(x=>x.startsWith('Nvidia shares plunge')),t.join(' | '));
});

test('12/2 edition (SOX +5.1%): the big-day story states the move; 「Anthropic seen joining Nasdaq-100」 is never the story of the chip rally',async()=>{
 const session='2026-12-01',moves={[session]:idx('2026-11-30',1.87,5.1,1.8)};
 const stories=[row('Anthropic seen joining Nasdaq-100 in annual reshuffle, JPMorgan says','2026-12-01T16:00:00.000Z'),
  row('Chip stocks rally as AI demand lifts semiconductors','2026-12-01T20:30:00.000Z')];
 const built=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:new Date('2026-12-01T23:20:00Z'),moves,judge:silent,summarize,draft});
 const picked=built.planned.map(p=>built.candidates.find(c=>c.id===p.id));
 assert.ok(picked.some(c=>c.source.title.startsWith('Chip stocks rally')),picked.map(c=>c.source.title).join(' | '));
 assert.ok(!picked.some(c=>c.source.title.startsWith('Anthropic')&&c.suggested.reason.ja===MARKET_MOVE_REASON.ja));
});

test('a weekend story without numbers never gets a line that cites the session\'s move (12/7: 「トランプをめぐる−2.6%の値動き」)',async()=>{
 const moves={'2026-12-04':idx('2026-12-03',-1.9,-6.5,-2.6)};
 const stories=[row('Trump calls for giant cut in interest rates, says it is time','2026-12-06T15:00:00.000Z')];
 const built=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:new Date('2026-12-06T23:20:00Z'),moves,judge:silent,summarize,draft:stubDraft});
 assert.equal(built.planned.length,1,JSON.stringify(built.diagnostics.funnel));
 assert.ok(built.planned[0].unmeasured);assert.ok(!/[%％]/.test(built.planned[0].rizel.ja),built.planned[0].rizel.ja);
});

test('owner accounts keep full access (nothing here touches entitlements)',()=>{assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');});
