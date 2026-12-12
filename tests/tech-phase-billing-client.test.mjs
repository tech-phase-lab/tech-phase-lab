import { legalModule } from "./support-legal-modules.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {liveEnabled} from '../services/tech-phase-billing/live-http.mjs';
import {sandboxMemberAllowed} from '../services/tech-phase-billing/access.mjs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {billingReturn,billingSummary,sandboxApproval,billingRequest,verifyBillingReturn} from '../lib/membership/billing-client.ts';
const id='00000000-0000-4000-8000-000000000001';
// The billing page (見本1-2, owner pack Dec 2; the Nov 29 PRO plan page) reads only: the contract and the checkout state. It never creates,
// reconciles without a PayPal return, or cancels, and a failed status read leaves the contract view as it is.
function plansScreen({returned = {id: null, cancelled: false}, statusFails = false, mode = 'sandbox'} = {}) {
 const require = createRequire(import.meta.url);
 const source = readFileSync(new URL('../app/research/account/billing/screen.tsx', import.meta.url), 'utf8');
 const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText;
 const m = {exports: {}}, state = [], calls = [], verified = [], refs = [];
 let stateIndex = 0, refIndex = 0, effect;
 const contract = {accessPlan: 'free', verification: 'verified', status: 'none', payments: []};
 new Function('require', 'module', 'exports', compiled)(name => {
  if (name === 'react') return {...require(name), useCallback: fn => fn, useRef: initial => refs[refIndex++] ?? (refs[refIndex - 1] = {current: initial}), useEffect: callback => { effect = callback; }, useSyncExternalStore: (_subscribe, _get, server) => server(),
   useState: initial => { const index = stateIndex++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial; return [state[index], value => { state[index] = value; }]; }};
  if (name === '../../identity-provider') return {useIdentityRefresh: () => async () => {}};
  if (name === '../../use-research-language') return {useResearchLanguage: () => ['ja', () => {}]};
  if (name === '../../pro-offer-card') return {rememberOffer: () => {}};
  if (name === '../account-sheets') return {UpgradeSheet: () => null};
  if (name === '../cancel/card-stop') return {default: () => null};
  if (name === './card-change-sheet') return {default: () => null};
  if (name === '../account-data') return {readContract: v => v, getJson: async url => { calls.push(url); return contract; }};
  if (name === './billing-data') return {billingState: () => ({kind: 'none', currency: null}), sampleContract: () => contract, money: String, LIST_PRICE: {JPY: {month: 2980, year: 29800}, USD: {month: 20, year: 200}}};
  if (name === '@/lib/membership/billing-client') return {billingReturn: () => returned, billingSummary,
   verifyBillingReturn: async (r, current) => { verified.push(r.id); return {summary: current, notice: 'pending'}; },
   billingRequest: async action => {
    calls.push(action);
    if (action === 'readiness') return {environment: mode, enabled: true, configurationReady: true, salesEnabled: true};
    if (action === 'account') return contract;
    if (action === 'status') { if (statusFails) throw Error('billing-unavailable'); return {environment: mode, plan: 'free', proExpiresAt: null, subscription: {id, currency: 'USD', period: 'year', state: 'approval_pending'}}; }
    assert.fail('unexpected ' + action);
   }};
  if (name === 'next/link' || name === '../../research-tool-shell' || name.endsWith('.module.css')) return {default: () => null};
  return legalModule(name) ?? require(name);
 }, m, m.exports);
 const previousWindow = globalThis.window;
 return {state, calls, verified, async run() {
  globalThis.window = {location: {search: ''}};
  try { stateIndex = 0; refIndex = 0; m.exports.default({mode}); const cleanup = effect(); for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); cleanup(); }
  finally { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; }
 }};
}
test('plan page: reads the contract and the checkout state, remembers an interrupted checkout, never buys or cancels', async () => {
 const sandbox = plansScreen();
 await sandbox.run();
 assert.deepEqual([...sandbox.calls].sort(), ['account', 'status']);
 assert.deepEqual(sandbox.state[0], {state: 'ok', contract: {accessPlan: 'free', verification: 'verified', status: 'none', payments: []}});
 assert.deepEqual(sandbox.state[2], {currency: 'USD', period: 'year'}, 'the interrupted checkout is resumed with its own currency and period');
 const live = plansScreen({mode: 'live'});
 await live.run();
 assert.ok(live.calls.includes('/api/research/account/contract')); assert.ok(!live.calls.includes('account'));
 const failing = plansScreen({statusFails: true});
 await failing.run();
 assert.equal(failing.state[0].state, 'ok', 'a failed status read leaves the contract view'); assert.equal(failing.state[2], null);
});
test('plan page: a return from PayPal is reconciled once for the saved checkout only; an abandoned return just says so', async () => {
 const back = plansScreen({returned: {id, cancelled: false}});
 await back.run();
 assert.deepEqual(back.verified, [id]); assert.equal(back.state[1], 'pending');
 await back.run(); assert.deepEqual(back.verified, [id], 'an effect rerun does not reconcile again');
 const other = plansScreen({returned: {id: '00000000-0000-4000-8000-000000000002', cancelled: false}});
 await other.run();
 assert.deepEqual(other.verified, []);
 const left = plansScreen({returned: {id, cancelled: true}});
 await left.run();
 assert.deepEqual(left.verified, []); assert.equal(left.state[1], 'returned-cancelled');
});
test('PayPal return data never implies payment and approval navigation is Sandbox-only',()=>{
 assert.deepEqual(billingReturn('?billing='+id+'&cancel=1'),{id,cancelled:true});
 assert.equal(billingReturn('?billing='+id+'&billing='+id).id,null);
 assert.equal(billingReturn('?billing=../../other').id,null);
 const good='https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-ABCDEFGHIJKL';
 assert.equal(sandboxApproval(good),good);
 for(const bad of [good.replace('www.sandbox','www'),good+'&redirect=https://evil.test',good+'#x',good.replace('https:','http:'),'javascript:alert(1)',good.replace('www.sandbox','evil@www.sandbox')])assert.throws(()=>sandboxApproval(bad));
});
test('billing status parser rejects malformed access or another environment',()=>{
 const good={environment:'sandbox',plan:'free',proExpiresAt:null,subscription:{id,currency:'JPY',state:'approval_pending'}};
 assert.deepEqual(billingSummary(good),good);
 for(const bad of [{...good,environment:'live'},{...good,plan:'active'},{...good,plan:'pro'},{...good,proExpiresAt:'2026-11-20T00:00:00Z'},{...good,proExpiresAt:'tomorrow'},{...good,subscription:{id:'other',currency:'JPY',state:'active'}}])assert.throws(()=>billingSummary(bad));
 assert.equal(billingSummary({...good,plan:'pro',proExpiresAt:'2026-11-20T00:00:00Z'}).plan,'pro');
 assert.equal(billingSummary({...good,reviewRequired:true}).reviewRequired,true);
 for(const reviewRequired of ['true',1,null,{}])assert.throws(()=>billingSummary({...good,reviewRequired}));
 assert.throws(()=>billingSummary({...good,subscription:null,reviewRequired:true}));
});
test('browser handles paused-site HTML and malformed or oversized JSON without retries',async()=>{
 const original=globalThis.fetch;
 try {
  for(const [type,payload,closed] of [['text/html','private proxy response',false],['application/json','null',true],['application/json','[]',true],['application/json','invalid',true],['application/json','x'.repeat(16385),false]]) {
   let calls=0,cancelled=0;
   const response=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(payload));if(closed)c.close();},cancel(){cancelled++;}}),{status:503,headers:{'content-type':type}});
   globalThis.fetch=async()=>{calls++;return response;};
   await assert.rejects(billingRequest('status'),{message:'billing-unavailable'});
   assert.equal(calls,1);assert.equal(response.body.locked,false);assert.equal(cancelled,closed?0:1);
  }
 } finally {globalThis.fetch=original;}
});
test('browser reads chunked JSON including multibyte content and releases the reader',async()=>{
 const original=globalThis.fetch;
 try {
  const expected={environment:'sandbox',label:'確認済み'};
  const bytes=new TextEncoder().encode(JSON.stringify(expected));
  const response=new Response(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(new Uint8Array([byte]));c.close();}}),{headers:{'content-type':'Application/JSON; charset=utf-8'}});
  globalThis.fetch=async()=>response;
  assert.deepEqual(await billingRequest('status'),expected);assert.equal(response.body.locked,false);
 } finally {globalThis.fetch=original;}
});
test('browser mutations use same-origin POST once and never retry ambiguous provider errors',async()=>{
 const original=globalThis.fetch;let calls=0;
 try {
  globalThis.fetch=async(url,options)=>{
   calls++;assert.equal(url,'/api/research/billing/sandbox/create');assert.equal(options.method,'POST');
   assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');
   assert.deepEqual(JSON.parse(options.body),{currency:'JPY',acceptedTerms:'sandbox-v1'});
   return Response.json({error:'billing-unavailable'},{status:503});
  };
  await assert.rejects(billingRequest('create',{currency:'JPY',acceptedTerms:'sandbox-v1'}),/billing-unavailable/);
  assert.equal(calls,1);
 } finally {globalThis.fetch=original;}
});
test('cancellation requires explicit completion and never retries malformed successful responses',async()=>{
 const original=globalThis.fetch;
 try {
  for(const result of [{},{status:'pending'},{status:'active'},{status:true},{status:'CANCELLED'},{error:'billing-unavailable'}]) {
   let calls=0;
   globalThis.fetch=async(url,options)=>{
    calls++;assert.equal(url,'/api/research/billing/sandbox/cancel');
    assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{id});
    return Response.json(result);
   };
   await assert.rejects(billingRequest('cancel',{id}),/billing-unavailable/);
   assert.equal(calls,1);
  }
  globalThis.fetch=async()=>Response.json({status:'cancelled'});
  assert.deepEqual(await billingRequest('cancel',{id}),{status:'cancelled'});
 } finally {globalThis.fetch=original;}
});
test('checkout and reconciliation require usable protocol evidence before the UI reports progress',async()=>{
 const original=globalThis.fetch;
 const approvalUrl='https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-ABCDEFGHIJKL';
 const access={environment:'sandbox',plan:'pro',proExpiresAt:'2026-11-20T00:00:00Z'};
 try {
  const invalid=[
   ['create',{}],['create',{id}],['create',{id,status:'APPROVAL_PENDING'}],
   ['create',{id,approvalUrl:''}],['create',{id:'other',approvalUrl}],
   ['create',{id,approvalUrl:approvalUrl.replace('www.sandbox','www')}],
   ['reconcile',{}],['reconcile',{status:'verified'}],
   ['reconcile',{...access,status:'unknown'}],['reconcile',{...access,status:'verified',environment:'live'}],
   ['reconcile',{...access,status:'verified',proExpiresAt:null}],
  ];
  for(const [action,result] of invalid) {
   let calls=0;globalThis.fetch=async()=>{calls++;return Response.json(result);};
   await assert.rejects(billingRequest(action,{id}),/billing-unavailable/);assert.equal(calls,1);
  }
  for(const [action,result] of [
   ['create',{id,approvalUrl}],['create',{id,status:'ACTIVE',approvalUrl:null}],
   ['reconcile',{...access,status:'verified'}],
   ['reconcile',{environment:'sandbox',plan:'free',proExpiresAt:null,status:'payment-pending'}],
   ['reconcile',{environment:'sandbox',plan:'free',proExpiresAt:null,status:'review-required'}],
  ]) {
   globalThis.fetch=async()=>Response.json(result);assert.deepEqual(await billingRequest(action,{id}),result);
  }
 } finally {globalThis.fetch=original;}
});
test('billing page gates preview and enrolled Sandbox identity before rendering checkout',async()=>{
 const require=createRequire(import.meta.url);
 const keys=['VERCEL_ENV','TECH_PHASE_PAYPAL_ENV','TECH_PHASE_BILLING_SANDBOX_TEST_USERS'];
 const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 let user=null,authCalls=0;
 const source=readFileSync(new URL('../app/research/account/billing/page.tsx',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const m={exports:{}};
 new Function('require','module','exports',compiled)(name=>{
  if(name==='@clerk/nextjs/server')return {auth:async()=>{authCalls++;return {userId:user};}};
  if(name==='next/navigation')return {notFound:()=>{throw Error('404');},redirect:path=>{throw Error('REDIRECT:'+path);}};
  if(name==='@/lib/site-indexing')return {privatePageRobots:()=>({})};
  if(name==='@/lib/membership/entitlements')return {OWNER_ACCOUNT_ID:'owner',isOwnerAccount:id=>id==='owner'||id==='production-owner'};
  if(name==='@/services/tech-phase-billing/access.mjs')return {sandboxMemberAllowed};
  if(name==='@/services/tech-phase-billing/live-http.mjs')return {liveEnabled};
  if(name==='./screen')return {default:function Screen(){}};
  if(name==='./guest-card-return')return {default:function GuestCardReturn(){}};
  if(name==='next/headers')return {cookies:async()=>({has:()=>false})};
  if(name==='@/lib/membership/pro-guest')return {PRO_GUEST_COOKIE:'__Host-tech-phase-pro-guest'};
  return legalModule(name)??require(name==='@/lib/research/display-time'?'../lib/research/display-time.ts':name);
 },m,m.exports);
 try {
  process.env.VERCEL_ENV='production';await assert.rejects(m.exports.default(),/404/);assert.equal(authCalls,0);
  process.env.VERCEL_ENV='preview';await assert.rejects(m.exports.default(),/REDIRECT:\/research\/account/);
  user='another-admin';await assert.rejects(m.exports.default(),/404/);
  user='owner';assert.ok(await m.exports.default());
  user='user_Member2';await assert.rejects(m.exports.default(),/404/);
  process.env.TECH_PHASE_PAYPAL_ENV='sandbox';
  process.env.TECH_PHASE_BILLING_SANDBOX_TEST_USERS='["user_Member2"]';
  assert.ok(await m.exports.default());
  process.env.TECH_PHASE_PAYPAL_ENV='live';await assert.rejects(m.exports.default(),/404/);
  process.env.VERCEL_ENV='production';await assert.rejects(m.exports.default(),/404/);
 } finally {for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});

const pendingReturnSummary={environment:'sandbox',plan:'free',proExpiresAt:null,subscription:{id,currency:'JPY',state:'approval_pending'}};
test('automatic return verification requires the saved contract and never creates or cancels',async()=>{
 for(const [returned,current] of [
  [{id:null,cancelled:false},pendingReturnSummary],
  [{id,cancelled:true},pendingReturnSummary],
  [{id:'00000000-0000-4000-8000-000000000002',cancelled:false},pendingReturnSummary],
  [{id,cancelled:false},{...pendingReturnSummary,subscription:null}],
  ...['creating','cancelled','expired'].map(state=>[{id,cancelled:false},{...pendingReturnSummary,subscription:{...pendingReturnSummary.subscription,state}}]),
  [{id,cancelled:false},{...pendingReturnSummary,reviewRequired:true}],
  [{id,cancelled:false},{...pendingReturnSummary,plan:'pro',proExpiresAt:'2026-11-21T00:00:00Z'}],
 ]) assert.equal(await verifyBillingReturn(returned,current,new AbortController().signal,()=>assert.fail('must not call')),null);
 const controller=new AbortController();controller.abort();
 assert.equal(await verifyBillingReturn({id,cancelled:false},pendingReturnSummary,controller.signal,()=>assert.fail('must not call')),null);
});
test('automatic verification trusts durable access, not reconcile success alone',async()=>{
 for(const [plan,reviewRequired,notice] of [['pro',false,'verified'],['free',false,'pending'],['free',true,'review']]) {
  const calls=[],summary={...pendingReturnSummary,plan,reviewRequired,proExpiresAt:plan==='pro'?'2026-11-21T00:00:00Z':null};
  const result=await verifyBillingReturn({id,cancelled:false},pendingReturnSummary,new AbortController().signal,async(action,body)=>{
   calls.push(action);if(action==='reconcile'){assert.deepEqual(body,{id});return {status:'verified'};}return summary;
  });
  assert.deepEqual(calls,['reconcile','status']);assert.deepEqual(result,{summary,notice});
 }
});
test('lost reconciliation response recovers paid access with one read and no mutation retry',async()=>{
 const paid={...pendingReturnSummary,plan:'pro',proExpiresAt:'2026-11-21T00:00:00Z'},calls=[];
 const result=await verifyBillingReturn({id,cancelled:false},pendingReturnSummary,new AbortController().signal,async action=>{
  calls.push(action);if(action==='reconcile')throw Error('billing-unavailable');return paid;
 });
 assert.equal(result.notice,'verified');assert.deepEqual(calls,['reconcile','status']);
});
test('automatic verification preserves manual review and rejects unavailable or changed status',async()=>{
 const controller=new AbortController();
 const reviewed=await verifyBillingReturn({id,cancelled:false},pendingReturnSummary,controller.signal,async action=>{
  if(action==='reconcile')throw Error('settlement-review-required');return pendingReturnSummary;
 });
 assert.equal(reviewed.notice,'review');
 for(const final of [null,{...pendingReturnSummary,subscription:null},{...pendingReturnSummary,subscription:{...pendingReturnSummary.subscription,id:'00000000-0000-4000-8000-000000000002'}}]) {
  await assert.rejects(verifyBillingReturn({id,cancelled:false},pendingReturnSummary,controller.signal,async action=>action==='reconcile'?{status:'verified'}:final),/billing-unavailable/);
 }
});
test('leaving the purchase page stops automatic verification without a second request',async()=>{
 const controller=new AbortController(),calls=[];
 const result=await verifyBillingReturn({id,cancelled:false},pendingReturnSummary,controller.signal,async action=>{
  calls.push(action);controller.abort();return {status:'verified'};
 });
 assert.equal(result,null);assert.deepEqual(calls,['reconcile']);
});
