import { createHash } from 'node:crypto';
import { isGuest } from './guest.mjs';
import { paypalEnvironment } from './paypal-environments.mjs';
import { approvalUrl } from './paypal.mjs';
import { CARD_CHANGE_URL, RESOLUTE_RENEWAL_ACTP, STOP_URL, bankFormFields, bankPayBy, kickbackOutcome, noticeKey, oneTimeFormFields, parseKickback, parseOrderCode, resoluteAutoFormFields, searchPayment } from './robot-payment.mjs';
import { primaryEmail } from './renewal.mjs';
import { addYear, consentTime, identity, input, quote, sameQuote, verifyOrder, reject, minorUnits, PaymentError } from './policy.mjs';
import { CARD_PLAN_OPEN } from './card-renewal-store.mjs';
// The price was fixed when the order was created (see quote); fall back to now for rows without a creation time.
const pricedAt = (order, now) => { const at=Date.parse(order.created_at); return Number.isFinite(at) && at <= now ? at : now; };
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
// The vault (saved PayPal) PayPal returns with a capture: payment_source.paypal.attributes.vault {id,status,customer.id}.
export function savedPaypal(...sources) {
  for (const source of sources) {
    const v = source?.payment_source?.paypal?.attributes?.vault;
    if (v?.status === 'VAULTED' && typeof v.id === 'string') return { id: v.id, customer: typeof v.customer?.id === 'string' ? v.customer.id : null };
  }
  return null;
}
// A definite PayPal refusal of the order request (4xx, including 403 "not permitted"; not 401, timeouts, in-progress or rate limits).
const savingRefused = e => e instanceof PaymentError && e.code === 'PAYPAL_UNAVAILABLE' && e.detail?.stage === 'POST /v2/checkout/orders' &&
  Number.isInteger(e.detail.status) && e.detail.status >= 400 && e.detail.status < 500 && ![401, 408, 409, 429].includes(e.detail.status);
