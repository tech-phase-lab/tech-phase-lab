import {assertSubscription} from './settlement.mjs';
import {missingCheckout, neverAttached, unapprovedCheckout} from './stale-checkout.mjs';

export const unknownDeletionCheck = () => ({verification:'unavailable',autoRenew:null,reason:'contract-unverified',proAccessLostAtDeletion:null});
const fingerprint = rows => JSON.stringify(rows.map(r=>[r.id,r.user_id,r.paypal_id,r.currency,r.state,r.updated_at,r.provider??null,r.rp_first_gid??null,r.has_payments??null,r.held??null]));
/** A card checkout that never got its first charge, left longer than this, is abandoned (erase_member removes it). */
export const CARD_ABANDONED_MS = 24 * 3600000;

/** A ROBOT PAYMENT card contract, read from the ledger (only kickbacks change it). 'CARD_ACTIVE': it can still charge, and with the
 * link method only the member can stop it, on ROBOT PAYMENT's stop form (「PROを解約する」 shows the numbers); its stop kickback
 * (rst=4) then closes it here. 'CANCELLED': closed, or never charged and abandoned. Anything else: not confirmed. */
export function cardContractState(row, now = Date.now()) {
 if(['cancelled','expired'].includes(row.state))return 'CANCELLED';
 if(!row.rp_first_gid){
  const created=Date.parse(row.created_at instanceof Date?row.created_at.toISOString():String(row.created_at??''));
  return row.state==='creating'&&Number.isFinite(created)&&now-created>CARD_ABANDONED_MS?'CANCELLED':'unknown';
 }
 return ['active','suspended'].includes(row.state)?'CARD_ACTIVE':'unknown';
}

/** Read-only evidence for the deletion workflow, NOT permission to delete.
 * Examine historical contracts too: the account card intentionally selects one.
 * A future deletion worker must fence new checkouts and repeat this check.
 */
export async function accountDeletionCheck({store,paypal,plans,now=Date.now,bankWaiting=null}, userId) {
 try {
  const rows=await store.deletionContracts(userId);
  if(!Array.isArray(rows)||rows.length>20||rows.some(r=>r.user_id!==userId))return unknownDeletionCheck();
  let active=false,unconfirmed=false,card=false,pending=false;
  // Bounded concurrency; never include provider data or IDs in the response.
  for(let start=0;start<rows.length;start+=5){
   const states=await Promise.all(rows.slice(start,start+5).map(async local=>{
    if(local.provider==='robotpayment')return cardContractState(local,now());
    // PRO paid by bank transfer (018): one year, never renews, nothing to stop.
    if(local.provider==='robotpayment-bank')return 'CANCELLED';
    // Never attached to PayPal (the create failed or its answer was lost before the member saw an approval link): nothing to stop.
    // A failed create that a later checkout already closed ('expired' by reserve, #1203) is the same: nothing to stop (Dec 6).
    if(!local.paypal_id)return local.state==='expired'||neverAttached(local,now())?'CANCELLED':'unknown';
    const decide=unapproved=>unapproved==='abandoned'?'CANCELLED':unapproved==='pending'?'CHECKOUT_PENDING':null;
    let remote;
    // PayPal no longer knows an unapproved, unpaid checkout once its approval link has lapsed (authenticated 404, Dec 7): the same
    // rule as APPROVAL_PENDING. Any other failure, or a 404 for a row that was approved, paid or held, stays 'unknown'.
    try{remote=await paypal.get(local.paypal_id);}catch(error){return decide(missingCheckout(local,error,now()))??'unknown';}
    try{assertSubscription(local,remote,plans);}catch{return 'unknown';}
    // Opened at PayPal but never approved or paid (stale-checkout.mjs): nothing to stop; inside the approval window, wait.
    return decide(unapprovedCheckout(local,remote,now()))??remote.status;
   }));
   active ||= states.includes('ACTIVE');
   card ||= states.includes('CARD_ACTIVE');
   pending ||= states.includes('CHECKOUT_PENDING');
   unconfirmed ||= states.some(state=>!['ACTIVE','CARD_ACTIVE','CANCELLED','EXPIRED','CHECKOUT_PENDING'].includes(state));
  }
  // A PRO bank order still waiting for money (受付 in, deadline ahead): it can still become PRO, so deletion waits (erase_member refuses it).
  if(typeof bankWaiting==='function'){try{if(await bankWaiting(userId))pending=true;}catch{unconfirmed=true;}}
  const summary=await store.summary(userId);
  const latest=await store.deletionContracts(userId);
  if(fingerprint(rows)!==fingerprint(latest))return unknownDeletionCheck();
  const until=summary.proExpiresAt;
  const expiry=typeof until==='string'&&Number.isFinite(Date.parse(until))?new Date(until).toISOString():null;
  // A card contract cannot be cancelled for the member here (link method): deletion waits until the member has stopped it.
  if(card&&!unconfirmed&&summary.reviewRequired!==true)return {verification:'verified',autoRenew:true,reason:'card-stop-required',proAccessLostAtDeletion:expiry};
  if(card)return unknownDeletionCheck();
  if(active)return {verification:'verified',autoRenew:true,reason:'auto-renew-active',proAccessLostAtDeletion:expiry};
  if(unconfirmed||summary.reviewRequired===true)return unknownDeletionCheck();
  // A PayPal checkout opened in the last few hours and not yet approved: it can still become a contract, so deletion waits.
  if(pending)return {verification:'verified',autoRenew:false,reason:'checkout-pending',proAccessLostAtDeletion:expiry};
  return {verification:'verified',autoRenew:false,reason:'no-renewing-contract',proAccessLostAtDeletion:expiry};
 }catch{return unknownDeletionCheck();}
}
