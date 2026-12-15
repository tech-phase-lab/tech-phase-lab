import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {renewIdentityWhenReady, waitForIdentity} from '../lib/research/member-recovery.ts';
import * as preferencesLoad from '../lib/research/preferences-load.ts';
import * as pushSwFacts from '../lib/research/push-sw-facts.ts';
import * as pushSubscribe from '../lib/research/push-subscribe.ts';
import * as deviceSettle from '../lib/research/device-settle.ts';
const require=createRequire(import.meta.url);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const pending=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function harness(fetch, subscription=null, props={}, serviceWorker=null, notification={permission:'granted'}) {
 let view=null;const states=[],refs=[],effects=[],tasks=new Map();let index=0,refIndex=0,mounted=false,next=0,cleanup=[];
 const window=Object.assign(new EventTarget(),{PushManager:function(){},Notification:function(){},location:{origin:'https://techphase.app'}});
 const document=Object.assign(new EventTarget(),{visibilityState:'visible'});
 const registration={active:true,pushManager:{getSubscription:async()=>subscription}};
 const navigator={serviceWorker:serviceWorker??{getRegistration:async()=>registration,register:async()=>registration,ready:Promise.resolve(registration)}};
 const source=ts.transpileModule(readFileSync(new URL('../app/research/notification-settings.tsx',import.meta.url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const target={exports:{}};
 new Function('require','module','exports','window','document','navigator','Notification','fetch','setTimeout','clearTimeout',source)(id=>{
  if(id==='react')return {...React,useSyncExternalStore(_subscribe,_snapshot,server){return server();},useState(initial){const i=index++;if(!(i in states))states[i]=initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useRef(initial){const i=refIndex++;return refs[i]??(refs[i]={current:initial});},useEffect(effect){if(!mounted)effects.push(effect);}};
  if(id==='next/link')return {default:({children,...props})=>React.createElement('a',props,children)};
  if(id==='@/lib/research/member-recovery')return {renewIdentityWhenReady,waitForIdentity};
  if(id==='@/lib/research/preferences-load')return preferencesLoad;
  if(id==='@/lib/research/push-sw-facts')return pushSwFacts;
  if(id==='@/lib/research/push-subscribe')return pushSubscribe;
  if(id==='@/lib/research/device-settle')return deviceSettle;
  if(id==='@/lib/research/notification-device-view')return {deviceViewCookie:()=>'tp-push-view=; Path=/research/notifications'};
  if(id==='./notification-page-view')return {default:p=>{view=p;return null;}};
  if(id==='./member-display-provider')return {useOwnerMode:()=>false,useOwnerAccount:()=>props.ownerAccount===true};
  if(id==='./push-diagnostic-panel')return {default:()=>null};
  if(id==='./identity-provider')return {useIdentityRefresh:()=>async()=>{}};
  if(id.endsWith('.css'))return {default:{}};
  return require(id);
 },target,target.exports,window,document,navigator,notification,fetch,(fn,delay)=>{const id=++next;tasks.set(id,{fn,delay});return id;},id=>tasks.delete(id));
 return {
  render(){index=0;refIndex=0;return renderToStaticMarkup(React.createElement(target.exports.default,{lang:'en',initiallyOpen:true,...props}));},
  click(label){index=0;refIndex=0;const tree=target.exports.default({lang:'en',initiallyOpen:true,...props});let found;function walk(node){if(!node||typeof node!=='object')return;if(node.type==='button'&&node.props.children===label)found=node;React.Children.forEach(node.props?.children,walk);}walk(tree);assert.ok(found);found.props.onClick();},
  mount(){cleanup=effects.map(fn=>fn());mounted=true;},
  stop(){for(const fn of cleanup)fn?.();},
  change(){window.dispatchEvent(new Event('tech-phase:membership-changed'));},
  resume(){for(const name of ['focus','pageshow','online'])window.dispatchEvent(new Event(name));document.dispatchEvent(new Event('visibilitychange'));},
  hide(){document.visibilityState='hidden';document.dispatchEvent(new Event('visibilitychange'));},
  show(){document.visibilityState='visible';},
  view(){index=0;refIndex=0;renderToStaticMarkup(React.createElement(target.exports.default,{lang:'en',initiallyOpen:true,...props}));return view;},
  delays(){return [...tasks.values()].map(t=>t.delay);},
  async timer(delay){const entry=[...tasks].find(([,t])=>delay===undefined||t.delay===delay);assert.ok(entry);tasks.delete(entry[0]);entry[1].fn();await flush();},
 };
}
const config=(validUntil=Date.now()+60000)=>Response.json({enabled:true,publicKey:'test',validUntil});
test('new membership result wins over late config and cancels the obsolete read',async()=>{
 const old=pending();const calls=[];
 const panel=harness((url,options)=>{calls.push(options);return calls.length===1?old.promise:Promise.resolve(Response.json({enabled:false,reason:'pro-required'}));});
 try {panel.render();panel.mount();panel.change();await flush();assert.equal(calls[0].signal.aborted,true);assert.match(panel.render(),/available with PRO/);old.resolve(config());await flush();assert.match(panel.render(),/available with PRO/);assert.doesNotMatch(panel.render(),/Turn on notifications/);}finally{panel.stop();}
});
test('late device-status response cannot override a newer signed-out result',async()=>{
 const old=pending();let reads=0;const sub={toJSON:()=>({endpoint:'test'})};
 const panel=harness((_url,options)=>options.method==='POST'?old.promise:Promise.resolve(++reads===1?config():Response.json({reason:'sign-in'})),sub);
 try {panel.render();panel.mount();await flush();panel.change();await flush();old.resolve(Response.json({ok:true,registered:true}));await flush();assert.match(panel.render(),/Sign in to use notifications/);assert.doesNotMatch(panel.render(),/This device: on/);}finally{panel.stop();}
});
test('timer cap revalidates a long entitlement without falsely expiring it',async()=>{
 let reads=0;const panel=harness(async()=>{reads++;return config(Date.now()+40*86400000);});
 try {panel.render();panel.mount();await flush();assert.deepEqual(panel.delays(),[2147483647]);await panel.timer();assert.equal(reads,2);assert.match(panel.render(),/This device: off/);assert.doesNotMatch(panel.render(),/available with PRO/);}finally{panel.stop();}
});
test('expiry rechecks renewal; service failure stays unavailable and offers retry',async()=>{
 let reads=0;const panel=harness(async()=>++reads===3?new Response('',{status:503}):config());
 try {panel.render();panel.mount();await flush();await panel.timer();assert.equal(reads,2);assert.match(panel.render(),/This device: off/);await panel.timer();assert.match(panel.render(),/Notification service unavailable/);assert.match(panel.render(),/Try again/);assert.doesNotMatch(panel.render(),/available with PRO/);}finally{panel.stop();}
});
test('resume events coalesce and cleanup prevents pending requests from updating state',async()=>{
 const late=pending();let reads=0;let signal;const panel=harness(async(_url,options)=>{signal=options.signal;return ++reads===1?config():late.promise;});
 try {panel.render();panel.mount();await flush();panel.resume();assert.equal(panel.delays().filter(d=>d===0).length,1);await panel.timer(0);assert.equal(reads,2);panel.stop();assert.equal(signal.aborted,true);late.resolve(config());await flush();assert.match(panel.render(),/Checking/);}finally{panel.stop();}
});
test('missing or elapsed expiry never enables notification controls',async()=>{
 for(const validUntil of [undefined,0,Date.now()-1]){const panel=harness(async()=>Response.json({enabled:true,publicKey:'test',validUntil}));try{panel.render();panel.mount();await flush();assert.match(panel.render(),/available with PRO/);assert.doesNotMatch(panel.render(),/Turn on notifications/);}finally{panel.stop();}}
});

test('confirmed expiry removes usable controls only after the server answers',async()=>{
 let reads=0;const panel=harness(async()=>++reads===1?config():Response.json({reason:'pro-required'}));
 try {panel.render();panel.mount();await flush();assert.match(panel.render(),/Turn on notifications/);await panel.timer();assert.match(panel.render(),/available with PRO/);assert.doesNotMatch(panel.render(),/Turn on notifications/);}finally{panel.stop();}
});

test('turning off a device supersedes an older inspection and cannot be undone by its late response',async()=>{
 const late=pending(),unsubscribed=pending();let reads=0;
 const sub={toJSON:()=>({endpoint:'test'}),unsubscribe:()=>unsubscribed.promise};
 const panel=harness(async(_url,options)=>options.method==='POST'?Response.json({ok:true,registered:true}):++reads===1?config():late.promise,sub);
 try {panel.render();panel.mount();await flush();assert.match(panel.render(),/This device: on/);panel.resume();await panel.timer(0);panel.click('Turn off on this device');await flush();unsubscribed.resolve(true);await flush();assert.match(panel.render(),/This device: off/);late.resolve(config());await flush();assert.match(panel.render(),/This device: off/);assert.doesNotMatch(panel.render(),/This device: on/);}finally{panel.stop();}
});

// Nov 15: the notifications page said "could not load your settings" on the owner's iPhone although the device was registered and
// a test notice arrived. A read the browser cuts off must not show that error; only a real server failure does, after quiet retries.
const pageConfig=()=>Response.json({enabled:true,publicKey:'test',validUntil:Date.now()+60000,preferencesVersion:1});
const savedPrefs={priceTargets:true};
function pagePanel(preferences){
 const sub={toJSON:()=>({endpoint:'test'})};let reads=0;
 const panel=harness(async(_url,options={})=>{
  if(options.method!=='POST')return pageConfig();
  const {action}=JSON.parse(options.body);
  if(action==='status')return Response.json({ok:true,registered:true});
  if(action==='preferences')return preferences(++reads,options);
  throw new Error('unexpected '+action);
 },sub,{page:true});
 return {panel,reads:()=>reads};
}
test('a preferences read cut off while the iPhone app is in the background waits quietly and reads again when shown',async t=>{
 t.mock.method(console,'info',()=>{});
 let panel;const harnessed=pagePanel(n=>{if(n===1){panel.hide();return Promise.reject(new TypeError('Load failed'));}return Response.json({ok:true,preferences:savedPrefs});});
 panel=harnessed.panel;
 try {
  panel.render();panel.mount();await flush();
  assert.equal(harnessed.reads(),1);
  assert.notEqual(panel.view().prefsState,'error');assert.equal(panel.view().prefsMessage,'');
  panel.show();panel.resume();await panel.timer(0);await flush();
  assert.equal(harnessed.reads(),2);assert.equal(panel.view().prefsState,'ready');assert.deepEqual(panel.view().prefs,savedPrefs);
 } finally {panel.stop();}
});
test('an AbortError the page did not ask for (iOS stopping the request) is retried quietly instead of shown',async t=>{
 t.mock.method(console,'info',()=>{});
 const {panel,reads}=pagePanel(n=>n===1?Promise.reject(new DOMException('The operation was aborted.','AbortError')):Response.json({ok:true,preferences:savedPrefs}));
 try {
  panel.render();panel.mount();await flush();
  assert.equal(panel.view().prefsState,'loading');assert.equal(panel.view().prefsMessage,'');
  await panel.timer(1500);await flush();
  assert.equal(reads(),2);assert.equal(panel.view().prefsState,'ready');
 } finally {panel.stop();}
});
test('our own cancellation (a newer check) never shows the error',async t=>{
 t.mock.method(console,'info',()=>{});
 const {panel}=pagePanel((n,options)=>n===1?new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason))):Response.json({ok:true,preferences:savedPrefs}));
 try {panel.render();panel.mount();await flush();panel.resume();await panel.timer(0);await flush();assert.equal(panel.view().prefsMessage,'');assert.equal(panel.view().prefsState,'ready');} finally {panel.stop();}
});
test('a real server failure is retried twice quietly, then shown and logged with a reason code only',async t=>{
 t.mock.method(console,'info',()=>{});const warn=t.mock.method(console,'warn',()=>{});
 const {panel,reads}=pagePanel(()=>Response.json({ok:false},{status:503}));
 try {
  panel.render();panel.mount();await flush();
  assert.equal(panel.view().prefsMessage,'');await panel.timer(1500);await flush();
  assert.equal(panel.view().prefsMessage,'');await panel.timer(4000);await flush();
  assert.equal(reads(),3);assert.equal(panel.view().prefsState,'error');assert.match(panel.view().prefsMessage,/Could not load your settings/);
  assert.deepEqual(warn.mock.calls.map(c=>c.arguments),[['[notifications] preferences load failed: http-503']]);
 } finally {panel.stop();}
});
test('a lapsed sign-in is renewed once before reading again; a named refusal is shown at once',async t=>{
 t.mock.method(console,'info',()=>{});t.mock.method(console,'warn',()=>{});
 const renewed=pagePanel(n=>n===1?Response.json({ok:false,error:'sign-in'},{status:401}):Response.json({ok:true,preferences:savedPrefs}));
 try {renewed.panel.render();renewed.panel.mount();await flush();await flush();assert.equal(renewed.reads(),2);assert.equal(renewed.panel.view().prefsState,'ready');} finally {renewed.panel.stop();}
 const refused=pagePanel(()=>Response.json({ok:false,error:'not-registered'}));
 try {refused.panel.render();refused.panel.mount();await flush();assert.equal(refused.reads(),1);assert.equal(refused.panel.view().prefsState,'error');} finally {refused.panel.stop();}
});

test('Nov 15: the notification step record (通知の動作の記録) reaches the settings page for the owner account only', () => {
 for (const ownerAccount of [true, false]) {
  const view = harness(async () => Response.json({}), null, { page: true, ownerAccount }).view();
  assert.equal(Boolean(view.diagnostic), ownerAccount, String(ownerAccount));
 }
 const settings = readFileSync(new URL('../app/research/notification-settings.tsx', import.meta.url), 'utf8');
 assert.match(settings, /diagnostic=\{ownerAccount \? <PushDiagnosticPanel lang=\{lang\} onReinstall=\{key \? reinstall : undefined\} \/> : null\}/);
});

// Nov 16: the owner's phone kept an old worker. 「通知の仕組みを入れ直す」 removes it, installs the worker again and saves the device
// through the usual actions, carrying the old device's choices over before the old device is removed.
test('the owner reinstall button unregisters the old worker, registers it again and saves the new device with the old choices', async () => {
 const log = [];
 const oldSub = { endpoint: 'https://push.example/old', toJSON: () => ({ endpoint: 'old' }) };
 const newSub = { endpoint: 'https://push.example/new', toJSON: () => ({ endpoint: 'new' }) };
 const oldReg = { scope: 'https://techphase.app/', active: { scriptURL: 'https://techphase.app/research-sw.js' },
  pushManager: { getSubscription: async () => oldSub }, unregister: async () => { log.push('unregister'); return true; } };
 const newReg = { scope: 'https://techphase.app/', updateViaCache: 'none', active: { scriptURL: 'https://techphase.app/research-sw.js' },
  pushManager: { getSubscription: async () => null, subscribe: async () => { log.push('subscribe'); return newSub; } } };
 let installed = false;
 const serviceWorker = { getRegistration: async () => installed ? newReg : oldReg, getRegistrations: async () => installed ? [newReg] : [oldReg],
  register: async (url, options) => { log.push(['register', url, options]); installed = true; return newReg; } };
 const panel = harness(async (_url, options = {}) => {
  if (options.method !== 'POST') return pageConfig();
  const body = JSON.parse(options.body);
  if (body.action !== 'status') log.push([body.action, body.subscription.endpoint, body.preferences]);
  if (body.action === 'preferences') return Response.json({ ok: true, preferences: savedPrefs });
  return Response.json({ ok: true, registered: true });
 }, null, { page: true, ownerAccount: true }, serviceWorker);
 try {
  panel.render(); panel.mount(); await flush(); await flush();
  log.length = 0;
  const onReinstall = panel.view().diagnostic.props.onReinstall;
  assert.equal(typeof onReinstall, 'function');
  const result = await onReinstall();
  assert.deepEqual(result, { ok: true, removed: 1, hadSubscription: true, registered: true, keptPreferences: true, updateViaCache: 'none' });
  assert.deepEqual(log, ['unregister', ['register', '/research-sw.js', { scope: '/', updateViaCache: 'none' }], 'subscribe',
   ['preferences', 'old', undefined], ['register', 'new', undefined], ['save-preferences', 'new', savedPrefs], ['remove', 'old', undefined],
   ['preferences', 'new', undefined]]);
  assert.equal(panel.view().state, 'on');
 } finally { panel.stop(); }
 // Without the server's push key (not loaded yet) there is no button.
 const keyless = harness(async () => Response.json({}), null, { page: true, ownerAccount: true });
 assert.equal(keyless.view().diagnostic.props.onReinstall, undefined);
});

// Nov 17 (owner's iPhone home-screen app): off then on failed on the first tap and worked on the second; no register request left the
// phone. The subscribe step now gets one quiet retry after 800 ms on the ready worker, permission is never asked again, and only a
// second failure is shown. Each failure is reported as a stage and an error name only.
function enableRig({subscribeFails=0,registerFails=0,permission='granted',start='on'}={}){
 const log=[],reports=[];let subscribes=0,registers=0,asked=0;
 const oldSub={endpoint:'https://push.example/old',toJSON:()=>({endpoint:'old'}),unsubscribe:async()=>{log.push('unsubscribe');current=null;return true;}};
 const newSub={endpoint:'https://push.example/new',toJSON:()=>({endpoint:'new'}),unsubscribe:async()=>{log.push('unsubscribe-new');current=null;return true;}};
 let current=start==='on'?oldSub:null;
 const reg={active:true,pushManager:{getSubscription:async()=>current,subscribe:async options=>{
  subscribes++;log.push(['subscribe',options.userVisibleOnly,options.applicationServerKey instanceof Uint8Array]);
  if(subscribes<=subscribeFails)throw new DOMException('Subscribing failed.','AbortError');
  current=newSub;return newSub;}}};
 const serviceWorker={getRegistration:async()=>reg,register:async()=>reg,ready:Promise.resolve(reg)};
 const notification={permission,requestPermission:async()=>{asked++;notification.permission='granted';return 'granted';}};
 const panel=harness(async(_url,options={})=>{
  if(options.method!=='POST')return config();
  const body=JSON.parse(options.body);
  if(body.action==='client-error'){reports.push(body);return Response.json({ok:true});}
  log.push([body.action,body.subscription?.endpoint]);
  if(body.action==='status')return Response.json({ok:true,registered:current===oldSub});
  if(body.action==='register'){registers++;if(registers<=registerFails)throw new TypeError('Load failed');return Response.json({ok:true,registered:true});}
  return Response.json({ok:true});
 },null,{},serviceWorker,notification);
 return {panel,log,reports,subscribes:()=>subscribes,registers:()=>registers,asked:()=>asked};
}
const settle=async()=>{for(let i=0;i<8;i++)await flush();};
test('off then on: a first subscribe that fails after the unsubscribe is retried once quietly; register is sent once',async t=>{
 t.mock.method(console,'info',()=>{});
 const rig=enableRig({subscribeFails:1});const {panel}=rig;
 try {
  panel.render();panel.mount();await settle();assert.match(panel.render(),/This device: on/);
  panel.click('Turn off on this device');await settle();assert.match(panel.render(),/This device: off/);
  rig.log.length=0;
  panel.click('Turn on notifications');await settle();
  assert.equal(rig.subscribes(),1);assert.ok(panel.delays().includes(800));
  assert.doesNotMatch(panel.render(),/could not|Unable|Subscribing failed/i);
  await panel.timer(800);await settle();
  assert.equal(rig.subscribes(),2);assert.equal(rig.registers(),1);
  assert.deepEqual(rig.log,[['subscribe',true,true],['subscribe',true,true],['register','new']]);
  assert.match(panel.render(),/This device: on/);assert.doesNotMatch(panel.render(),/could not|Unable|Subscribing failed/i);
  assert.deepEqual(rig.reports,[{action:'client-error',report:{stage:'subscribe',name:'AbortError',retry:'ok'}}]);
  assert.doesNotMatch(JSON.stringify(rig.reports),/push\.example|endpoint|old|new/);
 } finally {panel.stop();}
});
test('when the retry fails too, a precise error is shown and nothing is registered',async t=>{
 t.mock.method(console,'info',()=>{});
 const rig=enableRig({subscribeFails:2,start:'off'});const {panel}=rig;
 try {
  panel.render();panel.mount();await settle();assert.match(panel.render(),/This device: off/);
  panel.click('Turn on notifications');await settle();
  assert.doesNotMatch(panel.render(),/could not be registered/);
  await panel.timer(800);await settle();
  assert.equal(rig.subscribes(),2);assert.equal(rig.registers(),0);
  assert.match(panel.render(),/This device could not be registered with the push service \(AbortError\)/);
  assert.deepEqual(rig.reports.map(r=>r.report),[{stage:'subscribe',name:'AbortError',retry:'failed',retryStage:'subscribe',retryName:'AbortError'}]);
 } finally {panel.stop();}
});
test('permission is asked once inside the tap, never by the retry',async t=>{
 t.mock.method(console,'info',()=>{});
 const rig=enableRig({subscribeFails:1,permission:'default',start:'off'});const {panel}=rig;
 try {
  panel.render();panel.mount();await settle();
  panel.click('Turn on notifications');
  assert.equal(rig.asked(),1); // asked synchronously in the tap handler, before any await
  await settle();await panel.timer(800);await settle();
  assert.equal(rig.asked(),1);assert.equal(rig.subscribes(),2);assert.equal(rig.registers(),1);assert.match(panel.render(),/This device: on/);
 } finally {panel.stop();}
});
test('a register request that never left the phone (network TypeError) is sent once more; a server refusal is not retried',async t=>{
 t.mock.method(console,'info',()=>{});
 const rig=enableRig({registerFails:1,start:'off'});const {panel}=rig;
 try {
  panel.render();panel.mount();await settle();
  panel.click('Turn on notifications');await settle();await panel.timer(800);await settle();
  assert.equal(rig.registers(),2);assert.equal(rig.subscribes(),1);assert.match(panel.render(),/This device: on/);
  assert.deepEqual(rig.reports.map(r=>r.report),[{stage:'register',name:'TypeError',retry:'ok'}]);
 } finally {panel.stop();}
 const sub={endpoint:'x',toJSON:()=>({endpoint:'x'}),unsubscribe:async()=>true};let registers=0;
 const reg={active:true,pushManager:{getSubscription:async()=>null,subscribe:async()=>sub}};
 const refused=harness(async(_url,options={})=>{if(options.method!=='POST')return config();const {action}=JSON.parse(options.body);if(action==='register'){registers++;return Response.json({ok:false,error:'disabled'});}return Response.json({ok:true});},null,{},
  {getRegistration:async()=>reg,register:async()=>reg,ready:Promise.resolve(reg)});
 try {
  refused.render();refused.mount();await settle();refused.click('Turn on notifications');await settle();
  assert.equal(registers,1);assert.ok(!refused.delays().includes(800));assert.match(refused.render(),/Notifications are paused on the server/);
 } finally {refused.stop();}
});

// Nov 17 (owner, screens now_JA_flash / now_EN_flash): after 「オンにする」 the tag read オン while the button was still the outlined
// 「設定中…」 until the choices had been read. The tag and the button now change together: off + busy, then on + not busy.
for (const lang of ['ja','en']) test(`turning on (and off) never shows "on" while still busy (${lang})`,async t=>{
 t.mock.method(console,'info',()=>{});
 const prefsRead=pending(),removed=pending();let current=null;
 const sub={endpoint:'https://push.example/x',toJSON:()=>({endpoint:'x'}),unsubscribe:async()=>{current=null;return true;}};
 const reg={active:true,pushManager:{getSubscription:async()=>current,subscribe:async()=>{current=sub;return sub;}}};
 const panel=harness(async(_url,options={})=>{
  if(options.method!=='POST')return pageConfig();
  const {action}=JSON.parse(options.body);
  if(action==='status')return Response.json({ok:true,registered:current!==null});
  if(action==='register')return Response.json({ok:true,registered:true});
  if(action==='preferences')return prefsRead.promise;
  if(action==='remove')return removed.promise;
  return Response.json({ok:true});
 },null,{page:true,lang},{getRegistration:async()=>reg,register:async()=>reg,ready:Promise.resolve(reg)});
 const seen=[];const look=()=>{const v=panel.view();seen.push([v.state,v.busy]);return v;};
 try {
  panel.render();panel.mount();await settle();
  assert.equal(look().state,'off');
  look().onToggle();await settle();
  assert.deepEqual([look().state,look().busy],['off',true]); // gold 「設定中…」 while the choices are read
  prefsRead.resolve(Response.json({ok:true,preferences:savedPrefs}));await settle();
  assert.deepEqual([look().state,look().busy],['on',false]);assert.equal(look().prefsState,'ready');
  look().onToggle();await settle();
  assert.deepEqual([look().state,look().busy],['on',true]); // the tapped outlined button says 「設定中…」, the tag still オン
  removed.resolve(Response.json({ok:true}));await settle();
  assert.deepEqual([look().state,look().busy],['off',false]);
  // "on" first appears only together with busy false.
  const firstOn=seen.findIndex(([state])=>state==='on');assert.equal(seen[firstOn][1],false);
 } finally {panel.stop();}
});
test('a failed choices read after a successful registration still ends "on"',async t=>{
 t.mock.method(console,'info',()=>{});t.mock.method(console,'warn',()=>{});
 let current=null;const sub={endpoint:'y',toJSON:()=>({endpoint:'y'}),unsubscribe:async()=>true};
 const reg={active:true,pushManager:{getSubscription:async()=>current,subscribe:async()=>{current=sub;return sub;}}};
 const panel=harness(async(_url,options={})=>{
  if(options.method!=='POST')return pageConfig();
  const {action}=JSON.parse(options.body);
  if(action==='status')return Response.json({ok:true,registered:current!==null});
  if(action==='register')return Response.json({ok:true,registered:true});
  return Response.json({ok:false,error:'not-registered'});
 },null,{page:true},{getRegistration:async()=>reg,register:async()=>reg,ready:Promise.resolve(reg)});
 try {panel.render();panel.mount();await settle();panel.view().onToggle();await settle();
  assert.deepEqual([panel.view().state,panel.view().busy,panel.view().prefsState],['on',false,'error']);} finally {panel.stop();}
});
// Owner, Dec 10 (「スマホ通知立ち上げ余計に遅くなったな」): the server's HTML (useSyncExternalStore's server snapshot here) draws this device's
// last view from the page's cookie instead of keeping the settings hidden until the browser has run; without the cookie it still waits.
test('the page draws the cookie\'s settled view in the server HTML; without it the settings wait as before',async()=>{
 const prefs={targets:true,earnings:true,news:true,newsTickers:['NVDA'],economic:true,economicKinds:['jobs'],weeklyIssue:true,rizelAnswer:true,quiet:{on:false,start:23,end:7},rizelNote:false};
 const never=()=>new Promise(()=>{});
 const on=harness(never,null,{page:true,initialDevice:{state:'on',prefs,access:{pro:true,resolute:false}}});
 const shown=on.view();assert.equal(shown.pending,false);assert.equal(shown.state,'on');assert.deepEqual(shown.prefs,prefs);
 const off=harness(never,null,{page:true,initialDevice:{state:'off'}});
 assert.equal(off.view().pending,false);assert.equal(off.view().state,'off');
 const none=harness(never,null,{page:true});assert.equal(none.view().pending,true);
 // Outside the スマホ通知 page (RESOLUTE's screens) a cookie is never read.
 const card=harness(never,null,{initialDevice:{state:'on',prefs}});card.render();
});
// Production check, Dec 10: an "off" device's cookie carries what the member may receive, so its RESOLUTE row is in the first paint
// instead of being inserted about a second later when the check answers.
test('while checking, an off device shows the access from the page\'s cookie',async()=>{
 const never=()=>new Promise(()=>{});
 const off=harness(never,null,{page:true,initialDevice:{state:'off',access:{pro:true,resolute:true,priceAlerts:true}}});
 assert.deepEqual(off.view().access,{pro:true,resolute:true,priceAlerts:true});
 assert.equal(off.view().pending,false);
 // Without a cookie the server's answer for the page (or the default) stands, as before.
 const none=harness(never,null,{page:true,initialAccess:{pro:true,resolute:false}});
 assert.deepEqual(none.view().access,{pro:true,resolute:false});
});
