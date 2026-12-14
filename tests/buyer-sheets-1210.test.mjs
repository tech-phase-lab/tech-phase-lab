// Owner, Dec 10: two buyer lists in the owner's private Google spreadsheet before the 12/13 launch.
//   「Tech Phase PRO 購入者」 and 「RESOLUTE 購入者」, refreshed every 15 minutes from production (techphase.app).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {proBuyerList,proStatus} from '../services/tech-phase-billing/buyer-list.mjs';
import {liveBackend,fetchProBuyerList} from '../services/tech-phase-billing/live-transport.mjs';
import {createBuyerList,resoluteStatus} from '../services/resolute-api/buyer-list.mjs';
import {buyerRows,buyerList,completeList,memberIds,memberDirectory,fetchResoluteBuyerList} from '../lib/membership/buyer-list.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const NOW=Date.parse('2026-12-10T03:00:00Z');
// Anything that would be card data or a payment provider's id must never leave the services.
const FORBIDDEN=/card_?number|cardNumber|\bpan\b|cvv|cvc|expiry|rp_code|rp_acid|rp_first_gid|rpCode|\bgid\b|paypal_id|paypalId|capture_id|captureId|transaction_id|transactionId|account_number|accountNumber|bank_code|branch|account_holder|guest_id|email_key|hash|token/i;
const keysOf=value=>JSON.stringify(value,(k,v)=>v).match(/"([^"]+)":/g)?.map(k=>k.slice(1,-2))??[];
function fakePool(rows){
 const queries=[];let released;
 const client={query:async sql=>{queries.push(sql);return /SELECT/.test(sql)&&!/^SET/.test(sql)?{rows}:{rows:[]};},release:x=>{released=x;}};
 return {pool:{connect:async()=>client},queries,released:()=>released};
}

test('PRO list: one read-only transaction, buyers only, no card data or provider ids',async()=>{
 const raw=[
  {user_id:'user_a',currency:'JPY',minor:2980,state:'active',created_at:'2026-12-01T00:00:00Z',provider:'robotpayment',cancel_requested_at:null,card_notice:null,
   first_paid_at:'2026-12-01T01:00:00Z',last_paid_at:'2026-12-01T01:00:00Z',payments:1,access_until:'2027-01-01T01:00:00Z',held:false,
   rp_code:'P'+'a'.repeat(32),rp_acid:'123',rp_first_gid:'456',paypal_id:null},
  {user_id:PRODUCTION_OWNER_ACCOUNT_ID,currency:'JPY',minor:29800,state:'cancelled',created_at:'2026-12-02T00:00:00Z',provider:'paypal',cancel_requested_at:'2026-12-03T00:00:00Z',
   card_notice:null,first_paid_at:'2026-12-02T00:10:00Z',last_paid_at:'2026-12-02T00:10:00Z',payments:1,access_until:'2027-12-02T00:10:00Z',held:false,paypal_id:'I-ABCDEFGH12'},
 ];
 const {pool,queries,released}=fakePool(raw);
 const list=await proBuyerList(pool,NOW);
 assert.match(queries[0],/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY$/);
 assert.ok(queries.includes('COMMIT'));
 assert.equal(released(),false);
 for(const sql of queries)assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP|GRANT)\b/i);
 const select=queries.find(sql=>/FROM tech_phase_billing_live\.subscriptions/.test(sql));
 assert.match(select,/WHERE pay\.payments>0 OR s\.state IN \('active','suspended'\)/,'checkouts that never paid are not buyers');
 assert.doesNotMatch(select.replace(/to_jsonb\(s\)->>'(provider|cancel_requested_at|card_notice)'/g,''),/rp_|paypal_id|\bs\.\*/);
 assert.deepEqual({version:list.version,complete:list.complete,total:list.total},{version:1,complete:true,total:2});
 assert.deepEqual(list.rows[0],{memberId:'user_a',purchasedAt:'2026-12-01T01:00:00.000Z',lastPaidAt:'2026-12-01T01:00:00.000Z',plan:'PRO 月額 ¥2,980',
  method:'カード',status:'有効',accessUntil:'2027-01-01T01:00:00.000Z',payments:1});
 assert.equal(list.rows[1].plan,'PRO 年額 ¥29,800');assert.equal(list.rows[1].method,'PayPal');assert.equal(list.rows[1].status,'解約済み（期限まで利用可）');
 assert.deepEqual(keysOf(list).filter(k=>FORBIDDEN.test(k)),[]);
 assert.doesNotMatch(JSON.stringify(list),/P a{32}|I-ABCDEFGH12|"456"|"123"/);
});

test('PRO list: a failed read rolls back and discards the connection',async()=>{
 const queries=[];let released;
 const client={query:async sql=>{queries.push(sql);if(/SELECT/.test(sql))throw Error('x');return {rows:[]};},release:x=>{released=x;}};
 await assert.rejects(proBuyerList({connect:async()=>client},NOW));
 assert.ok(queries.includes('ROLLBACK'));assert.equal(released,true);
});

