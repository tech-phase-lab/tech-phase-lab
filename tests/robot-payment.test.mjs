// ROBOT PAYMENT card payments (link method, JPY only; owner pack 2026-12-03).
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {cardWiring} from '../services/tech-phase-billing/card-wiring.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {liveHandler} from '../services/tech-phase-billing/live-http.mjs';
import {liveBackend} from '../services/tech-phase-billing/live-transport.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {handleCardKickback, cardCheckoutAllowed, kickbackSource} from '../lib/membership/card-payment.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import commerceJa from '../lib/legal/commerce-ja.ts';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const RP_IP = '54.95.223.30';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the RESOLUTE copy of the provider module is byte-identical to the billing service copy', () => {
  assert.equal(read('../services/resolute-api/payments/robot-payment.mjs'), read('../services/tech-phase-billing/robot-payment.mjs'));
});

test('flag off by default: no store ID or flag means disabled, and nothing is visible', () => {
  for (const env of [{}, {ROBOT_PAYMENT_ENABLED: 'true'}, {ROBOT_PAYMENT_STORE_ID: '135796'}, {...ON, ROBOT_PAYMENT_ENABLED: 'TRUE'}, {...ON, ROBOT_PAYMENT_STORE_ID: '13579'}]) {
    const config = rp.robotPaymentConfig(env);
    assert.equal(config.enabled, false);
    assert.equal(rp.cardVisible(config, 'user_any', true), false);
    assert.throws(() => rp.proFormFields(config, {id: randomUUID(), period: 'month'}), /CARD_DISABLED/);
  }
  assert.equal(cardCheckoutAllowed({}, OWNER_ACCOUNT_ID), false);
  const config = rp.robotPaymentConfig(ON);
  assert.equal(config.enabled, true); assert.equal(config.mode, 'link'); assert.equal(config.audience, 'testers');
  assert.deepEqual([...config.kickbackIps], ['54.95.223.30', '54.168.57.171']);
  assert.equal(rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_MODE: 'token'}).mode, 'token');
  // ROBOT PAYMENT confirmed these two addresses (test and production); no setting can widen them.
  assert.deepEqual([...rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_KICKBACK_IPS: '203.0.113.9'}).kickbackIps], ['54.95.223.30', '54.168.57.171']);
});

test('who sees card checkout: testers, everyone, and always the owner accounts', () => {
  const env = {...ON, ROBOT_PAYMENT_TESTER_IDS: 'user_Tester1, bad id'};
  assert.equal(cardCheckoutAllowed(env, 'user_Tester1'), true);
  assert.equal(cardCheckoutAllowed(env, 'user_Other'), false);
  assert.equal(cardCheckoutAllowed(env, null), false);
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(cardCheckoutAllowed(env, owner), true);
  assert.equal(cardCheckoutAllowed({...ON, ROBOT_PAYMENT_AUDIENCE: 'everyone'}, 'user_Other'), true);
});

test('form fields: server prices, yen, automatic billing every month / year, RESOLUTE one-time', () => {
  const config = rp.robotPaymentConfig(ON), id = '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
  const month = rp.proFormFields(config, {id, period: 'month', email: 'a@example.com', language: 'en'});
  assert.equal(month.action, 'https://credit.j-payment.co.jp/link/creditcard');
  assert.deepEqual(month.fields, {aid: '135796', jb: 'CAPTURE', cod: 'P0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', inm: 'Tech Phase PRO (Monthly)', em: 'a@example.com', lang: 'en',
    am: '2980', tx: '0', sf: '0', actp: '4', acam: '2980', actx: '0', acsf: '0'});
  const year = rp.proFormFields(config, {id, period: 'year'});
  // Product names follow the purchase language (owner, Dec 5): English on an English purchase, Japanese otherwise.
  assert.equal(year.fields.inm, 'Tech Phase PRO（年額）'); assert.equal(rp.proFormFields(config, {id, period: 'month', language: 'ja'}).fields.inm, 'Tech Phase PRO（月額）');
  assert.equal(rp.proFormFields(config, {id, period: 'year', language: 'en'}).fields.inm, 'Tech Phase PRO (Yearly)');
  assert.equal(rp.oneTimeFormFields(config, {id, minor: 7980, language: 'en'}).fields.inm, 'RESOLUTE');
  assert.equal(year.fields.am, '29800'); assert.equal(year.fields.acam, '29800'); assert.equal(year.fields.actp, '8'); assert.equal(year.fields.em, undefined);
  assert.throws(() => rp.proFormFields(config, {id, period: '__proto__'}));
  // Demo only: the first automatic charge tomorrow (JST), so the second charge can be tested.
  const demo = rp.proFormFields(rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_TEST_FIRST_AUTO_CHARGE: 'next-day'}), {id, period: 'month', now: Date.parse('2026-12-31T16:00:00Z')});
  assert.equal(demo.fields.ac4, '2027/01/02');
  const once = rp.oneTimeFormFields(config, {id, minor: 7980, language: 'ja'});
  assert.deepEqual(once.fields, {aid: '135796', jb: 'CAPTURE', cod: 'R0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', inm: 'RESOLUTE', am: '7980', tx: '0', sf: '0'});
  assert.equal(once.fields.actp, undefined);
  assert.deepEqual(rp.parseOrderCode(month.fields.cod), {line: 'P', id});
  assert.equal(rp.parseOrderCode('P' + '0'.repeat(32)), null);
});

const q = obj => new URLSearchParams(obj);
test('kickback parser keeps only what we use and refuses anything malformed', () => {
  const cod = 'P0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d';
  const k = rp.parseKickback('payment', q({gid: '1094094', rst: '1', ap: 'TestMod', ec: '', god: '204071', cod, am: '2980', tx: '0', sf: '0', ta: '2980',
    actp: '4', acam: '2980', acid: '1000000242', id: 'ISSUED', ps: 'SECRETPW', em: 'x@example.com', pn: '0312341234'}));
  assert.equal(k.total, 2980); assert.equal(k.acid, '1000000242'); assert.equal(rp.kickbackOutcome(k), 'paid');
  assert.equal(JSON.stringify(k).includes('SECRETPW'), false); assert.equal(JSON.stringify(k).includes('example.com'), false);
  assert.equal(rp.noticeKey(k), 'rp:payment:1094094:1');
  assert.equal(rp.kickbackOutcome(rp.parseKickback('payment', q({gid: '5', rst: '2', cod, ec: 'G12'}))), 'declined');
  for (const [rst, outcome] of [['1', 'renewed'], ['2', 'stopped-after-failure'], ['3', 'retrying'], ['4', 'stopped'], ['5', 'retrying']])
    assert.equal(rp.kickbackOutcome(rp.parseKickback('auto', q({gid: '9', rst, cod, acid: '77'}))), outcome);
  for (const bad of [
    ['payment', {gid: 'x', rst: '1', cod, am: '1', tx: '0', sf: '0', ta: '1'}],
    ['payment', {gid: '1', rst: '3', cod}],
    ['payment', {gid: '1', rst: '1', cod: 'X123', am: '1', tx: '0', sf: '0', ta: '1'}],
    ['payment', {gid: '1', rst: '1', cod, am: '2980', tx: '0', sf: '0', ta: '1'}],
    ['payment', {gid: '1', rst: '1', cod, am: '2980', tx: '0', sf: '0'}],
    ['auto', {gid: '1', rst: '1', cod}],
    ['auto', {gid: '1', rst: '6', cod, acid: '1'}],
    ['other', {gid: '1', rst: '1', cod, acid: '1'}],
  ]) assert.throws(() => rp.parseKickback(bad[0], q(bad[1])), /INVALID_KICKBACK/);
  assert.throws(() => rp.parseKickback('auto', new URLSearchParams('gid=1&gid=2&rst=1&acid=1&cod=' + cod)), /INVALID_KICKBACK/);
});

test('paid periods in Japan time fit the ledger window, including month ends, leap years and late retries', () => {
  const DAY = 86400000, len = p => (Date.parse(p.periodEnd) - Date.parse(p.periodStart)) / DAY;
  // Paid 2027-01-31 13:00 JST -> ends 2027-02-28 12:00 JST (anchor day clamps).
  let p = rp.cardPeriod('2027-01-31T04:00:00Z', '2027-01-31T04:00:00Z', 'month');
  assert.equal(p.periodEnd, '2027-02-28T03:00:00.000Z'); assert.ok(len(p) >= 27 && len(p) < 32);
  // Renewal charged 2027-02-28 05:10 JST -> ends 2027-03-31 12:00 JST (from the anchor, not the clamped day).
  p = rp.cardPeriod('2027-01-31T04:00:00Z', '2027-02-27T20:10:00Z', 'month');
  assert.equal(p.periodEnd, '2027-03-31T03:00:00.000Z'); assert.ok(len(p) >= 27 && len(p) < 32);
  // A retry that succeeds 7 days late still gets at least the minimum window.
  p = rp.cardPeriod('2027-01-10T04:00:00Z', '2027-02-16T20:10:00Z', 'month');
  assert.ok(len(p) >= 27 && len(p) < 32, String(len(p)));
  // Paid just after midnight JST (previous UTC day) uses the JST date.
  p = rp.cardPeriod('2027-03-09T15:30:00Z', '2027-03-09T15:30:00Z', 'month');
  assert.equal(p.periodEnd, '2027-04-10T03:00:00.000Z');
  for (const at of ['2028-02-29T03:00:00Z', '2027-12-31T14:59:00Z']) {
    const y = rp.cardPeriod(at, at, 'year'); assert.ok(len(y) >= 364 && len(y) < 368, at);
  }
  assert.throws(() => rp.cardPeriod('2027-02-01T00:00:00Z', '2027-01-01T00:00:00Z', 'month'));
});

