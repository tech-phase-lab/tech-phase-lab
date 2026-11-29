import { periodOfMinor } from './paypal.mjs';
// Read-only views of a card contract for the account/billing page (account-view.mjs) and the account-deletion
// evidence (account-deletion-check.mjs). Same shapes as the PayPal Subscriptions views; never the vault token.
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const major = (currency, minor) => currency === 'JPY' ? String(minor) : (minor / 100).toFixed(2);
/** Card brand and last 4 as PayPal reported them at the first capture. */
export const cardMethod = contract => contract?.last4 ? { provider: 'card', brand: contract.brand ?? null, last4: contract.last4 } : { provider: 'card', brand: null, last4: null };
export function cardContractView(summary, local, contract) {
  const period = periodOfMinor(local.currency, local.minor), amount = major(local.currency, local.minor);
  const accessExpiresAt = date(summary.proExpiresAt);
  const base = { accessPlan: summary.plan, amount, currency: local.currency, period, paymentMethod: cardMethod(contract), startedAt: date(contract?.anchor_at) };
  if (!contract || contract.state === 'pending') return { ...base, verification: 'pending', status: null, autoRenew: null, nextBillingAt: null, accessExpiresAt,
    paymentMethod: null, unavailableFields: ['status', 'nextBillingAt', 'accessExpiresAt'], reason: 'approval-pending' };
  if (summary.reviewRequired || contract.state === 'review') return { ...base, verification: 'unavailable', status: null, autoRenew: null, nextBillingAt: null, accessExpiresAt,
    unavailableFields: ['status', 'nextBillingAt', ...(accessExpiresAt ? [] : ['accessExpiresAt'])], reason: 'review-required' };
  if (contract.state === 'active' || contract.state === 'past_due') {
    // past_due: the period ended and a declined renewal is retried; the next attempt is the next billing date.
    const nextBillingAt = date(contract.state === 'past_due' ? contract.next_attempt_at : contract.current_period_end);
    return { ...base, verification: 'verified', status: 'active', autoRenew: true, nextBillingAt, accessExpiresAt,
      unavailableFields: nextBillingAt ? [] : ['nextBillingAt'], reason: contract.state === 'past_due' ? 'payment-retrying' : null };
  }
  // stopped (auto-renew off, card removed, card not saved) or ended (renewals could not be paid, expired card)
  if (accessExpiresAt) return { ...base, verification: 'verified', status: 'renewal-stopped', autoRenew: false, nextBillingAt: null, accessExpiresAt, unavailableFields: [], reason: null };
  return { ...base, verification: 'verified', status: 'none', autoRenew: false, nextBillingAt: null, accessExpiresAt: null, paymentMethod: null, unavailableFields: [], reason: null };
}
/** Provider-equivalent status for the deletion check: ACTIVE while it can still charge, CANCELLED once it cannot. */
export function cardDeletionStatus(contract, openOrders = 0) {
  if (!contract || openOrders) return 'unknown'; // a first payment whose answer is not final could still be moving
  if (['active', 'past_due'].includes(contract.state)) return 'ACTIVE';
  if (['stopped', 'ended'].includes(contract.state)) return contract.token_delete_pending ? 'unknown' : 'CANCELLED';
  if (contract.state === 'pending') return 'EXPIRED'; // nothing paid, nothing can renew
  return 'unknown'; // review
}
