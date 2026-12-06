import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {enablePushDevice, refusedAsTaken, PUSH_DEVICE_TAKEN, PushEnableError} from '../lib/research/push-subscribe.ts';

// Dec 6 (owner's iPhone, PRO bought in ROBOT PAYMENT test mode): 「オンにする」 → 「接続できませんでした」. The monitor logged
// push-action-refused register device-owned-by-another-member: the phone's push subscription had been registered by another account.
const key=Uint8Array.from([4,1,2,3]);
const taken=()=>Object.assign(new Error('接続できませんでした。もう一度お試しください。'),{refusal:PUSH_DEVICE_TAKEN});
function rig(registerAnswers){
 const log=[];const reports=[];let n=0;
 let held={endpoint:'old',unsubscribe:async()=>{log.push('unsubscribe:old');held=null;return true;}};
 const registration={pushManager:{getSubscription:async()=>held,subscribe:async()=>{n++;log.push('subscribe');held={endpoint:`new${n}`,unsubscribe:async()=>{log.push(`unsubscribe:new${n}`);held=null;return true;}};return held;}}};
 const run=()=>enablePushDevice({prepare:async()=>registration,key,register:async s=>{log.push(['register',s.endpoint]);const a=registerAnswers.shift();if(a instanceof Error)throw a;return a;},
  subscribed:s=>log.push(['subscribed',s.endpoint]),wait:async()=>{},report:r=>reports.push(r)});
 return {log,reports,run};
}
test('a device another account registered gets a new subscription and is registered for the signed-in member', async () => {
 const r=rig([taken(),{registered:true}]);
 const out=await r.run();
 assert.equal(out.subscription.endpoint,'new1');assert.deepEqual(out.result,{registered:true});assert.equal(out.attempts,1);
 assert.deepEqual(r.log,[['subscribed','old'],['register','old'],'unsubscribe:old','subscribe',['subscribed','new1'],['register','new1']]);
 assert.deepEqual(r.reports,[]);
});
test('the new subscription is tried once; a second refusal is shown as before and other refusals are not retried', async () => {
 const twice=rig([taken(),taken()]);
 await assert.rejects(twice.run(),e=>!(e instanceof PushEnableError)&&e.refusal===PUSH_DEVICE_TAKEN&&/接続できませんでした/.test(e.message));
 assert.equal(twice.log.filter(x=>x==='subscribe').length,1);
 const other=rig([Object.assign(new Error('x'),{refusal:'expired-membership'})]);
 await assert.rejects(other.run(),e=>e.refusal==='expired-membership');
 assert.deepEqual(other.log,[['subscribed','old'],['register','old']]);
});
test('only the monitor refusal code counts as "taken"', () => {
 assert.equal(refusedAsTaken(taken()),true);
 assert.equal(refusedAsTaken(new Error(PUSH_DEVICE_TAKEN)),false);
 assert.equal(refusedAsTaken({refusal:'subscription-mismatch'}),false);
 assert.equal(refusedAsTaken(null),false);
});
test('the page passes the monitor refusal code on with the error, keeping the message text', () => {
 const src=readFileSync(new URL('../app/research/notification-settings.tsx',import.meta.url),'utf8');
 assert.match(src,/throw Object\.assign\(new Error\(refusalMessage\(result\?\.error\) \?\? t\("接続できませんでした。もう一度お試しください。", "Unable to connect\. Please try again\."\)\),\s*\{ refusal: typeof result\?\.error === "string" \? result\.error : undefined \}\)/);
});
test('the status line fits on one line: 「状態を確認できません」 / "Status unavailable"', () => {
 const src=readFileSync(new URL('../app/research/notification-page-view.tsx',import.meta.url),'utf8');
 assert.match(src,/state === "unavailable" \|\| state === "unknown" \? t\("状態を確認できません", "Status unavailable"\)/);
 assert.doesNotMatch(src,/通知の状態を確認できませんでした。/);
});
