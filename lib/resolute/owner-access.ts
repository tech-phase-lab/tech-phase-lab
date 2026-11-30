import { HQ_AUDIT_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../membership/entitlements.ts';

export const OWNER_ISSUER = 'https://clerk.techphase.app';
export const OWNER_ORIGIN = 'https://techphase.app';
export type OwnerAccess = Readonly<{userId:string; until:number}>;
const issued = new WeakSet<object>();
function issue(userId:string, until:number):OwnerAccess {
  const grant=Object.freeze({userId,until}); issued.add(grant); return grant;
}
/** Claims must already be signature/issuer/audience/time verified by the backend. */
export function ownerAccessFromVerifiedSession(claims:Record<string,unknown>,now=Date.now()):OwnerAccess|undefined {
  const fva=claims.fva;
  if(claims.sub!==PRODUCTION_OWNER_ACCOUNT_ID || claims.iss!==OWNER_ISSUER || claims.azp!==OWNER_ORIGIN ||
    !Array.isArray(fva)||fva.length!==2||typeof fva[1]!=='number'||!Number.isFinite(fva[1])||fva[1]<0||
    typeof claims.exp!=='number'||!Number.isFinite(claims.exp)||claims.exp*1000<=now)return undefined;
  return issue(PRODUCTION_OWNER_ACCOUNT_ID,Math.min(claims.exp*1000,now+60000));
}
/** Background jobs have no browser session. Re-read the production Clerk user on each run/send. */
export function ownerAccessFromVerifiedAccount(user:unknown,production:boolean,now=Date.now()):OwnerAccess|undefined {
  if(!production||!user||typeof user!=='object')return undefined;
  const u=user as {id?:unknown;twoFactorEnabled?:unknown;banned?:unknown;locked?:unknown};
  if(u.id!==PRODUCTION_OWNER_ACCOUNT_ID||u.twoFactorEnabled!==true||u.banned!==false||u.locked!==false)return undefined;
  return issue(PRODUCTION_OWNER_ACCOUNT_ID,now+60000);
}
export function hasOwnerAccess(grant:OwnerAccess|undefined,userId:string,now=Date.now()):boolean {
  return !!grant&&issued.has(grant)&&grant.userId===userId&&userId===PRODUCTION_OWNER_ACCOUNT_ID&&grant.until>now;
}
/** This is an access exception, not a purchase or a synthetic subscription. */
export function ownerAccessSnapshot(grant:OwnerAccess|undefined,userId:string) {
  if(!hasOwnerAccess(grant,userId))throw new Error('Owner access unavailable');
  return {productId:'resolute_v1' as const,asOf:new Date().toISOString(),accessBasis:'owner' as const,
    use:{status:'owner' as const,startsAt:null,expiresAt:null},
    alerts:{status:'owner' as const,startsAt:null,expiresAt:null},
    canUseTools:true,canReceiveNotifications:true};
}

/* HQ audit account (owner, Nov 30): RESOLUTE as a paying member sees it, so HQ can audit every member screen on production.
 * A member-level access exception only, never an owner grant: hasOwnerAccess() refuses it (separate registry, other account),
 * so owner pages, owner news picks, RIZEL review, the AI check, notification preview and payment audit stay closed. Like the owner
 * exception it is not a purchase and writes no purchase rows. Production Clerk only (issuer and origin are checked), and it reaches
 * only the account's own data: every store compares the grant's account with the signed-in one. No 2FA requirement, as for members. */
const audited = new WeakSet<object>();
function issueAudit(until:number):OwnerAccess {
  const grant=Object.freeze({userId:HQ_AUDIT_ACCOUNT_ID,until}); audited.add(grant); return grant;
}
/** Claims must already be signature/issuer/audience/time verified by the backend. */
export function hqAuditAccessFromVerifiedSession(claims:Record<string,unknown>,now=Date.now()):OwnerAccess|undefined {
  if(claims.sub!==HQ_AUDIT_ACCOUNT_ID || claims.iss!==OWNER_ISSUER || claims.azp!==OWNER_ORIGIN ||
    typeof claims.exp!=='number'||!Number.isFinite(claims.exp)||claims.exp*1000<=now)return undefined;
  return issueAudit(Math.min(claims.exp*1000,now+60000));
}
/** Background jobs: the production Clerk user, re-read on each run/send (a banned or locked account gets nothing). */
export function hqAuditAccessFromVerifiedAccount(user:unknown,production:boolean,now=Date.now()):OwnerAccess|undefined {
  if(!production||!user||typeof user!=='object')return undefined;
  const u=user as {id?:unknown;banned?:unknown;locked?:unknown};
  if(u.id!==HQ_AUDIT_ACCOUNT_ID||u.banned!==false||u.locked!==false)return undefined;
  return issueAudit(now+60000);
}
export function hasHqAuditAccess(grant:OwnerAccess|undefined,userId:string,now=Date.now()):boolean {
  return !!grant&&audited.has(grant)&&grant.userId===userId&&userId===HQ_AUDIT_ACCOUNT_ID&&grant.until>now;
}
/** Member-level RESOLUTE access without a purchase: the owner exception or the HQ audit exception. Use it for member tools and
 * the member's own data only; owner-only features keep hasOwnerAccess() / isOwnerAccount(). */
export function hasMemberAccess(grant:OwnerAccess|undefined,userId:string,now=Date.now()):boolean {
  return hasOwnerAccess(grant,userId,now)||hasHqAuditAccess(grant,userId,now);
}
/** What a member with active use and alert rights sees, marked as the audit exception (no purchase dates exist). */
export function hqAuditAccessSnapshot(grant:OwnerAccess|undefined,userId:string) {
  if(!hasHqAuditAccess(grant,userId))throw new Error('HQ audit access unavailable');
  return {productId:'resolute_v1' as const,asOf:new Date().toISOString(),accessBasis:'hq_audit' as const,
    use:{status:'active' as const,startsAt:null,expiresAt:null},
    alerts:{status:'active' as const,startsAt:null,expiresAt:null},
    canUseTools:true,canReceiveNotifications:true};
}
