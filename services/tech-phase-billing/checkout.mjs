import { approvalUrl, periodOfMinor } from './paypal.mjs';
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
export function checkoutService({ store, paypal, termsVersion, now = Date.now, cards = null }) {
  // A card checkout that never moved money (db/tech-phase/011_card_billing.sql) gives way when the member chooses
  // PayPal instead; one that is paid or may still be paying keeps EXISTING_SUBSCRIPTION. Without card rows (or the
  // card store) this is the PayPal Subscriptions checkout exactly as before.
  async function reserve(userId, currency, period, agreedAt) {
    let row;
    try { row = await store.reserve(userId, currency, termsVersion, period, agreedAt); }
    catch (error) { if (error?.message !== 'EXISTING_SUBSCRIPTION' || !cards || !await cards.release(userId, now())) throw error; return store.reserve(userId, currency, termsVersion, period, agreedAt); }
    if (row.kind !== 'card') return row;
    if (!cards || !await cards.release(userId, now())) throw Error('EXISTING_SUBSCRIPTION');
    return store.reserve(userId, currency, termsVersion, period, agreedAt);
  }
  return {
    async start(userId, currency, acceptedTerms, period = 'month', consentAt) {
      if (!termsVersion || acceptedTerms !== termsVersion) throw Error('TERMS_REQUIRED');
      const agreedAt = consentTime(consentAt, now());
      let row = await reserve(userId, currency, period, agreedAt);
      if (row.kind === 'card') throw Error('EXISTING_SUBSCRIPTION');
      if (!row.paypal_id) {
        // PayPal retains create keys for 72h. Never blindly retry after that window.
        const age = now() - new Date(row.created_at).getTime();
        if (!Number.isFinite(age) || age < 0 || age >= 71 * 3600000) throw Error('RECONCILIATION_REQUIRED');
        const remote = await paypal.create({ id: row.id, currency: row.currency, period: periodOfMinor(row.currency, row.minor) });
        row = await store.attach(userId, row.id, remote.id);
        return { id: row.id, approvalUrl: remote.approvalUrl };
      }
      const remote = await paypal.get(row.paypal_id);
      if (remote.id !== row.paypal_id || remote.custom_id !== row.id) throw Error('SUBSCRIPTION_MISMATCH');
      return { id: row.id, status: remote.status,
        approvalUrl: remote.status === 'APPROVAL_PENDING' ? approvalUrl(remote,paypal.environment ?? 'sandbox') : null };
    },
    async cancel(userId, id) {
      const row = await store.get(userId,id);
      if (row?.kind === 'card') {
        // Card contract: stop scheduling at once (no PayPal call needed for that), keep access until the paid period
        // ends, then delete the saved card at PayPal. If that fails, the renewal job deletes it on its next run.
        const before = cards && await cards.stop(userId,id,now());
        if (!before) throw Error('SUBSCRIPTION_NOT_FOUND');
        if (before.vault_id) {
          try { await paypal.deletePaymentToken(before.vault_id); await cards.tokenGone(before.vault_id,'MEMBER_CANCELLED',now()); }
          catch { /* token_delete_pending stays set */ }
        }
        return { status: 'cancelled' };
      }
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
