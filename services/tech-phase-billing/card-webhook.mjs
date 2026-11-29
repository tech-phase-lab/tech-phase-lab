import { cardRenewalJob } from './card-renewal.mjs';
// Signed PayPal notifications for card contracts, next to PAYMENT.SALE.* and BILLING.SUBSCRIPTION.* in webhook.mjs.
// Called only after the signature was verified, and only while a card flag is on (card-checkout.mjs
// cardNotificationsEnabled); otherwise these events are ignored exactly as before.
// As for Subscriptions, an event's own status or amounts are never applied: a capture event triggers a fresh read of
// our order from PayPal; a refund or reversal records the adverse evidence first, then holds the member's contract.
// The Sandbox app is shared with RESOLUTE, so captures, refunds and tokens that are not ours are simply ignored.
export const CARD_EVENTS = Object.freeze(['PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.DECLINED',
  'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED', 'VAULT.PAYMENT-TOKEN.CREATED', 'VAULT.PAYMENT-TOKEN.DELETED']);
const CAPTURE = /^[A-Za-z0-9-]{3,50}$/, ORDER = /^[A-Z0-9]{8,32}$/, TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
/** The capture a refund belongs to: its "up" link (/v2/payments/captures/{id}). */
export function refundedCapture(resource) {
  const up = Array.isArray(resource?.links) ? resource.links.filter(l => l?.rel === 'up') : [];
  if (up.length !== 1) return null;
  let url; try { url = new URL(up[0].href); } catch { return null; }
  const match = /^\/v2\/payments\/captures\/([A-Za-z0-9-]{3,50})$/.exec(url.pathname);
  return ['api.paypal.com', 'api-m.paypal.com', 'api.sandbox.paypal.com', 'api-m.sandbox.paypal.com'].includes(url.hostname) && match ? match[1] : null;
}
export function cardWebhook({ store, cards, paypal, allowedUser, now = Date.now }) {
  const owner = async order => { const sub = order && await cards.subscription(order.subscription_id); return sub && allowedUser(sub.user_id) ? sub : null; };
  async function adverse(captureId, reason) {
    const local = await store.findPayment(captureId);
    if (local && !allowedUser(local.user_id)) return { status: 'ignored' };
    await store.holdTransaction(captureId, reason); // a tombstone even before our payment row exists
    if (!local) return { status: 'ignored' };
    await store.hold(local.user_id, local.id, reason);
    if (local.kind === 'card') await cards.holdContract(local.id, reason, now());
    return { status: 'review-required' };
  }
  return async (type, event) => {
    const r = event.resource;
    if (type.startsWith('PAYMENT.CAPTURE.') && !['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'].includes(type)) {
      const captureId = r?.id, orderId = r?.supplementary_data?.related_ids?.order_id;
      if (!CAPTURE.test(captureId ?? '') || (orderId !== undefined && !ORDER.test(orderId))) throw Error('INVALID_EVENT');
      const order = (orderId && await cards.orderByPaypal(orderId)) || await cards.orderByCapture(captureId);
      if (!order || !await owner(order)) return { status: 'ignored' };
      if (!['capturing', 'pending', 'uncertain'].includes(order.state)) return { status: order.state === 'paid' ? 'verified' : 'ignored' };
      // Settle exactly as the scheduler does (fresh read, decline -> retry schedule for renewals), for this one order.
      const job = cardRenewalJob({ store, enabled: true, now, paypal,
        cards: { ...cards, openCharges: async () => [order], due: async () => [], tokensToDelete: async () => [], noticesDue: async () => [] } });
      const report = await job();
      return { status: report.review ? 'review-required' : report.charged || report.settled ? 'verified' : report.declined || report.ended ? 'declined' : 'payment-pending' };
    }
    if (type === 'PAYMENT.CAPTURE.REFUNDED' || type === 'PAYMENT.CAPTURE.REVERSED') {
      const captureId = type === 'PAYMENT.CAPTURE.REFUNDED' ? refundedCapture(r) : r?.id;
      if (!CAPTURE.test(captureId ?? '')) throw Error('INVALID_EVENT');
      return adverse(captureId, type.endsWith('REFUNDED') ? 'REFUNDED' : 'REVERSED');
    }
    if (type === 'VAULT.PAYMENT-TOKEN.CREATED') {
      const orderId = r?.metadata?.order_id;
      if (!TOKEN.test(r?.id ?? '')) throw Error('INVALID_EVENT');
      if (!ORDER.test(orderId ?? '')) return { status: 'ignored' };
      const order = await cards.orderByPaypal(orderId);
      if (!order || !await owner(order)) return { status: 'ignored' };
      return { status: await cards.tokenCreated(orderId, { id: r.id, customerId: r.customer?.id }, now()) === 'attached' ? 'verified' : 'ignored' };
    }
    if (type === 'VAULT.PAYMENT-TOKEN.DELETED') {
      if (!TOKEN.test(r?.id ?? '')) throw Error('INVALID_EVENT');
      const contract = await cards.contractByVault(r.id);
      if (!contract || !await owner({ subscription_id: contract.subscription_id })) return { status: 'ignored' };
      await cards.tokenGone(r.id, 'TOKEN_DELETED', now());
      return { status: 'verified' };
    }
    return null;
  };
}
