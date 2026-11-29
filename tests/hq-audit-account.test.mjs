import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
import {HQ_AUDIT_ACCOUNT_ID, isHqAuditAccount, isOwnerAccount, resolveAdmin} from '../lib/membership/entitlements.ts';

test('the HQ audit account is exact and is never an owner or administrator',()=>{
 assert.equal(isHqAuditAccount(HQ_AUDIT_ACCOUNT_ID),true);
 for(const id of ['', null, undefined, 'user_other', HQ_AUDIT_ACCOUNT_ID+'x', HQ_AUDIT_ACCOUNT_ID.toLowerCase()])assert.equal(isHqAuditAccount(id),false);
 assert.equal(isOwnerAccount(HQ_AUDIT_ACCOUNT_ID),false);
 assert.equal(resolveAdmin(HQ_AUDIT_ACCOUNT_ID,{}),false);
});

test('the HQ audit account sees PRO without billing, with no owner or admin rights, in every environment',async()=>{
 let source=readFileSync(new URL('../lib/membership/server.ts',import.meta.url),'utf8')
  .replace('import "server-only";','')
  .replace('import {liveMembership} from "@/services/tech-phase-billing/live-membership.mjs";','const liveMembership=async()=>{globalThis.__hq.calls++;return globalThis.__hq.live;};')
  .replace('import { cache } from "react";','const cache=fn=>fn;')
  .replace('import { auth, clerkClient } from "@clerk/nextjs/server";','const auth=async()=>globalThis.__hq.session;const clerkClient=async()=>({users:{getUser:async()=>globalThis.__hq.user}});');
 for(const name of ['entitlements','admin-mfa'])source=source.replace(`"./${name}"`,JSON.stringify(new URL(`../lib/membership/${name}.ts`,import.meta.url).href));
 const {code}=await transform(source,{loader:'ts',format:'esm'});
 const {getMembership}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const keys=['CLERK_SECRET_KEY','NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY','TECH_PHASE_REQUIRE_ADMIN_MFA','VERCEL_ENV'];
 const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 try {
  for (const env of ['production','preview','development']) {
   Object.assign(process.env,{CLERK_SECRET_KEY:'fixture',NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:'fixture',TECH_PHASE_REQUIRE_ADMIN_MFA:'true',VERCEL_ENV:env});
   const state=globalThis.__hq={calls:0,live:{plan:'free',accessExpiresAt:0},session:{userId:HQ_AUDIT_ACCOUNT_ID,sessionClaims:{}},user:{twoFactorEnabled:false,privateMetadata:{hqAudit:true}}};
   const member=await getMembership();
   assert.equal(member.plan,'pro');assert.equal(member.isAdmin,false);assert.equal(member.ownerMode,false);assert.equal(member.ownerAccount,false);
   assert.equal(member.canTest,false);assert.equal(member.testing,false);assert.ok(member.accessExpiresAt>Date.now());assert.equal(state.calls,0);
   // Any other account still goes through live billing, even with the same metadata.
   state.session={userId:'user_other',sessionClaims:{}};
   const other=await getMembership();
   assert.equal(other.plan,'free');assert.equal(other.ownerMode,false);assert.equal(state.calls,1);
  }
 } finally {
  for(const k of keys){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}
  delete globalThis.__hq;
 }
});
