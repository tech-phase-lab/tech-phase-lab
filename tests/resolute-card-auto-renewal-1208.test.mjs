// RESOLUTE automatic renewal by card (owner, audit-fixes-1208 E): a card buyer renews every year through ROBOT PAYMENT's automatic
// billing (自動課金, yearly), like a PayPal buyer: the renewal fee, the 30-days-before email and the stop control on the account page.
// Built behind the card switch (ROBOT_PAYMENT_ENABLED) and the auto-renewal switch (RESOLUTE_AUTO_RENEWAL_ENABLED). Local ledger
// (PGlite) and stand-ins only: nothing reaches ROBOT PAYMENT, PayPal, Clerk or a mail service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import * as rp from '../services/resolute-api/payments/robot-payment.mjs';
import { paymentStore } from '../services/resolute-api/payments/store.mjs';
import { paymentEngine } from '../services/resolute-api/payments/engine.mjs';
import { renewalStore } from '../services/resolute-api/payments/renewal-store.mjs';
import { renewalJob, renewalMessage } from '../services/resolute-api/payments/renewal.mjs';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const ON = { ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796' };
const CONSENT = '2026-12-01T00:00:00.000Z', DAY = 86400000;
const BOUGHT = Date.parse('2026-12-20T03:00:00Z'); // 12/20 12:00 JST
const kick = fields => new URLSearchParams(fields).toString();
const account = (id, pro = false) => ({ id, primaryEmailAddressId: 'e1', emailAddresses: [{ id: 'e1', emailAddress: 'buyer@example.com', verification: { status: 'verified' } }],
  privateMetadata: pro ? { plan: 'pro', proExpiresAt: '2030-01-01T00:00:00Z' } : {} });

async function setup(t, { flag = true, pro = false, user = 'user_Card1', api = null } = {}) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({ database: 'resolute', loadDataDir: data }); t.after(() => db.close());
  for (const file of ['014_payments_live.sql', '021_guest_payments.sql', '025_auto_renewal.sql', '036_card_auto_renewal.sql', '036_card_auto_renewal.sql'])
    await db.exec(read('../db/resolute/' + file));
  const query = db.query.bind(db), pool = { query, connect: async () => ({ query, release() {} }) };
  const store = paymentStore(pool, { environment: 'live' }), renewals = renewalStore(pool, store, { environment: 'live' });
  let clock = BOUGHT; const now = () => clock;
  const users = new Map([[user, account(user, pro)]]);
  const getUser = async id => users.get(id) ?? account(id);
  const paypal = { get: async () => assert.fail('a card plan never calls PayPal'), create: async () => assert.fail(), charge: async () => assert.fail('a card plan is never charged by the job') };
  const engine = paymentEngine({ store, paypal, environment: 'live', merchantId: 'M', getUser, now, renewals, autoRenewal: () => flag, card: rp.robotPaymentConfig(ON), cardApi: api });
  const mails = [];
  const job = () => renewalJob({ store, renewals, paypal, merchantId: 'M', getUser, now, enabled: true, mail: { send: async (key, to, m) => { mails.push(m); return 'id'; } } })();
  return { db, store, renewals, engine, users, user, mails, job, at: v => { clock = v; } };
}
async function buy(s, language = 'ja') {
  const order = await s.engine.cardCreate(s.user, { kind: 'initial', language, requestKey: randomUUID(), consentAt: CONSENT });
  const f = order.form.fields;
  const result = await s.engine.cardKickback('payment', kick({ gid: '8001', rst: '1', cod: f.cod, am: f.am, tx: '0', sf: '0', ta: f.am,
    ...(f.actp ? { acid: '9001', actp: f.actp, acam: f.acam } : {}) }));
  return { order, fields: f, result };
}
const plans = async s => (await s.db.query('SELECT provider, state, rp_gid, rp_acid, card_minor, next_renewal_at, stop_requested_at, end_reason FROM resolute_payments_live.renewal_plans')).rows;
const grants = async s => (await s.db.query('SELECT kind, starts_at, expires_at FROM resolute_payments_live.grants ORDER BY starts_at')).rows;

