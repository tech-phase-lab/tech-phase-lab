import { periodOfMinor } from './paypal.mjs';
// One-line JSON logs of what happened to a member's checkout (owner, Dec 7), next to TECH_PHASE_CHECKOUT_FAILED (live-http.mjs):
//   TECH_PHASE_CHECKOUT_CLOSED  an old, never-paid checkout row was closed ('expired'): why, by which path, the row's provider, its
//                               state before, its plan (period / currency) and its age in whole minutes.
//   TECH_PHASE_CHECKOUT_CREATED a checkout was opened or resumed: provider, plan and whether an open checkout row was resumed.
// Only these allowlisted fields and values (anything else becomes 'unknown'). Never a member id, an email, a row or PayPal id, an
// approval link, a token or a provider response. Logging never throws and never changes the checkout.
const REASONS = new Set(['never-attached', 'paypal-not-found', 'paypal-cancelled', 'paypal-expired']);
// Which path closed it: the member's PayPal checkout, the member's card checkout, or the live recovery job.
const SOURCES = new Set(['checkout', 'card-checkout', 'recovery']);
const PROVIDERS = new Set(['paypal', 'robotpayment', 'robotpayment-bank']);
const STATES = new Set(['creating', 'approval_pending']);
const PERIODS = new Set(['month', 'year']);
const CURRENCIES = new Set(['JPY', 'USD']);
const pick = (allowed, value) => allowed.has(value) ? value : 'unknown';
const time = v => v instanceof Date ? v.getTime() : Date.parse(String(v ?? ''));
function planPeriod(currency, minor) { try { return periodOfMinor(currency, minor); } catch { return null; } }

/** The reason for closing after PayPal answered about the old checkout (stale-checkout.mjs lapsedCheckout). */
export function lapsedReason({ remote = null, error = null } = {}) {
  if (error) return error.message === 'PAYPAL_SUBSCRIPTION_NOT_FOUND' ? 'paypal-not-found' : null;
  return remote?.status === 'CANCELLED' ? 'paypal-cancelled' : remote?.status === 'EXPIRED' ? 'paypal-expired' : null;
}

export function logCheckoutClosed({ reason, source, provider, previousState, currency, minor, createdAt, now = Date.now() }, log = console.log) {
  try {
    const created = time(createdAt);
    const age = Number.isFinite(created) && Number.isFinite(now) && now >= created ? Math.floor((now - created) / 60000) : null;
    log(JSON.stringify({ event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: pick(REASONS, reason), source: pick(SOURCES, source),
      provider: pick(PROVIDERS, provider ?? 'paypal'), previousState: pick(STATES, previousState),
      period: pick(PERIODS, planPeriod(currency, minor)), currency: pick(CURRENCIES, currency), ageMinutes: age }));
  } catch { /* a log line never breaks a checkout */ }
}

/** period, or a PayPal row's currency and minor (amount) to read it from. */
export function logCheckoutCreated({ provider, period, currency, minor, resumed }, log = console.log) {
  try {
    log(JSON.stringify({ event: 'TECH_PHASE_CHECKOUT_CREATED', provider: pick(PROVIDERS, provider),
      period: pick(PERIODS, period ?? planPeriod(currency, minor)),
      currency: pick(CURRENCIES, currency), resumed: resumed === true }));
  } catch { /* a log line never breaks a checkout */ }
}
