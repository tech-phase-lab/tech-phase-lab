import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {HQ_AUDIT_ACCOUNT_ID as hq,PRODUCTION_OWNER_ACCOUNT_ID as owner,OWNER_ACCOUNT_ID as developmentOwner,isOwnerAccount} from '../lib/membership/entitlements.ts';
import {OWNER_ISSUER,OWNER_ORIGIN,hasOwnerAccess,hasHqAuditAccess,hasMemberAccess,hqAuditAccessFromVerifiedSession,
 hqAuditAccessFromVerifiedAccount,hqAuditAccessSnapshot,ownerAccessFromVerifiedSession,ownerAccessSnapshot} from '../lib/resolute/owner-access.ts';
import {authConfig,authenticatePrincipal} from '../services/resolute-api/auth.mjs';
import {createHandler} from '../services/resolute-api/handler.mjs';
import {riskRequest} from '../services/resolute-api/risk-store.mjs';
import {rizelReviewRequest} from '../services/resolute-api/rizel-review-store.mjs';
import {aiCheckRequest} from '../services/resolute-api/ai-check.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {getResoluteEntitlementsForUser} from '../lib/resolute/database.ts';
import {validateSnapshot} from '../lib/resolute/transport.ts';
import {resolveResoluteEntitlements} from '../lib/resolute/entitlements.ts';
import {createPlanStore,PlanAccessDenied} from '../lib/resolute/plan-database.ts';
import {createNotificationStore,NotificationAccessDenied} from '../lib/resolute/notification-database.ts';
import {defaultNotificationSettings} from '../lib/resolute/notification-settings.ts';
import {emptyPlanAnswers} from '../lib/resolute/plan-answers.ts';
import {createNotificationOutboxJob} from '../lib/resolute/notification-outbox.ts';
import {dispatchNotification} from '../lib/resolute/notification-dispatch.ts';
import {createClerkNotificationRecipient} from '../lib/resolute/notification-recipient.ts';
import {resoluteNotificationUntil} from '../lib/research/push-resolute-access.ts';

/* HQ audit account (owner, Nov 30): RESOLUTE member access as a paying member has it, without owner/admin powers or purchases. */
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const previewPair=generateKeyPairSync('rsa',{modulusLength:2048});
const secret='p'.repeat(64),previewSecret='d'.repeat(64);
const config=authConfig({RESOLUTE_CLERK_ISSUER:'https://test.clerk.accounts.dev',RESOLUTE_CLERK_AUTHORIZED_PARTIES:'["https://preview.example.test"]',
 RESOLUTE_CLERK_JWT_PUBLIC_KEY:previewPair.publicKey.export({type:'spki',format:'pem'}),RESOLUTE_API_SERVICE_TOKEN:previewSecret,
 RESOLUTE_PRODUCTION_API_SERVICE_TOKEN:secret,RESOLUTE_PRODUCTION_CLERK_JWT_PUBLIC_KEY:pair.publicKey.export({type:'spki',format:'pem'})});
const claims=(extra={},now=Date.now())=>({iss:OWNER_ISSUER,azp:OWNER_ORIGIN,sub:hq,sid:'sess_hq',iat:Math.floor(now/1000)-1,nbf:Math.floor(now/1000)-1,exp:Math.floor(now/1000)+60,...extra});
function headers(extra={},key=pair.privateKey,credential=secret){
 const h=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT',kid:'k'})).toString('base64url');
 const p=Buffer.from(JSON.stringify(claims(extra))).toString('base64url');
 const token=`${h}.${p}.${sign('RSA-SHA256',Buffer.from(`${h}.${p}`),key).toString('base64url')}`;
 return new Headers({Authorization:`Bearer ${token}`,'X-Resolute-Service-Token':credential});
}
const none=()=>resolveResoluteEntitlements([],new Date().toISOString());
// Only the exceptions answer without a database; anyone else is a non-purchaser here.
const read=async(id,grant)=>hasMemberAccess(grant,id)?getResoluteEntitlementsForUser(id,grant):none();