test('flag off (today): the card form is one payment, no automatic billing, no plan', async t => {
  const s = await setup(t, { flag: false });
  const { fields, result } = await buy(s);
  assert.equal(result.result, 'processed');
  for (const key of ['actp', 'acam', 'ac4']) assert.equal(fields[key], undefined, key);
  assert.deepEqual(await plans(s), []);
  assert.deepEqual(await s.renewals.view(s.user), { available: false, enabled: false, state: null, nextRenewalAt: null });
});

test('flag on: the first purchase registers yearly automatic billing at the renewal fee, from the renewal day (JST)', async t => {
  const s = await setup(t);
  const { order, fields, result } = await buy(s, 'en');
  assert.equal(order.autoRenewal, true);
  assert.equal(fields.am, '7980'); assert.equal(fields.actp, '8'); assert.equal(fields.acam, '5980'); assert.equal(fields.ac4, '2027/12/20');
  assert.equal(fields.actx, '0'); assert.equal(fields.acsf, '0'); assert.equal(fields.lang, 'en');
  assert.equal(result.result, 'processed');
  assert.ok((await s.store.get(order.orderId)).auto_renewal_consent_at, 'the terms tick sent with the order is the consent');
  const [plan] = await plans(s);
  assert.equal(plan.provider, 'card'); assert.equal(plan.state, 'active'); assert.equal(plan.rp_gid, '8001'); assert.equal(plan.rp_acid, '9001'); assert.equal(plan.card_minor, 5980);
  const [first] = await grants(s);
  assert.equal(plan.next_renewal_at.toISOString(), first.expires_at.toISOString());
  assert.deepEqual(await s.renewals.view(s.user), { available: true, enabled: true, state: 'active', nextRenewalAt: first.expires_at.toISOString(), provider: 'card',
    card: { stopRequested: false, paymentNumber: null, autoChargeNumber: null } });
  // PRO members register the member price.
  const p = await setup(t, { pro: true, user: 'user_Card2' });
  assert.equal((await buy(p)).fields.acam, '3980');
});

test('a result that does not match the registered automatic billing saves no plan; the purchase itself stands', async t => {
  const s = await setup(t);
  const order = await s.engine.cardCreate(s.user, { kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT });
  const f = order.form.fields;
  assert.deepEqual(await s.engine.cardKickback('payment', kick({ gid: '8001', rst: '1', cod: f.cod, am: f.am, tx: '0', sf: '0', ta: f.am, acid: '9001', actp: '8', acam: '1' })), { result: 'processed' });
  assert.equal((await s.store.get(order.orderId)).state, 'paid');
  assert.deepEqual(await plans(s), []);
  const flagged = (await s.db.query("SELECT code FROM resolute_payments_live.audit WHERE code='AUTO_RENEWAL_NOT_SAVED'")).rows;
  assert.equal(flagged.length, 1);
});

test('30 days before: the same email as PayPal with カード / card; the job never charges a card plan', async t => {
  const s = await setup(t);
  await buy(s);
  const end = (await grants(s))[0].expires_at.getTime();
  s.at(end - 30 * DAY + 3600000);
  const report = await s.job();
  assert.equal(report.notices, 1); assert.equal(report.charged, 0); assert.equal(report.cardPriceDiffers, 0);
  assert.equal(s.mails[0].text, '12月20日に、RESOLUTEの通知機能を1年分自動で更新します。\n更新料は5,980円で、ご登録のカードにてお支払いいただきます。\n停止をご希望の方は、更新日の前日までにアカウント画面からお手続きください。\n\n更新をやめたい人はこちらから手続きしてください\nhttps://techphase.app/research/account');
  assert.equal(renewalMessage('upcoming_auto', 'en', '2027-12-20T03:00:00Z', '5,980円', 'card').text,
    "Your RESOLUTE alerts will renew automatically for another year on December 20, 2027. The renewal fee of 5,980円 will be charged to your card on file. To stop the renewal, please do so from your account page before December 20, 2027.\n\nIf you'd like to stop renewing, you can do it here:\nhttps://techphase.app/research/account?lang=en");
  // PayPal wording unchanged.
  assert.match(renewalMessage('upcoming_auto', 'ja', '2027-12-20T03:00:00Z', '5,980円').text, /ご登録のPayPalにて/);
  s.at(end + 3600000); assert.equal((await s.job()).charged, 0);
});

