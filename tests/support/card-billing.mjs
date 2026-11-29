// Shared fixtures for the Tech Phase PRO card tests: PGlite with the real migrations, and a PayPal Orders v2 / vault double.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { cardUnit } from '../../services/tech-phase-billing/paypal.mjs';
import { billingStore } from '../../services/tech-phase-billing/store.mjs';
import { cardStore } from '../../services/tech-phase-billing/card-store.mjs';

export const migration = name => readFileSync(new URL('../../db/tech-phase/' + name, import.meta.url), 'utf8');
export const SANDBOX = ['001_billing_sandbox.sql', '002_paid_periods_sandbox.sql', '003_provider_billing_clock.sql', '004_dispute_holds_sandbox.sql', '008_yearly_plans.sql', '010_terms_consent.sql'];
export const LIVE = ['005_billing_live.sql', '006_live_recovery.sql', '007_billing_security.sql', '008_yearly_plans.sql', '010_terms_consent.sql'];
// Real time: the ledger's own created_at defaults use the database clock.
export const T0 = Math.ceil(Date.now() / 1000) * 1000 + 1000;
export const CONSENT = new Date(T0 - 60000).toISOString();
export const env = () => ({ TECH_PHASE_PAYPAL_ENV: 'sandbox', TECH_PHASE_PAYPAL_CLIENT_ID: 'fixture-client', TECH_PHASE_PAYPAL_CLIENT_SECRET: 'fixture-secret',
  TECH_PHASE_PAYPAL_WEBHOOK_ID: 'WH-fixture', TECH_PHASE_PAYPAL_PLAN_JPY: 'P-' + 'J'.repeat(24), TECH_PHASE_PAYPAL_PLAN_USD: 'P-' + 'U'.repeat(24) });

export async function database(mode, work, extra = []) {
  const db = new PGlite();
  try {
    if (mode === 'live') await db.exec('CREATE ROLE tech_phase_billing_live_writer');
    for (const name of mode === 'live' ? LIVE : SANDBOX) await db.exec(migration(name));
    for (const name of extra) await db.exec(migration(name));
    await db.exec(migration('011_card_billing.sql')); await db.exec(migration('011_card_billing.sql')); // idempotent
    const pool = { query: (...a) => db.query(...a), connect: async () => ({ query: (...a) => db.query(...a), release() {} }) };
    await work({ db, store: billingStore(pool, mode), cards: cardStore(pool, mode) });
  } finally { await db.close(); }
}

