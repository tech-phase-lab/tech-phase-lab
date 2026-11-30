import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
// The route is a thin shell over lib/account/self-deletion.ts; ports are replaced by a fixture.
const selfDeletion=new URL('../lib/account/self-deletion.ts',import.meta.url).href;
let source=readFileSync(new URL('../app/api/research/account/deletion/route.ts',import.meta.url),'utf8')
 .replace("import {accountIdentity,reply,accountError,input} from '@/lib/account/server';",`const accountIdentity=async()=>{if(!globalThis.__deletion.user)throw Error('sign-in');return globalThis.__deletion.user;};
 const reply=(v,status=200)=>Response.json(v,{status});const accountError=e=>reply({error:'x'},e?.message==='sign-in'?401:403);
 const input=async request=>{if(request.headers.get('origin')!=='https://site.test')throw Error('owner-required');return request.json();};`)
 .replace("import {deletionPorts} from '@/lib/account/deletion-runtime';",'const deletionPorts=id=>{globalThis.__deletion.portsFor=id;return globalThis.__deletion.ports;};')
 .replace("import {deletionEligibility,deleteOwnAccount} from '@/lib/account/self-deletion';",`import {deletionEligibility,deleteOwnAccount} from '${selfDeletion}';`);
const route=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const {PRODUCTION_OWNER_ACCOUNT_ID,HQ_AUDIT_ACCOUNT_ID}=await import('../lib/membership/entitlements.ts');
const ports=(over={})=>({env:{MEMBER_ERASURE_ENABLED:'true'},monitorConfigured:()=>true,calls:[],
 contract:async()=>({verification:'verified',autoRenew:false,reason:'no-renewing-contract',proAccessLostAtDeletion:null}),
 proSubscription:async()=>null,cancelPro:async()=>true,resoluteRenewal:async()=>'none',stopResoluteRenewal:async()=>true,
 eraseMonitor:async()=>{globalThis.__deletion.erased=(globalThis.__deletion.erased??0)+1;return 'erased';},primaryEmail:async()=>null,
 deleteIdentity:async()=>{globalThis.__deletion.deleted=(globalThis.__deletion.deleted??0)+1;return 'deleted';},sendConfirmation:null,log:()=>{},...over});
const del=(body,origin='https://site.test')=>new Request('https://site.test/api/research/account/deletion',{method:'DELETE',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
test('deletion route: signed-out 401; protected accounts see owner-account and are refused before any step',async()=>{
 globalThis.__deletion={user:null,ports:ports()};assert.equal((await route.GET()).status,401);
 for(const user of [PRODUCTION_OWNER_ACCOUNT_ID,HQ_AUDIT_ACCOUNT_ID]){
  globalThis.__deletion={user,ports:ports({contract:async()=>{throw Error('must not be called');}})};
  const get=await(await route.GET()).json();assert.equal(get.canDelete,false);assert.equal(get.reason,'owner-account');
  const result=await route.DELETE(del({confirm:'delete-my-account'}));
  assert.equal(result.status,403);assert.equal(globalThis.__deletion.erased,undefined);assert.equal(globalThis.__deletion.deleted,undefined);
 }
});
test('deletion route: GET reports ready; DELETE needs same origin and the confirmation word, then deletes',async()=>{
 globalThis.__deletion={user:'user_Buyer',ports:ports()};
 const get=await(await route.GET()).json();
 assert.equal(get.canDelete,true);assert.equal(get.reason,'ready');assert.ok(get.affectedData.includes('watchlists'));
 assert.equal((await route.DELETE(del({confirm:'delete-my-account'},'https://evil.test'))).status,403);
 assert.equal((await route.DELETE(del({confirm:'yes'}))).status,400);
 assert.equal(globalThis.__deletion.deleted,undefined);
 const ok=await route.DELETE(del({confirm:'delete-my-account'}));
 assert.equal(ok.status,200);assert.equal((await ok.json()).status,'deleted');
 assert.equal(globalThis.__deletion.portsFor,'user_Buyer');assert.equal(globalThis.__deletion.deleted,1);
});
test('deletion route: disabled erasure keeps the button informative and refuses DELETE',async()=>{
 globalThis.__deletion={user:'user_Buyer',ports:ports({env:{}})};
 assert.equal((await(await route.GET()).json()).reason,'deletion-unavailable');
 assert.equal((await route.DELETE(del({confirm:'delete-my-account'}))).status,503);
 assert.equal(globalThis.__deletion.erased,undefined);
});

let client=readFileSync(new URL('../lib/account/deletion.ts',import.meta.url),'utf8')
 .replace("import 'server-only';",'')
 .replace("import {liveTransportConfig} from '@/services/tech-phase-billing/live-transport.mjs';",'const liveTransportConfig=()=>({url:"https://fixture.up.railway.app",token:"fixture",origin:"https://site.test"});const fetch=(...args)=>globalThis.__deletion.fetch(...args);')
 .replace("import {bounded} from '@/services/tech-phase-billing/transport.mjs';",`import {bounded} from '${new URL('../services/tech-phase-billing/transport.mjs',import.meta.url)}';`)
 .replace("import {unknownDeletionCheck} from '@/services/tech-phase-billing/account-deletion-check.mjs';",`import {unknownDeletionCheck} from '${new URL('../services/tech-phase-billing/account-deletion-check.mjs',import.meta.url)}';`);
const api=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(client)).toString('base64'));
test('old backend, malformed evidence and timeouts remain unavailable; response fields are whitelisted',async()=>{
 for(const reply of [()=>new Response('old backend',{status:404}),()=>Response.json({verification:'verified',autoRenew:false,reason:'auto-renew-active'}),()=>{throw Error('secret');}]){
  globalThis.__deletion={fetch:async()=>reply()};assert.equal((await api.readDeletionCheck('user_Buyer')).verification,'unavailable');
 }
 globalThis.__deletion={fetch:async(url,options)=>{
  assert.equal(url,'https://fixture.up.railway.app/live/deletion-check');assert.equal(options.headers['X-Tech-Phase-User'],'user_Buyer');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
  return Response.json({verification:'verified',autoRenew:false,reason:'no-renewing-contract',proAccessLostAtDeletion:'bad-date',token:'secret'});
 }};
 assert.deepEqual(await api.readDeletionCheck('user_Buyer'),{verification:'verified',autoRenew:false,reason:'no-renewing-contract',proAccessLostAtDeletion:null});
});