test('HQ gets a member grant only from a verified production session; it is never an owner grant and cannot be copied',async()=>{
 const principal=await authenticatePrincipal(headers(),config);
 assert.equal(principal.userId,hq);
 assert.equal(hasMemberAccess(principal.ownerAccess,hq),true);
 assert.equal(hasHqAuditAccess(principal.ownerAccess,hq),true);
 assert.equal(hasOwnerAccess(principal.ownerAccess,hq),false);
 assert.equal(hasOwnerAccess(principal.ownerAccess,owner),false);
 assert.equal(hasMemberAccess({...principal.ownerAccess},hq),false);
 assert.equal(hasMemberAccess(principal.ownerAccess,'user_buyer'),false);
 assert.equal(hasMemberAccess(principal.ownerAccess,hq,Date.now()+61000),false);
 // No 2FA claim needed, as for members.
 assert.equal(hasMemberAccess((await authenticatePrincipal(headers({fva:undefined}),config)).ownerAccess,hq),true);
 // Preview Clerk instance: HQ is an ordinary account there.
 const preview=await authenticatePrincipal(headers({iss:'https://test.clerk.accounts.dev',azp:'https://preview.example.test'},previewPair.privateKey,previewSecret),config);
 assert.equal(preview.userId,hq);assert.equal(preview.ownerAccess,undefined);
 for(const patch of [{iss:OWNER_ISSUER,azp:'https://evil.test'},{iss:'https://evil.test'}])assert.equal(hqAuditAccessFromVerifiedSession(claims(patch)),undefined);
 // Another account with HQ-looking claims gets nothing.
 for(const sub of ['user_buyer',hq+'x',hq.toLowerCase()])assert.equal((await authenticatePrincipal(headers({sub}),config)).ownerAccess,undefined);
 for(const patch of [{banned:true},{locked:true},{id:'user_other'},{banned:undefined}])assert.equal(hqAuditAccessFromVerifiedAccount({id:hq,banned:false,locked:false,...patch},true),undefined);
 assert.equal(hqAuditAccessFromVerifiedAccount({id:hq,banned:false,locked:false},false),undefined);
 assert.equal(hasMemberAccess(hqAuditAccessFromVerifiedAccount({id:hq,banned:false,locked:false},true),hq),true);
});

test('HQ entitlement answer is active use and alerts, marked hq_audit, accepted by the site; forged shapes are refused',()=>{
 const grant=hqAuditAccessFromVerifiedSession(claims());
 const snapshot=hqAuditAccessSnapshot(grant,hq);
 assert.equal(snapshot.accessBasis,'hq_audit');assert.equal(snapshot.canUseTools,true);assert.equal(snapshot.canReceiveNotifications,true);
 assert.equal(snapshot.use.status,'active');assert.equal(snapshot.alerts.status,'active');
 assert.deepEqual(validateSnapshot(snapshot),snapshot);
 assert.throws(()=>hqAuditAccessSnapshot(grant,'user_buyer'));
 assert.throws(()=>ownerAccessSnapshot(grant,hq));
 for(const bad of [{canUseTools:false},{use:{status:'owner',startsAt:null,expiresAt:null}},{alerts:{status:'active',startsAt:null,expiresAt:'2030-01-01T00:00:00.000Z'}},{productId:'other'}])
  assert.throws(()=>validateSnapshot({...snapshot,...bad}));
 assert.throws(()=>validateSnapshot({...snapshot,accessBasis:'admin'}));
});