/** A PayPal Orders v2 double: orders created by createCardOrder, 3-D Secure set by the test, capture by key. */
const view = o => { const copy = structuredClone({ ...o, local: undefined }); delete copy.local; return copy; };
const refusal = () => { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'PAYER_CANNOT_PAY' }; return e; };
let orderNumber = 0;
export function fakePaypal({ liability = 'POSSIBLE', capture = 'COMPLETED', vault = 'VAULTED', clock = () => T0, refuse = [] } = {}) {
  const orders = new Map(), calls = [], captureKeys = new Map();
  const api = {
    environment: 'sandbox', calls, orders,
    cardClientId: () => 'fixture-client',
    async createCardOrder(order) {
      calls.push(['create', order.id]);
      if (refuse.includes(order.currency)) throw refusal();
      const id = 'ORDER' + String(++orderNumber).padStart(6, '0');
      orders.set(id, { id, intent: 'CAPTURE', status: 'CREATED', purchase_units: [{ ...cardUnit(order) }], local: order });
      return { id, status: 'CREATED' };
    },
    /** What the browser's card fields do: attach the card and run 3-D Secure. */
    approve(id, shift = liability) {
      const o = orders.get(id); o.status = 'APPROVED';
      o.payment_source = { card: { brand: 'VISA', last_digits: '4242', expiry: '2030-12', authentication_result: { liability_shift: shift } } };
    },
    async getOrder(id) { calls.push(['get', id]); const o = orders.get(id); if (!o) throw Error('PAYPAL_RESOURCE_NOT_FOUND'); return view(o); },
    async captureOrder(id, key) {
      calls.push(['capture', id, key]);
      const o = orders.get(id);
      if (captureKeys.has(id) && captureKeys.get(id) !== key) throw Error('second capture key');
      captureKeys.set(id, key);
      if (capture === 'PAYER_CANNOT_PAY') throw refusal();
      if (capture === 'DECLINE_422') { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'INSTRUMENT_DECLINED' }; throw e; }
      if (capture === 'TIMEOUT') { complete(o, 'COMPLETED'); throw Error('PAYPAL_UNAVAILABLE'); }
      complete(o, capture);
      return view(o);
    },
    /** Renewals: `renewals` is a queue of outcomes, one per new charge (default COMPLETED). The same request id (our
     * order id) returns the same PayPal order, as PayPal's idempotency does. */
    renewals: [], charges: new Map(), tokens: new Map(), deleteFails: 0,
    async chargeVault(order, contract) {
      calls.push(['charge', order.id, contract.vault_id, structuredClone(contract)]);
      if (api.charges.has(order.id)) return view(orders.get(api.charges.get(order.id)));
      if (api.tokens.get(contract.vault_id)?.deleted) { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'PAYMENT_SOURCE_INFO_CANNOT_BE_VERIFIED' }; throw e; }
      const next = api.renewals.shift() ?? 'COMPLETED';
      if (next === 'DECLINE') { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'INSTRUMENT_DECLINED' }; throw e; }
      if (next === 'LOST_BEFORE') throw Error('PAYPAL_UNAVAILABLE'); // PayPal never saw it
      const id = 'ORDER' + String(++orderNumber).padStart(6, '0');
      const o = { id, intent: 'CAPTURE', status: 'CREATED', purchase_units: [{ ...cardUnit(order) }], payment_source: { card: { brand: 'VISA', last_digits: '4242' } } };
      orders.set(id, o); api.charges.set(order.id, id);
      if (next === 'PAYER_ACTION') { o.status = 'PAYER_ACTION_REQUIRED'; return view(o); }
      complete(o, next === 'LOST_AFTER' ? 'COMPLETED' : next === 'CAPTURE_DECLINED' ? 'DECLINED' : next);
      o.payment_source.card.attributes = undefined;
      if (next === 'LOST_AFTER') throw Error('PAYPAL_UNAVAILABLE'); // charged, answer lost
      return view(o);
    },
    async getPaymentToken(id) {
      calls.push(['token', id]);
      const t = api.tokens.get(id) ?? { expiry: '2030-12' };
      if (t.deleted) throw Error('PAYPAL_RESOURCE_NOT_FOUND');
      return { id, payment_source: { card: { brand: 'VISA', last_digits: '4242', expiry: t.expiry } } };
    },
    async deletePaymentToken(id) {
      calls.push(['delete', id]);
      if (api.deleteFails > 0) { api.deleteFails--; throw Error('PAYPAL_UNAVAILABLE'); }
      const t = api.tokens.get(id) ?? {}; const was = t.deleted; api.tokens.set(id, { ...t, deleted: true });
      return was ? 'already-deleted' : 'deleted';
    },
  };
  function complete(o, status) {
    const unit = o.purchase_units[0];
    o.status = status === 'COMPLETED' ? 'COMPLETED' : o.status;
    unit.payments = { captures: [{ id: 'CAP' + o.id, status, amount: unit.amount, custom_id: unit.custom_id, create_time: new Date(clock()).toISOString(),
      network_transaction_reference: { id: '123456789012345', date: '1216', network: 'VISA' } }] };
    o.payment_source.card.attributes = vault ? { vault: { id: 'tok_' + o.id, status: vault, customer: { id: 'cust_1' } } } : undefined;
  }
  return api;
}