test('API transport: none by default (stop form), direct or relay only when configured, token method is a stub', async () => {
  const config = rp.robotPaymentConfig(ON);
  assert.equal(rp.robotPaymentApi(config, {}).available, false);
  await assert.rejects(rp.robotPaymentApi(config, {}).stopAutoBilling('123'), /ROBOT_PAYMENT_API_UNAVAILABLE/);
  assert.equal(rp.apiTransportConfig({ROBOT_PAYMENT_API_TRANSPORT: 'relay', ROBOT_PAYMENT_API_RELAY_URL: 'https://evil.example.com', ROBOT_PAYMENT_API_RELAY_TOKEN: 'x'.repeat(43)}).kind, 'none');
  const calls = [];
  const direct = rp.robotPaymentApi(config, {ROBOT_PAYMENT_API_TRANSPORT: 'direct'}, async (url, options) => { calls.push([url, String(options.body)]); return new Response('<body>OK</body>'); });
  assert.equal(await direct.stopAutoBilling('1000000242'), 'OK');
  assert.deepEqual(calls, [['https://credit.j-payment.co.jp/gateway/acsgate.aspx', 'aid=135796&cmd=1&acid=1000000242']]);
  const refused = rp.robotPaymentApi(config, {ROBOT_PAYMENT_API_TRANSPORT: 'direct'}, async () => new Response('ER003'));
  await assert.rejects(refused.stopAutoBilling('1'), /ROBOT_PAYMENT_ER003/);
  await assert.rejects(direct.tokenCharge(), /TOKEN_METHOD_NOT_BUILT/);
  await assert.rejects(rp.relayOperation(config, 'tokenCharge', {}), /TOKEN_METHOD_NOT_BUILT/);
  await assert.rejects(rp.relayOperation(config, 'stop', {acid: '1', extra: '2'}), /INVALID_OPERATION/);
  // Relay: the Next.js side never calls ROBOT PAYMENT; the static-IP host runs the operation.
  const token = 'r'.repeat(48), relayEnv = {ROBOT_PAYMENT_RELAY_SERVER: 'true', ROBOT_PAYMENT_API_RELAY_TOKEN: token};
  const server = rp.relayHandler(config, relayEnv, async () => new Response('OK'));
  const client = rp.robotPaymentApi(config, {ROBOT_PAYMENT_API_TRANSPORT: 'relay', ROBOT_PAYMENT_API_RELAY_URL: 'https://relay-production.up.railway.app', ROBOT_PAYMENT_API_RELAY_TOKEN: token},
    async (url, options) => { assert.equal(url, 'https://relay-production.up.railway.app/robot-payment/relay'); return server(new Request(url, options)); });
  assert.equal(client.available, true); assert.equal(await client.stopAutoBilling('55'), 'OK');
  const denied = await server(new Request('https://x.up.railway.app/robot-payment/relay', {method: 'POST', headers: {authorization: 'Bearer wrong'}, body: '{}'}));
  assert.equal(denied.status, 401);
  assert.equal((await rp.relayHandler(config, {}, fetch)(new Request('https://x/robot-payment/relay', {method: 'POST'}))).status, 503);
});

async function ledger() {
  const db = new PGlite();
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql', '014_robot_payment.sql']) await db.exec(read('../db/tech-phase/' + file));
  const pool = {query: (...a) => db.query(...a), connect: async () => ({query: (...a) => db.query(...a), release() {}})};
  return {db, pool, store: billingStore(pool, 'live'), cards: cardStore(pool, 'live')};
}
const kick = (fields) => new URLSearchParams(fields).toString();

test('PRO by card: subscribe, kickback grants PRO, duplicates are ignored, renewals move the next billing date', async t => {
  const {db, pool, store, cards} = await ledger(); t.after(() => db.close());
  let clock = Date.parse('2027-01-10T04:00:00Z');
  const config = rp.robotPaymentConfig(ON), stops = [];
  const api = {available: false, stopAutoBilling: async acid => { stops.push(acid); return 'OK'; }};
  const card = cardService({cards, store, config, api, termsVersion: 'pro-live-v1', now: () => clock});
  const user = 'user_Card1';
  await assert.rejects(card.start(user, 'month', 'old-terms', CONSENT), /TERMS_REQUIRED/);
  const started = await card.start(user, 'month', 'pro-live-v1', CONSENT, {email: 'm@example.com'});
  assert.equal(started.form.fields.am, '2980'); assert.equal(started.form.fields.cod, rp.orderCode('P', started.id));
  // Resuming the same checkout keeps the same order; another period replaces the unpaid one.
  assert.equal((await card.start(user, 'month', 'pro-live-v1', CONSENT)).id, started.id);
  assert.equal((await card.status(user, started.id)).outcome, 'pending');
  const cod = started.form.fields.cod;
  const paid = {gid: '1094094', rst: '1', ap: 'TestMod', ec: '', god: '204071', cod, am: '2980', tx: '0', sf: '0', ta: '2980', actp: '4', acam: '2980', actx: '0', acsf: '0', acid: '1000000242', id: 'X', ps: 'Y'};
  // Wrong amount: refused, nothing granted.
  await assert.rejects(card.kickback('payment', kick({...paid, am: '1', ta: '1'})), /PAYMENT_MISMATCH/);
  assert.equal((await store.entitlement(user, clock)).plan, 'free');
  assert.equal(await card.kickback('payment', kick(paid)), 'processed');
  assert.equal(await card.kickback('payment', kick(paid)), 'duplicate');
  const first = await store.entitlement(user, clock);
  assert.equal(first.plan, 'pro'); assert.equal(first.proExpiresAt, '2027-02-10T03:00:00.000Z');
  assert.equal((await card.status(user, started.id)).outcome, 'paid');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM tech_phase_billing_live.payments")).rows[0].n, 1);
  // Nothing from ROBOT PAYMENT's id/ps is stored anywhere.
  const dump = JSON.stringify((await db.query('SELECT * FROM tech_phase_billing_live.subscriptions')).rows) + JSON.stringify((await db.query('SELECT * FROM tech_phase_billing_live.events')).rows);
  assert.equal(dump.includes('"Y"'), false); assert.equal(dump.includes('m@example.com'), false);
  // The account page sees a card contract with the next billing date and ROBOT PAYMENT's numbers for the change form.
  const view = await accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user);
  assert.equal(view.status, 'active'); assert.equal(view.paymentMethod.provider, 'card'); assert.equal(view.amount, '2980');
  assert.equal(view.nextBillingAt, '2027-02-10T03:00:00.000Z');
  assert.equal(view.card.changeUrl, 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/update?aid=135796');
  assert.equal(view.card.paymentNumber, '1094094'); assert.equal(view.card.autoChargeNumber, '1000000242');
  assert.equal(view.payments.length, 1);
  // Second charge (自動課金 1回目): new period and next billing date; a repeat is ignored.
  clock = Date.parse('2027-02-09T20:10:00Z');
  const renewal = {gid: '2000001', rst: '1', cod, acid: '1000000242', ec: ''};
  await assert.rejects(card.kickback('auto', kick({...renewal, acid: '999'})), /SUBSCRIPTION_NOT_FOUND/);
  assert.equal(await card.kickback('auto', kick(renewal)), 'processed');
  assert.equal(await card.kickback('auto', kick(renewal)), 'duplicate');
  assert.equal((await store.entitlement(user, clock)).proExpiresAt, '2027-03-10T03:00:00.000Z');
  assert.equal((await accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user)).nextBillingAt, '2027-03-10T03:00:00.000Z');
  // A failed renewal that ROBOT PAYMENT will retry: card notice, PRO is not taken away early.
  clock = Date.parse('2027-03-09T20:10:00Z');
  assert.equal(await card.kickback('auto', kick({...renewal, gid: '2000002', rst: '3', ec: 'G12'})), 'processed');
  let sub = await cards.get(user, started.id);
  assert.equal(sub.state, 'suspended'); assert.equal(sub.card_notice, 'retrying');
  assert.equal((await store.entitlement(user, clock)).plan, 'pro');
  // The retry succeeds a week later.
  clock = Date.parse('2027-03-16T20:10:00Z');
  assert.equal(await card.kickback('auto', kick({...renewal, gid: '2000003'})), 'processed');
  sub = await cards.get(user, started.id); assert.equal(sub.state, 'active'); assert.equal(sub.card_notice, null);
  // Cancel without the static-IP stop API: the member is sent to ROBOT PAYMENT's stop form; PRO stays.
  const cancelled = await card.cancel(user, started.id);
  assert.equal(cancelled.status, 'stop-form');
  assert.equal(cancelled.card.stopUrl, 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796');
  // Owner, Dec 4: 「解約する」 alone does not stop ROBOT PAYMENT. Until its stop notice arrives the contract stays active (still
  // billed), and every billing-page visit shows the stop form and its two numbers again (card.cancelRequested).
  let pending = await accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user);
  assert.equal(pending.status, 'active'); assert.equal(pending.autoRenew, true); assert.notEqual(pending.nextBillingAt, null);
  assert.equal(pending.card.cancelRequested, true); assert.equal(pending.card.paymentNumber, '1094094'); assert.equal(pending.card.autoChargeNumber, '1000000242');
  assert.equal(pending.card.stopUrl, 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796');
  // Pressing 「解約する」 again leads to the same form; buying the other period meanwhile is refused (never billed twice).
  assert.equal((await card.cancel(user, started.id)).status, 'stop-form');
  await assert.rejects(card.start(user, 'year', 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  // ROBOT PAYMENT confirms the stop (rst=4): closed, but PRO lasts to the end of the paid period.
  const until = (await store.entitlement(user, clock)).proExpiresAt;
  assert.equal(await card.kickback('auto', kick({...renewal, gid: '1094094', rst: '4'})), 'processed');
  sub = await cards.get(user, started.id); assert.equal(sub.state, 'cancelled'); assert.equal(sub.next_billing_at, null);
  pending = await accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user);
  assert.equal(pending.status, 'renewal-stopped'); assert.equal(pending.autoRenew, false); assert.equal(pending.card.stopUrl, null);
  assert.equal((await store.entitlement(user, clock)).proExpiresAt, until);
  assert.equal((await store.entitlement(user, Date.parse(until) + 1000)).plan, 'free');
  assert.equal(stops.length, 0);
  void pool;
});

test('a refused card shows the PayPal guidance and lets the member pay with PayPal', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const config = rp.robotPaymentConfig(ON);
  const card = cardService({cards, store, config, api: {available: false}, termsVersion: 'pro-live-v1', now: () => Date.parse('2027-01-10T04:00:00Z')});
  const user = 'user_Declined';
  const started = await card.start(user, 'year', 'pro-live-v1', CONSENT);
  assert.equal(await card.kickback('payment', kick({gid: '31', rst: '2', cod: started.form.fields.cod, ec: 'G12'})), 'processed');
  assert.equal((await card.status(user, started.id)).outcome, 'declined');
  assert.equal(rp.CARD_FAILED_JA, 'このカードは使えませんでした。PayPalでもお支払いできます。');
  // PayPal checkout: the unpaid card row no longer blocks the member's PayPal subscription.
  await assert.rejects(store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION|PAYMENT|subscriptions/);
  await cards.releaseUnpaid(user);
  const row = await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(row.provider, 'paypal');
  // A late success for the abandoned card checkout is real money: recorded, PRO granted, flagged for the owner.
  assert.equal(await card.kickback('payment', kick({gid: '32', rst: '1', cod: started.form.fields.cod, am: '29800', tx: '0', sf: '0', ta: '29800', acid: '5'})), 'processed');
  const late = await cards.get(user, started.id);
  assert.equal(late.card_notice, 'charged-after-cancel'); assert.equal(late.state, 'expired');
  assert.equal((await store.entitlement(user, Date.parse('2027-01-11T00:00:00Z'))).plan, 'pro');
});

