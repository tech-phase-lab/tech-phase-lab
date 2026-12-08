import { approvalUrl, periodOfMinor } from './paypal.mjs';
import { lapsedCheckout } from './stale-checkout.mjs';
import { lapsedReason, logCheckoutClosed, logCheckoutCreated } from './checkout-log.mjs';
// The time the member ticked 「利用規約とプライバシーポリシーに同意する」 above the button (lawyer review, Nov 24).
// Required for every new checkout and stored on the subscription row (terms_consent_at, db/tech-phase/010_terms_consent.sql).
// Only the format and "not in the future" (10 minutes of clock skew) are checked: it is the member's own clock.
export function consentTime(value, now) {
  const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(now) || at > now + 600000) throw Error('CONSENT_REQUIRED');
  return new Date(at).toISOString();
}
// Internal authenticated-service API, not a public HTTP handler. userId must come
// from verified Clerk authentication. No return-page input can grant membership.
export function checkoutService({ store, paypal, termsVersion, now = Date.now }) {
  /**
   * Before a new checkout (PayPal or card): close the member's open PayPal checkout when PayPal says it can no longer be approved
   * (404, or CANCELLED / EXPIRED with no payment; stale-checkout.mjs lapsedCheckout). A checkout PayPal still holds as APPROVAL_PENDING
   * stays open (same plan resumes it, anything else is EXISTING_SUBSCRIPTION as before), and so does every row when PayPal cannot be
   * reached. Never throws: the checkout that follows keeps today's behaviour. true when a row was closed.
   */
  async function releaseLapsed(userId) {
    if (typeof store.openPaypalCheckout !== 'function' || typeof store.closeLapsedCheckout !== 'function') return false;
    try {
      const row = await store.openPaypalCheckout(userId);
      if (!row || !lapsedCheckout(row, { error: Error('PAYPAL_SUBSCRIPTION_NOT_FOUND') }, now())) return false; // row conditions only
      let remote = null, error = null;
      try { remote = await paypal.get(row.paypal_id); } catch (e) { error = e; }
      if (!lapsedCheckout(row, { remote, error }, now())) return false;
      const at = now();
      const closed = await store.closeLapsedCheckout(userId, row.id, row.paypal_id, at);
      if (closed === true) logCheckoutClosed({ reason: lapsedReason({ remote, error }), source: 'checkout', provider: 'paypal',
        previousState: row.state, currency: row.currency, minor: row.minor, createdAt: row.created_at, now: at });
      return closed;
    } catch { return false; }
  }
  // What the site's PayPal JS SDK button needs (no guest card path for PRO, owner Dec 8): the PayPal subscription id this checkout
  // created and the public client id of the app that created it. Both are public (PayPal puts them in the browser anyway).
  const sdk = paypalId => typeof paypal.clientId === 'string' && paypal.clientId && /^I-[A-Z0-9]{8,32}$/.test(paypalId ?? '')
    ? { paypalId, clientId: paypal.clientId } : {};
  return {
    releaseLapsed,
    async start(userId, currency, acceptedTerms, period = 'month', consentAt) {
      if (!termsVersion || acceptedTerms !== termsVersion) throw Error('TERMS_REQUIRED');
      const agreedAt = consentTime(consentAt, now());
      await releaseLapsed(userId);
      let row = await store.reserve(userId, currency, termsVersion, period, agreedAt);
      if (!row.paypal_id) {
        // PayPal retains create keys for 72h. Never blindly retry after that window.
        const age = now() - new Date(row.created_at).getTime();
        if (!Number.isFinite(age) || age < 0 || age >= 71 * 3600000) throw Error('RECONCILIATION_REQUIRED');
        // Coming back while a paid period still runs (owner, Dec 6): PayPal starts billing when that period ends, so the member
        // keeps PRO without a gap and never pays twice for the same days.
        let current = { plan: 'free' };
        try { current = await store.entitlement(userId, now()); } catch { /* no paid period known: start now, as before */ }
        const startTime = current.plan === 'pro' && Date.parse(current.proExpiresAt) > now() + 3600000 ? current.proExpiresAt : null;
        const remote = await paypal.create({ id: row.id, currency: row.currency, period: periodOfMinor(row.currency, row.minor), ...(startTime ? { startTime } : {}) });
        const resumed = row.resumed === true;
        row = await store.attach(userId, row.id, remote.id);
        logCheckoutCreated({ provider: 'paypal', currency: row.currency, minor: row.minor, resumed });
        return { id: row.id, approvalUrl: remote.approvalUrl, ...sdk(remote.id) };
      }
      const remote = await paypal.get(row.paypal_id);
      if (remote.id !== row.paypal_id || remote.custom_id !== row.id) throw Error('SUBSCRIPTION_MISMATCH');
      // An open PayPal checkout (it already has a PayPal subscription) is always resumed.
      logCheckoutCreated({ provider: 'paypal', currency: row.currency, minor: row.minor, resumed: true });
      return { id: row.id, status: remote.status,
        ...(remote.status === 'APPROVAL_PENDING' ? { approvalUrl: approvalUrl(remote,paypal.environment ?? 'sandbox'), ...sdk(remote.id) } : { approvalUrl: null }) };
    },
    async cancel(userId, id) {
      const row = await store.get(userId,id);
      if (!row?.paypal_id) throw Error('SUBSCRIPTION_NOT_FOUND');
      const remote = await paypal.get(row.paypal_id);
      if (remote.id !== row.paypal_id || remote.custom_id !== row.id) throw Error('SUBSCRIPTION_MISMATCH');
      // Recover a lost cancellation response by reading PayPal before retrying.
      if (!['CANCELLED','EXPIRED'].includes(remote.status)) {
        if (!['ACTIVE','SUSPENDED'].includes(remote.status)) throw Error('SUBSCRIPTION_NOT_CANCELLABLE');
        await paypal.cancel(row.paypal_id);
      }
      await store.cancelled(userId,id);
      return { status: 'cancelled' };
    },
  };
}
