import { PAYPAL_ORDER } from './paypal.mjs';
import { cardSalesEnabled } from './card-checkout.mjs';
// The three card actions shared by the Sandbox and Live handlers (http.mjs, live-http.mjs) and both gateways.
//  card-config  GET  -> {enabled:false} while TECH_PHASE_CARD_BILLING_ENABLED is not "true"; else {enabled, environment, clientId}
//  card-create  POST {currency, acceptedTerms, consentAt, period?} -> {id, orderId}
//  card-capture POST {id, orderId} -> {status, environment, plan, proExpiresAt}
// No plan, price, amount, card data or return URL is accepted from the browser.
export const CARD_ACTIONS = Object.freeze(['card-config', 'card-create', 'card-capture']);
export const cardMethod = action => action === 'card-config' ? 'GET' : 'POST';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Exact body shape for a card POST, or null (400). acceptedTerms is compared with the server's terms version later. */
export function cardInput(action, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (action === 'card-create') {
    const extra = Object.hasOwn(body, 'period') ? 1 : 0;
    if (keys.length !== 3 + extra || !['currency', 'acceptedTerms', 'consentAt'].every(k => Object.hasOwn(body, k)) ||
        !['JPY', 'USD'].includes(body.currency) || typeof body.acceptedTerms !== 'string' || typeof body.consentAt !== 'string' ||
        (extra && !['month', 'year'].includes(body.period))) return null;
    return { currency: body.currency, acceptedTerms: body.acceptedTerms, period: body.period ?? 'month', consentAt: body.consentAt };
  }
  if (action === 'card-capture') {
    if (keys.length !== 2 || !uuid.test(body.id ?? '') || typeof body.orderId !== 'string' || !PAYPAL_ORDER.test(body.orderId)) return null;
    return { id: body.id, orderId: body.orderId };
  }
  return null;
}
/** Run one card action for an authenticated member. `read` reads the bounded JSON body. */
export async function runCardAction({ env, action, userId, services, read, reply }) {
  if (action === 'card-config') return reply(cardSalesEnabled(env) ? (await services()).card.config() : { enabled: false });
  if (!cardSalesEnabled(env)) return reply({ error: 'billing-disabled' }, 503);
  const input = cardInput(action, await read());
  if (!input) return reply({ error: 'input' }, 400);
  const svc = await services();
  if (action === 'card-create') return reply(await svc.card.start(userId, input.currency, input.acceptedTerms, input.period, input.consentAt));
  return reply(await svc.card.capture(userId, input.id, input.orderId));
}