test('PRO status words',()=>{
 const until='2027-01-01T00:00:00Z',past='2026-11-01T00:00:00Z';
 assert.equal(proStatus({state:'active',access_until:until},NOW),'有効');
 assert.equal(proStatus({state:'active',card_notice:'declined',access_until:until},NOW),'有効（カード決済失敗）');
 assert.equal(proStatus({state:'active',cancel_requested_at:past,access_until:until},NOW),'解約予約（期限まで利用可）');
 assert.equal(proStatus({state:'suspended',card_notice:'retrying'},NOW),'停止中（カード再決済待ち）');
 assert.equal(proStatus({state:'cancelled',access_until:past},NOW),'解約済み');
 assert.equal(proStatus({state:'expired'},NOW),'期限切れ');
 assert.equal(proStatus({state:'active',held:true},NOW),'返金・異議あり（要確認）');
});

test('PRO billing service: /admin/buyers needs the service token and GET; the web side takes only a complete list',async()=>{
 const token='t'.repeat(43),env={TECH_PHASE_BILLING_RUNTIME:'railway-live',TECH_PHASE_BILLING_LIVE_BRANCH:'b',RAILWAY_GIT_BRANCH:'b',
  TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN:token,TECH_PHASE_BILLING_LIVE_ORIGIN:'https://techphase.app'};
 let calls=0;
 const backend=liveBackend({env,services:async()=>({buyers:async()=>{calls++;return {version:1,complete:true,total:0,rows:[]};}})});
 assert.equal((await backend(new Request('http://billing.internal/admin/buyers'))).status,401);
 assert.equal((await backend(new Request('http://billing.internal/admin/buyers',{headers:{Authorization:'Bearer '+'x'.repeat(43)}}))).status,401);
 assert.equal((await backend(new Request('http://billing.internal/admin/buyers',{method:'POST',headers:{Authorization:'Bearer '+token}}))).status,405);
 assert.equal((await backend(new Request('http://billing.internal/admin/buyers?all=1',{headers:{Authorization:'Bearer '+token}}))).status,404);
 assert.equal(calls,0);
 const ok=await backend(new Request('http://billing.internal/admin/buyers',{headers:{Authorization:'Bearer '+token}}));
 assert.equal(ok.status,200);assert.equal(calls,1);assert.equal(ok.headers.get('cache-control'),'private, no-store');

 const webEnv={TECH_PHASE_BILLING_LIVE_SERVICE_URL:'https://billing.up.railway.app',TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN:token,TECH_PHASE_BILLING_LIVE_ORIGIN:'https://techphase.app'};
 let seen;
 const answer=body=>async(url,init)=>{seen={url:String(url),init};return Response.json(body);};
 const list=await fetchProBuyerList(webEnv,answer({version:1,complete:true,total:1,rows:[{memberId:'user_a'}]}));
 assert.equal(seen.url,'https://billing.up.railway.app/admin/buyers');assert.equal(seen.init.headers.Authorization,'Bearer '+token);assert.equal(seen.init.redirect,'error');
 assert.equal(list.total,1);
 await assert.rejects(fetchProBuyerList(webEnv,answer({version:1,complete:true,total:2,rows:[{}]})));
 await assert.rejects(fetchProBuyerList(webEnv,answer({version:1,complete:false,total:0,rows:[]})));
 await assert.rejects(fetchProBuyerList(webEnv,async()=>new Response('no',{status:503})));
});

const TOKEN='r'.repeat(48);
const resoluteRows=[
 {order_id:'11111111-1111-4111-8111-111111111111',member_id:'user_m',bought_as_guest:false,kind:'initial',price_class:'launch',currency:'JPY',minor:7980,provider:'robotpayment',
  order_state:'paid',created_at:'2026-12-01T00:00:00Z',paid_at:'2026-12-01T00:05:00Z',access_until:'2027-12-01T00:05:00Z',grant_state:'active',bank_state:null,pay_by:null,
  deposited:null,overpaid:null,late:false,guest_email:null,renewal_state:'active'},
 {order_id:'22222222-2222-4222-8222-222222222222',member_id:null,bought_as_guest:true,kind:'initial',price_class:'launch',currency:'JPY',minor:7980,provider:'robotpayment',
  order_state:'paid',created_at:'2026-12-02T00:00:00Z',paid_at:'2026-12-02T00:05:00Z',access_until:null,grant_state:null,bank_state:null,pay_by:null,
  deposited:null,overpaid:null,late:false,guest_email:'guest@example.com',renewal_state:null},
 {order_id:'33333333-3333-4333-8333-333333333333',member_id:OWNER_ACCOUNT_ID,bought_as_guest:false,kind:'initial',price_class:'launch',currency:'JPY',minor:7980,provider:'robotpayment-bank',
  order_state:'created',created_at:'2026-12-09T00:00:00Z',paid_at:null,access_until:null,grant_state:null,bank_state:'pending',pay_by:'2026-12-16',
  deposited:null,overpaid:null,late:false,guest_email:null,renewal_state:null},
];