test('handler: HQ reads every member API; non-purchasers stay refused; the production owner keeps the MFA rule and full access',async()=>{
 const member=async(id,_m,_x,grant)=>{if(!hasMemberAccess(grant,id))throw new PlanAccessDenied();return {plan:null,revision:0};};
 const settings=async(id,_m,_x,grant)=>{if(!hasMemberAccess(grant,id))throw new NotificationAccessDenied();return {settings:defaultNotificationSettings(),revision:0};};
 const latest=async(id,grant)=>{if(!hasMemberAccess(grant,id))throw new NotificationAccessDenied();return {alert:null};};
 const tools=async(request,id,readEntitlements)=>(await readEntitlements(id)).canUseTools?Response.json({ok:true}):Response.json({error:'TOOLS_ENTITLEMENT_REQUIRED'},{status:403});
 const run=createHandler(config,read,authenticatePrincipal,member,settings,(request,id,r)=>riskRequest(request,id,r,{query:async()=>({rows:[]})}),
  rizelReviewRequest,aiCheckRequest,undefined,latest,tools,tools);
 const get=(path,h)=>run(new Request('https://service.test/internal/v1/'+path,{headers:h}));
 const body=await (await get('entitlements',headers())).json();
 assert.equal(body.accessBasis,'hq_audit');assert.equal(body.canUseTools,true);
 for(const path of ['plan','notification-settings','latest-alert','thermometer','today-plan','risk'])assert.equal((await get(path,headers())).status,200,path);
 // Owner-only APIs stay closed to HQ.
 for(const path of ['risk/owner','rizel/owner','ai-check'])assert.equal((await get(path,headers())).status,403,path);
 // A signed-in non-purchaser (no exception) is refused everywhere.
 const buyer=headers({sub:'user_nonpurchaser'});
 assert.equal((await (await get('entitlements',buyer)).json()).canUseTools,false);
 for(const path of ['plan','notification-settings','latest-alert','thermometer','today-plan','risk','risk/owner','rizel/owner','ai-check'])assert.equal((await get(path,buyer)).status,403,path);
 // Production owner: MFA still required; with it, the owner exception.
 assert.deepEqual(await (await get('entitlements',headers({sub:owner}))).json(),{error:'OWNER_MFA_REQUIRED'});
 const o=await (await get('entitlements',headers({sub:owner,fva:[0,0]}))).json();
 assert.equal(o.accessBasis,'owner');assert.equal(o.canUseTools,true);
 for(const path of ['plan','notification-settings','latest-alert','thermometer','today-plan'])assert.equal((await get(path,headers({sub:owner,fva:[0,0]}))).status,200,path);
});

test('owner-only gates refuse HQ and admit both owner accounts',async()=>{
 assert.equal(isOwnerAccount(hq),false);
 for(const id of [owner,developmentOwner])assert.equal(isOwnerAccount(id),true);
 const req=path=>new Request('https://service.test/internal/v1/'+path);
 assert.equal((await riskRequest(req('risk/owner'),hq,async()=>({}),{})).status,403);
 assert.equal((await rizelReviewRequest(req('rizel/owner'),hq,undefined,{})).status,403);
 assert.equal((await aiCheckRequest(req('ai-check'),hq)).status,403);
 for(const id of [owner,developmentOwner])assert.equal((await rizelReviewRequest(new Request('https://service.test/internal/v1/rizel/owner',{method:'PATCH'}),id,undefined,{})).status,405);
 // Site owner pages, payment audit and notification preview keep the owner-account check (HQ is not an owner account).
 for(const page of ['app/resolute/news/owner/page.tsx','app/resolute/rizel-admin/page.tsx','app/resolute/ai-check/page.tsx','app/resolute/notification-preview/page.tsx'])
  assert.match(readFileSync(new URL('../'+page,import.meta.url),'utf8'),/if\(!isOwnerAccount\(userId\)\)return/,page);
 const live=readFileSync(new URL('../app/api/resolute/live-payments/[...action]/route.ts',import.meta.url),'utf8');
 assert.match(live,/path === "audit" && !isOwnerAccount\(userId\)/);
 assert.match(live,/isHqAuditAccount\(userId\) && request\.method !== "GET"/);
 assert.match(readFileSync(new URL('../lib/resolute/risk-proxy.ts',import.meta.url),'utf8'),/\(owner\|\|rizel\|\|aiCheck\)&&!isOwnerAccount\(session\.userId\)/);
});