test('the member became PRO after buying: the email names the fee ROBOT PAYMENT will charge, and the owner is told it differs', async t => {
  const s = await setup(t);
  await buy(s);
  s.users.set(s.user, account(s.user, true));
  s.at((await grants(s))[0].expires_at.getTime() - 30 * DAY + 3600000);
  const report = await s.job();
  assert.equal(report.cardPriceDiffers, 1);
  assert.match(s.mails[0].text, /更新料は5,980円で、ご登録のカード/);
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM resolute_payments_live.audit WHERE code='AUTO_RENEWAL_CARD_PRICE_DIFFERS'")).rows[0].n, 1);
});

test('ROBOT PAYMENT charges the renewal: one more year from the end of the current one, once per notice', async t => {
  const s = await setup(t);
  const { fields } = await buy(s);
  const end = (await grants(s))[0].expires_at.getTime();
  s.at(end - 7 * 3600000); // 05:00 JST on the renewal day
  const renewed = kick({ gid: '8101', rst: '1', cod: fields.cod, acid: '9001' });
  assert.deepEqual(await s.engine.cardKickback('auto', renewed), { result: 'processed' });
  assert.deepEqual(await s.engine.cardKickback('auto', renewed), { result: 'duplicate' });
  const all = await grants(s);
  assert.deepEqual(all.map(g => g.kind), ['initial', 'renewal']);
  assert.equal(all[1].starts_at.getTime(), end, 'no lost or doubled days');
  const [plan] = await plans(s);
  assert.equal(plan.next_renewal_at.toISOString(), all[1].expires_at.toISOString());
  const order = (await s.db.query("SELECT quote, capture_id, state FROM resolute_payments_live.orders WHERE quote->>'kind'='renewal'")).rows[0];
  assert.equal(order.capture_id, 'RP8101'); assert.equal(order.state, 'paid'); assert.equal(order.quote.minor, 5980); assert.equal(order.quote.provider, 'robotpayment');
  // Another plan's automatic-charge number, or this number on another order: not ours.
  await assert.rejects(s.engine.cardKickback('auto', kick({ gid: '8102', rst: '1', cod: fields.cod, acid: '9999' })), /ORDER_NOT_FOUND/);
});

test('declines: ROBOT PAYMENT retries (plan stays); after its last try the plan stops and the "could not renew" email goes out', async t => {
  const s = await setup(t);
  const { fields } = await buy(s);
  const end = (await grants(s))[0].expires_at.getTime();
  s.at(end);
  assert.deepEqual(await s.engine.cardKickback('auto', kick({ gid: '8201', rst: '3', cod: fields.cod, acid: '9001' })), { result: 'processed' });
  assert.equal((await plans(s))[0].state, 'active');
  assert.deepEqual(await s.engine.cardKickback('auto', kick({ gid: '8202', rst: '2', cod: fields.cod, acid: '9001' })), { result: 'processed' });
  assert.equal((await plans(s))[0].state, 'failed');
  await s.job();
  assert.equal(s.mails.at(-1).subject, 'RESOLUTE 通知機能を自動で更新できませんでした');
  assert.equal((await grants(s)).length, 1);
});