test('RESOLUTE endpoint: off without its own token, never the service token, read-only view only',async()=>{
 const {pool,queries,released}=fakePool(resoluteRows);
 assert.equal(createBuyerList({},{pool:()=>pool}),undefined);
 assert.equal(createBuyerList({RESOLUTE_BUYER_LIST_TOKEN:'short'},{pool:()=>pool}),undefined);
 assert.throws(()=>createBuyerList({RESOLUTE_BUYER_LIST_TOKEN:TOKEN,RESOLUTE_API_SERVICE_TOKEN:TOKEN},{pool:()=>pool}));
 const handler=createBuyerList({RESOLUTE_BUYER_LIST_TOKEN:TOKEN,RESOLUTE_API_SERVICE_TOKEN:'s'.repeat(64)},{pool:()=>pool,clock:()=>NOW});
 assert.equal(await handler(new Request('http://service.invalid/internal/v1/entitlements')),undefined,'other paths fall through');
 assert.equal((await handler(new Request('http://service.invalid/internal/v1/buyers'))).status,401);
 assert.equal((await handler(new Request('http://service.invalid/internal/v1/buyers',{headers:{Authorization:'Bearer '+'s'.repeat(64)}}))).status,401);
 assert.equal((await handler(new Request('http://service.invalid/internal/v1/buyers',{method:'POST',headers:{Authorization:'Bearer '+TOKEN}}))).status,405);
 assert.equal(queries.length,0);
 const response=await handler(new Request('http://service.invalid/internal/v1/buyers',{headers:{Authorization:'Bearer '+TOKEN}}));
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.match(queries[0],/READ ONLY/);
 assert.match(queries[1],/FROM resolute_payments_live\.buyer_list /);
 for(const sql of queries)assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|orders|grants|bank_orders|guest_card_buyers)\b/i);
 assert.equal(released(),false);
 const body=await response.json();
 assert.deepEqual({version:body.version,complete:body.complete,total:body.total},{version:1,complete:true,total:3});
 assert.deepEqual(body.rows[0],{orderId:resoluteRows[0].order_id,memberId:'user_m',guest:false,boughtAsGuest:false,email:null,purchasedAt:'2026-12-01T00:05:00.000Z',
  plan:'RESOLUTE 初回（発売記念価格） ¥7,980',method:'カード',status:'有効',accessUntil:'2027-12-01T00:05:00.000Z',autoRenewal:'自動更新オン'});
 assert.equal(body.rows[1].email,'guest@example.com');assert.equal(body.rows[1].guest,true);assert.equal(body.rows[1].status,'入金済み（アカウント未連携）');
 assert.equal(body.rows[2].method,'銀行振込');assert.equal(body.rows[2].status,'入金待ち（期限 2026-12-16）');
 assert.deepEqual(keysOf(body).filter(k=>FORBIDDEN.test(k)),[]);
});

test('RESOLUTE status words (bank transfer included)',()=>{
 assert.equal(resoluteStatus({bank_state:'pending',order_state:'created',pay_by:'2026-12-01'},NOW),'振込：期限切れ（入金なし）');
 assert.equal(resoluteStatus({bank_state:'opened',order_state:'created',pay_by:'2026-12-20'},NOW),'振込：受付前（振込先の発行待ち）');
 assert.equal(resoluteStatus({bank_state:'underpaid',order_state:'created'},NOW),'入金不足（要確認）');
 assert.equal(resoluteStatus({bank_state:'cancelled',order_state:'created'},NOW),'振込：取消（別の方法で購入済み）');
 assert.equal(resoluteStatus({bank_state:'refused',order_state:'created'},NOW),'振込：受付失敗');
 assert.equal(resoluteStatus({bank_state:'paid',order_state:'paid',member_id:'user_a',access_until:'2027-12-01T00:00:00Z',grant_state:'active',overpaid:500},NOW),'有効（過入金あり（要確認））');
 assert.equal(resoluteStatus({order_state:'paid',member_id:'user_a',access_until:'2026-01-01T00:00:00Z',grant_state:'active'},NOW),'期限切れ');
 assert.equal(resoluteStatus({order_state:'paid',grant_state:'revoked',access_until:'2027-01-01T00:00:00Z'},NOW),'取消・返金');
 assert.equal(resoluteStatus({order_state:'declined'},NOW),'決済失敗');
 assert.equal(resoluteStatus({order_state:'held'},NOW),'保留（要確認）');
});

