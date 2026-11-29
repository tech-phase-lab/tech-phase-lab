import { createHash } from 'node:crypto';
import { isGuest } from './guest.mjs';
import { paypalEnvironment } from './paypal-environments.mjs';
import { approvalUrl } from './paypal.mjs';
import { consentTime, identity, input, quote, sameQuote, verifyOrder, reject, minorUnits, PaymentError, PAYMENT_METHODS, SAVABLE_METHODS, liabilityRefusal } from './policy.mjs';
// The price was fixed when the order was created (see quote); fall back to now for rows without a creation time.
const pricedAt = (order, now) => { const at=Date.parse(order.created_at); return Number.isFinite(at) && at <= now ? at : now; };
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const short = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;
/** The card's brand and last four digits, as PayPal reports them (never the number, expiry or anything else). */
export function cardLabel(card) {
  return { brand: short(card?.brand, /^[A-Z_]{1,32}$/), last4: short(card?.last_digits, /^[0-9]{4}$/) };
}
/** The network's reference for the first card payment, kept for the renewals that follow it (stored credential). */
export function networkReference(...sources) {
  for (const source of sources) {
    const r = source?.purchase_units?.[0]?.payments?.captures?.[0]?.network_transaction_reference;
    const id = short(r?.id, /^[A-Za-z0-9_-]{1,64}$/);
    if (id) return { id, network: short(r.network, /^[A-Z_]{1,32}$/), date: short(r.date, /^[0-9]{4}$/) };
  }
  return null;
}
/**
 * The payment method PayPal saved with a capture, for automatic renewal: a PayPal account
 * (payment_source.paypal.attributes.vault) or a card (payment_source.card.attributes.vault, with brand and last 4).
 * Only VAULTED counts; APPROVED means PayPal sends the saved token later (VAULT.PAYMENT-TOKEN.CREATED webhook).
 */
export function savedMethod(...sources) {
  const customer = v => typeof v.customer?.id === 'string' ? v.customer.id : null;
  for (const source of sources) {
    const paypal = source?.payment_source?.paypal?.attributes?.vault;
    if (paypal?.status === 'VAULTED' && typeof paypal.id === 'string') return { type: 'paypal', id: paypal.id, customer: customer(paypal) };
    const card = source?.payment_source?.card, v = card?.attributes?.vault;
    if (v?.status === 'VAULTED' && typeof v.id === 'string')
      return { type: 'card', id: v.id, customer: customer(v), ...cardLabel(card), networkReference: networkReference(...sources) };
  }
  return null;
}
/** The saved PayPal only (kept for callers written before card payments). */
export function savedPaypal(...sources) {
  const saved = savedMethod(...sources);
  return saved?.type === 'paypal' ? { id: saved.id, customer: saved.customer } : null;
}
// A capture PayPal answered with a refusal for the payment itself: DECLINED or FAILED. PayPal can mark such an order
// COMPLETED although nothing was taken, so the capture statuses decide, never the order status.
const captures = remote => Array.isArray(remote?.purchase_units?.[0]?.payments?.captures) ? remote.purchase_units[0].payments.captures : [];
const movedMoney = remote => captures(remote).some(c => !['DECLINED', 'FAILED'].includes(c?.status));
const refusedCapture = remote => captures(remote).length > 0 && !movedMoney(remote);
// A definite PayPal refusal of the order request (4xx, including 403 "not permitted"; not 401, timeouts, in-progress or rate limits).
const savingRefused = e => e instanceof PaymentError && e.code === 'PAYPAL_UNAVAILABLE' && e.detail?.stage === 'POST /v2/checkout/orders' &&
  Number.isInteger(e.detail.status) && e.detail.status >= 400 && e.detail.status < 500 && ![401, 408, 409, 429].includes(e.detail.status);
function logRenewalFallback(e) {
  try { console.error(JSON.stringify({ event:'RESOLUTE_AUTO_RENEWAL_FALLBACK', paypal:e.detail })); } catch { /* logging never changes the answer */ }
}
// renewals/autoRenewal: RESOLUTE automatic renewal (renewal-store.mjs). autoRenewal() is the server flag
// RESOLUTE_AUTO_RENEWAL_ENABLED; while it is off no order asks PayPal to save a payment method. Stopping a plan
// that already exists stays possible whatever the flag says.
// PayPal cannot take this card payment at all for this account / currency (Sandbox, Nov 29: every JPY card order answers
// 422 PAYER_CANNOT_PAY while USD works). Not the buyer's card being declined: the page offers PayPal instead.
const cardUnavailable = e => e instanceof PaymentError && ['PAYPAL_UNAVAILABLE','PAYPAL_DECLINED'].includes(e.code) &&
  (e.detail?.issue === 'PAYER_CANNOT_PAY' || e.detail?.name === 'PAYER_CANNOT_PAY');
