// Renewing Tech Phase PRO yearly after a year paid by bank transfer (owner order Dec 11). A bank-paid year never renews by itself, so
// the member may buy the next year (bank transfer, card or PayPal, ¥29,800) from 30 days before the access ends and after it lapsed;
// a year paid before the end starts where the access ends (no lost days). The account page shows 「PROを続ける（年額 ¥29,800）」 in that
// window, and one reminder email goes out ~30 days and one ~7 days before the end. Everyone else keeps 「年額は初回のみ」.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {cardWiring} from '../services/tech-phase-billing/card-wiring.mjs';
import {checkoutService} from '../services/tech-phase-billing/checkout.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {RENEWAL_WINDOW_DAYS, renewalWindowOpen} from '../services/tech-phase-billing/pro-renewal.mjs';
import {HQ_TEST_IDS, proRenewalMail, proRenewalMailWorker, renewalReminderKind} from '../services/tech-phase-billing/signup-mail.mjs';
import {applyProBankOrders} from '../scripts/tech-phase/apply-pro-bank-orders.mjs';
import {cardPeriod} from '../services/tech-phase-billing/robot-payment.mjs';
import {PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const BANK = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_BANK_ENABLED: 'true'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const S = 'tech_phase_billing_live';
const DAY = 86400000;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const ACCOUNT = '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment収納代行用';
const ymd = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10).replaceAll('-', '');
const accepted = (cod, gid, exp) => kick({gid, rst: '1', ap: 'BANK', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', bank: ACCOUNT, exp});
const deposit = (cod, gid, exp) => kick({gid, rst: '1', ap: 'BAN_SAL', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', mf: '1', nk: '29800', nkd: ymd(Date.now()), bank: ACCOUNT, exp});
const clerkUser = id => ({id, primary_email_address_id: 'idn_1', email_addresses: [{id: 'idn_1', email_address: `${id}@example.test`, verification: {status: 'verified'}}]});

async function ledger(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  for (const f of ['005_billing_live', '008_yearly_plans', '010_terms_consent', '014_robot_payment', '015_signup_mail', '016_card_payment_mails', '018_pro_bank_orders', '019_pro_renewal_mails', '019_pro_renewal_mails'])
    await db.exec(read(`../db/tech-phase/${f}.sql`));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  const store = billingStore(pool, 'live', {cardGrace: true});
  let gid = 7000;
  const wiring = cardWiring({env: BANK, pool, store, mode: 'live', termsVersion: 'pro-live-v1'});
  const bank = wiring.bank;
  /** One bank-paid year: order, 受付, 入金. Returns the order id (= the subscription id). */
  const buyByBank = async user => {
    const o = await bank.create(user, 'pro-live-v1', CONSENT);
    assert.equal(o.state, 'created');
    const g = String(++gid);
    assert.equal(await wiring.kickback('payment', accepted(o.form.fields.cod, g, o.form.fields.exp)), 'processed');
    assert.equal(await wiring.kickback('payment', deposit(o.form.fields.cod, g, o.form.fields.exp)), 'processed');
    return o.orderId;
  };
  /** Move the member's bank-paid access so that it ends at `end` (ms), as if the year had been bought earlier. */
  const endsAt = async (user, end) => query(`UPDATE ${S}.periods g SET period_start=$2,period_end=$3 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id
    WHERE g.transaction_id=p.transaction_id AND s.user_id=$1`, [user, new Date(end - 365 * DAY), new Date(end)]);
  const cardPay = async (form, period) => wiring.kickback('payment', kick({gid: String(++gid), rst: '1', cod: form.fields.cod, am: period === 'year' ? '29800' : '2980',
    tx: '0', sf: '0', ta: period === 'year' ? '29800' : '2980', actp: period === 'year' ? '8' : '4', acam: period === 'year' ? '29800' : '2980', acid: String(gid)}));
  return {db, query, pool, store, wiring, bank, buyByBank, endsAt, cardPay};
}

test('window: closed right after a bank-paid year, closed at 31 days left, open from 30 days left (bank, card and PayPal yearly)', async t => {
  const {store, wiring, bank, buyByBank, endsAt} = await ledger(t);
  const user = 'user_Renew1';
  await buyByBank(user);
  // Just bought: nothing to buy twice; 「年額は初回のみ」 still applies.
  assert.equal((await store.bankRenewal(user)).open, false);
  assert.equal(await store.yearlyEligible(user), false);
  await assert.rejects(bank.create(user, 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  await assert.rejects(wiring.service.start(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  await assert.rejects(store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  let contract = await accountContract({store, paypal: {}, plans: {}, card: wiring}, user);
  assert.equal(contract.bankRenewal, false); assert.equal(contract.yearlyEligible, false);
  // 31 days left: still closed.
  await endsAt(user, Date.now() + 31 * DAY);
  assert.equal((await store.bankRenewal(user)).open, false);
  await assert.rejects(bank.create(user, 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  await assert.rejects(wiring.service.start(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  // 30 days left (a little less): open, by every yearly way, and the account page says so.
  await endsAt(user, Date.now() + 30 * DAY - 60000);
  assert.equal(RENEWAL_WINDOW_DAYS, 30);
  assert.equal((await store.bankRenewal(user)).open, true);
  assert.equal(await store.yearlyEligible(user), true);
  contract = await accountContract({store, paypal: {}, plans: {}, card: wiring}, user);
  assert.equal(contract.bankRenewal, true); assert.equal(contract.yearlyEligible, true); assert.equal(contract.status, 'renewal-stopped');
  assert.equal((await wiring.service.start(user, 'year', 'pro-live-v1', CONSENT)).form.fields.am, '29800');
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT)).minor, 29800, 'PayPal yearly too');
  // Monthly is not what the window is about: still refused by bank (yearly only), allowed by card as before.
  assert.equal(renewalWindowOpen(new Date(Date.now() + 30 * DAY + 60000).toISOString(), Date.now()), false);
  assert.equal(renewalWindowOpen(new Date(Date.now() + 30 * DAY - 60000).toISOString(), Date.now()), true);
  assert.equal(renewalWindowOpen(null, Date.now()), true, 'lapsed');
});

test('renewal by bank before the end: the new year starts at the current end (no lost days); the window then closes', async t => {
  const {query, store, wiring, bank, buyByBank, endsAt} = await ledger(t);
  const user = 'user_Renew2';
  await buyByBank(user);
  const end = Date.now() + 20 * DAY;
  await endsAt(user, end);
  const before = (await store.entitlement(user)).proExpiresAt;
  assert.equal(Date.parse(before), end);
  const second = await buyByBank(user);
  const after = (await store.entitlement(user)).proExpiresAt;
  assert.equal(after, cardPeriod(before, before, 'year').periodEnd, 'one year from the old end');
  const added = (Date.parse(after) - end) / DAY;
  assert.ok(added > 364 && added < 367, `${added} days added`);
  const period = (await query(`SELECT g.period_start FROM ${S}.periods g JOIN ${S}.payments p USING(transaction_id) WHERE p.subscription_id=$1`, [second])).rows[0];
  assert.equal(new Date(period.period_start).toISOString(), before, 'starts at the old end');
  assert.equal((await store.bankRenewal(user)).open, false, 'next window is a year away');
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.signup_mails`)).rows[0].n, 2, 'one receipt per bank-paid year');
  await assert.rejects(bank.create(user, 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  await assert.rejects(wiring.service.start(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
});

test('renewal by card or PayPal yearly before the end: card period and PayPal start_time follow the current end', async t => {
  const {store, wiring, buyByBank, endsAt, cardPay} = await ledger(t);
  const card = 'user_RenewCard', paypal = 'user_RenewPaypal';
  await buyByBank(card); await buyByBank(paypal);
  const end = Date.now() + 10 * DAY;
  await endsAt(card, end); await endsAt(paypal, end);
  const started = await wiring.service.start(card, 'year', 'pro-live-v1', CONSENT);
  assert.equal(await cardPay(started.form, 'year'), 'processed');
  const after = (await store.entitlement(card)).proExpiresAt;
  assert.ok((Date.parse(after) - end) / DAY > 364, 'the card year follows the bank year');
  assert.equal((await store.bankRenewal(card)).open, false, 'latest payment is now the card year: the bank exception no longer applies');
  // PayPal: billing starts when the bank year ends.
  let created;
  const pp = {clientId: 'client', create: async args => { created = args; return {id: 'I-RENEWAL12345', approvalUrl: 'https://www.paypal.com/x'}; }, get: async () => { throw Error('unused'); }};
  const result = await checkoutService({store, paypal: pp, termsVersion: 'pro-live-v1'}).start(paypal, 'JPY', 'pro-live-v1', 'year', new Date().toISOString());
  assert.equal(result.paypalId, 'I-RENEWAL12345');
  assert.equal(created.period, 'year'); assert.equal(Date.parse(created.startTime), end);
});

test('lapsed bank-paid member: may buy yearly again (bank, card, PayPal); the year starts at payment', async t => {
  const {store, wiring, bank, buyByBank, endsAt} = await ledger(t);
  const user = 'user_Lapsed1';
  await buyByBank(user);
  await endsAt(user, Date.now() - 40 * DAY);
  assert.equal((await store.entitlement(user)).plan, 'free');
  assert.deepEqual(await store.bankRenewal(user), {open: true, accessUntil: null, subscriptionId: (await store.bankRenewal(user)).subscriptionId});
  const contract = await accountContract({store, paypal: {}, plans: {}, card: wiring}, user);
  assert.equal(contract.bankRenewal, true); assert.equal(contract.status, 'none');
  assert.equal((await wiring.service.start(user, 'year', 'pro-live-v1', CONSENT)).form.fields.am, '29800');
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT)).minor, 29800);
  await buyByBank(user);
  const days = (Date.parse((await store.entitlement(user)).proExpiresAt) - Date.now()) / DAY;
  assert.ok(days > 364 && days < 367, `a year from now (${days})`);
  void bank;
});

test('everyone else: 「年額は初回のみ」 unchanged (card/PayPal history, bank year followed by a card month, refunded bank year)', async t => {
  const {query, store, wiring, bank, buyByBank, endsAt, cardPay} = await ledger(t);
  // Card monthly member near the end of a month: no yearly, no bank.
  const monthly = 'user_Monthly1';
  const m = await wiring.service.start(monthly, 'month', 'pro-live-v1', CONSENT);
  await cardPay(m.form, 'month');
  assert.equal((await store.bankRenewal(monthly)).open, false);
  assert.equal(await store.yearlyEligible(monthly), false);
  await assert.rejects(store.reserve(monthly, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY|EXISTING_SUBSCRIPTION/);
  await assert.rejects(bank.create(monthly, 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION|YEARLY_FIRST_TIME_ONLY/);
  assert.equal((await accountContract({store, paypal: {}, plans: {}, card: wiring}, monthly)).bankRenewal, false);
  // A bank year, then a card month bought later (latest payment is the card): the exception is gone.
  const mixed = 'user_Mixed1';
  await buyByBank(mixed);
  await endsAt(mixed, Date.now() - 5 * DAY);
  const c = await wiring.service.start(mixed, 'month', 'pro-live-v1', CONSENT);
  await cardPay(c.form, 'month');
  assert.equal((await store.bankRenewal(mixed)).open, false);
  // A refunded bank year never opens the window.
  const refunded = 'user_Refunded1';
  const id = await buyByBank(refunded);
  await endsAt(refunded, Date.now() + 5 * DAY);
  const tx = (await query(`SELECT transaction_id FROM ${S}.payments WHERE subscription_id=$1`, [id])).rows[0].transaction_id;
  await store.holdTransaction(tx, 'REFUNDED');
  assert.equal((await store.bankRenewal(refunded)).open, false);
  await assert.rejects(wiring.service.start(refunded, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  // A first-time member is unaffected (yearly open as before).
  assert.equal(await store.yearlyEligible('user_Fresh1'), true);
  assert.equal((await store.bankRenewal('user_Fresh1')).open, false);
});

test('owner accounts: renew like anyone, and always see yearly; site-wide access does not depend on billing', async t => {
  const {store, wiring, buyByBank, endsAt} = await ledger(t);
  await buyByBank(PRODUCTION_OWNER_ACCOUNT_ID);
  await endsAt(PRODUCTION_OWNER_ACCOUNT_ID, Date.now() + 3 * DAY);
  assert.equal((await store.bankRenewal(PRODUCTION_OWNER_ACCOUNT_ID)).open, true);
  assert.equal((await buyByBank(PRODUCTION_OWNER_ACCOUNT_ID)).length, 36);
  void wiring;
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /const yearly = owner \? "shown"/);
  assert.match(read('../lib/membership/entitlements.ts'), /PRODUCTION_OWNER_ACCOUNT_ID/);
});

test('account page: 「PROを続ける（年額 ¥29,800）」 on the bank card and under the FREE card, yearly preselected; first-purchase buttons untouched', async () => {
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /const renewLink = !preview && c\?\.bankRenewal === true/);
  assert.match(view, /data-bank-renew="" onClick=\{\(\) => rememberOffer\(ja \? "JPY" : "USD", "year"\)\}>\{t\("PROを続ける（年額 ¥29,800）"/);
  assert.match(view, /\{effective === "free" \? <>\{compactCard\}\{renewLink\}<\/> : planCard\}/);
  assert.match(view, /no automatic renewal"\)\}<\/p>\n\s*\{renewLink\}/);
  const data = read('../app/research/account/account-data.ts');
  assert.match(data, /bankRenewal: v\.bankRenewal === true,/);
});

test('reminders: one ~30 days and one ~7 days before the end, once each; closed after renewal; HQ test accounts get none', async t => {
  const {query, pool, buyByBank, endsAt} = await ledger(t);
  const user = 'user_Remind1', renewed = 'user_Remind2', late = 'user_Remind3', hq = HQ_TEST_IDS[2];
  for (const u of [user, renewed, late, hq]) await buyByBank(u);
  const end = Date.now() + 60 * DAY;
  for (const u of [user, renewed, hq]) await endsAt(u, end);
  await endsAt(late, Date.now() + 5 * DAY); // first seen inside 7 days: only the 7-day reminder
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail, tag) => { sent.push({id, to, mail, tag}); return randomUUID(); }, inspect: async () => 'delivered'};
  let clock = Date.now();
  const run = proRenewalMailWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => clock});
  await run(); await run();
  const forUser = u => sent.filter(s => s.to === `${u}@example.test`);
  assert.equal(forUser(user).length, 0, '60 days left: nothing yet');
  assert.equal(forUser(late).length, 1); assert.equal(forUser(late)[0].mail.subject, 'Tech Phase PROの有効期限まであと7日です');
  // 29 days before the end: the 30-day reminder, once.
  clock = end - 29 * DAY;
  await run(); await run(); await run();
  assert.equal(forUser(user).length, 1); assert.equal(forUser(user)[0].mail.subject, 'Tech Phase PROの有効期限が近づいています');
  assert.equal(forUser(user)[0].tag, 'techphase_pro_renewal');
  assert.match(forUser(user)[0].mail.text, /「PROを続ける（年額 ¥29,800）」/);
  assert.match(forUser(user)[0].mail.text, /https:\/\/techphase\.app\/research\/account$/);
  // `renewed` buys the next year by bank before the 7-day point.
  assert.equal(forUser(renewed).length, 1);
  await endsAt(renewed, Date.now() + 20 * DAY); // inside the window on the real clock, so the purchase is allowed
  await buyByBank(renewed);
  // 6 days before the end: the 7-day reminder, once; none for the member who renewed; nothing for HQ test accounts at any point.
  clock = end - 6 * DAY;
  await run(); await run();
  assert.equal(forUser(user).length, 2); assert.equal(forUser(user)[1].mail.subject, 'Tech Phase PROの有効期限まであと7日です');
  assert.equal(forUser(renewed).length, 1, 'renewed: no 7-day reminder');
  assert.equal(forUser(late).length, 1, 'late: still one');
  assert.equal(forUser(hq).length, 0, 'HQ test account: none');
  // After the end: nothing more.
  clock = end + DAY;
  await run();
  assert.equal(sent.length, 4);
  const rows = (await query(`SELECT kind,state FROM ${S}.pro_renewal_mails ORDER BY created_at`)).rows;
  assert.equal(rows.filter(r => r.kind === '30d').length, 2); assert.equal(rows.filter(r => r.kind === '7d').length, 2);
  assert.ok(rows.every(r => ['accepted', 'delivered'].includes(r.state)));
  // Off by default, and inert before 019.
  assert.deepEqual(await proRenewalMailWorker({pool, provider, getUser: async () => null, origin: 'https://techphase.app'})(), {enabled: false, queued: 0, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0});
});

test('reminder copy and timing, runtime wiring, migration 019 applied by the bank apply job', async t => {
  assert.equal(renewalReminderKind(new Date(Date.now() + 31 * DAY).toISOString(), Date.now()), null);
  assert.equal(renewalReminderKind(new Date(Date.now() + 29 * DAY).toISOString(), Date.now()), '30d');
  assert.equal(renewalReminderKind(new Date(Date.now() + 6 * DAY).toISOString(), Date.now()), '7d');
  assert.equal(renewalReminderKind(new Date(Date.now() - DAY).toISOString(), Date.now()), null);
  const mail = proRenewalMail('30d', '2027-12-12T03:00:00.000Z', 'https://techphase.app');
  assert.equal(mail.text.split('\n')[0], '銀行振込でお支払いいただいたTech Phase PRO 年額の有効期限は、2027年12月12日までです。自動更新はありません。');
  assert.match(mail.text, /新しい1年は今の有効期限から始まります/);
  assert.throws(() => proRenewalMail('30d', '2027-12-12T03:00:00.000Z', 'http://techphase.app'), /Public origin required/);
  const runtime = read('../services/tech-phase-billing/live-runtime.mjs');
  assert.match(runtime, /renewal=await proRenewalMailWorker\(mail\)\(\)/);
  assert.match(read('../services/tech-phase-billing/server.mjs'), /n\.queued\|\|n\.accepted/);
  // 019 needs 018; the apply job applies both.
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  for (const f of ['005_billing_live', '008_yearly_plans', '010_terms_consent', '014_robot_payment', '015_signup_mail']) await db.exec(read(`../db/tech-phase/${f}.sql`));
  await assert.rejects(db.exec(read('../db/tech-phase/019_pro_renewal_mails.sql')), /Migration 018 required/);
  await db.exec('ROLLBACK').catch(() => {});
  const checks = await applyProBankOrders({query: (sql, params) => params ? db.query(sql, params) : db.exec(sql)}, 'live');
  assert.equal(checks.renewalMailTable, true); assert.equal(checks.bankTable, true);
  assert.match(read('../services/tech-phase-robot-payment-apply/Dockerfile'), /COPY db\/tech-phase\/018_pro_bank_orders\.sql db\/tech-phase\/019_pro_renewal_mails\.sql/);
});