test('RESOLUTE migration 039: one view, SELECT for the existing reader only, no card data or provider ids',()=>{
 const sql=readFileSync(new URL('../db/resolute/039_buyer_list_reader.sql',import.meta.url),'utf8');
 const code=sql.split('\n').filter(line=>!line.trim().startsWith('--')).join('\n');
 assert.match(code,/^BEGIN;/m);assert.match(code,/^COMMIT;/m);
 assert.match(code,/GRANT SELECT ON resolute_payments_live\.buyer_list TO resolute_api_reader;/);
 assert.equal((code.match(/\bGRANT\b/g)??[]).length,1);
 assert.doesNotMatch(code,/writer|CREATE ROLE|PASSWORD|LOGIN/i);
 const select=code.slice(code.indexOf('AS\n SELECT'),code.indexOf('FROM resolute_payments_live.orders o'));
 // guest_id only as a yes/no (bought as a guest), never its value.
 assert.match(select,/\(o\.guest_id IS NOT NULL\) AS bought_as_guest/);
 assert.doesNotMatch(select.replace('(o.guest_id IS NOT NULL)',''),/paypal_id|capture_id|\bgid\b|bank_code|bank_name|branch|account_|guest_id|email_key|hash|quote\b(?!->>)/);
 assert.match(select,/gc\.email AS guest_email/);
});

test('Web side: owner accounts are 運営, members get Clerk e-mail and name, guests have no name',async()=>{
 const service=[{orderId:'11111111-1111-4111-8111-111111111111',memberId:'user_m',plan:'RESOLUTE 初回 ¥7,980',method:'カード',status:'有効',purchasedAt:'2026-12-01T00:05:00Z',
   rp_code:'Pxxx',cardNumber:'4111111111111111'},
  {orderId:'22222222-2222-4222-8222-222222222222',memberId:null,email:'guest@example.com',method:'カード',status:'入金済み（アカウント未連携）'},
  {memberId:OWNER_ACCOUNT_ID,plan:'PRO 月額 ¥2,980',method:'カード',status:'有効'},
  {memberId:PRODUCTION_OWNER_ACCOUNT_ID,plan:'PRO 年額 ¥29,800',method:'PayPal',status:'有効'},
  {memberId:'user_gone',plan:'PRO 月額 ¥2,980',method:'PayPal',status:'解約済み'}];
 assert.deepEqual(memberIds(service),['user_m',OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID,'user_gone']);
 const calls=[];
 const users={getUserList:async params=>{calls.push(params);return {data:[
  {id:'user_m',firstName:'太郎',lastName:'山田',primaryEmailAddressId:'e1',emailAddresses:[{id:'e0',emailAddress:'old@example.com'},{id:'e1',emailAddress:'taro@example.com'}]},
  {id:OWNER_ACCOUNT_ID,firstName:null,lastName:null,primaryEmailAddressId:'o1',emailAddresses:[{id:'o1',emailAddress:'owner@example.com'}]},
  {id:PRODUCTION_OWNER_ACCOUNT_ID,firstName:'Owner',lastName:null,primaryEmailAddressId:'o2',emailAddresses:[{id:'o2',emailAddress:'owner2@example.com'}]}]};}};
 const directory=await memberDirectory(users,memberIds(service));
 assert.deepEqual(calls,[{userId:['user_m',OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID,'user_gone'],limit:100}]);
 const rows=buyerRows(service,directory,'resolute');
 assert.deepEqual(rows.map(r=>r.kind),['会員','ゲスト','運営','運営','会員（退会済み）']);
 assert.deepEqual(rows[0],{id:'resolute:11111111-1111-4111-8111-111111111111',purchasedAt:'2026-12-01T00:05:00.000Z',plan:'RESOLUTE 初回 ¥7,980',method:'カード',
  email:'taro@example.com',name:'太郎 山田',status:'有効',kind:'会員',memberId:'user_m',accessUntil:null,autoRenewal:''});
 assert.equal(rows[1].email,'guest@example.com');assert.equal(rows[1].name,'');assert.equal(rows[1].memberId,'');
 assert.equal(rows[3].name,'Owner');
 assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
 const list=buyerList(rows,NOW);
 assert.deepEqual(keysOf(list).filter(k=>FORBIDDEN.test(k)),[]);
 assert.doesNotMatch(JSON.stringify(list),/4111111111111111|Pxxx/);
 // A guest cannot borrow a member's address: e-mail for member rows comes only from Clerk.
 assert.equal(buyerRows([{memberId:'user_m',email:'spoof@example.com'}],new Map(),'pro')[0].email,'');
 assert.throws(()=>completeList({version:1,complete:true,total:2,rows:[{}]}));
 assert.throws(()=>completeList({version:1,complete:false,total:0,rows:[]}));
});