function logRenewalFallback(e) {
  try { console.error(JSON.stringify({ event:'RESOLUTE_AUTO_RENEWAL_FALLBACK', paypal:e.detail })); } catch { /* logging never changes the answer */ }
}
// renewals/autoRenewal: RESOLUTE automatic renewal by PayPal (renewal-store.mjs). autoRenewal() is the server flag
// RESOLUTE_AUTO_RENEWAL_ENABLED; while it is off no order asks PayPal to save a payment method (owner, Dec 13: it stays off,
// PayPal Vault is not approved). Stopping a plan that already exists stays possible whatever the flag says.
// cardRenewals/cardAutoRenewal: RESOLUTE bought by card renews yearly through ROBOT PAYMENT's automatic billing (owner order Dec 13;
// card-renewal-store.mjs). cardAutoRenewal() is the server flag RESOLUTE_CARD_AUTO_RENEWAL_ENABLED, separate from PayPal's. While it
// is on, every RESOLUTE card first purchase registers the yearly automatic billing, as the terms say; if 041 is not applied the card
// order is refused rather than sold without it. While it is off, card orders are one-time payments as before.
// cardApi: robotPaymentApi() (the stop API through the registered-IP transport); without it the buyer stops on ROBOT PAYMENT's stop
// form with the two numbers we show, and its stop notice ends the plan here.
export function paymentEngine({ store, paypal, merchantId, getUser, now = Date.now, environment = 'sandbox', canCharge = () => true, allowGuest = () => false, recovery = null, renewals = null, autoRenewal = () => false, card = null, memberReceipts = () => false, cardRenewals = null, cardAutoRenewal = () => false, cardApi = null }) {
  const isCard = order => order?.quote?.provider === 'robotpayment';
  // Bank transfer (ROBOT PAYMENT バンクチェック, owner pack resolute-bank-1209): RESOLUTE, members, Japanese, yen only.
  const isBank = order => order?.quote?.provider === 'robotpayment-bank';
  const bankOn = () => Boolean(card?.enabled && card.bank && card.mode !== 'token' && !sandbox && store.bankReady);
  // Card without an account (owner pack resolute-paysheet-1209 §3): guest checkout on, card on, and 037 applied (the address typed on
  // ROBOT PAYMENT's form is kept there). Who may see it (ROBOT_PAYMENT_AUDIENCE=everyone) is decided by the web layer, as for members.
  const guestCardOn = async () => Boolean(card?.enabled && card.mode !== 'token' && !sandbox && allowGuest() &&
    typeof store.guestCardReady === 'function' && await store.guestCardReady());
  const sha = v => createHash('sha256').update(v).digest('hex');
  // The same address rules as 037's check (guest_card_buyers.email).
  const guestAddress = v => { const a = typeof v === 'string' ? v.trim() : '';
    return a.length >= 6 && a.length <= 254 && !/[\s<>"(),;:\\]/.test(a) && /^[^@]+@[^@]+\.[A-Za-z]{2,63}$/.test(a) ? a : null; };
  const safeFlag = async (order, code) => { try { await store.flag(order, code); } catch { /* the payment itself is recorded */ } };
  // The address from ROBOT PAYMENT's notice, kept for the guest receipt and the claim link. A missing or unstorable address is
  // flagged for the owner; it never stops the payment from being recorded (the money was taken).
  async function keepGuestBuyer(order, email) {
    if (!email) { await safeFlag(order, 'GUEST_CARD_EMAIL_MISSING'); return; }
    try { await store.guestCardBuyer(order, email, sha(email.toLowerCase())); }
    catch { await safeFlag(order, 'GUEST_CARD_EMAIL_UNSTORED'); }
  }
  // Same address bought before, or waits on a bank transfer (bank-pl-1209 A-5 idea): the payment stands, the owner is told.
  async function sameBuyerCheck(order, email) {
    try {
      const lower = email.toLowerCase();
      let same = await store.sameBuyerPaid(order.id, sha(lower), [...new Set([sha(email), sha(lower)])]);
      if (!same && typeof store.bankWaitingUsers === 'function') {
        const users = await store.bankWaitingUsers(now(), 10);
        const found = await Promise.allSettled(users.map(async id => primaryEmail(await getUser(id))?.toLowerCase() === lower));
        same = found.some(r => r.status === 'fulfilled' && r.value === true);
      }
      if (same) await safeFlag(order, 'GUEST_CARD_SAME_EMAIL');
    } catch { await safeFlag(order, 'GUEST_CARD_SAME_EMAIL_UNCHECKED'); }
  }
  const selected=paypalEnvironment(environment), sandbox=environment === 'sandbox';
  const requireSales=()=>{ if (!canCharge()) reject('PAYMENT_DISABLED',503); };
  async function buyer(userId) {
    if (isGuest(userId)) {
      if (sandbox || !allowGuest()) reject('AUTH_REQUIRED',401);
      return {userId,pro:false,proUntil:null};
    }
    return member(userId);
  }
  async function member(userId) { const m = identity(await getUser(userId), now()); if(m.userId !== userId) reject('AUTH_REQUIRED',401); return m; }
  async function owned(userId,id) {
    if(isGuest(userId) && (sandbox || !allowGuest())) reject('AUTH_REQUIRED',401);
    if(!uuid(id)) reject('INVALID_PAYMENT_INPUT',400);
    const order = await store.get(id); if(!order || (order.user_id !== userId && !(isGuest(userId) && order.guest_id === userId))) reject('ORDER_NOT_FOUND',404); return order;
  }
  async function settle(order, remote) {
    try { return await store.paid(order,verifyOrder(order,remote,merchantId,true)); }
    catch(e) { if(e instanceof PaymentError) await store.flag(order,e.code); throw e; }
  }
  // Never lets a renewal problem fail or undo a verified purchase: without a saved PayPal the member simply
  // gets the renewal notice and renews by hand.
  async function enroll(order, ...sources) {
    if(!renewals || order.auto_renewal_offered !== true) return;
    try {
      const vault=savedPaypal(...sources);
      if(vault) await renewals.enroll(order.id,vault,now());
      else await store.flag(order,'AUTO_RENEWAL_NOT_SAVED');
    } catch { try { await store.flag(order,'AUTO_RENEWAL_ENROLL_FAILED'); } catch { /* the payment itself is settled */ } }
  }
  const renewalFlag = order => order.auto_renewal_offered === true ? { autoRenewal:true } : {};
  // A paid card first purchase that registered ROBOT PAYMENT's yearly automatic billing: keep its numbers as the renewal plan. A
  // problem here never fails or undoes the purchase (the money was taken); the owner is told and the buyer gets the notices by hand.
  async function enrollCard(order,gid,auto) {
    if(!cardRenewals || !order.quote?.cardRenewal) return;
    if(!auto?.acid) { await safeFlag(order,'CARD_AUTO_RENEWAL_NOT_REGISTERED'); return; }
    if((auto.actp != null && auto.actp !== RESOLUTE_RENEWAL_ACTP) || (auto.acam != null && auto.acam !== order.quote.cardRenewal.minor)) await safeFlag(order,'CARD_AUTO_RENEWAL_TERMS_DIFFER');
    try { if(await cardRenewals.enroll(order.id,{ gid,acid:auto.acid,acam:auto.acam ?? null },now()) === 'not-eligible') await safeFlag(order,'CARD_AUTO_RENEWAL_NOT_SAVED'); }
    catch { await safeFlag(order,'CARD_AUTO_RENEWAL_ENROLL_FAILED'); }
  }
  // One card result (kickback or the buyer's return), applied once: rst 1 = paid, 2 = refused. Amount and order are checked.
  // auto: the automatic-billing fields of the result (自動課金番号 acid, cycle actp, fee acam), when the order registered it.
  async function settleCard(order,gid,rst,total,auto=null) {
    if(rst === 2) { await store.cardDeclined(order); return 'processed'; }
    if(rst !== 1) reject('INVALID_KICKBACK',400);
    if(order.quote.currency !== 'JPY' || total !== order.quote.minor) { await store.flag(order,'CARD_AMOUNT_MISMATCH'); reject('PAYMENT_MISMATCH'); }
    const captureId=`RP${gid}`;
    if(order.state === 'paid') { if(order.capture_id !== captureId) { await store.flag(order,'CARD_SECOND_PAYMENT'); reject('PAYMENT_MISMATCH'); } if(auto?.acid) await enrollCard(order,gid,auto); return 'duplicate'; }
    const current=await store.cardCapture(order,now());
    if(current.state !== 'capturing') { await store.flag(order,'CARD_PAYMENT_AFTER_CLOSE'); return 'review-required'; }
    const state=await store.paid(current,{ captureId,paidAt:new Date(now()).toISOString() });
    if(state === 'paid' || state === 'already-paid') await enrollCard(current,gid,auto);
    return state === 'already-paid' ? 'duplicate' : state === 'paid' ? 'processed' : 'review-required';
  }
  // ROBOT PAYMENT's automatic-billing notice for a RESOLUTE card plan (自動課金結果通知): the yearly renewal was charged, failed (it
  // retries 7 days later), failed for good, or the billing was stopped. We only record what ROBOT PAYMENT did; nothing here charges.
  async function cardAutomatic(k) {
    if(!cardRenewals || !(await cardRenewals.ready())) reject('INVALID_KICKBACK',400);
    const plan=await cardRenewals.byOrder(k.order.id);
    if(!plan || plan.rp_acid !== k.acid) reject('ORDER_NOT_FOUND',404);
    const key=noticeKey(k), outcome=kickbackOutcome(k), time=now();
    if(await cardRenewals.seen(key)) return 'duplicate';
    if(outcome !== 'renewed') return cardRenewals.record(plan,key,outcome,{},time);
    if(!Number.isInteger(k.total)) { await safeFlag({ id:plan.order_id,user_id:plan.user_id },'CARD_RENEWAL_AMOUNT_MISSING'); }
    // The terms' renewal fee for this buyer now (PRO members: the member price), in yen as every card order.
    let m;
    try { m=identity(await getUser(plan.user_id),time); } catch { m={ userId:plan.user_id,pro:false,proUntil:null }; }
    const expected=quote('renewal','ja',m,{ use:true },time);
    const charged=Number.isInteger(k.total) ? k.total : plan.card_minor;
    const started=await cardRenewals.renewalOrder(plan,k.gid,()=>({ ...expected,minor:charged,value:String(charged),termsConsentAt:plan.consent_at }),time);
    // Not yet received into an account: no access to extend. Recorded for the owner (refund or connect by hand).
    if(started.guest) return cardRenewals.record(plan,key,'renewed',{ amount:charged,review:'CARD_RENEWAL_GUEST_UNCLAIMED' },time);
    if(charged !== expected.minor) await safeFlag(started.order,'CARD_RENEWAL_PRICE_DIFFERS');
    const state=await store.paid(started.order,{ captureId:`RP${k.gid}`,paidAt:new Date(time).toISOString() });
    if(state === 'paid' || state === 'already-paid') { await cardRenewals.record(plan,key,'renewed',{ renewalOrderId:started.order.id,amount:charged },time); return started.repeated ? 'duplicate' : 'processed'; }
    await cardRenewals.record(plan,key,'renewed',{ renewalOrderId:started.order.id,amount:charged,review:'CARD_RENEWAL_HELD' },time);
    return 'review-required';
  }
  /** Card automatic renewal is on and 041 applied (cardCreate refuses a first card purchase otherwise, see paymentEngine). */
  const cardRenewalOn = async () => Boolean(cardAutoRenewal() && cardRenewals && await cardRenewals.ready());
  /** A member whose card plan can still charge does not renew by hand (no double charge for the same year). */
  async function noManualRenewalWhileCard(userId,kind) {
    if(kind !== 'renewal' || !cardRenewals || isGuest(userId) || !(await cardRenewals.ready())) return;
    const plan=await cardRenewals.ofUser(userId);
    if(plan && CARD_PLAN_OPEN.includes(plan.state)) reject('CARD_AUTO_RENEWAL_ACTIVE',409);
  }
  // What the account page shows for a card plan. state uses the same words as the PayPal plan (the account deletion reads them):
  // a plan ROBOT PAYMENT can still charge is 'active', even while a stop is asked and not yet confirmed.
  function cardView(plan) {
    const open=CARD_PLAN_OPEN.includes(plan.state);
    const state=open ? 'active' : plan.state;
    const stopUrl=card?.storeId ? `${STOP_URL}?aid=${card.storeId}` : null, changeUrl=card?.storeId ? `${CARD_CHANGE_URL}?aid=${card.storeId}` : null;
    return { available:open,enabled:open,state,nextRenewalAt:plan.next_renewal_at,method:'card',
      card:{ amount:plan.card_minor,retrying:plan.state === 'retrying',stopRequested:plan.state === 'stop_requested',paymentNumber:plan.rp_gid,autoChargeNumber:plan.rp_acid,
        stopUrl:open ? stopUrl : null,changeUrl:open ? changeUrl : null,stopApi:Boolean(cardApi?.available) } };
  }
  // A saved-PayPal plan is charged only while RESOLUTE_AUTO_RENEWAL_ENABLED is on. While it is off the account page must never say
  // 自動更新 オン (audit resolute-promise-1213 #1): no toggle; state stays as recorded for the account deletion check.
  const paypalView = view => autoRenewal() ? view : { ...view,available:false,enabled:false };
  // One bank notice. 受付 (ap=BANK) only records the account and deadline: it never grants. 入金 (ap=BAN_SAL) grants on mf=1 (match)
  // or mf=3 (more than asked, flagged); mf=2 (less) records and flags only. A bank notice for any other order (e.g. a card order's
  // code sent to the bank form) is flagged and never grants. The amount ROBOT PAYMENT reports must be the amount we priced.
  async function settleBank(order,k) {
    if(!order || !isBank(order)) { await store.flag(order ?? null,'BANK_NOTICE_FOR_OTHER_ORDER'); reject('PAYMENT_MISMATCH'); }
    if(k.stage === 'accepted' && k.rst === 2) return store.bankRefused(order);
    if(k.rst !== 1) { await store.flag(order,'BANK_DEPOSIT_FAILED'); return 'review-required'; }
    if(order.quote.currency !== 'JPY' || k.total !== order.quote.minor) { await store.flag(order,'BANK_AMOUNT_MISMATCH'); reject('PAYMENT_MISMATCH'); }
    if(k.stage === 'accepted') return store.bankAccepted(order,k,now());
    const captureId=`RB${k.gid}`;
    if(order.state === 'paid') { if(order.capture_id !== captureId) { await store.flag(order,'BANK_SECOND_PAYMENT'); reject('PAYMENT_MISMATCH'); } return 'duplicate'; }
    const { outcome, order:current }=await store.bankDeposit(order,k,now());
    if(outcome === 'underpaid') return 'processed';
    if(current.state === 'paid') return current.capture_id === captureId ? 'duplicate' : 'review-required';
    if(current.state !== 'capturing') { await store.flag(order,'BANK_PAYMENT_AFTER_CLOSE'); return 'review-required'; }
    const state=await store.paid(current,{ captureId,paidAt:new Date(now()).toISOString() });
    return state === 'already-paid' ? 'duplicate' : state === 'paid' ? 'processed' : 'review-required';
  }
  // What the お振込のご案内 page shows. Expired is read from the deadline (JST day), never written by a job.
  function bankView(order,row) {
    const today=new Date(now()+9*3600000).toISOString().slice(0,10).replaceAll('-','');
    let status;
    if(order.state === 'paid') status='paid';
    else if(['held','suspended','revoked'].includes(order.state)) status='review';
    else if(!row) status='expired';
    else if(row.state === 'cancelled' || row.state === 'refused') status=row.state;
    else if(order.state === 'capturing' || row.state === 'paid') status='confirming';
    else if(row.state === 'opened') status=Date.parse(order.expires_at) > now() ? 'preparing' : 'expired';
    else status=row.pay_by_ymd >= today ? (row.state === 'underpaid' ? 'underpaid' : 'waiting') : 'expired';
    const account=row?.account_number && ['waiting','underpaid'].includes(status) ? { bankCode:row.bank_code,bankName:row.bank_name,branchCode:row.branch_code,
      branchName:row.branch_name,type:row.account_type,number:row.account_number,holder:row.account_holder } : null;
    return { status,amount:order.quote.minor,payBy:account ? row.pay_by_ymd : null,account };
  }
  // The purchase-complete page's order box. memberReceipts() is the server flag RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED (the
  // same switch as the member confirmation email, member-receipt-mail.mjs). While it is off, as before: only a member's card
  // purchase shows the address ROBOT PAYMENT's form was filled with (its own confirmation goes there); a PayPal member gets
  // no address. While it is on: card and PayPal members see the verified Clerk primary address our confirmation goes to.
  // Only once paid, so the page does not call Clerk every 2 s.
  async function receipt(order) {
    if(order.state !== 'paid' || isGuest(order.user_id)) return {};
    const on=memberReceipts() === true;
    if(!on && !isCard(order)) return {};
    try {
      const u=await getUser(order.user_id);
      const e=on ? primaryEmail(u) : u?.emailAddresses?.find(x=>x.id===u.primaryEmailAddressId)?.emailAddress;
      return typeof e === 'string' && e.length <= 254 ? { email:e } : {};
    }
    catch { return {}; }
  }
  return {
    async create(userId,body) {
      requireSales();
      input(body,['kind','language','requestKey','consentAt']); if(!uuid(body.requestKey)) reject('INVALID_PAYMENT_INPUT',400);
      const consentAt=consentTime(body.consentAt,now());
      const m=await buyer(userId), time=now();
      if(isGuest(userId) && body.kind !== 'initial') reject('AUTH_REQUIRED',401);
      await noManualRenewalWhileCard(userId,body.kind);
      // The consent time is kept inside the order's quote (jsonb), so no new column is needed; sameQuote ignores it.
      let order=await store.create(userId,body.requestKey,rights=>({...quote(body.kind,body.language,m,rights,time),termsConsentAt:consentAt}),time);
      if(order.quote.kind !== body.kind || order.quote.language !== body.language) reject('IDEMPOTENCY_CONFLICT');
      if(Date.parse(order.expires_at) <= now()) reject('ORDER_EXPIRED');
      let created=null;
      if(order.state === 'creating') {
        requireSales();
        if(renewals && autoRenewal() && !isGuest(userId) && order.quote.kind === 'initial') order=await renewals.offer(order);
        let remote;
        try { remote=await paypal.create(order); }
        catch(e) {
          // PayPal refused the order because of the saving request (e.g. saving not enabled on the live account): the
          // purchase still goes ahead without automatic renewal (the member is told before the renewal date instead).
          if(!(order.auto_renewal_offered === true && renewals?.withdraw && savingRefused(e))) throw e;
          logRenewalFallback(e);
          try { await store.flag(order,'AUTO_RENEWAL_REFUSED_BY_PAYPAL'); } catch { /* the purchase goes on */ }
          order=await renewals.withdraw(order);
          remote=await paypal.create(order);
        }
        if(!/^[A-Z0-9]{8,32}$/.test(remote.id ?? '')) reject('PAYPAL_UNAVAILABLE',503);
        order=await store.bind(order,remote.id);
        // The approval link from PayPal's own create answer: no second PayPal round trip that could fail the purchase.
        if(order.state === 'created' && order.paypal_id === remote.id) created=approvalUrl(remote,remote.id,environment);
      }
      return { orderId:order.id,paypalOrderId:order.paypal_id,state:order.state,claimRequired:isGuest(order.user_id),quote:order.quote,expiresAt:order.expires_at,...renewalFlag(order),
        approvalUrl:order.state === 'created' ? created ?? await paypal.approval(order.paypal_id) : null,sandbox };
    },
    async capture(userId,body) {
      requireSales();
      // One tick (owner, Nov 24): the consent ticked right above the buy button travels with the order (quote.termsConsentAt).
      // Returning from PayPal captures with that consent; a screen that asks again may still send its own tick time.
      const fresh=body && typeof body === 'object' && Object.hasOwn(body,'consentAt');
      input(body,fresh ? ['orderId','consentAt'] : ['orderId']);
      const captureConsentAt=fresh ? consentTime(body.consentAt,now()) : null;
      let order=await owned(userId,body.orderId);
      if(order.state === 'paid') return { state:'already-paid',sandbox };
      if(isCard(order) || isBank(order)) reject('ORDER_NOT_CAPTURABLE'); // card and bank orders are completed only by ROBOT PAYMENT's kickback
      if(typeof order.quote?.termsConsentAt !== 'string') reject('CONSENT_REQUIRED',400);
      const consentAt=captureConsentAt ?? consentTime(order.quote.termsConsentAt,now());
      const remote=await paypal.get(order.paypal_id);
      // A lost capture response is reconciled by reading PayPal, never by inventing a new capture.
      if(order.state === 'capturing') {
        if(remote.status !== 'COMPLETED') return { state:'pending',sandbox };
        const state=await settle(order,remote);
        if(state === 'paid') await enroll(order,remote);
        return { state,sandbox };
      }
      verifyOrder(order,remote,merchantId);
      const m=await buyer(userId);
      order=await store.prepare(order,m,now(),(current,rights)=>{
        const time=now();
        if(!sameQuote(current.quote,quote(current.quote.kind,current.quote.language,m,rights,time,pricedAt(current,time)))) reject('PRICE_CHANGED');
      },captureConsentAt);
      // Fresh authoritative identity lookup immediately before the irreversible API operation.
      const finalMember=await buyer(userId), time=now();
      if(time >= Date.parse(order.expires_at) || !sameQuote(order.quote,quote(order.quote.kind,order.quote.language,finalMember,
        { use:order.quote.kind === 'renewal' },time,pricedAt(order,time)))) {
        await store.flag(order,'CAPTURE_ELIGIBILITY_CHANGED'); reject('PRICE_CHANGED');
      }
      order=await store.refreshCapture(order,finalMember,now());
      // The tick right above the buy button, under the auto-renewal line (how and by when to stop), is the consent.
      if(renewals && order.auto_renewal_offered === true) await renewals.consent(order,Date.parse(consentAt));
      requireSales();
      const captured=await paypal.capture(order), completed=await paypal.get(order.paypal_id);
      const state=await settle(order,completed);
      if(state === 'paid') await enroll(order,captured,completed);
      return { state,sandbox };
    },
    async status(userId,id) {
      const order=await owned(userId,id);
      if(order.state === 'capturing') {
        const remote=await paypal.get(order.paypal_id);
        if(remote.status === 'COMPLETED') await settle(order,remote);
      }
      const current=await owned(userId,id);
      if(isBank(current)) return { orderId:current.id,state:current.state,claimRequired:false,quote:current.quote,expiresAt:current.expires_at,sandbox,provider:'bank',...(await receipt(current)) };
      if(isCard(current)) return { orderId:current.id,state:current.state,claimRequired:isGuest(current.user_id),quote:current.quote,expiresAt:current.expires_at,sandbox,provider:'card',...(await receipt(current)) };
      // Back from PayPal: approved tells the checkout screen to capture by itself (no second button).
      const remote=!sandbox && current.state === 'created' ? await paypal.get(current.paypal_id) : null;
      const approved=remote?.status === 'APPROVED';
      return { orderId:current.id,state:current.state,claimRequired:isGuest(current.user_id),quote:current.quote,expiresAt:current.expires_at,sandbox,...renewalFlag(current),...(await receipt(current)),
        ...(!sandbox ? {approvalUrl:current.state === 'created' && !approved ? approvalUrl(remote,current.paypal_id,environment) : null,
          ...(approved ? {approved:true} : {})} : {}) };
    },
    /** RESOLUTE by card (ROBOT PAYMENT link method, yen only; owner pack 2026-12-03). Returns the form to post. Members, and since
     * resolute-paysheet-1209 §3 also buyers without an account (first purchase only, while guestCardOn()): their address is typed on
     * ROBOT PAYMENT's form and comes back in the notice. A member's form is filled with the verified Clerk address (as PRO does). */
    async cardCreate(userId,body) {
      requireSales();
      if(!card?.enabled || sandbox) reject('PAYMENT_DISABLED',503);
      if(card.mode === 'token') reject('PAYMENT_DISABLED',503); // token method: interface only, not built yet
      input(body,['kind','language','requestKey','consentAt']); if(!uuid(body.requestKey) || !['ja','en'].includes(body.language)) reject('INVALID_PAYMENT_INPUT',400);
      const guest=isGuest(userId);
      if(guest && !(await guestCardOn())) reject('PAYMENT_DISABLED',503);
      if(guest && body.kind !== 'initial') reject('AUTH_REQUIRED',401);
      const consentAt=consentTime(body.consentAt,now());
      let m, email=null;
      if(guest) m=await buyer(userId);
      else { const user=await getUser(userId); m=identity(user,now()); if(m.userId !== userId) reject('AUTH_REQUIRED',401); email=primaryEmail(user); }
      const time=now();
      await noManualRenewalWhileCard(userId,body.kind);
      // A first purchase by card renews yearly (owner order Dec 13): with the switch on, the order registers ROBOT PAYMENT's automatic
      // billing at the terms' renewal fee for this buyer now (PRO members: the member price; buyers without an account: the standard
      // renewal fee). With the switch on but 041 missing, the card order is refused (never sold without the renewal the terms state).
      const auto=body.kind === 'initial' && cardAutoRenewal();
      if(auto && !(await cardRenewalOn())) reject('PAYMENT_DISABLED',503);
      // Yen for every buyer (英語版の料金も円で請求): the Japanese price list; the form itself follows the page language.
      let order=await store.create(userId,body.requestKey,rights=>({...quote(body.kind,'ja',m,rights,time),termsConsentAt:consentAt,provider:'robotpayment',pageLanguage:body.language,
        ...(auto ? { cardRenewal:{ minor:quote('renewal','ja',m,{ use:true },time).minor } } : {})}),time);
      if(!isCard(order) || order.quote.kind !== body.kind) reject('IDEMPOTENCY_CONFLICT');
      if(order.state === 'creating') { requireSales(); order=await store.cardOpen(order); }
      const renewing=order.quote.cardRenewal ? { cardRenewal:{ minor:order.quote.cardRenewal.minor,at:addYear(order.created_at) } } : {};
      if(order.state !== 'created') return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,form:null,...renewing };
      return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,...renewing,
        form:order.quote.cardRenewal
          ? resoluteAutoFormFields(card,{id:order.id,minor:order.quote.minor,renewalMinor:order.quote.cardRenewal.minor,renewalAt:addYear(order.created_at),language:body.language,now:time,...(email ? {email} : {})})
          : oneTimeFormFields(card,{id:order.id,minor:order.quote.minor,language:body.language,...(email ? {email} : {})}) };
    },
    /** One ROBOT PAYMENT kickback for a RESOLUTE order (forwarded by the web gateway after its source check). */
    async cardKickback(kind,query) {
      if(!card?.enabled || sandbox) reject('PAYMENT_DISABLED',503);
      let k; try { k=parseKickback(kind,new URLSearchParams(query)); } catch { reject('INVALID_KICKBACK',400); }
      if(k.order.line !== 'R') reject('INVALID_KICKBACK',400);
      if(k.kind === 'auto') return { result:await cardAutomatic(k) };
      const order=await store.get(k.order.id);
      if(k.method === 'bank') return { result:await settleBank(order,k) };
      if(!order || !isCard(order)) reject('ORDER_NOT_FOUND',404);
      // A guest card order (resolute-paysheet-1209 §3): keep the address from the notice before the payment is applied.
      const guestPaid=isGuest(order.guest_id) && isGuest(order.user_id) && k.rst === 1;
      if(guestPaid) await keepGuestBuyer(order,k.email ?? null);
      const result=await settleCard(order,k.gid,k.rst,k.total,{ acid:k.acid,actp:k.actp,acam:k.acam });
      if(guestPaid && result === 'processed' && k.email) await sameBuyerCheck(order,k.email);
      return { result };
    },
    /**
     * The buyer is back from ROBOT PAYMENT's form (RESOLUTE purchase-complete page, owner pack resolute-thanks-1203): ask ROBOT
     * PAYMENT (決済情報検索 REST API) for this payment instead of waiting for the kickback. Whichever comes first settles the order;
     * the other finds it already settled. Without an API key this only reads the order (the kickback settles it).
     */
    async cardConfirm(userId,body) {
      input(body,['orderId','gid']);
      if(!uuid(body.orderId) || typeof body.gid !== 'string' || !/^\d{1,20}$/.test(body.gid)) reject('INVALID_PAYMENT_INPUT',400);
      const order=await owned(userId,body.orderId);
      // A bank order is never settled from the return: ROBOT PAYMENT's search would report the 受付 (no money yet) as rst=1.
      if(isBank(order)) return this.status(userId,body.orderId);
      if(!isCard(order)) reject('ORDER_NOT_FOUND',404);
      if(card?.enabled && card.apiKey && !sandbox && ['created','declined','capturing'].includes(order.state)) {
        let found=null;
        try { found=await searchPayment(card,body.gid); } catch { found=null; } // ROBOT PAYMENT unreachable: the kickback still settles it
        const code=found && parseOrderCode(found.cod ?? '');
        if(found && code?.line === 'R' && code.id === order.id && (found.rst === 1 || found.rst === 2)) await settleCard(order,found.gid,found.rst,found.total,found.acid ? { acid:found.acid,actp:null,acam:null } : null);
      }
      return this.status(userId,body.orderId);
    },
    /** RESOLUTE by bank transfer (バンクチェック, HTML link method; owner pack resolute-bank-1209). Members only, Japanese page, yen.
     * Returns the form to post. A member whose bank order still waits for money (受付 in) gets BANK_PENDING (the page sends them to 案内);
     * an earlier order whose 受付 never came is superseded by this one (store.bankOpen). */
    async bankCreate(userId,body) {
      requireSales();
      if(!bankOn() || !(await store.bankReady())) reject('PAYMENT_DISABLED',503);
      // Without an account (owner order Dec 12): the address from the sheet's e-mail step comes with the order. It is kept with the
      // order (037 guest_card_buyers, as for a guest card order) before the form is returned, so the receipt with the 受け取り link
      // reaches the buyer once ROBOT PAYMENT reports the money. Guest checkout on and 037 applied, as for card.
      const guest=isGuest(userId);
      if(guest && !(await guestCardOn())) reject('PAYMENT_DISABLED',503);
      input(body,guest ? ['kind','language','requestKey','consentAt','email'] : ['kind','language','requestKey','consentAt']);
      if(!uuid(body.requestKey) || body.language !== 'ja' || body.kind !== 'initial') reject('INVALID_PAYMENT_INPUT',400);
      const email=guest ? guestAddress(body.email) : null;
      if(guest && !email) reject('INVALID_PAYMENT_INPUT',400);
      const consentAt=consentTime(body.consentAt,now()), m=guest ? await buyer(userId) : await member(userId), time=now();
      const waiting=await store.bankWaiting(userId,time);
      if(waiting && waiting.requestKey !== body.requestKey) reject('BANK_PENDING');
      let order=await store.create(userId,body.requestKey,rights=>({...quote('initial','ja',m,rights,time),termsConsentAt:consentAt,provider:'robotpayment-bank',pageLanguage:'ja'}),time);
      if(!isBank(order) || order.quote.kind !== 'initial') reject('IDEMPOTENCY_CONFLICT');
      if(order.state === 'creating') { requireSales(); order=await store.bankOpen(order,bankPayBy(time).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')); }
      // The first address given for this order is kept (a repeated request with the same key changes nothing). Without it, no form.
      if(guest) await store.guestCardBuyer(order,email,sha(email.toLowerCase()));
      if(order.state !== 'created') return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,form:null };
      return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,
        form:bankFormFields(card,{id:order.id,minor:order.quote.minor,now:Date.parse(order.created_at)}) };
    },
    /** The お振込のご案内 page's data for the member's own bank order: amount, deadline and ROBOT PAYMENT's account once 受付 arrived. */
    async bankOrder(userId,id) {
      const order=await owned(userId,id);
      if(!isBank(order)) reject('ORDER_NOT_FOUND',404);
      const row=(await store.bankReady()) ? await store.bankRow(order.id) : null;
      // A guest order (pay-screens-1214 §2): the address kept with the order at checkout, shown as 送信先 on the guide. Read only.
      let email=null;
      if(isGuest(userId) && typeof store.guestCardEmail === 'function') try { email=await store.guestCardEmail(order.id); } catch { email=null; }
      return { orderId:order.id,state:order.state,provider:'bank',quote:order.quote,expiresAt:order.expires_at,sandbox,bank:bankView(order,row),...(email ? {email} : {}) };
    },
    /** The member's bank order that still waits for money, 受付 in (LP, checkout and the RESOLUTE entry send them to 案内), or null. */
    async bankPending(userId) {
      if(isGuest(userId)) return { available:false,orderId:null,sandbox };
      await member(userId);
      const ready=!sandbox && typeof store.bankReady === 'function' && await store.bankReady();
      const waiting=ready ? await store.bankWaiting(userId,now()) : null;
      // available: the bank option may be shown (flag on and 036 applied). A waiting order is reported even when the flag is off.
      return { available:Boolean(ready && bankOn()),orderId:waiting?.id ?? null,sandbox };
    },
    async claim(userId,guest,body) {
      input(body,['orderId']);
      if(sandbox || !allowGuest() || !uuid(body.orderId) || !isGuest(guest)) reject('INVALID_PAYMENT_INPUT',400);
      await member(userId); // Never accept a browser-provided account or email as identity.
      return {state:await store.claim(guest,userId,body.orderId,now()),sandbox};
    },
    async claimRecovery(userId,token,body) {
      if(sandbox || !allowGuest() || !recovery) reject('PAYMENT_DISABLED',503);
      input(body,['orderId']);
      const proof=recovery.read(token);
      if(body.orderId!==proof.id) reject('INVALID_RECOVERY_LINK',400);
      await member(userId);
      const order=await store.get(proof.id);
      if(!order || !isGuest(order.guest_id) || Date.parse(order.paid_at)!==proof.paid) reject('INVALID_RECOVERY_LINK',400);
      return {state:await store.claim(order.guest_id,userId,order.id,now()),sandbox};
    },
    async autoRenewal(userId) {
      if(isGuest(userId) || !renewals) reject('AUTO_RENEWAL_UNAVAILABLE',404);
      await member(userId);
      // A card plan (ROBOT PAYMENT automatic billing) is the member's renewal when there is one; otherwise the PayPal plan, if any.
      const plan=cardRenewals && await cardRenewals.ready() ? await cardRenewals.ofUser(userId) : null;
      if(plan) return { ...cardView(plan),sandbox };
      return { ...paypalView(await renewals.view(userId)),sandbox };
    },
    async setAutoRenewal(userId,body) {
      input(body,['enabled']);
      if(typeof body.enabled !== 'boolean') reject('INVALID_PAYMENT_INPUT',400);
      if(isGuest(userId) || !renewals) reject('AUTO_RENEWAL_UNAVAILABLE',404);
      await member(userId);
      const plan=cardRenewals && await cardRenewals.ready() ? await cardRenewals.ofUser(userId) : null;
      if(plan) {
        // Stopping a card plan stops ROBOT PAYMENT's automatic billing. With its stop API (registered-IP transport) it stops now;
        // otherwise the member finishes on ROBOT PAYMENT's stop form with the two numbers the account page shows, and its stop
        // notice ends the plan here. Until then the plan stays on, so nothing says it stopped before it really has.
        if(!body.enabled) {
          if(!CARD_PLAN_OPEN.includes(plan.state)) reject('AUTO_RENEWAL_UNAVAILABLE',409);
          let stopped=false;
          if(cardApi?.available) { try { await cardApi.stopAutoBilling(plan.rp_acid); stopped=true; } catch { stopped=false; } }
          if(stopped) await cardRenewals.stoppedNow(plan,now());
          else await cardRenewals.requestStop(plan,now());
        } else if(plan.state === 'stop_requested') await cardRenewals.keep(plan,now());
        else if(!CARD_PLAN_OPEN.includes(plan.state)) reject('AUTO_RENEWAL_UNAVAILABLE',409); // a stopped card billing is registered again only by a new card payment
        return { ...cardView(await cardRenewals.ofUser(userId)),sandbox };
      }
      if(!autoRenewal()) reject('AUTO_RENEWAL_UNAVAILABLE',409);
      await renewals.set(userId,body.enabled,now());
      return { ...paypalView(await renewals.view(userId)),sandbox };
    },
    async webhook(headers,event) {
      if(!await paypal.verify(headers,event)) { await store.flag(null,'INVALID_WEBHOOK_SIGNATURE'); reject('INVALID_SIGNATURE',400); }
      if(typeof event.id !== 'string' || event.id.length > 160 || typeof event.event_type !== 'string') reject('INVALID_EVENT',400);
      const digest=createHash('sha256').update(JSON.stringify(event)).digest('hex');
      if(await store.eventSeen(event.id,digest)) return { received:true };
      const type=event.event_type, resource=event.resource ?? {};
      if(renewals && type === 'VAULT.PAYMENT-TOKEN.CREATED') {
        // Vault status was APPROVED (not yet VAULTED) at capture: PayPal sends the saved token here.
        const order=await renewals.findOrderByPaypal(resource.metadata?.order_id);
        if(order?.auto_renewal_offered === true && typeof resource.id === 'string') {
          const token=await paypal.vaultToken(resource.id);
          if(token.id !== resource.id || !token.payment_source?.paypal) reject('PAYMENT_MISMATCH');
          await renewals.enroll(order.id,{id:token.id,customer:typeof token.customer?.id === 'string' ? token.customer.id : null},now());
        }
      } else if(renewals && type === 'VAULT.PAYMENT-TOKEN.DELETED') {
        await renewals.tokenDeleted(resource.id);
      } else if(type === 'PAYMENT.CAPTURE.COMPLETED') {
        const details=await paypal.captureDetails(resource.id);
        const orderId=details.supplementary_data?.related_ids?.order_id;
        const order=await store.findPaypal(orderId);
        if(!order) { await store.flag(null,'UNKNOWN_COMPLETED_PAYMENT'); reject('UNKNOWN_PAYMENT',503); }
        const remote=await paypal.get(order.paypal_id);
        // Refunds can arrive before delayed COMPLETED events. Never restore them.
        if(!['revoked','suspended','held'].includes(order.state)) {
          const payment=verifyOrder(order,remote,merchantId,true);
          if(payment.captureId !== resource.id || details.id !== resource.id) reject('PAYMENT_MISMATCH');
          if(await settle(order,remote) === 'paid') await enroll(order,remote);
        }
      } else if(['PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED'].includes(type) || type.startsWith('CUSTOMER.DISPUTE.')) {
        let captureId;
        if(type.startsWith('CUSTOMER.DISPUTE.')) {
          const ids=(resource.disputed_transactions ?? []).map(t=>t.seller_transaction_id).filter(Boolean);
          if(!ids.length) reject('INVALID_EVENT',400);
          for(const id of ids) {
            const order=await store.findCapture(id);
            if(!order) reject('UNKNOWN_PAYMENT',503);
            await store.adverse(order.paypal_id,'suspended',type,event.id);
          }
        } else {
          captureId=type === 'PAYMENT.CAPTURE.REVERSED' ? resource.id : resource.supplementary_data?.related_ids?.capture_id;
          if(!captureId) for(const link of resource.links ?? []) {
            try { const u=new URL(link.href); const m=u.pathname.match(/^\/v2\/payments\/captures\/([A-Z0-9]{8,32})$/);
              if(link.rel === 'up' && u.protocol === 'https:' && selected.apiHosts.includes(u.hostname) && !u.port && !u.username && !u.password && !u.search && !u.hash && m) captureId=m[1];
            } catch { /* Invalid links cannot select an API target. */ }
          }
          if (!/^[A-Z0-9]{8,32}$/.test(captureId ?? '')) reject('INVALID_EVENT',400);
          const details=await paypal.captureDetails(captureId);
          const order=await store.findPaypal(details.supplementary_data?.related_ids?.order_id);
          if(!order || details.id !== captureId) reject('UNKNOWN_PAYMENT',503);
          if(details.amount?.currency_code !== order.quote.currency || minorUnits(details.amount?.value,order.quote.currency) !== order.quote.minor) reject('PAYMENT_MISMATCH');
          const full=type === 'PAYMENT.CAPTURE.REVERSED' || details.status === 'REFUNDED';
          await store.adverse(order.paypal_id,full?'revoked':'suspended',type,event.id);
        }
      }
      await store.eventDone(event.id,digest); return { received:true };
    },
  };
}