test('stop from the account page: the stop form with the two numbers (link method); ROBOT PAYMENT\'s stop notice ends the plan', async t => {
  const s = await setup(t);
  const { fields } = await buy(s);
  const stopping = await s.engine.setAutoRenewal(s.user, { enabled: false });
  assert.equal(stopping.enabled, true, 'not called stopped before ROBOT PAYMENT has stopped it');
  assert.deepEqual(stopping.card, { stopRequested: true, paymentNumber: '8001', autoChargeNumber: '9001', stopUrl: 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796' });
  assert.deepEqual((await s.engine.autoRenewal(s.user)).card.stopUrl, stopping.card.stopUrl);
  // Changed their mind before finishing the form: back on.
  assert.equal((await s.engine.setAutoRenewal(s.user, { enabled: true })).card.stopRequested, false);
  await s.engine.setAutoRenewal(s.user, { enabled: false });
  assert.deepEqual(await s.engine.cardKickback('auto', kick({ gid: '8001', rst: '4', cod: fields.cod, acid: '9001' })), { result: 'processed' });
  const [plan] = await plans(s);
  assert.equal(plan.state, 'ended'); assert.equal(plan.end_reason, 'CARD_STOPPED_BY_MEMBER');
  const view = await s.engine.autoRenewal(s.user);
  assert.equal(view.available, false); assert.equal(view.enabled, false);
  // From then on the member gets the manual-renewal notice instead, like a stopped PayPal plan.
  s.at((await grants(s))[0].expires_at.getTime() - 6 * DAY); await s.job();
  assert.match(s.mails.at(-1).text, /アカウント画面から更新のお手続き/);
  await assert.rejects(s.engine.setAutoRenewal(s.user, { enabled: true }), /AUTO_RENEWAL_UNAVAILABLE/);
});

test('stop with the stop API (registered-IP transport): stopped at once with ROBOT PAYMENT\'s 自動課金番号; a failed call falls back to the form', async t => {
  const calls = [];
  const s = await setup(t, { api: { available: true, stopAutoBilling: async acid => { calls.push(acid); return 'OK'; } } });
  await buy(s);
  const view = await s.engine.setAutoRenewal(s.user, { enabled: false });
  assert.deepEqual(calls, ['9001']);
  assert.equal(view.available, false); assert.equal((await plans(s))[0].state, 'ended');
  const f = await setup(t, { user: 'user_Card3', api: { available: true, stopAutoBilling: async () => { throw Error('ROBOT_PAYMENT_UNAVAILABLE'); } } });
  await buy(f);
  assert.equal((await f.engine.setAutoRenewal(f.user, { enabled: false })).card.stopRequested, true);
});

test('operator access: both owner accounts buy by card with automatic renewal and keep the stop control', async t => {
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    const s = await setup(t, { user: id });
    const { fields } = await buy(s);
    assert.equal(fields.actp, '8');
    assert.equal((await s.engine.autoRenewal(id)).enabled, true);
    assert.equal((await s.engine.setAutoRenewal(id, { enabled: false })).card.stopRequested, true);
  }
});

test('wiring: the card form builder is shared byte for byte with PRO billing; the job never selects a card plan', () => {
  assert.equal(read('../services/resolute-api/payments/robot-payment.mjs'), read('../services/tech-phase-billing/robot-payment.mjs'));
  const store = read('../services/resolute-api/payments/renewal-store.mjs');
  assert.match(store, /WHERE state='active' AND provider='paypal' AND next_renewal_at <= \$1/);
  assert.match(store, /JOIN \$\{S\}\.renewal_plans p ON p\.user_id=c\.user_id AND p\.provider='paypal'/);
  assert.match(read('../services/resolute-api/payments/live-services.mjs'), /cardApi:robotPaymentApi\(robotPaymentConfig\(env\),env\)/);
  assert.throws(() => rp.resoluteAutoFormFields(rp.robotPaymentConfig({}), { id: randomUUID(), minor: 7980, renewalMinor: 5980, renewalAt: '2027-12-20T03:00:00Z' }), /CARD_DISABLED/);
  assert.throws(() => rp.resoluteAutoFormFields(rp.robotPaymentConfig(ON), { id: randomUUID(), minor: 7980, renewalMinor: 0, renewalAt: '2027-12-20T03:00:00Z' }), /INVALID_AMOUNT/);
});