test('cancel with a static-IP transport calls the stop API and keeps the period', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const clock = Date.parse('2027-01-10T04:00:00Z'), stops = [];
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), termsVersion: 'pro-live-v1', now: () => clock,
    api: {available: true, stopAutoBilling: async acid => { stops.push(acid); return 'OK'; }}});
  const user = 'user_StopApi', started = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '41', rst: '1', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '4100'}));
  assert.deepEqual(await card.cancel(user, started.id), {status: 'cancelled'});
  assert.deepEqual(stops, ['4100']);
  assert.equal((await cards.get(user, started.id)).state, 'cancelled');
  assert.equal((await store.entitlement(user, clock)).plan, 'pro');
});

test('flag off: no card service, card actions refused, PayPal paths unchanged', async () => {
  assert.equal(cardWiring({env: {}, pool: null, store: null, mode: 'live', termsVersion: 'pro-live-v1'}), null);
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app'};
  const handler = liveHandler({env, identity: async () => 'user_Member', services: async () => ({card: null})});
  const response = await handler(new Request('https://techphase.app/live/card-create', {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'},
    body: JSON.stringify({period: 'month', acceptedTerms: 'pro-live-v1', consentAt: CONSENT})}), 'card-create');
  assert.equal(response.status, 503); assert.equal((await response.json()).error, 'card-disabled');
  // The web kickback endpoint does not exist while the flag is off.
  const off = await handleCardKickback(new Request('https://techphase.app/api/billing/robot-payment/kickback/payment?gid=1'), 'payment', null, {}, {pro: async () => assert.fail(), resolute: async () => assert.fail()});
  assert.equal(off.status, 404);
  // Billing service: a kickback needs the service token like every other internal call.
  const backend = liveBackend({env: {TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'b', RAILWAY_GIT_BRANCH: 'b', TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN: 't'.repeat(43), TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app'},
    services: async () => assert.fail()});
  assert.equal((await backend(new Request('https://billing.internal/robot-payment/kickback', {method: 'POST', body: '{}'}))).status, 401);
});

test('web kickback gateway: source IP, optional token, shape, dispatch by order code, HTML only on success', async () => {
  const pro = 'P0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', res = 'R0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', calls = [], logs = [];
  const forward = {pro: async (kind, query) => { calls.push(['pro', kind, query]); return {status: 200, result: {result: 'processed'}}; },
    resolute: async (kind, query) => { calls.push(['resolute', kind, query]); return {status: 200, result: {result: 'processed'}}; }};
  const req = (query, ip = RP_IP, path = 'payment') => new Request(`https://techphase.app/api/billing/robot-payment/kickback/${path}?${query}`, {headers: ip ? {'x-vercel-forwarded-for': ip} : {}});
  const ok = 'gid=1&rst=1&cod=' + pro + '&am=2980&tx=0&sf=0&ta=2980&acid=9';
  const good = await handleCardKickback(req(ok), 'payment', null, ON, forward, l => logs.push(l));
  assert.equal(good.status, 200); assert.match((await good.text()).split('\n')[0], /^<html>/);
  assert.deepEqual(calls[0], ['pro', 'payment', ok]);
  await handleCardKickback(req('gid=2&rst=1&cod=' + res + '&am=7980&tx=0&sf=0&ta=7980'), 'payment', null, ON, forward);
  assert.equal(calls[1][0], 'resolute');
  // Spoofed / missing source address, wrong kind, malformed body: refused with no HTML (ROBOT PAYMENT would retry a real one).
  for (const [request, kind] of [[req(ok, '203.0.113.9'), 'payment'], [req(ok, null), 'payment'], [req(ok), 'other'], [req('gid=1'), 'payment']]) {
    const r = await handleCardKickback(request, kind, null, ON, forward, l => logs.push(l));
    assert.notEqual(r.status, 200); assert.equal(await r.text(), '');
  }
  assert.ok(logs.some(l => l.reason === 'source' && l.source === '203.0.113.9'));
  // x-forwarded-for alone (which a client could send to a non-Vercel host) is not trusted.
  assert.equal(kickbackSource(new Headers({'x-forwarded-for': RP_IP})), null);
  // Optional path token.
  const tokenEnv = {...ON, ROBOT_PAYMENT_KICKBACK_TOKEN: 'k'.repeat(40)};
  const tokenLogs = [];
  assert.equal((await handleCardKickback(req(ok), 'payment', null, tokenEnv, forward, l => tokenLogs.push(l))).status, 404);
  assert.equal((await handleCardKickback(req(ok, RP_IP, 'auto'), 'auto', 'x'.repeat(40), tokenEnv, forward, l => tokenLogs.push(l))).status, 404);
  // A registered URL without the token, from ROBOT PAYMENT's address, is logged (never the token itself); anyone else is silent.
  assert.deepEqual(tokenLogs, [{event: 'ROBOT_PAYMENT_KICKBACK_REFUSED', reason: 'token', kind: 'payment', tokenPresent: false},
    {event: 'ROBOT_PAYMENT_KICKBACK_REFUSED', reason: 'token', kind: 'auto', tokenPresent: true}]);
  assert.equal((await handleCardKickback(req(ok, '203.0.113.9'), 'payment', null, tokenEnv, forward, l => tokenLogs.push(l))).status, 404);
  assert.equal(tokenLogs.length, 2);
  assert.equal((await handleCardKickback(req(ok), 'payment', 'k'.repeat(40), tokenEnv, forward)).status, 200);
  // The ledger refused it or was down: no HTML, so it shows as 通知エラー and can be re-sent.
  const failing = {pro: async () => ({status: 409, result: {error: 'payment-mismatch'}}), resolute: async () => { throw Error('down'); }};
  assert.equal((await handleCardKickback(req(ok), 'payment', null, ON, failing, () => {})).status, 409);
  assert.equal((await handleCardKickback(req('gid=2&rst=1&cod=' + res + '&am=7980&tx=0&sf=0&ta=7980'), 'payment', null, ON, failing, () => {})).status, 503);
});

const account = id => ({id, primaryEmailAddressId: 'email_1', emailAddresses: [{id: 'email_1', emailAddress: `${id}@example.test`, verification: {status: 'verified'}}], privateMetadata: {}});
test('RESOLUTE by card: one-time yen payment, kickback grants once, refusal, wrong amount, flag off', async t => {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const file of ['014_payments_live.sql', '021_guest_payments.sql', '025_auto_renewal.sql']) await db.exec(await readFile(new URL('../db/resolute/' + file, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})}, store = paymentStore(pool, {environment: 'live'});
  const clock = Date.parse('2026-12-20T03:00:00Z');
  const paypal = {get: async () => assert.fail('a card order never calls PayPal'), create: async () => assert.fail()};
  const make = card => paymentEngine({store, paypal, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card});
  const engine = make(rp.robotPaymentConfig(ON));
  const body = (language = 'ja') => ({kind: 'initial', language, requestKey: randomUUID(), consentAt: CONSENT});
  await assert.rejects(make(rp.robotPaymentConfig({})).cardCreate('user_Res1', body()), /PAYMENT_DISABLED/);
  await assert.rejects(make(rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_MODE: 'token'})).cardCreate('user_Res1', body()), /PAYMENT_DISABLED/);
  // English page, yen price.
  const order = await engine.cardCreate('user_Res1', body('en'));
  assert.equal(order.state, 'created'); assert.equal(order.quote.currency, 'JPY'); assert.equal(order.quote.minor, 7980);
  assert.equal(order.form.fields.am, '7980'); assert.equal(order.form.fields.lang, 'en'); assert.equal(order.form.fields.actp, undefined);
  const cod = order.form.fields.cod;
  // PayPal capture cannot touch a card order; status reads it without PayPal.
  await assert.rejects(engine.capture('user_Res1', {orderId: order.orderId}), /ORDER_NOT_CAPTURABLE/);
  assert.equal((await engine.status('user_Res1', order.orderId)).provider, 'card');
  await assert.rejects(engine.cardKickback('payment', kick({gid: '7', rst: '1', cod, am: '1', tx: '0', sf: '0', ta: '1'})), /PAYMENT_MISMATCH/);
  await assert.rejects(engine.cardKickback('auto', kick({gid: '7', rst: '1', cod, acid: '1'})), /INVALID_KICKBACK/);
  const paid = kick({gid: '8', rst: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980'});
  assert.deepEqual(await engine.cardKickback('payment', paid), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('payment', paid), {result: 'duplicate'});
  const row = await store.get(order.orderId);
  assert.equal(row.state, 'paid'); assert.equal(row.capture_id, 'RP8');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM resolute_payments_live.grants WHERE user_id='user_Res1'")).rows[0].n, 1);
  // A second payment on the same order is flagged, never a second grant.
  await assert.rejects(engine.cardKickback('payment', kick({gid: '9', rst: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980'})), /PAYMENT_MISMATCH/);
  // A refused card: the order becomes declined (the screen shows the PayPal guidance).
  const other = await engine.cardCreate('user_Res2', body());
  assert.deepEqual(await engine.cardKickback('payment', kick({gid: '10', rst: '2', cod: other.form.fields.cod, ec: 'G12'})), {result: 'processed'});
  assert.equal((await store.get(other.orderId)).state, 'declined');
  // HTTP: the kickback route needs the service token; the member route creates card orders.
  const http = paymentHttp({engine, store, environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => 'user_Res3',
    authenticateService: headers => headers.get('x-resolute-service-token') === 's'.repeat(43)});
  const post = (path, payload, headers = {}) => http(new Request('https://api.test/internal/v1/live-payments/' + path, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(payload)}));
  assert.equal((await post('card-kickback', {kind: 'payment', query: paid})).status, 401);
  assert.equal((await post('card-kickback', {kind: 'payment', query: paid}, {'x-resolute-service-token': 's'.repeat(43)})).status, 200);
  const created = await post('card-orders', body());
  assert.equal(created.status, 200); assert.equal((await created.json()).form.fields.aid, '135796');
});

test('特商法: the payment method line names ROBOT PAYMENT for card payments', () => {
  assert.match(JSON.stringify(commerceJa), /クレジットカード決済は株式会社ROBOT PAYMENTのサービスを利用しています。/);
  assert.equal(rp.TOKUSHOHO_SENTENCE, 'クレジットカード決済は株式会社ROBOT PAYMENTのサービスを利用しています。');
});

test('the one-off migration job: scope, owner precheck, one transaction, idempotent, and a failure line with step and code only', async t => {
  const {applyRobotPayment, main, failureLine, ApplyError} = await import('../scripts/tech-phase/apply-robot-payment.mjs');
  assert.deepEqual(await main({}), {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_DISABLED'});
  const secretUrl = 'postgresql://writer:s3cret-pass@evil.example.com/tech_phase_billing_live';
  for (const [url, code] of [[secretUrl, 'URL_HOST'], ['not a url', 'URL_UNREADABLE'], ['postgresql://u:p@postgres.railway.internal/railway', 'URL_DATABASE'], ['http://postgres.railway.internal/tech_phase_billing_live', 'URL_PROTOCOL']]) {
    const error = await main({TECH_PHASE_APPLY_ROBOT_PAYMENT: 'live', TECH_PHASE_APPLY_DB_URL: url}).catch(e => e);
    assert.deepEqual(failureLine(error), {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_FAILED', step: 'scope', code});
    assert.equal(JSON.stringify(failureLine(error)).includes('s3cret'), false);
  }
  // Connection: a network error is retried, then reported by its code; an auth error (SQLSTATE) is not retried.
  const scoped = {TECH_PHASE_APPLY_ROBOT_PAYMENT: 'live', TECH_PHASE_APPLY_DB_URL: 'postgresql://u:pw@postgres.railway.internal/tech_phase_billing_live'};
  let tries = 0;
  const flaky = () => ({connect: async () => { tries++; throw Object.assign(Error('getaddrinfo ENOTFOUND postgres.railway.internal'), {code: 'ENOTFOUND'}); }, end: async () => {}});
  assert.deepEqual(failureLine(await main(scoped, flaky, async () => {}).catch(e => e)), {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_FAILED', step: 'connect', code: 'ENOTFOUND'});
  assert.equal(tries, 4);
  tries = 0;
  const denied = () => ({connect: async () => { tries++; throw Object.assign(Error('password authentication failed for user "writer"'), {code: '28P01'}); }, end: async () => {}});
  assert.deepEqual(failureLine(await main(scoped, denied, async () => {}).catch(e => e)), {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_FAILED', step: 'connect', code: '28P01'});
  assert.equal(tries, 1);
  // A real database (PGlite): the live schema as 005 + 008 + 010 left it, with an existing PayPal row.
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql']) await db.exec(read('../db/tech-phase/' + file));
  await db.query(`INSERT INTO tech_phase_billing_live.subscriptions(id,user_id,currency,minor,terms_version,paypal_id,state) VALUES ($1,'user_Old','JPY',29800,'pro-live-v1','I-ABCDEFGHIJKL','active')`, [randomUUID()]);
  const client = {query: async (sql, args) => args ? db.query(sql, args) : (await db.exec(sql)).at(-1) ?? {rows: []}};
  const columns = async () => (await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='tech_phase_billing_live' AND table_name='subscriptions'`)).rows[0].n;
  const before = await columns();
  // A failure inside the migration rolls everything back: no column is left behind.
  const broken = read('../db/tech-phase/014_robot_payment.sql').replace('CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_acid', 'CREATE UNIQUE INDEX subscriptions_rp_acid_bad ON nowhere.nothing(x); CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_acid');
  const failed = await applyRobotPayment(client, 'live', broken).catch(e => e);
  assert.ok(failed instanceof ApplyError); assert.equal(failed.step, 'migrate'); assert.match(failed.code, /^[0-9A-Z]{5}$/);
  assert.equal(await columns(), before);
  assert.deepEqual(await applyRobotPayment(client, 'live'), {cardColumns: true, providerCheck: true});
  assert.deepEqual(await applyRobotPayment(client, 'live'), {cardColumns: true, providerCheck: true});
  assert.equal(await columns(), before + 8);
  const old = (await db.query(`SELECT provider,paypal_id,state FROM tech_phase_billing_live.subscriptions WHERE user_id='user_Old'`)).rows[0];
  assert.deepEqual({...old}, {provider: 'paypal', paypal_id: 'I-ABCDEFGHIJKL', state: 'active'});
  // No new table and no grant: only the table owner's rights are used.
  assert.doesNotMatch(read('../db/tech-phase/014_robot_payment.sql'), /CREATE TABLE|GRANT/);
  const missing = await applyRobotPayment({query: async () => ({rows: []})}, 'live').catch(e => e);
  assert.deepEqual([missing.step, missing.code], ['precheck', 'TABLE_MISSING']);
  const notOwner = await applyRobotPayment({query: async () => ({rows: [{owner: false}]})}, 'live').catch(e => e);
  assert.deepEqual([notOwner.step, notOwner.code], ['precheck', 'NOT_TABLE_OWNER']);
});

// Kickbacks are recorded in the existing events table (no table of their own), which member erasure (009/013) already clears.
test('each kickback is one row in the existing events table', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => Date.parse('2027-01-10T04:00:00Z')});
  const started = await card.start('user_Erase', 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '61', rst: '1', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '6100'}));
  const events = (await db.query(`SELECT event_id,event_type,transaction_id FROM tech_phase_billing_live.events`)).rows.map(r => ({...r}));
  assert.deepEqual(events, [{event_id: 'rp:payment:61:1', event_type: 'ROBOT_PAYMENT.PAID', transaction_id: 'RP61'}]);
});

test('posting the card form sends only our origin as Referer (ROBOT PAYMENT answers ER007 without one)', async () => {
  const {JSDOM} = await import('jsdom');
  const {postCardForm} = await import('../lib/membership/billing-client.ts');
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {url: 'https://techphase.app/research/account'});
  const saved = {document: globalThis.document, sessionStorage: globalThis.sessionStorage};
  globalThis.document = dom.window.document; globalThis.sessionStorage = dom.window.sessionStorage;
  let submitted = null;
  dom.window.HTMLFormElement.prototype.submit = function () { submitted = {action: this.action, method: this.method}; };
  try {
    postCardForm({action: 'https://credit.j-payment.co.jp/link/creditcard', fields: {aid: '135796', jb: 'CAPTURE', cod: 'P' + 'a'.repeat(32), am: '2980', tx: '0', sf: '0', actp: '4', acam: '2980', actx: '0', acsf: '0'}}, {kind: 'pro', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d'});
    assert.equal(dom.window.document.querySelector('meta[name="referrer"]').content, 'origin');
    assert.equal(submitted.action, 'https://credit.j-payment.co.jp/link/creditcard');
    assert.equal(submitted.method, 'post');
    assert.throws(() => postCardForm({action: 'https://evil.example.com/', fields: {aid: '135796'}}, {kind: 'pro', id: 'x'}));
  } finally { globalThis.document = saved.document; globalThis.sessionStorage = saved.sessionStorage; }
});

test('RESOLUTE LP: card allowed (member, or signed out while card is open to everyone) → one tick, 「購入する」, お支払い方法 sheet; everyone else keeps one-press PayPal', async () => {
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const {JSDOM} = await import('jsdom');
  const dir = await mkdtemp(join(process.cwd(), '.buy-card-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'sessionStorage'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'buy.cjs');
    await build({entryPoints: ['app/resolute/lp/buy-button.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: {'.css': 'empty'}, alias: {'@': '.'}});
    const BuyButton = require(outfile).default;
    const run = async ({card, signedIn = true, guestCard = false}) => {
      const dom = new JSDOM('<div id="root"></div>', {url: 'https://techphase.app/resolute/lp'}), calls = [], went = [], posted = [];
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document], ['sessionStorage', dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      dom.window.HTMLFormElement.prototype.submit = function () { posted.push({action: this.action, cod: this.querySelector('[name=cod]').value, am: this.querySelector('[name=am]').value}); };
      globalThis.fetch = async (url, options) => {
        url = String(url); calls.push(url);
        if (url === '/api/resolute/entitlements') return signedIn ? Response.json({canUseTools: false, canReceiveNotifications: false}) : Response.json({error: 'AUTH_REQUIRED'}, {status: 401});
        if (url === '/api/research/billing/live/card-available') return Response.json({card: signedIn && card, guestCard: !signedIn && guestCard});
        if (url === '/api/resolute/live-payments/guest/session') return Response.json({ready: true, sandbox: false});
        if (url === '/api/resolute/live-payments/card-orders' || url === '/api/resolute/live-payments/guest/card-orders') {
          const body = JSON.parse(options.body);
          assert.deepEqual(Object.keys(body).sort(), ['consentAt', 'kind', 'language', 'requestKey']);
          return Response.json({orderId: '12345678-1234-4234-8234-123456789abc', sandbox: false, state: 'created', quote: {kind: 'initial', currency: 'JPY', minor: 7980},
            form: {action: 'https://credit.j-payment.co.jp/link/creditcard', fields: {aid: '135796', jb: 'CAPTURE', cod: 'R123456781234423482341234567' + '89abc', inm: 'RESOLUTE', am: '7980', tx: '0', sf: '0'}}});
        }
        return Response.json({orderId: '12345678-1234-4234-8234-123456789abc', sandbox: false, state: 'created', expiresAt: '2027-03-01T00:00:00Z', approvalUrl: 'https://www.paypal.com/checkoutnow?token=ORDER12345678',
          quote: {kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', priceClass: 'launch'}});
      };
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(BuyButton, {language: 'ja', shownValue: '7980', className: 'cta', navigate: url => went.push(url)}, 'RESOLUTEを手に入れる')));
      for (let i = 0; i < 4; i++) await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
      const buttons = [...document.querySelectorAll('[data-buy]')].map(b => [b.getAttribute('data-buy'), b.textContent]);
      return {dom, root, calls, went, posted, buttons};
    };
    const click = async (r, el) => { await React.act(async () => { el.dispatchEvent(new r.dom.window.MouseEvent('click', {bubbles: true, cancelable: true})); }); await React.act(async () => { await new Promise(res => setTimeout(res, 0)); }); };
    // Not allowed (member without card; signed out while card is testers only): one button, its own label, the PayPal flow as before.
    for (const options of [{card: false}, {card: true, signedIn: false}]) {
      const r = await run(options);
      assert.deepEqual(r.buttons, [['paypal', 'RESOLUTEを手に入れる']]);
      assert.equal(document.querySelector('[data-pay-sheet]'), null);
      await React.act(async () => r.root.unmount()); r.dom.window.close();
    }
    // Allowed member (owner pack resolute-paysheet-1209): no boxes on the page; the tick, 「購入する」, then the sheet.
    const r = await run({card: true});
    assert.deepEqual(r.buttons, [['sheet', '購入する']]);
    assert.equal(document.querySelector('[data-pay]'), null, 'no payment boxes on the purchase screen');
    // No tick: nothing starts, no sheet, the red line shows (as before).
    await click(r, document.querySelector('[data-buy]'));
    assert.ok(document.querySelector('[data-consent-error]')); assert.equal(document.querySelector('[data-pay-sheet]'), null);
    assert.equal(r.calls.some(c => c.includes('orders')), false);
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await click(r, document.querySelector('[data-buy]'));
    const sheet = document.querySelector('[data-pay-sheet]');
    assert.deepEqual([...sheet.querySelectorAll('[data-pay]')].map(b => b.getAttribute('data-pay')), ['card', 'paypal'], 'no bank row without the bank answer');
    assert.match(sheet.textContent, /お支払い方法カードVISA・Mastercard・JCB・AMEX・Diners1年後に同じカードで自動的に更新されます。更新時のお支払いは5,980円、PRO会員は3,980円です。更新日の前日まで、アカウントページから止められます。›PayPalPayPalのアカウントで支払う自動では更新されません。期限の30日前までにメールでご案内します。›/);
    assert.equal(r.calls.some(c => c.includes('orders')), false, 'opening the sheet creates nothing');
    await click(r, sheet.querySelector('[data-pay="card"]'));
    assert.equal(document.querySelector('[data-pay-sheet]'), null);
    assert.equal(r.calls.includes('/api/resolute/live-payments/orders'), false);
    assert.ok(r.calls.includes('/api/resolute/live-payments/card-orders'));
    assert.deepEqual(r.posted, [{action: 'https://credit.j-payment.co.jp/link/creditcard', cod: 'R12345678123442348234123456789abc', am: '7980'}]);
    assert.equal(document.querySelector('meta[name="referrer"]').content, 'origin');
    await React.act(async () => r.root.unmount()); r.dom.window.close();
    // PayPal row: the PayPal order and straight to PayPal, as before.
    const p = await run({card: true});
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await click(p, document.querySelector('[data-buy]'));
    await click(p, document.querySelector('[data-pay-sheet] [data-pay="paypal"]'));
    assert.ok(p.calls.includes('/api/resolute/live-payments/orders')); assert.equal(p.calls.includes('/api/resolute/live-payments/card-orders'), false);
    assert.deepEqual(p.went, ['https://www.paypal.com/checkoutnow?token=ORDER12345678']);
    await React.act(async () => p.root.unmount()); p.dom.window.close();
    // Signed out while card is open to everyone: the same sheet; card → guest session, then a guest card order, then ROBOT PAYMENT.
    const g = await run({card: false, signedIn: false, guestCard: true});
    assert.deepEqual(g.buttons, [['sheet', '購入する']]);
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await click(g, document.querySelector('[data-buy]'));
    assert.deepEqual([...document.querySelectorAll('[data-pay-sheet] [data-pay]')].map(b => b.getAttribute('data-pay')), ['card', 'paypal']);
    await click(g, document.querySelector('[data-pay-sheet] [data-pay="card"]'));
    assert.deepEqual(g.calls.filter(c => c.startsWith('/api/resolute/live-payments/')), ['/api/resolute/live-payments/guest/session', '/api/resolute/live-payments/guest/card-orders']);
    assert.equal(g.posted.length, 1);
    assert.deepEqual(JSON.parse(sessionStorage.getItem('tech-phase:card-checkout:v1')), {...JSON.parse(sessionStorage.getItem('tech-phase:card-checkout:v1')), kind: 'resolute', id: '12345678-1234-4234-8234-123456789abc', lang: 'ja'});
    await React.act(async () => g.root.unmount()); g.dom.window.close();
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('PRO card (owner pack checkout-1203): always 「申し込む」 and the gold row; card available → お支払い方法 sheet, rows go straight on; card off → straight to PayPal, no sheet (owner, Dec 7)', async () => {
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const {JSDOM} = await import('jsdom');
  const dir = await mkdtemp(join(process.cwd(), '.pro-sheet-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'sessionStorage'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'card.cjs');
    const stubs = {name: 'stubs', setup(b) {
      b.onResolve({filter: /^next\/(font\/local|font\/google|link)$/}, a => ({path: a.path, namespace: 'stub'}));
      b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({loader: 'js', resolveDir: process.cwd(), contents: a.path === 'next/link'
        ? 'const {createElement}=require("react");module.exports=function L({children,prefetch,...p}){return createElement("a",p,children);};module.exports.default=module.exports;'
        : 'const f=()=>({className:"",variable:"v",style:{}});module.exports=new Proxy(f,{get:(t,k)=>k==="__esModule"?false:f});'}));
    }};
    await build({entryPoints: ['app/research/pro-offer-card.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', '/fonts/*'], loader: {'.css': 'empty'}, alias: {'@': '.'}, plugins: [stubs]});
    const Card = require(outfile).default;
    const mount = async props => {
      const dom = new JSDOM('<div id="root"></div>', {url: 'https://techphase.app/research/account'});
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document], ['sessionStorage', dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      globalThis.fetch = async () => Response.json({card: false});
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(Card, props, React.createElement('i', null, 'features'))));
      await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
      return {dom, root, text: () => document.getElementById('root').textContent};
    };
    // Card not offered (card payments off, or not this reader yet; no onCardSubscribe): the same 「申し込む」 and gold row
    // (owner, Dec 7); no tick → nothing; ticked → straight to PayPal, no sheet.
    const calls = [];
    let m = await mount({ja: true, onSubscribe: (...a) => calls.push(['paypal', ...a])});
    assert.equal(document.querySelector('[data-subscribe]').textContent, '申し込む');
    assert.match(m.text(), /日本円.*ドル.*月額.*年額/);
    await React.act(async () => { document.querySelector('[data-subscribe]').click(); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null); assert.ok(document.querySelector('[data-consent-error]'));
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    assert.equal(calls.length, 0);
    await React.act(async () => { document.querySelector('[data-subscribe]').click(); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null);
    assert.deepEqual(calls.at(-1).slice(0, 3), ['paypal', 'JPY', 'month']);
    assert.equal(document.querySelector('[data-consent] a').style.color, 'rgb(230, 196, 122)');
    assert.equal(document.querySelector('[data-consent] a').style.textDecoration, 'none');
    calls.length = 0;
    await React.act(async () => m.root.unmount()); m.dom.window.close();
    // Card available: same card (currency and period tabs unchanged), 「申し込む」; no tick → no sheet, the notice shows.
    m = await mount({ja: true, onSubscribe: (...a) => calls.push(['paypal', ...a]), onCardSubscribe: (...a) => calls.push(['card', ...a])});
    const subscribe = document.querySelector('[data-subscribe]');
    assert.equal(subscribe.textContent, '申し込む');
    assert.match(m.text(), /日本円.*ドル.*月額.*年額/);
    await React.act(async () => { subscribe.click(); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null); assert.ok(document.querySelector('[data-consent-error]'));
    // Yearly + USD picked, tick, 申し込む → the sheet; PayPal keeps the picked currency and period.
    const tab = label => [...document.querySelectorAll('button')].find(b => b.textContent === label);
    assert.equal(document.querySelector('[data-first-time]'), null); // monthly: the 17%OFF bubble alone (owner pack yearly-first-1207)
    await React.act(async () => { tab('年額').click(); });
    assert.equal(document.querySelector('[data-first-time]').textContent, '初回限定!!');
    assert.equal(document.querySelector('[data-first-time]').nextElementSibling.textContent, '17%OFF');
    await React.act(async () => { tab('ドル').click(); });
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await React.act(async () => { subscribe.click(); });
    const sheet = document.querySelector('[data-pay-sheet]');
    assert.ok(sheet); assert.match(sheet.textContent, /お支払い方法.*カード.*VISA・Mastercard・JCB・AMEX・Diners.*PayPal.*PayPalのアカウントで支払う/);
    await React.act(async () => { sheet.querySelector('[data-pay="paypal"]').click(); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null);
    assert.deepEqual(calls.at(-1).slice(0, 3), ['paypal', 'USD', 'year']);
    // Card row: straight to the card checkout with the picked period. An outside tap closes without choosing.
    await React.act(async () => { subscribe.click(); });
    await React.act(async () => { document.querySelector('[data-pay-sheet]').click(); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null);
    await React.act(async () => { subscribe.click(); });
    await React.act(async () => { document.querySelector('[data-pay="card"]').click(); });
    assert.deepEqual(calls.at(-1).slice(0, 2), ['card', 'year']);
    // Gold, not underlined, consent links (the same row as without card).
    assert.equal(document.querySelector('[data-consent] a').style.color, 'rgb(230, 196, 122)');
    assert.equal(document.querySelector('[data-consent] a').style.textDecoration, 'none');
    await React.act(async () => m.root.unmount()); m.dom.window.close();
    // English
    m = await mount({ja: false, onSubscribe: () => {}, onCardSubscribe: () => {}});
    assert.equal(document.querySelector('[data-subscribe]').textContent, 'Subscribe');
    await React.act(async () => { document.querySelector('[data-consent] input').click(); document.querySelector('[data-subscribe]').click(); });
    assert.match(document.querySelector('[data-pay-sheet]').textContent, /Payment method.*Card.*PayPal.*Pay with your PayPal account/);
    await React.act(async () => m.root.unmount()); m.dom.window.close();
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('RESOLUTE payment choice (owner pack resolute-paysheet-1209): the three boxes are gone; RESOLUTE uses PRO\'s お支払い方法 sheet, jet black and gold', () => {
  assert.equal(existsSync(new URL('../app/resolute/pay-choice.tsx', import.meta.url)), false);
  assert.equal(existsSync(new URL('../app/resolute/pay-choice.module.css', import.meta.url)), false);
  for (const file of ['../app/resolute/lp/buy-button.tsx', '../app/resolute/checkout/live-screen.tsx']) {
    assert.match(read(file), /import PaySheet, \{ type SheetMethod \} from "\.\.\/\.\.\/research\/pay-sheet";/, file);
    assert.doesNotMatch(read(file), /pay-choice|PayChoice/, file);
  }
  const sheet = read('../app/research/pay-sheet.module.css');
  for (const colour of ['#12100b', '#6e5a2e', '#f3e2b8']) assert.ok(sheet.includes(colour), colour);
});

test('card return: which product came back, how often to poll, and where a RESOLUTE order waits', async () => {
  const {cardReturnFromUrl, cardPollDelay, resoluteCardReturnUrl, CARD_WAIT} = await import('../lib/membership/billing-client.ts');
  const q = cod => `?gid=1&rst=1&cod=${cod}&am=7980`;
  assert.deepEqual(cardReturnFromUrl(q('R12345678123442348234123456789abc')), {kind: 'resolute', id: '12345678-1234-4234-8234-123456789abc', gid: '1'});
  assert.deepEqual(cardReturnFromUrl(q('P12345678123442348234123456789abc')), {kind: 'pro', id: '12345678-1234-4234-8234-123456789abc', gid: '1'});
  for (const bad of ['', 'X12345678123442348234123456789abc', 'R1234']) assert.equal(cardReturnFromUrl(q(bad)), null);
  assert.equal(cardPollDelay(0), 2000); assert.equal(cardPollDelay(59_000), 2000); assert.equal(cardPollDelay(61_000), 5000); assert.equal(cardPollDelay(181_000), null);
  assert.equal(resoluteCardReturnUrl('en', '12345678-1234-4234-8234-123456789abc', '130940208'), '/resolute/thanks?lang=en&order=12345678-1234-4234-8234-123456789abc&gid=130940208');
  assert.equal(cardReturnFromUrl('?gid=130940208&cod=R12345678123442348234123456789abc').gid, '130940208');
  assert.equal(CARD_WAIT.ja, 'お支払いを確認しています（30秒ほどかかることがあります）');
  // The billing page hands a RESOLUTE return to RESOLUTE's page and a PRO return to PRO's complete page (owner pack pro-thanks-1205);
  // the 「30秒ほどかかることがあります」 wait is no longer shown for PRO.
  const billing = read('../app/research/account/billing/screen.tsx');
  assert.match(billing, /window\.location\.replace\(pending\.kind === "resolute" \? resoluteCardReturnUrl\(language, pending\.id, returned\?\.gid\) : proThanksUrl\(language, \{ card: pending\.id, gid: returned\?\.gid \}\)\)/);
  assert.match(billing, /if \(paypal\.id\) window\.location\.replace\(proThanksUrl\(language, \{ paypal: paypal\.id, cancel: paypal\.cancelled \}\)\)/);
  assert.doesNotMatch(billing, /CARD_WAIT|data-card-wait/);
  assert.doesNotMatch(billing, /RESOLUTEのお支払いを確認しました/);
});


test('RESOLUTE purchase complete (owner pack resolute-thanks-1203): ① checking → ② thanks with the order box; PayPal approved is captured now; failures', async () => {
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const {JSDOM} = await import('jsdom');
  const {thanksDelay, thanksStep} = await import('../app/resolute/thanks/logic.ts');
  assert.equal(thanksDelay(0), 2000); assert.equal(thanksDelay(61_000), 5000); assert.equal(thanksDelay(901_000), null);
  const o = over => ({orderId: 'x', state: 'created', quote: {currency: 'JPY', value: '7980'}, ...over});
  assert.equal(thanksStep(o({state: 'paid'}), false), 'paid');
  assert.equal(thanksStep(o({provider: 'card'}), false), 'wait');
  assert.equal(thanksStep(o({provider: 'card', state: 'declined'}), false), 'declined');
  assert.equal(thanksStep(o({approved: true}), false), 'capture');
  assert.equal(thanksStep(o({}), true), 'cancelled');
  assert.equal(thanksStep(o({state: 'held'}), false), 'checkout');
  const dir = await mkdtemp(join(process.cwd(), '.thanks-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'screen.cjs');
    await build({entryPoints: ['app/resolute/thanks/screen.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: {'.css': 'empty'}, alias: {'@': '.'}});
    const Screen = require(outfile).default, id = '12345678-1234-4234-8234-123456789abc';
    const run = async (props, respond) => {
      const dom = new JSDOM('<div id="root"></div>', {url: `https://techphase.app/resolute/thanks?order=${id}`}), calls = [];
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      globalThis.fetch = async (url, options) => {
        calls.push([String(url), options?.body ?? null]);
        return Response.json({orderId: id, sandbox: false, expiresAt: '2027-03-01T00:00:00Z', claimRequired: false,
          quote: {kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', priceClass: 'launch'}, ...respond(String(url), calls.length)});
      };
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(Screen, {orderId: id, language: 'ja', guest: false, cancelled: false, gid: null, ...props})));
      const settle = async (ms = 10) => React.act(async () => { await new Promise(r => setTimeout(r, ms)); });
      const view = () => ({phase: document.querySelector('[data-thanks]').getAttribute('data-thanks'), text: document.getElementById('root').textContent});
      return {dom, root, calls, settle, view};
    };
    // Card with ROBOT PAYMENT's number: card-confirm asks the server; pending → ①, then paid → ② with the email and the box.
    let paid = false;
    let r = await run({gid: '130940208'}, () => paid ? {state: 'paid', provider: 'card', email: 'm@example.com'} : {state: 'created', provider: 'card'});
    await r.settle();
    assert.equal(r.view().phase, 'checking');
    assert.match(r.view().text, /RESOLUTEお支払いを確認しています数秒で終わりますこのままお待ちください商品RESOLUTEお支払い¥7,980（税込）方法カード/);
    assert.deepEqual(JSON.parse(r.calls[0][1]), {orderId: id, gid: '130940208'}); assert.match(r.calls[0][0], /card-confirm$/);
    paid = true; await r.settle(2100);
    assert.equal(r.view().phase, 'paid');
    assert.match(r.view().text, /ご購入ありがとうございます今日からRESOLUTEを使えます確認メールを m@example\.com に送りました/);
    assert.equal(document.querySelector('[data-thanks] a:not([data-alerts-link])').textContent, 'RESOLUTEをはじめる');
    assert.equal(document.querySelector('[data-thanks] a:not([data-alerts-link])').getAttribute('href'), '/resolute?lang=ja');
    // Alerts start off (audit resolute-promise-1213 #4): the note and its link to the alert settings.
    assert.equal(document.querySelector('[data-alerts-unset] b').textContent, 'アラートが未設定です');
    assert.equal(document.querySelector('[data-alerts-link]').getAttribute('href'), '/resolute/alerts?lang=ja');
    await React.act(async () => r.root.unmount()); r.dom.window.close();
    // PayPal approved: captured at once (no wait for the webhook), then ②; a guest's button goes to the receive step.
    r = await run({guest: true}, (url, n) => url.endsWith('/capture') ? {state: 'paid'} : n === 1 ? {state: 'created', approved: true, claimRequired: true} : {state: 'paid', claimRequired: true});
    await r.settle(50);
    assert.ok(r.calls.some(([url]) => url === '/api/resolute/live-payments/guest/capture'));
    assert.equal(r.view().phase, 'paid'); assert.match(r.view().text, /確認メールを送りました/); assert.match(r.view().text, /方法PayPal/);
    assert.equal(document.querySelector('[data-thanks] a').getAttribute('href'), `/resolute/checkout?lang=ja&order=${id}&guest=1`);
    await React.act(async () => r.root.unmount()); r.dom.window.close();
    // Left PayPal: one line, no box, 「購入画面に戻る」. A refused card: the PayPal line.
    r = await run({cancelled: true}, () => ({state: 'created'}));
    await r.settle();
    assert.equal(r.view().phase, 'cancelled'); assert.equal(document.querySelector('[data-order-box]'), null);
    assert.match(r.view().text, /お支払いは行われていませんPayPalでのお手続きを中断しました購入画面に戻る/);
    await React.act(async () => r.root.unmount()); r.dom.window.close();
    r = await run({gid: '1'}, () => ({state: 'declined', provider: 'card'}));
    await r.settle();
    assert.match(r.view().text, /お支払いは行われていませんこのカードは使えませんでした。PayPalでもお支払いできます。購入画面に戻る/);
    await React.act(async () => r.root.unmount()); r.dom.window.close();
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('RESOLUTE card confirm on return: ROBOT PAYMENT\'s search settles the order once; the kickback then finds it settled; no key → kickback only', async t => {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const file of ['014_payments_live.sql', '021_guest_payments.sql', '025_auto_renewal.sql']) await db.exec(await readFile(new URL('../db/resolute/' + file, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})}, store = paymentStore(pool, {environment: 'live'});
  const make = env => paymentEngine({store, paypal: {get: async () => assert.fail()}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => Date.parse('2026-12-20T03:00:00Z'), card: rp.robotPaymentConfig(env)});
  const withKey = make({...ON, ROBOT_PAYMENT_API_KEY: '1234567890'}), noKey = make(ON);
  const body = () => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT});
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'fetch'), seen = [];
  try {
    const order = await withKey.cardCreate('user_Fast1', body()), cod = order.form.fields.cod;
    let rows = [];
    globalThis.fetch = async (url, options) => {
      seen.push([url, options.headers['X-Payment-API-Key'], JSON.parse(options.body)]);
      return url.endsWith('/charges/search/order') ? Response.json({sid: 'S1', tcnt: rows.length}) : Response.json({sid: 'S1', dtls: rows});
    };
    // Not found yet: still created.
    assert.equal((await withKey.cardConfirm('user_Fast1', {orderId: order.orderId, gid: '901'})).state, 'created');
    // Another order's payment under this number: ignored.
    rows = [{gid: 901, rst: 1, cod: 'R' + 'f'.repeat(32), ta: 7980}];
    assert.equal((await withKey.cardConfirm('user_Fast1', {orderId: order.orderId, gid: '901'})).state, 'created');
    rows = [{gid: 901, rst: 1, cod, ta: 7980}];
    const done = await withKey.cardConfirm('user_Fast1', {orderId: order.orderId, gid: '901'});
    assert.equal(done.state, 'paid'); assert.equal(done.provider, 'card'); assert.equal(done.email, 'user_Fast1@example.test');
    assert.deepEqual(seen.at(-1), ['https://api.j-payment.co.jp/v1.0/charges/search', '1234567890', {sid: 'S1'}]);
    assert.deepEqual(await withKey.cardKickback('payment', kick({gid: '901', rst: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980'})), {result: 'duplicate'});
    assert.equal((await db.query("SELECT count(*)::int AS n FROM resolute_payments_live.grants WHERE user_id='user_Fast1'")).rows[0].n, 1);
    // Someone else's order: not found. No API key: no call, the kickback settles it.
    await assert.rejects(withKey.cardConfirm('user_Other', {orderId: order.orderId, gid: '901'}), /ORDER_NOT_FOUND/);
    const other = await noKey.cardCreate('user_Fast2', body()), calls = seen.length;
    assert.equal((await noKey.cardConfirm('user_Fast2', {orderId: other.orderId, gid: '902'})).state, 'created');
    assert.equal(seen.length, calls);
  } finally { if (saved) Object.defineProperty(globalThis, 'fetch', saved); }
});

test('PRO return (owner pack pro-thanks-1205): the result inquiry and the kickback settle one payment once, whichever comes first; off without the flag', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const clock = Date.parse('2027-01-10T04:00:00Z'), calls = [];
  let answer = null;
  const search = async (config, gid) => { calls.push(gid); return answer; };
  const make = env => cardService({cards, store, config: rp.robotPaymentConfig(env), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock, search});
  const off = make({...ON, ROBOT_PAYMENT_API_KEY: 'key12345678'}), on = make({...ON, ROBOT_PAYMENT_API_KEY: 'key12345678', ROBOT_PAYMENT_RESULT_INQUIRY: 'on'});
  assert.equal(rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_RESULT_INQUIRY: 'on'}).inquiry, true); assert.equal(rp.robotPaymentConfig(ON).inquiry, false);
  const payments = async () => (await db.query('SELECT count(*)::int AS n FROM tech_phase_billing_live.payments')).rows[0].n;
  // Flag off (today, until the API key comes after ROBOT PAYMENT's review): no inquiry, the kickback settles it.
  const a = await off.start('user_Inq1', 'month', 'pro-live-v1', CONSENT);
  answer = {gid: '501', rst: 1, cod: a.form.fields.cod, total: 2980, acid: '7001'};
  const pendingOff = await off.status('user_Inq1', a.id, '501');
  assert.equal(pendingOff.outcome, 'pending'); assert.equal(calls.length, 0);
  assert.equal(pendingOff.period, 'month'); assert.equal(pendingOff.amount, '2980'); assert.equal(pendingOff.nextBillingAt, null);
  // Flag on: the inquiry settles it at once (with the auto-charge number), then the late kickback is a no-op.
  const paid = await on.status('user_Inq1', a.id, '501');
  assert.equal(paid.outcome, 'paid'); assert.equal(paid.plan, 'pro'); assert.equal(paid.nextBillingAt, '2027-02-10T03:00:00.000Z');
  assert.equal((await cards.get('user_Inq1', a.id)).rp_acid, '7001');
  const kickback = {gid: '501', rst: '1', ec: '', cod: a.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7001'};
  assert.equal(await on.kickback('payment', kick(kickback)), 'duplicate');
  assert.equal(await payments(), 1);
  // Kickback first, then the inquiry: still one payment, and no second call once it is paid.
  const b = await on.start('user_Inq2', 'year', 'pro-live-v1', CONSENT);
  assert.equal(await on.kickback('payment', kick({...kickback, gid: '502', cod: b.form.fields.cod, am: '29800', ta: '29800', acid: '7002'})), 'processed');
  const before = calls.length;
  assert.equal((await on.status('user_Inq2', b.id, '502')).outcome, 'paid'); assert.equal(calls.length, before);
  assert.equal(await payments(), 2);
  // Another order's payment or a wrong amount is ignored (left to the kickback); a refused card shows as declined.
  const c = await on.start('user_Inq3', 'month', 'pro-live-v1', CONSENT);
  answer = {gid: '503', rst: 1, cod: b.form.fields.cod, total: 2980, acid: '7003'};
  assert.equal((await on.status('user_Inq3', c.id, '503')).outcome, 'pending');
  answer = {gid: '503', rst: 1, cod: c.form.fields.cod, total: 1, acid: '7003'};
  assert.equal((await on.status('user_Inq3', c.id, '503')).outcome, 'pending');
  answer = {gid: '503', rst: 2, cod: c.form.fields.cod, total: 0, acid: null};
  assert.equal((await on.status('user_Inq3', c.id, '503')).outcome, 'declined');
  // ROBOT PAYMENT unreachable: no error to the member, the kickback still settles it.
  const d = await on.start('user_Inq4', 'month', 'pro-live-v1', CONSENT);
  const failing = cardService({cards, store, config: rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_API_KEY: 'key12345678', ROBOT_PAYMENT_RESULT_INQUIRY: 'on'}), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock, search: async () => { throw Error('ROBOT_PAYMENT_UNAVAILABLE'); }});
  assert.equal((await failing.status('user_Inq4', d.id, '504')).outcome, 'pending');
  assert.equal(await payments(), 2);
});

test('card-status takes the 決済番号 (gid) from the return; nothing else', async () => {
  const source = read('../services/tech-phase-billing/live-http.mjs');
  assert.match(source, /Object\.keys\(body\)\.some\(k=>!\['id','gid'\]\.includes\(k\)\)\|\|!uuid\.test\(body\.id\?\?''\)\|\|\(body\.gid!==undefined&&!\/\^\\d\{1,20\}\$\/\.test\(body\.gid\?\?''\)\)/);
  assert.match(source, /svc\.card\.service\.status\(userId,body\.id,body\.gid\?\?null\)/);
  // The search answer carries the auto-charge number so the change and stop forms have both numbers right away.
  const fetcher = async url => Response.json(url.endsWith('/order') ? {sid: 'S', tcnt: 1} : {dtls: [{gid: 9, rst: 1, cod: 'P' + 'a'.repeat(32), ta: 2980, acid: 1003653031}]});
  assert.deepEqual(await rp.searchPayment({enabled: true, apiKey: 'key12345678'}, '9', fetcher), {gid: '9', rst: 1, cod: 'P' + 'a'.repeat(32), total: 2980, jb: null, acid: '1003653031'});
});

test('coming back after stopping (owner, Dec 6): a new card plan starts where the paid period ends, the next charge is one cycle after it; PayPal starts billing then too', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  let clock = Date.parse('2026-12-06T00:30:00Z');
  const config = rp.robotPaymentConfig(ON);
  const card = cardService({cards, store, config, api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const user = 'user_Resume1';
  // The first monthly plan: paid Dec 5, stopped through ROBOT PAYMENT's form (rst=4); PRO stays until Jan 5 12:00 JST.
  clock = Date.parse('2026-12-05T01:00:00Z');
  const first = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '61', rst: '1', ec: '', cod: first.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '6100'}));
  await card.kickback('auto', kick({gid: '61', rst: '4', ec: '', cod: first.form.fields.cod, acid: '6100'}));
  clock = Date.parse('2026-12-06T00:30:00Z');
  const until = (await store.entitlement(user, clock)).proExpiresAt;
  assert.equal(until, '2027-01-05T03:00:00.000Z');
  // 「PROを続ける」 → card: the form charges now and sets the first automatic charge one month after Jan 5.
  const again = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  assert.equal(again.form.fields.ac4, '2027/02/05');
  assert.equal(await card.kickback('payment', kick({gid: '62', rst: '1', ec: '', cod: again.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '6200'})), 'processed');
  const periods = (await db.query("SELECT period_start, period_end FROM tech_phase_billing_live.entitlement_periods WHERE user_id=$1 ORDER BY period_start", [user])).rows
    .map(r => [new Date(r.period_start).toISOString(), new Date(r.period_end).toISOString()]);
  assert.deepEqual(periods.at(-1), ['2027-01-05T03:00:00.000Z', '2027-02-05T03:00:00.000Z'], 'the new month follows the paid one: no overlap, no double charge');
  assert.equal((await store.entitlement(user, Date.parse('2027-01-20T00:00:00Z'))).proExpiresAt, '2027-02-05T03:00:00.000Z');
  const sub = await cards.get(user, again.id);
  assert.equal(new Date(sub.next_billing_at).toISOString(), '2027-02-05T03:00:00.000Z');
  // A member with no paid period left starts today (no ac4), as before.
  const fresh = await card.start('user_Resume2', 'month', 'pro-live-v1', CONSENT);
  assert.equal(fresh.form.fields.ac4, undefined);
  // PayPal: the subscription is created with start_time at the end of the paid period.
  const {checkoutService} = await import('../services/tech-phase-billing/checkout.mjs');
  const created = [];
  const fakeStore = {reserve: async () => ({id: randomUUID(), currency: 'JPY', minor: 2980, created_at: new Date(clock).toISOString(), paypal_id: null}),
    attach: async (u, id, paypalId) => ({id, paypal_id: paypalId}), entitlement: async () => ({plan: 'pro', proExpiresAt: until})};
  const paypal = {create: async args => { created.push(args); return {id: 'I-ABCDEFGH1234', approvalUrl: 'https://www.paypal.com/x'}; }};
  await checkoutService({store: fakeStore, paypal, termsVersion: 'pro-live-v1', now: () => clock}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(created[0].startTime, until);
  await checkoutService({store: {...fakeStore, entitlement: async () => ({plan: 'free', proExpiresAt: null})}, paypal, termsVersion: 'pro-live-v1', now: () => clock}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(created[1].startTime, undefined);
  assert.match(read('../services/tech-phase-billing/paypal.mjs'), /\.\.\.\(startTime \? \{ start_time: new Date\(startTime\)\.toISOString\(\) \} : \{\}\)/);
  // A failed checkout now leaves its code (only the code) in the log.
  assert.match(read('../services/tech-phase-billing/live-http.mjs'), /event:'TECH_PHASE_CHECKOUT_FAILED',action,code:/);
  // PayPal's stage and HTTP status go with it (owner, Dec 6), so the next PayPal create failure shows its cause.
  const {liveHandler: handler} = await import('../services/tech-phase-billing/live-http.mjs');
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app'};
  const failing = Object.assign(new Error('PAYPAL_UNAVAILABLE'), {detail: {stage: 'request', status: 422, op: 'subscription-create', name: 'UNPROCESSABLE_ENTITY',
    issue: 'private detail with spaces', debugId: 'f00dbabe12345', paypalAnswered: true, body: 'private'}});
  const logged = [], original = console.error; console.error = line => logged.push(line);
  try {
    const live = handler({env, identity: async () => 'user_Member', services: async () => ({card: null, checkout: {start: async () => { throw failing; }}})});
    const response = await live(new Request('https://techphase.app/live/create', {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'},
      body: JSON.stringify({currency: 'JPY', period: 'month', acceptedTerms: 'pro-live-v1', consentAt: CONSENT})}), 'create');
    assert.equal(response.status, 503);
  } finally { console.error = original; }
  assert.deepEqual(logged.map(line => JSON.parse(line)), [{event: 'TECH_PHASE_CHECKOUT_FAILED', action: 'create', code: 'PAYPAL_UNAVAILABLE', stage: 'request', status: 422,
    op: 'subscription-create', name: 'UNPROCESSABLE_ENTITY', debugId: 'f00dbabe12345', paypalAnswered: true}]);
});

test('E2E on production, Dec 6: a failed PayPal create no longer blocks the card or deletion; a resumed plan shows its real last day', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const clock = Date.parse('2026-12-06T03:30:00Z');
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const user = 'user_E2e1';
  // A PayPal checkout whose create failed at PayPal (403): open, never attached.
  const left = await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(left.paypal_id, null);
  const {accountDeletionCheck} = await import('../services/tech-phase-billing/account-deletion-check.mjs');
  const paypal = {get: async () => assert.fail('no PayPal call for a row PayPal never had')};
  // Within the create window (a create still running) it is kept; past it, it is nothing to stop (owner, Dec 6).
  assert.equal((await accountDeletionCheck({store, paypal, plans: {}, now: () => Date.now()}, user)).reason, 'contract-unverified');
  const check = await accountDeletionCheck({store, paypal, plans: {}, now: () => Date.now() + 11 * 60000}, user);
  assert.notEqual(check.reason, 'contract-unverified');
  // The card checkout goes ahead; the stale PayPal row is closed.
  const started = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  assert.equal(started.form.fields.am, '2980');
  assert.equal((await db.query(`SELECT state FROM tech_phase_billing_live.subscriptions WHERE id=$1`, [left.id])).rows[0].state, 'expired');
  // A PayPal checkout that has a PayPal subscription is still a contract: the card is refused as before.
  const user2 = 'user_E2e2', other = await store.reserve(user2, 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.attach(user2, other.id, 'I-ABCDEFGH1234');
  await assert.rejects(card.start(user2, 'month', 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  // Resume: a paid period that starts where the current one ends continues the access (PRO until 2027-02-06, not 2027-01-06).
  // Yearly is for first-time PRO members only (owner, Dec 7), so a member who has paid comes back on the monthly plan.
  await card.kickback('payment', kick({gid: '71', rst: '1', ec: '', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7100'}));
  const first = (await store.entitlement(user, clock)).proExpiresAt;
  await card.kickback('auto', kick({gid: '71', rst: '4', ec: '', cod: started.form.fields.cod, acid: '7100'}));
  await assert.rejects(card.start(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  const again = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '72', rst: '1', ec: '', cod: again.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7200'}));
  assert.equal(first, '2027-01-06T03:00:00.000Z');
  assert.equal((await store.entitlement(user, clock)).proExpiresAt, '2027-02-06T03:00:00.000Z');
});

test('a checkout that never became a contract is not the member\'s contract: the account falls back to the real card plan (owner, Dec 6)', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const now = Date.now();
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => now});
  const contract = user => accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user);
  const age = (id, ms) => db.query(`UPDATE tech_phase_billing_live.subscriptions SET created_at=now() - ($2 || ' milliseconds')::interval WHERE id=$1`, [id, String(ms)]);
  // hq-member-01's state on production: a yearly card plan, stopped but paid, then a PayPal create that PayPal refused (403).
  const user = 'user_Stale1';
  const yearly = await card.start(user, 'year', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '81', rst: '1', ec: '', cod: yearly.form.fields.cod, am: '29800', tx: '0', sf: '0', ta: '29800', acid: '8100'}));
  await card.kickback('auto', kick({gid: '81', rst: '4', ec: '', cod: yearly.form.fields.cod, acid: '8100'}));
  const stale = await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  // While the create could still be running, it is the open checkout as before.
  assert.equal((await store.summary(user)).subscription.id, stale.id);
  // Past the create window, never attached: the card plan is the contract again — 自動更新停止済み with its end date, not 「確認できません」.
  await age(stale.id, 11 * 60000);
  assert.equal((await store.summary(user)).subscription.id, yearly.id);
  const view = await contract(user);
  assert.equal(view.verification, 'verified'); assert.equal(view.status, 'renewal-stopped'); assert.equal(view.reason, null);
  assert.equal(view.accessExpiresAt, (await store.entitlement(user)).proExpiresAt); assert.notEqual(view.accessExpiresAt, null);
  // An active card plan reads active even with an old failed PayPal row and an abandoned card form beside it.
  const user2 = 'user_Stale2';
  const monthly = await card.start(user2, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '82', rst: '1', ec: '', cod: monthly.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '8200'}));
  await db.query(`INSERT INTO tech_phase_billing_live.subscriptions(id,user_id,currency,minor,terms_version,terms_consent_at,state,created_at)
    VALUES ($1,$2,'JPY',2980,'pro-live-v1',now(),'expired',now())`, [randomUUID(), user2]);
  assert.equal((await contract(user2)).status, 'active');
  // A PayPal checkout that has a PayPal subscription id (approval pending) is still the member's checkout, as today.
  const user3 = 'user_Stale3', pending = await store.reserve(user3, 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.attach(user3, pending.id, 'I-ABCDEFGH5678'); await age(pending.id, 11 * 60000);
  assert.equal((await store.summary(user3)).subscription.state, 'approval_pending');
  // A never-attached row alone is no contract at all once the window has passed (FREE, not 「確認できません」).
  const user4 = 'user_Stale4', lone = await store.reserve(user4, 'JPY', 'pro-live-v1', 'month', CONSENT);
  await age(lone.id, 11 * 60000);
  assert.equal((await contract(user4)).status, 'none');
  // The same rule for deletion and the card checkout.
  const {neverAttached, CREATE_WINDOW_MS} = await import('../services/tech-phase-billing/stale-checkout.mjs');
  assert.equal(CREATE_WINDOW_MS, 600000);
  assert.equal(neverAttached({state: 'creating', paypal_id: null, created_at: new Date(Date.now() - 11 * 60000)}), true);
  assert.equal(neverAttached({state: 'creating', paypal_id: null, created_at: new Date()}), false);
  assert.equal(neverAttached({state: 'creating', paypal_id: null, created_at: new Date()}, Date.now(), 0), true);
  assert.equal(neverAttached({state: 'creating', paypal_id: 'I-X', created_at: new Date(0)}), false);
  assert.equal(neverAttached({state: 'active', paypal_id: null, created_at: new Date(0)}), false);
  for (const file of ['../services/tech-phase-billing/store.mjs', '../services/tech-phase-billing/card-store.mjs', '../services/tech-phase-billing/account-deletion-check.mjs'])
    assert.match(read(file), /stale-checkout\.mjs/, file);
});

test('owner accounts and the operator rules are unchanged by the stale-checkout rule', async () => {
  const e = await import('../lib/membership/entitlements.ts');
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(e.isOwnerAccount(owner), true);
    assert.equal(cardCheckoutAllowed({...ON}, owner), true);
  }
  assert.equal(e.isOwnerAccount('user_Stale1'), false);
  assert.equal(e.productionOwnerMode(PRODUCTION_OWNER_ACCOUNT_ID, true, 'production'), true);
  assert.equal(e.productionOwnerMode(PRODUCTION_OWNER_ACCOUNT_ID, false, 'production'), false);
  assert.equal(e.productionOwnerMode(OWNER_ACCOUNT_ID, true, 'production'), false);
  // The rule lives only in the billing ledger; the membership and operator code does not read it.
  for (const file of ['../lib/membership/entitlements.ts', '../lib/membership/server.ts']) assert.doesNotMatch(read(file), /stale-checkout|neverAttached/);
});

test('live ledger: a failed monthly PayPal create no longer blocks the yearly PayPal checkout; attached, fresh, paid and card rows keep today\'s behaviour (production, Dec 6)', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  const S = 'tech_phase_billing_live';
  const age = (id, ms) => db.query(`UPDATE ${S}.subscriptions SET created_at=now() - ($2 || ' milliseconds')::interval WHERE id=$1`, [id, String(ms)]);
  const row = async id => (await db.query(`SELECT state,provider FROM ${S}.subscriptions WHERE id=$1`, [id])).rows[0];
  // Production: monthly-JPY create failed at 12:45:58Z; yearly at 12:47Z and 12:59Z answered 409 existing-subscription.
  const user = 'user_StaleYear';
  const failed = await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  await assert.rejects(store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT), /EXISTING_SUBSCRIPTION/); // 12:47Z, inside the window
  await age(failed.id, 13 * 60000); // 12:59Z
  const yearly = await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT);
  assert.equal(yearly.minor, 29800); assert.equal(yearly.provider, 'paypal');
  assert.deepEqual(await row(failed.id), {state: 'expired', provider: 'paypal'});
  assert.equal((await store.summary(user)).subscription.id, yearly.id);
  // With a PayPal id: still refused however old.
  const pending = await store.reserve('user_StalePending', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.attach('user_StalePending', pending.id, 'I-ABCDEFGH9012'); await age(pending.id, 60 * 60000);
  await assert.rejects(store.reserve('user_StalePending', 'JPY', 'pro-live-v1', 'year', CONSENT), /EXISTING_SUBSCRIPTION/);
  // A recorded payment: never closed.
  const paid = await store.reserve('user_StalePaid', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ('TX-LIVE-STALE',$1,'JPY',2980,now())`, [paid.id]);
  await age(paid.id, 60 * 60000);
  await assert.rejects(store.reserve('user_StalePaid', 'JPY', 'pro-live-v1', 'year', CONSENT), /EXISTING_SUBSCRIPTION/);
  assert.equal((await row(paid.id)).state, 'creating');
  // An unpaid card form is the card store's to release (releaseUnpaid, before every PayPal create), not this rule's.
  const form = await cards.reserve('user_StaleCard', 'month', 'pro-live-v1', CONSENT); await age(form.id, 60 * 60000);
  await assert.rejects(store.reserve('user_StaleCard', 'JPY', 'pro-live-v1', 'year', CONSENT), /EXISTING_SUBSCRIPTION/);
  assert.deepEqual(await row(form.id), {state: 'creating', provider: 'robotpayment'});
  await cards.releaseUnpaid('user_StaleCard');
  assert.equal((await store.reserve('user_StaleCard', 'JPY', 'pro-live-v1', 'year', CONSENT)).minor, 29800);
  assert.match(read('../services/tech-phase-billing/store.mjs'), /async reserve[\s\S]*NEVER_ATTACHED_SQL\(S\)[\s\S]*INSERT INTO/);
});

test('the live billing backup accepts a card plan that starts where the paid period ends (Dec 7: the strict ledger rule stopped the daily backup)', async t => {
  const {db, store, cards} = await ledger(); t.after(() => db.close());
  // The exact ledger query the live backup and the weekly restore check run (services/tech-phase-live-backup/backup.py verify_ledger).
  const sql = read('../services/tech-phase-live-backup/backup.py').match(/invalid = query\(f"""([\s\S]*?)"""\)/)[1].replaceAll('{SCHEMA}', 'tech_phase_billing_live');
  const invalid = async () => Number((await db.query(sql)).rows[0].count);
  let clock = Date.parse('2026-12-05T01:00:00Z');
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const user = 'user_BackupDeferred1';
  const first = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '71', rst: '1', ec: '', cod: first.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7100'}));
  await card.kickback('auto', kick({gid: '71', rst: '4', ec: '', cod: first.form.fields.cod, acid: '7100'}));
  assert.equal(await invalid(), 0);
  clock = Date.parse('2026-12-06T00:30:00Z');
  const again = await card.start(user, 'month', 'pro-live-v1', CONSENT);
  await card.kickback('payment', kick({gid: '72', rst: '1', ec: '', cod: again.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7200'}));
  const S = 'tech_phase_billing_live';
  const later = (await db.query(`SELECT p.paid_at < g.period_start AS later FROM ${S}.payments p JOIN ${S}.periods g USING(transaction_id) WHERE transaction_id='RP72'`)).rows[0].later;
  assert.equal(later, true, 'the new period begins after the payment');
  assert.equal(await invalid(), 0, 'the backup must accept it');
  // Still rejected: a start more than a yearly period ahead, a period that ended before its payment, a PayPal period that starts after its payment.
  for (const table of ['periods', 'payments', 'subscriptions']) await db.exec(`ALTER TABLE ${S}.${table} DISABLE TRIGGER USER`);
  const move = (start, end) => db.exec(`UPDATE ${S}.periods SET period_start='${start}', period_end='${end}' WHERE transaction_id='RP72'`);
  await move('2028-03-05T03:00:00Z', '2028-04-05T03:00:00Z');
  assert.equal(await invalid(), 1, 'more than a yearly period ahead');
  await move('2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z');
  assert.equal(await invalid(), 1, 'paid after the period ended');
  await move('2027-01-05T03:00:00Z', '2027-02-05T03:00:00Z');
  assert.equal(await invalid(), 0);
  await db.exec(`ALTER TABLE ${S}.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_provider_check`);
  await db.exec(`UPDATE ${S}.subscriptions SET provider='paypal' WHERE id=(SELECT subscription_id FROM ${S}.payments WHERE transaction_id='RP72')`);
  assert.equal(await invalid(), 1, 'a PayPal period must contain its payment');
});
