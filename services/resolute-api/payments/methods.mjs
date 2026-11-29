import { reject } from './policy.mjs';

// Server flags for the in-page payment methods (PayPal Expanded Checkout). All default off: with them off, every order is
// today's PayPal redirect order and nothing reaches PayPal differently. The owner turns them on after PayPal approves
// Advanced Credit and Debit Card payments (ACDC) for the live account.
//   RESOLUTE_CARD_FIELDS_ENABLED=true  card fields (3-D Secure always) and the in-page PayPal button
//   RESOLUTE_GOOGLE_PAY_ENABLED=true   Google Pay (needs the card flag too)
//   RESOLUTE_APPLE_PAY_ENABLED=true    Apple Pay (needs the card flag too, and the domain registered in PayPal)
// The web app has the same three names (app/resolute/checkout/page.tsx): both sides must be on for a method to show.
export function paymentMethods(env) {
  const card = env.RESOLUTE_CARD_FIELDS_ENABLED === 'true';
  return Object.freeze({ card, paypal: card,
    google_pay: card && env.RESOLUTE_GOOGLE_PAY_ENABLED === 'true',
    apple_pay: card && env.RESOLUTE_APPLE_PAY_ENABLED === 'true' });
}

// The name on the buyer's card statement, per purchase unit (PayPal soft_descriptor, at most 22 characters). A config
// value: RESOLUTE_PAYPAL_SOFT_DESCRIPTOR, "RESOLUTE" when unset. Sent only with in-page orders and card renewals, so
// today's PayPal orders are unchanged. A malformed value stops the payment configuration (fail closed, never a guess).
export const DEFAULT_SOFT_DESCRIPTOR = 'RESOLUTE';
export function softDescriptor(value) {
  if (value === undefined || value === '') return DEFAULT_SOFT_DESCRIPTOR;
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 .*-]{0,21}$/.test(value)) reject('PAYMENT_UNAVAILABLE', 503);
  return value;
}
