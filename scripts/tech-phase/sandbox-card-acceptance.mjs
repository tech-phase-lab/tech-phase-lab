// Tech Phase PRO card path: Sandbox acceptance against PayPal's Sandbox API. Never live, never the billing database.
// Run inside the Railway SANDBOX billing service context (it reads the Sandbox app credentials from env there), e.g.
//   railway run --service <tech-phase-billing-sandbox> -- \
//     env TECH_PHASE_CARD_ACCEPTANCE_CONFIRM=sandbox-card-acceptance node scripts/tech-phase/sandbox-card-acceptance.mjs
// Optional: TECH_PHASE_CARD_ACCEPTANCE_CURRENCIES=USD,JPY (default both), TECH_PHASE_CARD_ACCEPTANCE_REFUND=true to refund
// the Sandbox test captures at the end.
// Prints one JSON line per step with statuses and non-personal fields only: never credentials, tokens, ids or bodies.
//
// For each currency (monthly server price):
//  service-create     our createCardOrder request exactly as production sends it (no card data; SCA_ALWAYS, vault,
//                     CIT FIRST) -> CREATED or PAYER_ACTION_REQUIRED. 422 PAYER_CANNOT_PAY -> card-currency-unavailable
//                     (the page then offers PayPal for this currency) and the rest of this currency is skipped.
//  sca-always         a Sandbox test card sent server-side with SCA_ALWAYS -> PAYER_ACTION_REQUIRED (3-D Secure needs the
//                     cardholder; it cannot be completed headless).
//  first-vault        headless stand-in for a completed 3-D Secure (Sandbox only, SCA_WHEN_REQUIRED, same vault and CIT
//                     FIRST fields) -> COMPLETED + VAULTED; our own parser (cardOrderOutcome) must read it as paid.
//  renewal            our chargeVault request (MIT SUBSEQUENT, vault id, previous network reference, no CVV) -> COMPLETED,
//                     read as paid by cardOrderOutcome.
//  renewal-replay     the same PayPal-Request-Id again -> the same PayPal order (no second charge).
//  token-read / token-delete / token-gone   GET, DELETE (204), GET again (404) on /v3/vault/payment-tokens.
// The browser half (card fields + a real 3-D Secure challenge) is checked by hand on the preview page; see the PR.
import { randomUUID as uuid } from 'node:crypto';
import { sandboxConfig, createPaypal, cardUnit, offer } from '../../services/tech-phase-billing/paypal.mjs';
import { cardOrderOutcome } from '../../services/tech-phase-billing/settlement.mjs';

const BASE = 'https://api-m.sandbox.paypal.com';
const TEST_CARD = Object.freeze({ number: '4012888888881881', expiry: '2030-12', security_code: '123' }); // PayPal Sandbox test Visa
const short = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : null;

