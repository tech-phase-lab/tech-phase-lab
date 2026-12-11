import {assertSubscription, amountMinor, localPeriod} from './settlement.mjs';
import {periodOfMinor} from './paypal.mjs';
import {missingCheckout} from './stale-checkout.mjs';
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
export const unknownContract = () => ({accessPlan:null,verification:'unavailable',status:null,autoRenew:null,amount:null,currency:null,nextBillingAt:null,accessExpiresAt:null,startedAt:null,paymentMethod:null,payments:null,unavailableFields:['status','amount','nextBillingAt','accessExpiresAt']});
const major = (currency, minor) => currency === 'JPY' ? String(minor) : currency === 'USD' ? (minor / 100).toFixed(2) : null;
const periodOf = (currency, minor) => { try { return periodOfMinor(currency, minor); } catch { return null; } };
const STATUS = {REFUNDED:'refunded',REVERSED:'reversed',DISPUTED:'disputed'};
/** The recorded payments (newest first, at most 12), or null when they could not be read. Never fails the contract. */
async function paymentHistory(store, userId) {
 if (typeof store.payments !== 'function') return null;
 try {
  const rows = await store.payments(userId, 12);
  return rows.flatMap(row => {
   const amount = major(row.currency, row.minor), paidAt = date(row.paidAt);
   return amount && paidAt && Number.isInteger(row.minor) && row.minor > 0
    ? [{paidAt,amount,currency:row.currency,period:periodOf(row.currency,row.minor),status:STATUS[row.adverse] ?? 'paid'}] : [];
  });
 } catch { return null; }
}
/** The card PayPal reports for this subscription, only when PayPal returns it (a PayPal-balance or bank payment has none). */
function paymentMethod(remote) {
 const card = remote?.subscriber?.payment_source?.card;
 const brand = typeof card?.brand === 'string' && /^[A-Z][A-Z_]{1,24}$/.test(card.brand) ? card.brand : null;
 const last4 = typeof card?.last_digits === 'string' && /^\d{4}$/.test(card.last_digits) ? card.last_digits : null;
 return {provider:'paypal',brand:last4 ? brand : null,last4};
}
/** Yearly plan eligibility (owner, Dec 7): true when the member has no recorded Tech Phase PRO payment, false when they have one,
 * null when it could not be read (the checkout itself still enforces the rule: 409 yearly-first-time-only). */
async function yearlyEligible(store, userId) {
 if (typeof store.yearlyEligible !== 'function') return null;
 try { const value = await store.yearlyEligible(userId); return typeof value === 'boolean' ? value : null; } catch { return null; }
}
/** Renewing a bank-paid year (owner, Dec 11; pro-renewal.mjs): true from 30 days before that access ends and after it lapsed (the
 * account page shows 「PROを続ける（年額 ¥29,800）」), false otherwise, null when it could not be read. */