test('Web side: RESOLUTE list uses its own token over HTTPS only',async()=>{
 await assert.rejects(fetchResoluteBuyerList({RESOLUTE_API_URL:'https://api.example.test'}));
 await assert.rejects(fetchResoluteBuyerList({RESOLUTE_API_URL:'http://api.example.test',RESOLUTE_BUYER_LIST_TOKEN:TOKEN},async()=>assert.fail()));
 let seen;
 const rows=await fetchResoluteBuyerList({RESOLUTE_API_URL:'https://api.example.test',RESOLUTE_BUYER_LIST_TOKEN:TOKEN,RESOLUTE_API_SERVICE_TOKEN:'s'.repeat(64)},
  async(url,init)=>{seen={url:String(url),init};return Response.json({version:1,complete:true,total:0,rows:[]});});
 assert.deepEqual(rows,[]);
 assert.equal(seen.url,'https://api.example.test/internal/v1/buyers');assert.equal(seen.init.headers.Authorization,'Bearer '+TOKEN);
});

test('Routes: both buyer lists sit behind MEMBER_SHEET_SYNC_TOKEN and answer 503 on any incomplete list',()=>{
 const shared=readFileSync(new URL('../lib/membership/buyer-list-route.ts',import.meta.url),'utf8');
 assert.match(shared,/validSyncToken\(request\.headers\.get\("authorization"\), process\.env\.MEMBER_SHEET_SYNC_TOKEN\)/);
 assert.match(shared,/status: 503/);
 for(const list of ['pro','resolute']){
  const route=readFileSync(new URL(`../app/api/research/member/buyers/${list}/route.ts`,import.meta.url),'utf8');
  assert.match(route,new RegExp(`buyerListResponse\\(request, "${list}"\\)`));
  assert.match(route,/validSyncToken\(request\.headers\.get\("authorization"\), process\.env\.MEMBER_SHEET_SYNC_TOKEN\)/);
 }
 const api=readFileSync(new URL('../services/resolute-api/index.mjs',import.meta.url),'utf8');
 assert.match(api,/username!=='resolute_api_reader'\)throw/);
 assert.match(api,/new Pool\(\{\.\.\.db,max:1,application_name:'resolute-buyer-list'\}\)/,'the buyer list uses the reader connection, never a writer');
});

test('Sheet script: production techphase.app only, two buyer tabs plus the member tab',()=>{
 const gs=readFileSync(new URL('../scripts/membership/google-sheets.gs',import.meta.url),'utf8');
 assert.match(gs,/var TECH_PHASE_ORIGIN = 'https:\/\/techphase\.app';/);
 assert.doesNotMatch(gs,/vercel\.app|git-codex|x-vercel-protection-bypass/);
 for(const path of ['/api/research/member/sync','/api/research/member/buyers/'])assert.ok(gs.includes(path));
 assert.ok(gs.includes("'Tech Phase PRO 購入者','pro'"));assert.ok(gs.includes("'RESOLUTE 購入者','resolute'"));
 for(const column of ['購入日時（JST）','プラン','支払い方法','メールアドレス','氏名','状態'])assert.ok(gs.includes(`'${column}'`));
 assert.match(gs,/everyMinutes\(15\)/);
 assert.match(gs,/data\.rows\.length!==data\.total/);
});