test('payments: HQ cannot buy, claim, renew or read the payment audit; it may read its own access; owners and members unchanged',async()=>{
 const req=(path,method='GET')=>new Request('https://railway.test/internal/v1/live-payments/'+path,{method,headers:{'content-type':'application/json'},...(method==='POST'?{body:'{}'}:{})});
 const calls=[];
 const make=user=>paymentHttp({environment:'live',enabled:true,allowedUsers:null,auditUsers:[owner,hq],authenticate:async()=>user,guestEnabled:()=>true,
  store:{auditList:async()=>{calls.push('audit');return [];},flag:async()=>{}},access:async id=>{calls.push('access:'+id);return {canUseTools:false};},
  engine:{create:async()=>{calls.push('create');return {};},capture:async()=>{calls.push('capture');return {};},claim:async()=>{calls.push('claim');return {};},
   claimRecovery:async()=>{calls.push('recovery');return {};},setAutoRenewal:async()=>{calls.push('renewal');return {};},autoRenewal:async()=>({})}});
 for(const [path,method] of [['orders','POST'],['capture','POST'],['claim','POST'],['recovery/claim','POST'],['auto-renewal','POST'],['audit','GET']])
  assert.equal((await make(hq)(req(path,method))).status,403,path);
 assert.equal((await make(hq)(req('access'))).status,200);
 assert.deepEqual(calls,['access:'+hq]);
 assert.equal((await make(owner)(req('audit'))).status,200);
 assert.equal((await make('user_member')(req('orders','POST'))).status,200);
});

test('HQ saves only its own plan and alert settings, queues its own alerts, and no purchase row is created',async()=>{
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const data=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:data});
 const query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows||0};};
 const pool={query,connect:async()=>({query,release(){}})};
 try{
  for(const f of ['001_entitlements.sql','002_plans.sql','003_plan_answers_fx.sql','004_notification_settings.sql','005_notification_outbox.sql','014_payments_live.sql'])await db.exec(readFileSync(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
  const grant=hqAuditAccessFromVerifiedSession(claims());
  for(const source of ['live','legacy']){
   const plans=createPlanStore(pool,source),settings=createNotificationStore(pool,source);
   await assert.rejects(plans('user_nonpurchaser','GET'),PlanAccessDenied);
   await assert.rejects(settings('user_nonpurchaser','GET'),NotificationAccessDenied);
   await assert.rejects(plans(hq,'GET'),PlanAccessDenied);
   await assert.rejects(plans('user_buyer','GET',undefined,grant),PlanAccessDenied);
   await assert.rejects(settings('user_buyer','GET',undefined,grant),NotificationAccessDenied);
   await assert.rejects(settings(hq,'GET',undefined,{...grant}),NotificationAccessDenied);
  }
  const plans=createPlanStore(pool,'live'),settings=createNotificationStore(pool,'live');
  const plan={schemaVersion:1,answersVersion:1,answers:emptyPlanAnswers(),fx:{thresholdYen:null,usdJpy:null,note:''},currency:'JPY',monthlyLivingCost:250000,savingsMonths:12,reserveMonths:6,nearTermExpense:0,financialAssets:10000000,investedAmount:3000000,investable:8500000,tolerancePct:20,toleranceDrop:600000,perStockCapPct:20,buyMode:'steps',buyLines:[{dropPct:10,amount:100000},{dropPct:20,amount:100000}],buyBudgetPct:10,allocation:'equal',noBuyConditions:[],haltConditions:[],ruleType:'undecided'};
  assert.equal((await plans(hq,'PUT',{baseRevision:0,plan},grant)).revision,1);
  const prefs={...defaultNotificationSettings(),alertsEnabled:true,watchItems:[{symbol:'AAA',referencePrice:100}]};
  assert.equal((await settings(hq,'PUT',{baseRevision:0,settings:prefs},grant)).revision,1);
  assert.equal((await settings(hq,'GET',undefined,grant)).settings.alertsEnabled,true);
  assert.equal((await db.query('SELECT count(*) AS n FROM resolute.plans WHERE clerk_user_id<>$1',[hq])).rows[0].n,0);
  const clock=new Date('2026-10-31T22:00:00Z');const background=hqAuditAccessFromVerifiedAccount({id:hq,banned:false,locked:false},true,clock.getTime());
  const job=createNotificationOutboxJob(pool,async()=>({locale:'ja',preferencesConfigured:true,recipientVerified:true,unsubscribed:false,marketDate:'2026-10-30',closes:[{symbol:'AAA',date:'2026-10-30',close:80,isFinal:true}]}),()=>clock,'live',async()=>background);
  assert.equal((await job(hq))[0].status,'queued');
  for(const table of ['resolute.entitlements','resolute_payments_live.orders','resolute_payments_live.grants'])assert.equal((await db.query('SELECT count(*) AS n FROM '+table)).rows[0].n,0);
  assert.equal(JSON.stringify((await db.query('SELECT payload FROM resolute.notification_outbox')).rows[0].payload).includes('ownerAccess'),false);
 }finally{await db.close();}
});