async function bankRenewal(store, userId) {
 if (typeof store.bankRenewal !== 'function') return null;
 try { const value = await store.bankRenewal(userId); return typeof value?.open === 'boolean' ? value.open : null; } catch { return null; }
}
/** Read-only projection. Never reconciles, creates, cancels or grants an entitlement. */
export async function accountContract(deps, userId) {
 const view = await contractView(deps, userId);
 return {...view, yearlyEligible: await yearlyEligible(deps.store, userId), bankRenewal: await bankRenewal(deps.store, userId)};
}
async function contractView({store,paypal,plans,card=null}, userId) {
 const summary=await store.summary(userId);
 const payments=await paymentHistory(store,userId);
 if(!summary.subscription)return {accessPlan:'free',verification:'verified',status:'none',autoRenew:false,amount:null,currency:null,nextBillingAt:null,accessExpiresAt:null,startedAt:null,paymentMethod:null,payments,unavailableFields:[]};
 const local=await store.get(userId,summary.subscription.id);
 // A closed, never-paid checkout ('expired': closed by reserve, recovery or the 72-hour rule) is no contract: nothing can be approved or
 // charged on it. Asking PayPal about it again only failed (production, Dec 8: a FREE member's old monthly checkout showed
 // 「契約の状態を確認できませんでした」 and blocked 申し込む). Only when the member was never charged and nothing is under review.
 if(local?.state==='expired'&&summary.plan!=='pro'&&!summary.reviewRequired&&Array.isArray(payments)&&payments.length===0)
  return {accessPlan:'free',verification:'verified',status:'none',autoRenew:false,amount:null,currency:null,nextBillingAt:null,accessExpiresAt:null,startedAt:null,paymentMethod:null,payments,unavailableFields:[]};
 // PRO yearly paid by bank transfer (018, owner Dec 11): one year, no automatic renewal. Shown like a plan whose renewal is off, with
 // its last day (有効期限) and 自動更新なし; nothing to cancel or change. After the year it is no contract ('none').
 if(local?.provider==='robotpayment-bank'){
  const pro=summary.plan==='pro'&&!summary.reviewRequired;
  return {accessPlan:summary.plan,verification:summary.reviewRequired?'unavailable':'verified',status:summary.reviewRequired?null:pro?'renewal-stopped':'none',autoRenew:false,
   amount:pro?String(local.minor):null,currency:'JPY',period:'year',nextBillingAt:null,accessExpiresAt:pro?date(summary.proExpiresAt):null,
   startedAt:local.rp_anchor_at?new Date(local.rp_anchor_at).toISOString():null,paymentMethod:pro?{provider:'bank',brand:null,last4:null}:null,payments,
   unavailableFields:summary.reviewRequired?['status']:[],reason:summary.reviewRequired?'review-required':null};
 }
 // A ROBOT PAYMENT card contract (provider column from 014; absent on older databases, so PayPal rows take the old path).
 if(local?.provider==='robotpayment'){
  if(!card)return {...unknownContract(),payments};
  try{return (await card.service.account(userId,payments)) ?? {...unknownContract(),payments,verification:'pending',reason:'approval-pending',card:card.service.view(local)};}
  catch{return {...unknownContract(),payments};}
 }
 if(!local?.paypal_id)return {...unknownContract(),payments,verification:'pending',reason:'approval-pending'};
 const interrupted=()=>({...unknownContract(),accessPlan:summary.plan,currency:local.currency,accessExpiresAt:date(summary.proExpiresAt),payments,verification:'pending',reason:'approval-pending'});
 let remote;
 try {remote=await paypal.getDetails(local.paypal_id);}
 catch(error){
  // PayPal no longer knows a checkout that was never approved (authenticated 404 once its approval link lapsed; production, Dec 7):
  // an interrupted checkout too, but only when the ledger shows no payment and no review hold for that row (stale-checkout.mjs).
  if(error?.message==='PAYPAL_SUBSCRIPTION_NOT_FOUND'&&!summary.reviewRequired&&typeof store.deletionContracts==='function'){
   try{
    const row=(await store.deletionContracts(userId)).find(r=>r.id===local.id&&r.user_id===userId);
    if(row&&row.paypal_id===local.paypal_id&&missingCheckout(row,error))return interrupted();
   }catch{}
  }
  return {...unknownContract(),payments};
 }
 try {assertSubscription(local,remote,plans);}catch{return {...unknownContract(),payments};}
 // Opened at PayPal but never approved and never paid (production, Dec 6): an interrupted checkout, not an unconfirmed contract.
 // The same 'pending' as a checkout PayPal never created; nothing is charged unless the member approves it.
 if(remote.status==='APPROVAL_PENDING'&&!remote.billing_info?.last_payment&&!summary.reviewRequired)return interrupted();
 const active=remote.status==='ACTIVE', stopped=remote.status==='CANCELLED', expired=remote.status==='EXPIRED';
 // Suspended/pending/review states must never masquerade as "no contract".
 const status=summary.reviewRequired ? null : active ? 'active' : stopped ? 'renewal-stopped' : expired ? 'none' : null;
 const cycles=remote.plan?.billing_cycles;
 const regular=Array.isArray(cycles) ? cycles.filter(c=>c.tenure_type==='REGULAR') : [];
 const money=regular.length===1 ? regular[0].pricing_scheme?.fixed_price : null;
 const minor=amountMinor(money,local.currency);
 const amount=minor===null ? null : money.value;
 const nextBillingAt=active ? date(remote.billing_info?.next_billing_time) : null;
 const accessExpiresAt=date(summary.proExpiresAt);
 // Billing period of this contract ('month' | 'year'), from its stored price; the amount above is per period.
 return {accessPlan:summary.plan,verification:status ? 'verified':'unavailable',status,autoRenew:active ? true : stopped||expired ? false:null,
  amount,currency:local.currency,period:localPeriod(local),nextBillingAt,accessExpiresAt,
  startedAt:date(remote.start_time),paymentMethod:active||stopped ? paymentMethod(remote) : null,payments,
  unavailableFields:[...(!status?['status']:[]),...(amount===null?['amount']:[]),...(active&&!nextBillingAt?['nextBillingAt']:[]),...(!accessExpiresAt&&status!=='none'?['accessExpiresAt']:[])],
  reason:summary.reviewRequired?'review-required':status?null:'provider-state-unconfirmed'};
}