// Owner, Dec 11 (scripts/membership/google-sheets.gs): cancelled orders and test/operator purchases move to a 取消・テスト tab,
// プラン and 金額 split, empty 自動更新/金額 columns dropped, status colours, grey IDs. Fake data and a fake spreadsheet only.
import vm from 'node:vm';
function fakeSheets(){
 const sheets={};
 function makeSheet(name){
  const cells={},fmt={},widths={},heights={};let maxRows=10,maxCols=12,frozen=0,hidden=false;
  const key=(r,c)=>r+','+c;
  const range=(r,c,nr=1,nc=1)=>{
   const each=f=>{for(let i=0;i<nr;i++)for(let j=0;j<nc;j++)f(r+i,c+j,i,j);};
   const set=(prop,v)=>{each((R,C)=>{(fmt[key(R,C)]??={})[prop]=v;});return api;};
   const setEach=(prop,grid)=>{each((R,C,i,j)=>{(fmt[key(R,C)]??={})[prop]=grid[i][j];});return api;};
   const api={
    setValues:v=>{assert.equal(v.length,nr);each((R,C,i,j)=>{assert.equal(v[i].length,nc);cells[key(R,C)]=v[i][j];});return api;},
    setValue:v=>{cells[key(r,c)]=v;return api;},
    clear:()=>{each((R,C)=>{delete cells[key(R,C)];delete fmt[key(R,C)];});return api;},
    setBackground:v=>set('bg',v),setFontColor:v=>set('font',v),setFontWeight:v=>set('weight',v),setNumberFormat:v=>set('number',v),
    setWrapStrategy:v=>set('wrap',v),setFontSize:v=>set('size',v),setVerticalAlignment:v=>set('valign',v),setHorizontalAlignment:v=>set('halign',v),setBorder:(...a)=>set('border',a.join('|')),setBackgrounds:g=>setEach('bg',g),setFontColors:g=>setEach('font',g),
   };
   return api;
  };
  const cell=a1=>{const m=a1.match(/^([A-Z])(\d+)(?::([A-Z])(\d+))?$/);const c=m[1].charCodeAt(0)-64,r=+m[2];
   return m[3]?range(r,c,+m[4]-r+1,m[3].charCodeAt(0)-64-c+1):range(r,c);};
  return {name,cells,fmt,widths,heights,hidden:()=>hidden,frozen:()=>frozen,
   getRange:(a,...rest)=>typeof a==='string'?cell(a):range(a,...rest),
   getMaxRows:()=>maxRows,getMaxColumns:()=>maxCols,getLastRow:()=>Math.max(0,...Object.keys(cells).map(k=>+k.split(',')[0])),
   insertRowsAfter:(_,n)=>{maxRows+=n;},insertColumnsAfter:(_,n)=>{maxCols+=n;},
   setFrozenRows:n=>{frozen=n;},setHiddenGridlines:v=>{hidden=v;},setRowHeight:(r,h)=>{heights[r]=h;},setRowHeights:(r,n,h)=>{for(let i=0;i<n;i++)heights[r+i]=h;},setColumnWidth:(c,w)=>{widths[c]=w;},setColumnWidths:(c,n,w)=>{for(let i=0;i<n;i++)widths[c+i]=w;},
   row(r){const out=[];for(let c=1;c<=maxCols;c++)out.push(cells[key(r,c)]);while(out.length&&out[out.length-1]===undefined)out.pop();return out;},
   at:(r,c)=>({value:cells[key(r,c)],...fmt[key(r,c)]}),
  };
 }
 return {sheets,ss:{getSheetByName:n=>sheets[n]??null,insertSheet:n=>(sheets[n]=makeSheet(n))}};
}
function loadScript(body,{failTab}={}){
 const gs=readFileSync(new URL('../scripts/membership/google-sheets.gs',import.meta.url),'utf8');
 const {sheets,ss}=fakeSheets();
 const sandbox={SpreadsheetApp:{WrapStrategy:{CLIP:'CLIP',WRAP:'WRAP'},BorderStyle:{SOLID:'SOLID'}},
  UrlFetchApp:{fetch:()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(body)})},
  Utilities:{formatDate:()=>'2026/12/11 16:00'}};
 vm.createContext(sandbox);vm.runInContext(gs,sandbox);
 if(failTab){const insert=ss.insertSheet;ss.insertSheet=n=>{if(n===failTab)throw Error('boom');return insert(n);};}
 return {sync:list=>sandbox.syncBuyers_(ss,'t',list==='pro'?'Tech Phase PRO 購入者':'RESOLUTE 購入者',list),sheets,ss,sandbox};
}
const sheetRow=(o)=>({id:'resolute:'+o.n,purchasedAt:`2027-01-${String(o.n).padStart(2,'0')}T00:00:00.000Z`,plan:'RESOLUTE 初回（発売記念価格） ¥7,980',method:'カード',
 email:'m'+o.n+'@example.com',name:'会員'+o.n,status:'有効',kind:'会員',memberId:'user_'+o.n,accessUntil:null,autoRenewal:'',...o});
const listOf=rows=>({version:1,complete:true,total:rows.length,generatedAt:'2026-12-11T00:00:00Z',rows});
const RESOLUTE_ROWS=[
 sheetRow({n:1,status:'振込：取消（別の方法で購入済み）',method:'銀行振込'}),
 sheetRow({n:2,email:'hq-member-02@techphase.app',name:'',kind:'会員'}),
 sheetRow({n:3,name:'HQ Test Member 02',kind:'会員'}),
 sheetRow({n:4,kind:'運営'}),
 sheetRow({n:5,status:'停止中（要確認）'}),
 sheetRow({n:6,status:'入金待ち（期限 2026-12-16）',method:'銀行振込'}),
 sheetRow({n:7,status:'有効'}),
 sheetRow({n:8,status:'解約済み',kind:'会員（退会済み）'}),
 sheetRow({n:9,status:'決済失敗'}),
];
const header=sh=>sh.row(5);
const colOf=(sh,name)=>header(sh).indexOf(name)+1;
const ids=sh=>{const c=colOf(sh,'管理ID'),out=[];for(let r=6;sh.at(r,c).value!==undefined;r++)out.push(sh.at(r,c).value);return out;};

test('Sheet: 取消 and test/operator rows go to the 取消・テスト tab only; everything else stays, newest first',()=>{
 const {sync,sheets}=loadScript(listOf(RESOLUTE_ROWS));
 sync('resolute');
 const main=sheets['RESOLUTE 購入者'],aside=sheets['RESOLUTE 取消・テスト'];
 assert.deepEqual(ids(aside),['resolute:4','resolute:3','resolute:2','resolute:1']);
 assert.deepEqual(ids(main),['resolute:9','resolute:8','resolute:7','resolute:6','resolute:5']);
 assert.equal(main.frozen(),5);assert.equal(aside.frozen(),5);
 assert.deepEqual(header(main),header(aside),'same columns in both tabs');
});

