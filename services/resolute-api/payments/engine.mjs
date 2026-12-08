import { createHash } from 'node:crypto';
import { isGuest } from './guest.mjs';
import { paypalEnvironment } from './paypal-environments.mjs';
import { approvalUrl } from './paypal.mjs';
import { RESOLUTE_RENEWAL_ACTP, STOP_URL, kickbackOutcome, noticeKey, oneTimeFormFields, parseKickback, parseOrderCode, resoluteAutoFormFields, searchPayment } from './robot-payment.mjs';
import { primaryEmail } from './renewal.mjs';
import { addYear, consentTime, identity, input, quote, sameQuote, verifyOrder, reject, minorUnits, PaymentError } from './policy.mjs';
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
// renewals/autoRenewal: RESOLUTE automatic renewal (renewal-store.mjs). autoRenewal() is the server flag
// RESOLUTE_AUTO_RENEWAL_ENABLED; while it is off no order asks PayPal to save a payment method and no card order asks
// ROBOT PAYMENT for automatic billing. Stopping a plan that already exists stays possible whatever the flag says.
// cardApi: robotPaymentApi() (the stop API through the registered-IP transport); without one the member stops a card plan on
// ROBOT PAYMENT's own stop form, as for PRO.
export function paymentEngine({ store, paypal, merchantId, getUser, now = Date.now, environment = 'sandbox', canCharge = () => true, allowGuest = () => false, recovery = null, renewals = null, autoRenewal = () => false, card = null, cardApi = null, memberReceipts = () => false }) {
  const isCard = order => order?.quote?.provider === 'robotpayment';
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
  // A paid card first purchase that asked for ROBOT PAYMENT's automatic billing (audit-fixes-1208 E): keep its numbers as the renewal
  // plan. Like the PayPal one, a problem here never fails or undoes the purchase: the member gets the manual-renewal notice instead.
  async function enrollCard(order,gid,auto) {
    if(!renewals || order.auto_renewal_offered !== true || !auto) return;
    try {
      const wanted=Number(order.quote.cardRenewalMinor);
      if(!auto.acid || (auto.actp != null && auto.actp !== RESOLUTE_RENEWAL_ACTP) || (auto.acam != null && auto.acam !== wanted)) { await store.flag(order,'AUTO_RENEWAL_NOT_SAVED'); return; }
      await renewals.enrollCard(order.id,{ gid,acid:auto.acid },now());
    } catch { try { await store.flag(order,'AUTO_RENEWAL_ENROLL_FAILED'); } catch { /* the payment itself is settled */ } }
  }
  // One card result (kickback or the buyer's return), applied once: rst 1 = paid, 2 = refused. Amount and order are checked.
  // auto: the automatic-billing fields of the result (自動課金番号 acid, cycle actp, fee acam) when the order asked for renewal.
  async function settleCard(order,gid,rst,total,auto=null) {
    if(rst === 2) { await store.cardDeclined(order); return 'processed'; }
    if(rst !== 1) reject('INVALID_KICKBACK',400);
    if(order.quote.currency !== 'JPY' || total !== order.quote.minor) { await store.flag(order,'CARD_AMOUNT_MISMATCH'); reject('PAYMENT_MISMATCH'); }
    const captureId=`RP${gid}`;
    if(order.state === 'paid') { if(order.capture_id !== captureId) { await store.flag(order,'CARD_SECOND_PAYMENT'); reject('PAYMENT_MISMATCH'); } await enrollCard(order,gid,auto); return 'duplicate'; }
    const current=await store.cardCapture(order,now());
    if(current.state !== 'capturing') { await store.flag(order,'CARD_PAYMENT_AFTER_CLOSE'); return 'review-required'; }
    const state=await store.paid(current,{ captureId,paidAt:new Date(now()).toISOString() });
    if(state === 'paid' || state === 'already-paid') await enrollCard(current,gid,auto);
    return state === 'already-paid' ? 'duplicate' : state === 'paid' ? 'processed' : 'review-required';
  }
  // ROBOT PAYMENT's automatic-billing notice for a RESOLUTE card plan (自動課金結果通知): the yearly renewal was charged, failed, or the
  // billing was stopped. We only record what ROBOT PAYMENT did; nothing here charges.
  async function cardAutomatic(k) {
    if(!renewals) reject('INVALID_KICKBACK',400); // no renewal ledger on this service: never a RESOLUTE automatic-billing order
    const plan=await renewals.cardPlan(k.acid);
    if(!plan || plan.source_order_id !== k.order.id) reject('ORDER_NOT_FOUND',404);
    const outcome=kickbackOutcome(k), time=now();
    if(outcome === 'renewed') {
      let m;
      try { m=identity(await getUser(plan.user_id),time); } catch { m={ userId:plan.user_id,pro:false,proUntil:null }; }
      const started=await renewals.cardRenewal(plan,k.gid,time,()=>quote('renewal','ja',m,{ use:true },time));
      const state=await store.paid(started.order,{ captureId:`RP${k.gid}`,paidAt:new Date(time).toISOString() });
      if(state === 'paid' || state === 'already-paid') { await renewals.paid(started.order,time); return state === 'paid' && !started.repeated ? 'processed' : 'duplicate'; }
      await renewals.review(started.order,'AUTO_RENEWAL_HELD',time); return 'review-required';
    }
    if(outcome === 'retrying' || outcome === 'stopped-after-failure') { await renewals.cardFailed(plan,outcome,noticeKey(k),time); return 'processed'; }
    if(outcome === 'stopped') { await renewals.cardStopped(plan.user_id,plan.stop_requested_at ? 'CARD_STOPPED_BY_MEMBER' : 'CARD_STOPPED_AT_PROVIDER',time); return 'processed'; }
    reject('INVALID_KICKBACK',400);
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
      if(isCard(order)) reject('ORDER_NOT_CAPTURABLE'); // a card order is completed only by ROBOT PAYMENT's kickback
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
      if(isCard(current)) return { orderId:current.id,state:current.state,claimRequired:false,quote:current.quote,expiresAt:current.expires_at,sandbox,provider:'card',...(await receipt(current)) };
      // Back from PayPal: approved tells the checkout screen to capture by itself (no second button).
      const remote=!sandbox && current.state === 'created' ? await paypal.get(current.paypal_id) : null;
      const approved=remote?.status === 'APPROVED';
      return { orderId:current.id,state:current.state,claimRequired:isGuest(current.user_id),quote:current.quote,expiresAt:current.expires_at,sandbox,...renewalFlag(current),...(await receipt(current)),
        ...(!sandbox ? {approvalUrl:current.state === 'created' && !approved ? approvalUrl(remote,current.paypal_id,environment) : null,
          ...(approved ? {approved:true} : {})} : {}) };
    },
    /** RESOLUTE by card (ROBOT PAYMENT link method, yen only; owner pack 2026-12-03). Members only. Returns the form to post. */
    async cardCreate(userId,body) {
      requireSales();
      if(!card?.enabled || sandbox) reject('PAYMENT_DISABLED',503);
      if(card.mode === 'token') reject('PAYMENT_DISABLED',503); // token method: interface only, not built yet
      input(body,['kind','language','requestKey','consentAt']); if(!uuid(body.requestKey) || !['ja','en'].includes(body.language)) reject('INVALID_PAYMENT_INPUT',400);
      if(isGuest(userId)) reject('AUTH_REQUIRED',401);
      const consentAt=consentTime(body.consentAt,now()), m=await member(userId), time=now();
      // Automatic yearly renewal by card (owner, audit-fixes-1208 E), behind the same flag as PayPal's: the first purchase also
      // registers ROBOT PAYMENT's automatic billing at the renewal fee for this member now (PRO members get the member price).
      const offerAuto=Boolean(renewals) && autoRenewal() && body.kind === 'initial';
      // Yen for every buyer (英語版の料金も円で請求): the Japanese price list; the form itself follows the page language.
      let order=await store.create(userId,body.requestKey,rights=>({...quote(body.kind,'ja',m,rights,time),termsConsentAt:consentAt,provider:'robotpayment',pageLanguage:body.language,
        ...(offerAuto ? { cardRenewalMinor:quote('renewal','ja',m,{ use:true },time).minor } : {})}),time);
      if(!isCard(order) || order.quote.kind !== body.kind) reject('IDEMPOTENCY_CONFLICT');
      if(order.state === 'creating') {
        requireSales();
        if(offerAuto && Number.isInteger(order.quote.cardRenewalMinor)) order=await renewals.offer(order);
        order=await store.cardOpen(order);
        // The terms tick sent with this order is the consent to the automatic renewal the terms describe (as for PayPal).
        if(order.auto_renewal_offered === true) await renewals.cardConsent(order,Date.parse(consentAt));
      }
      if(order.state !== 'created') return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,form:null,...renewalFlag(order) };
      return { orderId:order.id,state:order.state,quote:order.quote,expiresAt:order.expires_at,sandbox,...renewalFlag(order),
        form:order.auto_renewal_offered === true
          ? resoluteAutoFormFields(card,{id:order.id,minor:order.quote.minor,renewalMinor:order.quote.cardRenewalMinor,renewalAt:addYear(order.created_at),language:body.language,now:time})
          : oneTimeFormFields(card,{id:order.id,minor:order.quote.minor,language:body.language}) };
    },
    /** One ROBOT PAYMENT kickback for a RESOLUTE order (forwarded by the web gateway after its source check). */
    async cardKickback(kind,query) {
      if(!card?.enabled || sandbox) reject('PAYMENT_DISABLED',503);
      let k; try { k=parseKickback(kind,new URLSearchParams(query)); } catch { reject('INVALID_KICKBACK',400); }
      if(k.order.line !== 'R') reject('INVALID_KICKBACK',400);
      if(k.kind === 'auto') return { result:await cardAutomatic(k) };
      const order=await store.get(k.order.id);
      if(!order || !isCard(order)) reject('ORDER_NOT_FOUND',404);
      return { result:await settleCard(order,k.gid,k.rst,k.total,{ acid:k.acid,actp:k.actp,acam:k.acam }) };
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
      if(!isCard(order)) reject('ORDER_NOT_FOUND',404);
      if(card?.enabled && card.apiKey && !sandbox && ['created','declined','capturing'].includes(order.state)) {
        let found=null;
        try { found=await searchPayment(card,body.gid); } catch { found=null; } // ROBOT PAYMENT unreachable: the kickback still settles it
        const code=found && parseOrderCode(found.cod ?? '');
        if(found && code?.line === 'R' && code.id === order.id && (found.rst === 1 || found.rst === 2)) await settleCard(order,found.gid,found.rst,found.total,found.acid ? { acid:found.acid,actp:null,acam:null } : null);
      }
      return this.status(userId,body.orderId);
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
      const view=await renewals.view(userId);
      return { ...view,...(view.card?.stopRequested && card?.storeId ? { card:{ ...view.card,stopUrl:`${STOP_URL}?aid=${card.storeId}` } } : {}),sandbox };
    },
    async setAutoRenewal(userId,body) {
      input(body,['enabled']);
      if(typeof body.enabled !== 'boolean') reject('INVALID_PAYMENT_INPUT',400);
      if(isGuest(userId) || !renewals) reject('AUTO_RENEWAL_UNAVAILABLE',404);
      await member(userId);
      const cardPlan=await renewals.cardOf?.(userId);
      if(cardPlan && !body.enabled) {
        // A card plan is stopped at ROBOT PAYMENT. With the stop API (registered-IP transport) it stops now; otherwise (link
        // method) the member finishes on ROBOT PAYMENT's stop form with the two numbers the account page shows, and its stop
        // notice (rst=4) ends the plan here. Until then it stays on, so nothing says it stopped before it really has.
        if(cardPlan.state !== 'active') reject('AUTO_RENEWAL_UNAVAILABLE',409);
        let stopped=false;
        if(cardApi?.available) { try { await cardApi.stopAutoBilling(cardPlan.acid); stopped=true; } catch { stopped=false; } }
        if(stopped) await renewals.cardStopped(userId,'CARD_STOPPED_BY_MEMBER',now());
        else await renewals.requestCardStop(userId,now());
        const view=await renewals.view(userId);
        return { ...view,...(view.card?.stopRequested && card?.storeId ? { card:{ ...view.card,stopUrl:`${STOP_URL}?aid=${card.storeId}` } } : {}),sandbox };
      }
      await renewals.set(userId,body.enabled,now());
      return { ...(await renewals.view(userId)),sandbox };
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