test('send-time recheck: HQ receives its own alerts like a member, never with consent or recipient gates overridden',async()=>{
 const clock=new Date('2026-10-31T22:00:00Z');const account={id:hq,banned:false,locked:false};
 const grant=hqAuditAccessFromVerifiedAccount(account,true,clock.getTime());
 const task={key:hq+':2026-11-01:alerts',kind:'alerts',deliveryDateJst:'2026-11-01',settingsRevision:1,ruleKey:'rule',acceptedAt:null};
 const context={userId:hq,ownerAccess:grant,settings:{...defaultNotificationSettings(),alertsEnabled:true,watchItems:[{symbol:'AAA',referencePrice:100}]},revision:1,ruleKey:'rule',entitlements:[],recipientVerified:true,preferencesConfigured:true,unsubscribed:false,planExists:true};
 let sent=0;
 const run=c=>dispatchNotification(task,{deliveryEnabled:true,now:()=>clock,read:async()=>c,claimAlert:async()=>true,send:async()=>{sent++;return 'accepted';},acknowledge:async()=>{}});
 assert.equal(await run(context),'accepted');
 for(const patch of [{ownerAccess:undefined},{ownerAccess:{...grant}},{userId:'user_other'},{unsubscribed:true},{recipientVerified:false},{preferencesConfigured:false}])assert.equal(await run({...context,...patch}),'suppressed');
 assert.equal(sent,1);
 let current={...account,primaryEmailAddressId:'email',emailAddresses:[{id:'email',emailAddress:'hq@example.test',verification:{status:'verified'}}]};
 const recipient=createClerkNotificationRecipient({users:{getUser:async()=>current}},true);
 const r=await recipient(hq);assert.equal(hasMemberAccess(r.ownerAccess,hq),true);assert.equal(hasOwnerAccess(r.ownerAccess,hq),false);
 current={...current,locked:true};assert.equal((await recipient(hq)).ownerAccess,undefined);
 assert.equal((await createClerkNotificationRecipient({users:{getUser:async()=>({...current,locked:false})}},false)(hq)).ownerAccess,undefined);
});

test('push devices: the HQ answer opens the RESOLUTE row like a buyer; a non-purchaser stays closed',async()=>{
 const now=Date.now();
 const snapshot=hqAuditAccessSnapshot(hqAuditAccessFromVerifiedSession(claims()),hq);
 assert.ok(await resoluteNotificationUntil(hq,async()=>snapshot,now)>now/1000);
 assert.equal(await resoluteNotificationUntil('user_nonpurchaser',async()=>none(),now),0);
});