test('Sheet: プラン/金額 split; empty 自動更新 and 金額 columns are left out; widths, colours and formats follow the header',()=>{
 const {sync,sheets}=loadScript(listOf(RESOLUTE_ROWS));
 sync('resolute');
 const main=sheets['RESOLUTE 購入者'];
 assert.deepEqual(header(main),['購入日時（JST）','プラン','金額','支払い方法','氏名','メールアドレス','状態','有効期限（JST）','区分','会員ID','管理ID']);
 assert.equal(main.at(6,2).value,'RESOLUTE 初回（発売記念価格）');assert.equal(main.at(6,3).value,'¥7,980');
 const widths={'購入日時（JST）':125,'プラン':140,'金額':75,'支払い方法':90,'氏名':150,'メールアドレス':260,'状態':300,'有効期限（JST）':125,'区分':125,'会員ID':100,'管理ID':100};
 header(main).forEach((h,i)=>assert.equal(main.widths[i+1],widths[h],h));
 for(let c=1;c<=11;c++)assert.equal(main.at(5,c).bg,'#183C34');
 for(const h of ['会員ID','管理ID'])for(const r of [6,10]){assert.equal(main.at(r,colOf(main,h)).font,'#777777');assert.equal(main.at(r,colOf(main,h)).wrap,'CLIP');}
 assert.equal(main.at(5,1).font,'#ffffff');for(const h of ['会員ID','管理ID'])assert.equal(main.at(5,colOf(main,h)).font,'#ffffff','the ID headers stay white on the green');
 const st=colOf(main,'状態');assert.equal(st,7);
 // Rows newest first: 9 決済失敗, 8 解約済み, 7 有効, 6 入金待ち, 5 停止中（要確認）
 assert.deepEqual([6,7,8,9,10].map(r=>main.at(r,st).bg),['#FFF2CC','#FCE5CD','#D9EAD3','#FFF2CC','#FFF2CC'],'解約済み is light orange');
 assert.equal(sheets['RESOLUTE 取消・テスト'].at(9,st).bg,'#EEEEEE');assert.equal(sheets['RESOLUTE 取消・テスト'].at(9,st).font,'#666666');
 for(const c of [1,2,4,6,8,9])assert.equal(main.at(6,c).bg,undefined,'only the status cell is coloured');
 assert.equal(main.at(6,colOf(main,'購入日時（JST）')).number,'yyyy/mm/dd hh:mm');assert.equal(main.at(6,colOf(main,'有効期限（JST）')).number,'yyyy/mm/dd hh:mm');
 assert.equal(sheets['RESOLUTE 取消・テスト'].at(6,7).bg,'#D9EAD3');
 // 自動更新 is kept when any row has one; no price anywhere -> no 金額 column, the whole text is プラン.
 const pro=[sheetRow({n:1,id:'pro:1',plan:'PRO 月額',autoRenewal:''}),sheetRow({n:2,id:'pro:2',plan:'PRO 年額',autoRenewal:'自動更新オン'})];
 const p=loadScript(listOf(pro));p.sync('pro');
 const ph=header(p.sheets['Tech Phase PRO 購入者']);
 assert.deepEqual(ph,['購入日時（JST）','プラン','支払い方法','氏名','メールアドレス','状態','有効期限（JST）','自動更新','区分','会員ID','管理ID']);
 assert.equal(p.sheets['Tech Phase PRO 購入者'].at(6,2).value,'PRO 年額');
 assert.equal(p.sheets['Tech Phase PRO 購入者'].widths[8],90);assert.equal(p.sheets['Tech Phase PRO 購入者'].widths[10],100);
 assert.equal(p.sheets['Tech Phase PRO 購入者'].at(6,6).bg,'#D9EAD3','status colour follows the moved 状態 column');
 assert.deepEqual(header(p.sheets['Tech Phase PRO 取消・テスト']),ph,'an empty 取消・テスト tab still gets its header');
 assert.deepEqual(ids(p.sheets['Tech Phase PRO 取消・テスト']),[]);
 assert.deepEqual([...p.sandbox.planParts_('RESOLUTE 初回（発売記念価格） ¥7,980')],['RESOLUTE 初回（発売記念価格）','¥7,980']);
 assert.deepEqual([...p.sandbox.planParts_('RESOLUTE 更新')],['RESOLUTE 更新','']);
});

