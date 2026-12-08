import test from 'node:test';
import assert from 'node:assert/strict';
import {redoStars,tableStars,companyShock,REDO_POLICY,COMPANY_STARS,COMPANY_SHOCK_MOVE,STAR_BANDS} from '../lib/resolute/shock-redo.ts';
import {RISK_POLICY} from '../lib/resolute/risk-policy.ts';

// Owner, Dec 9: 「ほとんど★3で★2がない」「1社が10%、15%動いたら★4でいい」. Single-company news: the stock's own close,
// ★2 under 5%, ★3 from 5%, ★4 from 10%; ★5 stays the NASDAQ-100 close's alone.
const reading=(nas,sox)=>({from:'2026-12-08',nas100:{changePercent:nas,multiple:1,same:50,total:100},sox:{changePercent:sox,multiple:1,same:20,total:40},fearChange:null});
const company=(close,{ticker='MU',intraday,nas=0.4,sox=0.8}={})=>({index:'company',session:'2026-12-08',company:{ticker,basket:'sox'},
 reading:{...reading(nas,sox),company:{changePercent:close,multiple:3,...(intraday!==undefined?{intraday:{changePercent:intraday,multiple:4,same:0}}:{})}}});
const causal={causal:true,adjust:0};

test('the Dec 9 table: ★2 under 5%, ★3 from 5%, ★4 from 10%, never ★5; the force-pick stays at 4%',()=>{
 assert.deepEqual(RISK_POLICY.stars.company,{bands:[5,10],minStars:2,maxStars:4});assert.equal(COMPANY_STARS,RISK_POLICY.stars.company);
 assert.equal(REDO_POLICY.companyMaxStars,4);assert.equal(REDO_POLICY.companyNoStockMaxStars,3);
 assert.deepEqual(STAR_BANDS.stock,[2,4,7,10],'the stock row is unchanged');assert.equal(COMPANY_SHOCK_MOVE,4);
 for(const [close,want] of [[-0.5,2],[4,2],[-4.99,2],[5,3],[-9.9,3],[10,4],[-25,4]])assert.equal(tableStars(company(close)),want,String(close));
});
test('single-company stories: −4.5% ★2, NVDA +7% ★3, −12% ★4, +15% with +1 stays ★4; the adjust never gives ★4 under 10%',()=>{
 assert.equal(redoStars(company(-4.5),causal,['MU']),2);
 assert.equal(redoStars(company(7,{ticker:'NVDA'}),{causal:true,adjust:0,movedIndex:false},['NVDA']),3);
 assert.equal(redoStars(company(-12),causal,['MU']),4);
 assert.equal(redoStars(company(15),{causal:true,adjust:1},['MU']),4,'never ★5 for one company');
 assert.equal(redoStars(company(15,{nas:5.4}),{causal:true,adjust:1},['MU']),4,'not even on a ★5 index day');
 assert.equal(redoStars(company(8),{causal:true,adjust:1},['MU']),3,'★4 only from a 10% close');
 assert.equal(redoStars(company(-4.5),{causal:true,adjust:1},['MU']),3);
 assert.equal(redoStars(company(-4.5),{causal:true,adjust:-1},['MU']),1);
 assert.equal(redoStars(company(-12),{causal:true,adjust:-1},['MU']),3);
});
test('the intraday extreme does not lift a company story: −12% intraday, −4.5% close is ★2; the force-pick still sees it',()=>{
 const m=company(-4.5,{intraday:-12});
 assert.equal(tableStars(m),2);assert.equal(redoStars(m,causal,['MU']),2);assert.equal(redoStars(m,{causal:true,adjust:1},['MU']),3);
 assert.equal(companyShock({title:'Nvidia shares plunge on China warning',market:company(-4.5,{ticker:'NVDA',intraday:-12})}),12,'a measured shock (≥4%) at the intraday extreme');
 assert.equal(companyShock({title:'Nvidia shares slide',market:company(-4.2,{ticker:'NVDA'})}),4.2);
 assert.equal(companyShock({title:'Nvidia shares slide',market:company(-3.9,{ticker:'NVDA'})}),0,'under 4%: not a shock');
 assert.equal(companyShock({title:'Nvidia shares slide',market:company(-1,{ticker:'NVDA',intraday:-4.1})}),4.1,'4% intraday is enough');
});
test('a mega-cap whose news moved the index keeps the index row; the NASDAQ-100 close −5.6% is ★5',()=>{
 const nv=company(-6,{ticker:'NVDA',nas:-5.6,sox:-9});
 assert.equal(redoStars(nv,{causal:true,adjust:0,movedIndex:true},['NVDA']),5);
 assert.equal(redoStars(nv,{causal:true,adjust:0,movedIndex:false},['NVDA']),3,'its own −6% close');
 const nv4=company(-4.5,{ticker:'NVDA',nas:-3.8,sox:-6});
 assert.equal(redoStars(nv4,{causal:true,adjust:0,movedIndex:true},['NVDA']),4,'index row unchanged (★4 at 3.5%)');
 const day={index:'nas100',session:'2026-11-20',reading:reading(-5.6,-10.7)};
 assert.equal(tableStars(day),5);assert.equal(redoStars(day,causal),5);
 assert.equal(redoStars(day,causal,[],{ndxClose:-5.6}),5);
});