// methods(): the in-page payment methods switched on (methods.mjs paymentMethods). Off by default: an order without a
// method is today's PayPal redirect order, and a request naming a method that is off is refused before anything is written.
export function paymentEngine({ store, paypal, merchantId, getUser, now = Date.now, environment = 'sandbox', canCharge = () => true, allowGuest = () => false, recovery = null, renewals = null, autoRenewal = () => false, methods = () => ({}) }) {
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
      const vault=savedMethod(...sources);
      // A card order saves a card, a PayPal order saves PayPal: anything else is not what the buyer agreed to save.
      if(vault && vault.type !== (order.quote.method === 'card' ? 'card' : 'paypal')) await store.flag(order,'AUTO_RENEWAL_METHOD_MISMATCH');
      else if(vault) await renewals.enroll(order.id,vault,now());
      // A card PayPal accepted for saving but has not saved yet (status APPROVED): the VAULT.PAYMENT-TOKEN.CREATED
      // webhook brings the token, so this is not a failure.
      else if(order.quote.method === 'card' && sources.some(s=>s?.payment_source?.card?.attributes?.vault?.status === 'APPROVED')) return;
      else await store.flag(order,'AUTO_RENEWAL_NOT_SAVED');
    } catch { try { await store.flag(order,'AUTO_RENEWAL_ENROLL_FAILED'); } catch { /* the payment itself is settled */ } }
  }
  const renewalFlag = order => order.auto_renewal_offered === true ? { autoRenewal:true } : {};
  return {
    async create(userId,body) {
      requireSales();
      // `method` (optional): an in-page payment (card fields, the in-page PayPal button, Google Pay, Apple Pay). Without it
      // the order is today's PayPal redirect order. A method whose flag is off is refused before anything is written.
      const named=body && typeof body === 'object' && Object.hasOwn(body,'method');
      input(body,named ? ['kind','language','requestKey','consentAt','method'] : ['kind','language','requestKey','consentAt']);
      if(!uuid(body.requestKey)) reject('INVALID_PAYMENT_INPUT',400);
      if(named && (!PAYMENT_METHODS.includes(body.method) || methods()?.[body.method] !== true)) reject('PAYMENT_METHOD_UNAVAILABLE',409);
      const consentAt=consentTime(body.consentAt,now());
      const m=await buyer(userId), time=now();
      if(isGuest(userId) && body.kind !== 'initial') reject('AUTH_REQUIRED',401);
      // The consent time (and the in-page method) are kept inside the order's quote (jsonb), so no new column is needed;
      // sameQuote ignores them.
      let order=await store.create(userId,body.requestKey,rights=>({...quote(body.kind,body.language,m,rights,time),termsConsentAt:consentAt,
        ...(named ? {method:body.method} : {})}),time,...(named ? [{inPage:true}] : []));
      if(order.quote.kind !== body.kind || order.quote.language !== body.language || order.quote.method !== (named ? body.method : undefined)) reject('IDEMPOTENCY_CONFLICT');
      if(Date.parse(order.expires_at) <= now()) reject('ORDER_EXPIRED');
      const inPage=order.quote.method !== undefined;
      let created=null;
      if(order.state === 'creating') {
        requireSales();
        // Saving for automatic renewal: today's PayPal order, the in-page PayPal button and cards. Apple Pay and Google Pay
        // payments are one-time only in Japan, so those buyers renew by hand after the notice.
        if(renewals && autoRenewal() && !isGuest(userId) && order.quote.kind === 'initial' &&
           (!inPage || SAVABLE_METHODS.includes(order.quote.method))) order=await renewals.offer(order);
        let remote;
        try { remote=await paypal.create(order); }
        catch(e) {
          // Card payments unavailable for this order (PAYER_CANNOT_PAY): close it, so it never counts as pending, and let
          // the page fall back to PayPal. A saving request is not the cause here, so no retry without it.
          if(inPage && order.quote.method !== 'paypal' && cardUnavailable(e)) {
            try { await store.decline(order,'CARD_UNAVAILABLE'); } catch { /* the answer to the buyer is the same */ }
            reject('CARD_UNAVAILABLE',409);
          }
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
        if(!inPage && order.state === 'created' && order.paypal_id === remote.id) created=approvalUrl(remote,remote.id,environment);
      }
      // An in-page order never leaves the page: the page hands paypalOrderId to PayPal's card fields or button.
      if(inPage) return { orderId:order.id,paypalOrderId:order.paypal_id,state:order.state,claimRequired:isGuest(order.user_id),quote:order.quote,
        expiresAt:order.expires_at,...renewalFlag(order),method:order.quote.method,approvalUrl:null,sandbox };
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
      const method=order.quote.method;
      // 3-D Secure still open (the buyer closed the bank's window, or the page was reloaded): the page runs it again.
      if(method !== undefined && remote?.status === 'PAYER_ACTION_REQUIRED') reject('CARD_AUTHENTICATION_REQUIRED',409);
      verifyOrder(order,remote,merchantId);
      // The liability-shift gate (Japan's 3-D Secure mandate): checked on PayPal's own record before anything is reserved.
      // A refused order is closed (nothing was taken); the page starts a new order when the buyer tries again.
      if(method !== undefined) {
        const refusal=liabilityRefusal(remote,method);
        if(refusal) { await store.decline(order,refusal); reject(refusal,refusal === 'PAYMENT_MISMATCH' ? 409 : 402); }
      }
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
      let captured;
      try { captured=await paypal.capture(order); }
      catch(e) {
        // In-page orders only: PayPal refused the capture outright (e.g. the card was declined). Read PayPal's order to be
        // sure nothing moved, then close the order; the page starts a new one when the buyer tries another card.
        if(!(method !== undefined && e instanceof PaymentError && e.code === 'PAYPAL_DECLINED')) throw e;
        const after=await paypal.get(order.paypal_id);
        if(movedMoney(after)) {
          if(after.status !== 'COMPLETED') return { state:'pending',sandbox };
          const state=await settle(order,after);
          if(state === 'paid') await enroll(order,after);
          return { state,sandbox };
        }
        if(cardUnavailable(e)) { await store.decline(order,'CARD_UNAVAILABLE'); reject('CARD_UNAVAILABLE',409); }
        await store.decline(order,'CAPTURE_DECLINED'); reject('PAYMENT_DECLINED',402);
      }
      const completed=await paypal.get(order.paypal_id);
      if(method !== undefined && refusedCapture(completed)) { await store.decline(order,'CAPTURE_DECLINED'); reject('PAYMENT_DECLINED',402); }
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
      // Back from PayPal: approved tells the checkout screen to capture by itself (no second button).
      const remote=!sandbox && current.state === 'created' ? await paypal.get(current.paypal_id) : null;
      const approved=remote?.status === 'APPROVED';
      // An in-page order has no PayPal page to send the buyer to. Back from a bank's 3-D Secure page (redirect fallback)
      // with the payment approved, the page completes it as for PayPal; capture() applies the liability-shift gate.
      if(current.quote?.method !== undefined) return { orderId:current.id,state:current.state,claimRequired:isGuest(current.user_id),quote:current.quote,
        expiresAt:current.expires_at,sandbox,...renewalFlag(current),method:current.quote.method,paypalOrderId:current.paypal_id,approvalUrl:null,
        ...(approved ? {approved:true} : {}),...(remote?.status === 'PAYER_ACTION_REQUIRED' ? {authenticationRequired:true} : {}) };
      return { orderId:current.id,state:current.state,claimRequired:isGuest(current.user_id),quote:current.quote,expiresAt:current.expires_at,sandbox,...renewalFlag(current),
        ...(!sandbox ? {approvalUrl:current.state === 'created' && !approved ? approvalUrl(remote,current.paypal_id,environment) : null,
          ...(approved ? {approved:true} : {})} : {}) };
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
      return { ...(await renewals.view(userId)),sandbox };
    },
    async setAutoRenewal(userId,body) {
      input(body,['enabled']);
      if(typeof body.enabled !== 'boolean') reject('INVALID_PAYMENT_INPUT',400);
      if(isGuest(userId) || !renewals) reject('AUTO_RENEWAL_UNAVAILABLE',404);
      await member(userId);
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
          // The saved token must be the kind the order asked to save: a card for a card order, else PayPal.
          const card=order.quote?.method === 'card';
          if(token.id !== resource.id || !(card ? token.payment_source?.card : token.payment_source?.paypal)) reject('PAYMENT_MISMATCH');
          const customer=typeof token.customer?.id === 'string' ? token.customer.id : null;
          // A card renewal names the first payment's network reference (stored credential), read from PayPal's order.
          const enrolled=await renewals.enroll(order.id,card ? {type:'card',id:token.id,customer,...cardLabel(token.payment_source.card),
            networkReference:order.paypal_id ? networkReference(await paypal.get(order.paypal_id)) : null}
            : {id:token.id,customer},now());
          // The token can arrive while the capture is still being recorded: answer "retry later" so PayPal sends it again.
          // Card orders only, so today's PayPal handling is unchanged.
          if(card && enrolled === 'not-eligible' && ['creating','created','capturing'].includes(order.state)) reject('PAYMENT_NOT_SETTLED',503);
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