test('Sheet: row 2 counts; a narrower list clears old columns and formats from row 5',()=>{
 const {sync,sheets,sandbox}=loadScript(listOf(RESOLUTE_ROWS));
 sync('resolute');
 const main=sheets['RESOLUTE 購入者'];
 // Owner, Dec 14: the counts are one line in A2 (nothing cut off in narrow columns).
 assert.equal(main.at(2,1).value,'有効 1　　解約済み（期限まで利用可） 1　　要確認・入金待ち 3　　取消・テスト（別タブ） 4　　最終更新 2026/12/11 16:00');
 assert.deepEqual(main.row(2),[main.at(2,1).value]);
 assert.deepEqual(sheets['RESOLUTE 取消・テスト'].row(2),main.row(2));
 assert.equal(main.at(1,1).value,'RESOLUTE 購入者（本番 techphase.app）');
 assert.equal(main.at(3,1).value,'約15分ごとに更新。このシートへの手入力は次回更新で置き換わります。メモは別のシートに書いてください。');
 // Next run: one row, no price -> one column fewer; nothing of the old table remains.
 const ss=Object.assign({},{getSheetByName:n=>sheets[n]??null,insertSheet:()=>assert.fail()});
 sandbox.UrlFetchApp.fetch=()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(listOf([sheetRow({n:7,plan:'RESOLUTE 更新'})]))});
 sandbox.syncBuyers_(ss,'t','RESOLUTE 購入者','resolute');
 assert.equal(header(main).length,10);assert.equal(main.at(5,11).value,undefined);assert.equal(main.at(5,11).bg,undefined);
 assert.equal(main.at(7,1).value,undefined);assert.equal(main.at(10,7).bg,undefined,'old status colours are cleared');
 assert.equal(main.at(6,colOf(main,'状態')).bg,'#D9EAD3');
});

test('Sheet: an incomplete list or a duplicate id changes nothing; a 取消・テスト tab failure leaves the main tab updated',()=>{
 const {sync,sheets,sandbox}=loadScript({...listOf(RESOLUTE_ROWS),total:99});
 assert.throws(()=>sync('resolute'),/不完全な取得結果/);
 assert.equal(sheets['RESOLUTE 購入者'],undefined);assert.equal(sheets['RESOLUTE 取消・テスト'],undefined);
 sandbox.UrlFetchApp.fetch=()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(listOf([RESOLUTE_ROWS[6],RESOLUTE_ROWS[6]]))});
 assert.throws(()=>sync('resolute'),/管理IDが重複/);
 assert.equal(sheets['RESOLUTE 購入者'],undefined);
 const f=loadScript(listOf(RESOLUTE_ROWS),{failTab:'RESOLUTE 取消・テスト'});
 f.sync('resolute');
 assert.deepEqual(ids(f.sheets['RESOLUTE 購入者']).length,5);
 // Leading = + @ - stay text.
 const t=loadScript(listOf([sheetRow({n:7,name:'=HYPERLINK("x")'})]));t.sync('resolute');
 assert.equal(t.sheets['RESOLUTE 購入者'].at(6,colOf(t.sheets['RESOLUTE 購入者'],'氏名')).value,`'=HYPERLINK("x")`);
});

test('Sheet (owner, Dec 11): any @techphase.app address and every purchase before the Dec 13 launch go to the 取消・テスト tab',()=>{
 const rows=[sheetRow({n:1,email:'hq-audit@techphase.app',name:'HQ Audit'}),
  sheetRow({n:2,purchasedAt:'2026-12-06T03:08:00.000Z',email:'',name:'',kind:'会員（退会済み）',status:'解約済み（期限まで利用可）'}),
  sheetRow({n:3,purchasedAt:'2026-12-13T03:00:00.000Z'}),
  sheetRow({n:4})];
 const {sync,sheets}=loadScript(listOf(rows));
 sync('pro');
 assert.deepEqual(ids(sheets['Tech Phase PRO 取消・テスト']).sort(),['resolute:1','resolute:2']);
 assert.deepEqual(ids(sheets['Tech Phase PRO 購入者']).sort(),['resolute:3','resolute:4'],'from the launch minute on, a buyer stays');
});

// Owner, Dec 14: easier to read. One height for every row, text centred vertically, a line under each row, no grid, 金額 on the right.
test('Sheet (owner, Dec 14): one row height, centred text, thin lines, no grid, wrapped プラン and 状態',()=>{
 const {sync,sheets}=loadScript(listOf(RESOLUTE_ROWS));
 sync('resolute');
 const main=sheets['RESOLUTE 購入者'];
 assert.equal(main.hidden(),true);
 for(const r of [6,7,8,9,10])assert.equal(main.heights[r],36);
 assert.equal(main.at(6,1).valign,'middle');assert.equal(main.at(6,1).halign,'left');assert.equal(main.at(6,colOf(main,'金額')).halign,'right');assert.equal(main.at(6,colOf(main,'支払い方法')).halign,'center');
 assert.equal(main.at(6,1).border,'||true||true|true|#E3E3E3|SOLID');
 assert.equal(main.at(6,colOf(main,'状態')).wrap,'WRAP');assert.equal(main.at(6,colOf(main,'プラン')).wrap,'WRAP');assert.equal(main.at(6,colOf(main,'氏名')).wrap,undefined);
 assert.equal(main.at(3,1).font,'#777777');
 // A failure while styling never stops the data.
 const g=loadScript(listOf(RESOLUTE_ROWS));g.sandbox.SpreadsheetApp.BorderStyle=undefined;g.sync('resolute');
 assert.deepEqual(ids(g.sheets['RESOLUTE 購入者']).length,5);
});
