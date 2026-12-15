import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {healDue,settledDeviceState} from '../lib/research/device-settle.ts';

// Dec 15 (owner, RESOLUTE 終値アラート): 「オフになってますって表示が少し出てすぐに消えたぞ」. The iPhone home-screen app had dropped the push
// subscription, the check answered "off", onState told the screen "off" (banner shown), and the quiet re-registration turned it "on".
// Replays the card's state sequence through the same helpers the component uses and records what onState hears.
function replay({wasOn,permission='granted',check,heal}){
 const reported=[];let state='checking',key='',healed=false,healing=false;
 const report=()=>{const view=settledDeviceState(state,healDue({state,key,wasOn,healed,permission})||healing);if(view!=='checking')reported.push(view);return view;};
 report();
 key='BPublicKey';state=check;report(); // inspect(): no subscription (or the server no longer knows it) -> "off"
 if(healDue({state,key,wasOn,healed,permission})){healed=true;healing=true;report();state=heal;report();healing=false;report();}
 return reported;
}

test('heal path: a device that was on and lost its subscription never reports "off" before it is on again',()=>{
 const reported=replay({wasOn:true,check:'off',heal:'on'});
 assert.ok(!reported.includes('off'),JSON.stringify(reported));
 assert.equal(reported.at(-1),'on');
 // A failed re-registration settles on "unknown" (verify registration), as before; still no "off" flash.
 const failed=replay({wasOn:true,check:'off',heal:'unknown'});
 assert.ok(!failed.includes('off'));assert.equal(failed.at(-1),'unknown');
});

test('no-subscription path: a device that really is off reports "off" once and stays off',()=>{
 assert.deepEqual(replay({wasOn:false,check:'off'}),['off']);
 // Permission no longer granted: no re-registration can run, so "off" is the settled state.
 assert.deepEqual(replay({wasOn:true,permission:'default',check:'off'}),['off']);
 // Already tried once this visit: a later "off" is real.
 assert.equal(healDue({state:'off',key:'k',wasOn:true,healed:true,permission:'granted'}),false);
 // Before the public key is known (check not finished) nothing is due.
 assert.equal(healDue({state:'off',key:'',wasOn:true,healed:false,permission:'granted'}),false);
});

test('other states pass through unchanged',()=>{
 for(const s of ['on','unknown','blocked','unsupported','unavailable','sign-in','pro-required','checking'])assert.equal(settledDeviceState(s,true),s);
 assert.equal(settledDeviceState('off',false),'off');
});

test('the card reports and remembers only the settled state (RESOLUTE banner and Tech Phase page share it)',()=>{
 const src=readFileSync(new URL('../app/research/notification-settings.tsx',import.meta.url),'utf8');
 assert.match(src,/const view: State = settledDeviceState\(state, healPending \|\| healing\);/);
 assert.match(src,/if \(view !== "checking"\) onState\?\.\(view\);/);
 assert.doesNotMatch(src,/onState\?\.\(state\)/);
 assert.match(src,/localStorage\.setItem\(DEVICE_KEY, view\)/);
 assert.match(src,/const shownState: State = view === "checking"/);
 assert.match(src,/if \(!healPending \|\| busy\) return;\s*healed\.current = true; setHealing\(true\);/);
 const screen=readFileSync(new URL('../app/resolute/notifications-screen.tsx',import.meta.url),'utf8');
 assert.match(screen,/deviceState==="off"\?/);
});