export async function runCardAcceptance({ env, fetcher = fetch, log = line => console.log(JSON.stringify(line)), randomUUID = uuid, now = Date.now }) {
  const require = (ok, code) => { if (!ok) throw Error(code); };
  require(env.TECH_PHASE_CARD_ACCEPTANCE_CONFIRM === 'sandbox-card-acceptance', 'CONFIRM_REQUIRED');
  require(env.TECH_PHASE_PAYPAL_ENV === 'sandbox' && env.TECH_PHASE_BILLING_RUNTIME === 'railway-sandbox', 'SANDBOX_SERVICE_REQUIRED');
  const config = sandboxConfig(env); // the Sandbox app only; throws BILLING_DISABLED otherwise
  require(config.base === BASE, 'SANDBOX_ONLY');
  const currencies = (env.TECH_PHASE_CARD_ACCEPTANCE_CURRENCIES || 'USD,JPY').split(',').map(s => s.trim());
  require(currencies.length >= 1 && currencies.every(c => c === 'JPY' || c === 'USD'), 'CURRENCIES');
  const paypal = createPaypal(config, fetcher);
  // Raw calls for the two headless stand-ins (a test card number sent server-side, Sandbox only).
  let bearer;
  async function raw(path, body, key) {
    if (!bearer) {
      const res = await fetcher(BASE + '/v1/oauth2/token', { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Basic ' + Buffer.from(`${config.clientId}:${config.secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials' });
      require(res.ok, `AUTH_HTTP_${res.status}`);
      bearer = (await res.json()).access_token; require(typeof bearer === 'string' && bearer.length > 10, 'AUTH');
    }
    const res = await fetcher(BASE + path, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json', Prefer: 'return=representation', 'PayPal-Request-Id': key }, body: JSON.stringify(body) });
    let data = null; try { data = await res.json(); } catch { /* no body */ }
    return { http: res.status, data };
  }
  const results = [];
  const step = (currency, name, fields) => { const line = { step: name, currency, ...fields }; results.push(line); log(line); return line; };
  for (const currency of currencies) {
    const q = offer(currency, 'month');
    const first = { id: randomUUID(), purpose: 'first', currency, minor: q.minor, created_at: new Date(now() - 60000).toISOString() };
    // 1. production request shape
    try {
      const created = await paypal.createCardOrder(first);
      step(currency, 'service-create', { status: created.status, ok: ['CREATED', 'PAYER_ACTION_REQUIRED'].includes(created.status) });
    } catch (error) {
      const issue = short(error?.detail?.issue);
      if (issue === 'PAYER_CANNOT_PAY') { step(currency, 'service-create', { status: 'card-currency-unavailable', issue, ok: true, note: 'card refused for this currency; the page offers PayPal' }); continue; }
      step(currency, 'service-create', { status: 'error', error: short(error?.message), http: error?.detail?.status ?? null, issue, ok: false }); continue;
    }
    const card = attributes => ({ card: { ...TEST_CARD, attributes, stored_credential: { payment_initiator: 'CUSTOMER', payment_type: 'RECURRING', usage: 'FIRST' } } });
    // 2. 3-D Secure always -> payer action
    const sca = await raw('/v2/checkout/orders', { intent: 'CAPTURE', purchase_units: [cardUnit({ ...first, id: randomUUID() })],
      payment_source: card({ verification: { method: 'SCA_ALWAYS' }, vault: { store_in_vault: 'ON_SUCCESS' } }) }, randomUUID());
    step(currency, 'sca-always', { http: sca.http, status: short(sca.data?.status), issue: short(sca.data?.details?.[0]?.issue),
      payerActionLink: Array.isArray(sca.data?.links) && sca.data.links.some(l => l?.rel === 'payer-action'), ok: sca.data?.status === 'PAYER_ACTION_REQUIRED' });
    // 3. headless first payment with vault (stand-in for a completed 3-D Secure)
    const firstLocal = { ...first, id: randomUUID() };
    const paid = await raw('/v2/checkout/orders', { intent: 'CAPTURE', purchase_units: [cardUnit(firstLocal)],
      payment_source: card({ verification: { method: 'SCA_WHEN_REQUIRED' }, vault: { store_in_vault: 'ON_SUCCESS' } }) }, randomUUID());
    let outcome = null;
    try { outcome = cardOrderOutcome({ ...firstLocal, paypal_order_id: paid.data?.id }, paid.data, now()); } catch { outcome = null; }
    step(currency, 'first-vault', { http: paid.http, status: short(paid.data?.status), issue: short(paid.data?.details?.[0]?.issue), parsed: outcome?.state ?? 'rejected',
      vault: outcome?.vault?.status ?? null, brand: outcome?.card?.brand ?? null, networkReference: Boolean(outcome?.network?.id), ok: outcome?.state === 'paid' && outcome.vault?.status === 'VAULTED' });
    if (outcome?.state !== 'paid' || !outcome.vault?.id) continue;
    const contract = { vault_id: outcome.vault.id, network_reference_id: outcome.network.id, network_reference_date: outcome.network.date, network: outcome.network.network };
    const captures = [outcome.captureId];
    // 4. renewal on the saved card, and 5. the same request id again
    const renewal = { id: randomUUID(), purpose: 'renewal', currency, minor: q.minor, created_at: new Date(now() - 60000).toISOString() };
    let charged = null, again = null;
    try { charged = await paypal.chargeVault(renewal, contract); } catch (error) { step(currency, 'renewal', { status: 'error', error: short(error?.message), issue: short(error?.detail?.issue), ok: false }); }
    if (charged) {
      let r = null; try { r = cardOrderOutcome({ ...renewal, paypal_order_id: charged.id }, charged, now()); } catch { r = null; }
      step(currency, 'renewal', { status: short(charged.status), parsed: r?.state ?? 'rejected', ok: r?.state === 'paid' });
      if (r?.captureId) captures.push(r.captureId);
      try { again = await paypal.chargeVault(renewal, contract); } catch { again = null; }
      step(currency, 'renewal-replay', { sameOrder: Boolean(again && again.id === charged.id), ok: Boolean(again && again.id === charged.id) });
    }
    // 6. saved-card lifecycle
    try { const t = await paypal.getPaymentToken(contract.vault_id); step(currency, 'token-read', { expiryPresent: /^[0-9]{4}-[0-9]{2}$/.test(t?.payment_source?.card?.expiry ?? ''), ok: true }); }
    catch (error) { step(currency, 'token-read', { status: 'error', error: short(error?.message), ok: false }); }
    try { step(currency, 'token-delete', { status: await paypal.deletePaymentToken(contract.vault_id), ok: true }); }
    catch (error) { step(currency, 'token-delete', { status: 'error', error: short(error?.message), ok: false }); }
    try { await paypal.getPaymentToken(contract.vault_id); step(currency, 'token-gone', { gone: false, ok: false }); }
    catch (error) { step(currency, 'token-gone', { gone: error?.message === 'PAYPAL_RESOURCE_NOT_FOUND', ok: error?.message === 'PAYPAL_RESOURCE_NOT_FOUND' }); }
    if (env.TECH_PHASE_CARD_ACCEPTANCE_REFUND === 'true') for (const id of captures) {
      const refund = await raw(`/v2/payments/captures/${id}/refund`, {}, randomUUID());
      step(currency, 'refund', { http: refund.http, status: short(refund.data?.status), ok: ['COMPLETED', 'PENDING'].includes(refund.data?.status) });
    }
  }
  const failed = results.filter(r => r.ok === false).length;
  log({ step: 'summary', steps: results.length, failed });
  return failed ? 1 : 0;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  try { process.exitCode = await runCardAcceptance({ env: process.env }); }
  catch (error) { console.log(JSON.stringify({ step: 'refused', error: short(error?.message) ?? 'ERROR' })); process.exitCode = 1; }
}
