// Tech Phase PRO signup confirmation email (owner, Dec 5): monthly and yearly, card and PayPal, exactly once.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {signupMail, signupMailWorker, clerkPrimaryEmail, clerkUsers, SIGNUP_MAIL_WINDOW, HQ_TEST_IDS} from '../services/tech-phase-billing/signup-mail.mjs';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, HQ_AUDIT_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const S = 'tech_phase_billing_live';
const clerkUser = (id, status = 'verified') => ({id, primary_email_address_id: 'idn_1', email_addresses: [
  {id: 'idn_0', email_address: `other-${id}@example.test`, verification: {status: 'verified'}},
  {id: 'idn_1', email_address: `${id}@example.test`, verification: {status}}]});
async function ledger() {
  const db = new PGlite();
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql', '015_signup_mail.sql', '015_signup_mail.sql']) await db.exec(read('../db/tech-phase/' + file));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  return {db, query, pool, store: billingStore(pool, 'live'), cards: cardStore(pool, 'live')};
}

test('the PRO signup email: plain copy, no parentheses, yen in Japanese, dollars in English', () => {
  const base = {paid_at: '2026-12-05T03:00:00.000Z'};
  const month = signupMail({...base, currency: 'JPY', minor: 2980, transaction_id: 'RP1094094'}, 'https://techphase.app');
  assert.deepEqual(month, {subject: 'Tech Phase PROのお申し込みありがとうございます', text:
    'Tech Phase PROにお申し込みいただき、ありがとうございます。今日からPROのすべての機能を使えます。\n\n' +
    'プラン：Tech Phase PRO 月額\n金額：2,980円 税込\nお支払い：カード\n決済日：2026年12月5日\n\n' +
    '契約の確認や解約は、アカウント画面からできます。\nhttps://techphase.app/research/account/billing'});
  const year = signupMail({...base, currency: 'JPY', minor: 29800, transaction_id: '5AB12345CD678901E'}, 'https://techphase.app');
  assert.match(year.text, /プラン：Tech Phase PRO 年額\n金額：29,800円 税込\nお支払い：PayPal\n/);
  const usd = signupMail({...base, currency: 'USD', minor: 2000, transaction_id: '5AB12345CD678901E'}, 'https://techphase.app');
  assert.deepEqual(usd, {subject: 'Thank you for joining Tech Phase PRO', text:
    'Thank you for joining Tech Phase PRO. You now have access to all PRO features.\n\n' +
    'Plan: Tech Phase PRO monthly\nAmount: $20\nPayment method: PayPal\nPayment date: December 5, 2026\n\n' +
    'You can view or cancel your plan on your account page.\nhttps://techphase.app/research/account/billing?lang=en'});
  for (const mail of [month, year, usd]) assert.doesNotMatch(mail.subject + mail.text, /[()（）]/);
  assert.throws(() => signupMail({...base, currency: 'JPY', minor: 2980, transaction_id: 'RP1'}, 'https://techphase.app/x'), /Public origin/);
  assert.equal(clerkPrimaryEmail(clerkUser('user_A')), 'user_A@example.test');
  assert.equal(clerkPrimaryEmail(clerkUser('user_A', 'unverified')), null);
  assert.throws(() => clerkUsers({secretKey: 'sk_test_x'}), /unavailable/);
});

test('Clerk lookup: fixed host, member id only, the key only in the Authorization header', async () => {
  const calls = [];
  const get = clerkUsers({secretKey: 'sk_live_abc'}, async (url, init) => { calls.push([url, init.headers.Authorization]); return Response.json(clerkUser('user_A')); });
  assert.equal(clerkPrimaryEmail(await get('user_A')), 'user_A@example.test');
  assert.deepEqual(calls, [['https://api.clerk.com/v1/users/user_A', 'Bearer sk_live_abc']]);
  await assert.rejects(get('user_A/../x'), /Invalid member/);
});

test('card and PayPal signups each get one email; renewals, kickback and webhook retries get none', async t => {
  const {db, query, pool, store, cards} = await ledger(); t.after(() => db.close());
  // The queue rows take the database clock, so the worker runs on real time here.
  let clock = Date.now() + 1000, fail = false;
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail) => { sent.push({id, to, mail}); if (fail) throw Error('network'); return randomUUID(); }, inspect: async () => 'delivered'};
  const run = signupMailWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => clock});
  const rows = async () => (await query(`SELECT * FROM ${S}.signup_mails`)).rows;
  assert.equal((await signupMailWorker({pool: {query() { throw Error('must not read'); }}})()).enabled, false);

  // Card, monthly: first payment kickback (twice), then an automatic charge.
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const started = await card.start('user_CardPro', 'month', 'pro-live-v1', CONSENT);
  const paid = kick({gid: '1094094', rst: '1', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', actp: '4', acam: '2980', acid: '77'});
  assert.equal(await card.kickback('payment', paid), 'processed');
  assert.equal(await card.kickback('payment', paid), 'duplicate');
  assert.equal((await rows()).length, 1);
  let report = await run();
  assert.equal(report.accepted, 1); assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'user_CardPro@example.test'); assert.equal(sent[0].id, started.id);
  assert.match(sent[0].mail.text, /プラン：Tech Phase PRO 月額\n金額：2,980円 税込\nお支払い：カード\n/);
  assert.ok(!JSON.stringify(await rows()).includes('@example.test'));
  clock += 40 * 86400000 - SIGNUP_MAIL_WINDOW; // a later automatic charge
  assert.equal(await card.kickback('auto', kick({gid: '2000001', rst: '1', cod: started.form.fields.cod, acid: '77', ec: ''})), 'processed');
  clock = Date.now() + 2000;
  assert.equal((await rows()).length, 1);
  await run(); await run();
  assert.equal(sent.length, 1);

  // PayPal, yearly: the signed webhook and the reconciliation record the same first payment; then a renewal payment.
  const sub = await store.reserve('user_PaypalPro', 'JPY', 'pro-live-v1', 'year', CONSENT);
  const first = {eventId: 'WH-1', eventType: 'PAYMENT.SALE.COMPLETED', id: sub.id, transactionId: '5AB12345CD678901E', currency: 'JPY', minor: 29800, paidAt: new Date(clock).toISOString()};
  assert.equal(await store.recordPayment(first), true);
  assert.equal(await store.recordPayment(first), false); // webhook retry
  assert.equal(await store.recordPayment({...first, eventId: 'reconcile.5AB12345CD678901E'}), false); // reconciliation
  await store.recordPayment({...first, eventId: 'WH-2', transactionId: '6AB12345CD678901E', paidAt: new Date(clock + 1000).toISOString()}); // next year's payment
  assert.equal((await rows()).length, 2);
  report = await run();
  assert.equal(report.accepted, 1); assert.equal(sent.length, 2);
  assert.equal(sent[1].to, 'user_PaypalPro@example.test');
  assert.match(sent[1].mail.text, /プラン：Tech Phase PRO 年額\n金額：29,800円 税込\nお支払い：PayPal\n/);

  // A lost answer from the mail provider is never resent automatically.
  const lost = await store.reserve('user_Lost', 'USD', 'pro-live-v1', 'month', CONSENT);
  await store.recordPayment({eventId: 'WH-3', eventType: 'PAYMENT.SALE.COMPLETED', id: lost.id, transactionId: '7AB12345CD678901E', currency: 'USD', minor: 2000, paidAt: new Date(clock).toISOString()});
  fail = true; report = await run(); fail = false;
  assert.equal(report.uncertain, 1); assert.ok(report.needsReview >= 1);
  clock += 11 * 60000; await run(); clock += 11 * 60000; await run();
  assert.equal(sent.filter(m => m.id === lost.id).length, 1);
  assert.equal(sent.find(m => m.id === lost.id).mail.subject, 'Thank you for joining Tech Phase PRO');

  // Two workers at once send once.
  const race = await store.reserve('user_Race', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.recordPayment({eventId: 'WH-4', eventType: 'PAYMENT.SALE.COMPLETED', id: race.id, transactionId: '8AB12345CD678901E', currency: 'JPY', minor: 2980, paidAt: new Date(clock).toISOString()});
  await Promise.all([run(), run()]);
  assert.equal(sent.filter(m => m.id === race.id).length, 1);

  // Owner accounts sign up and are emailed like any member.
  for (const [i, owner] of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID].entries()) {
    const own = await store.reserve(owner, 'JPY', 'pro-live-v1', 'month', CONSENT);
    await store.recordPayment({eventId: `WH-O${i}`, eventType: 'PAYMENT.SALE.COMPLETED', id: own.id, transactionId: `9AB12345CD67890${i}E`, currency: 'JPY', minor: 2980, paidAt: new Date(clock).toISOString()});
    await run();
    assert.equal(sent.filter(m => m.id === own.id).length, 1); assert.equal(sent.find(m => m.id === own.id).to, `${owner}@example.test`);
  }

  // Erased members and old payments are closed, never sent.
  const old = await store.reserve('user_Old', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.recordPayment({eventId: 'WH-5', eventType: 'PAYMENT.SALE.COMPLETED', id: old.id, transactionId: 'AAB12345CD678901E', currency: 'JPY', minor: 2980, paidAt: new Date(clock - SIGNUP_MAIL_WINDOW - 1).toISOString()});
  const erased = await store.reserve('user_Gone', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await store.recordPayment({eventId: 'WH-6', eventType: 'PAYMENT.SALE.COMPLETED', id: erased.id, transactionId: 'BAB12345CD678901E', currency: 'JPY', minor: 2980, paidAt: new Date(clock).toISOString()});
  await query(`UPDATE ${S}.subscriptions SET user_id='user_erasedabc' WHERE id=$1`, [erased.id]);
  const before = sent.length;
  report = await run();
  assert.equal(report.closed, 2); assert.equal(sent.length, before);

  // The writer role (the billing service's own) can run it.
  await db.exec('SET ROLE tech_phase_billing_live_writer');
  try { await run(); } finally { await db.exec('RESET ROLE'); }
});

test('the six HQ test accounts get no signup email and never count as blocked or needsReview; owners and techphase.r3 are emailed (Dec 6)', async t => {
  const {db, query, pool, store} = await ledger(); t.after(() => db.close());
  const clock = Date.now() + 1000, sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to) => { sent.push({id, to}); return randomUUID(); }, inspect: async () => 'bounced'};
  const run = signupMailWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => clock});
  const HQ = ['user_3Ml5gAiMzyr1GsYSq7BMzSqErb3', 'user_3N4v7S8twEtEuE57YgsDxNqTKC6', 'user_3N4v7at226WGwdX29tofRfpdDzY',
    'user_3N4v7dnLAfioJImzSkyzxXKMkOi', 'user_3N4v7ZvMK2sGnh8mvG00G1W3pI4', 'user_3N4v7hRMEAbWz3lKXbi6zftLTAr'];
  assert.deepEqual([...HQ_TEST_IDS], HQ); assert.equal(HQ_TEST_IDS[0], HQ_AUDIT_ACCOUNT_ID);
  // The owner's own test account (techphase.r3) is on ROBOT_PAYMENT_TESTER_IDS in production and must keep getting the emails.
  const R3 = 'user_3MlhdI4qTpJRYIObE5eQlargZlT';
  let n = 0;
  const pay = async user => { const sub = await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT); const i = String(n++).padStart(2, '0');
    await store.recordPayment({eventId: `WH-T${i}`, eventType: 'PAYMENT.SALE.COMPLETED', id: sub.id, transactionId: `CAB12345CD6789${i}E`, currency: 'JPY', minor: 2980, paidAt: new Date(clock).toISOString()});
    return sub.id; };
  const hq = []; for (const user of HQ) hq.push(await pay(user));
  const emailed = [await pay(OWNER_ACCOUNT_ID), await pay(PRODUCTION_OWNER_ACCOUNT_ID), await pay(R3), await pay('user_RealMember')];
  let report = await run(); report = {...report, ...(await run())}; // at most ten rows per run
  assert.deepEqual(sent.map(m => m.id).sort(), [...emailed].sort());
  assert.deepEqual(sent.map(m => m.to).sort(), [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, R3, 'user_RealMember'].map(id => `${id}@example.test`).sort());
  const state = async id => (await query(`SELECT state FROM ${S}.signup_mails WHERE subscription_id=$1`, [id])).rows[0].state;
  for (const id of hq) assert.equal(await state(id), 'closed');
  assert.equal(report.blocked, 0); assert.equal(report.needsReview, 0);
  // Closed rows are never picked up again, so a later run cannot send them or turn them into blocked.
  await run(); assert.equal(sent.length, 4);
  // No tester list is involved: the worker is wired as before.
  assert.doesNotMatch(read('../services/tech-phase-billing/live-runtime.mjs'), /testMember|TESTER/);
});

test('the one-off apply job for 015: scope, owner precheck, idempotent', async t => {
  const {applySignupMail, main, failureLine} = await import('../scripts/tech-phase/apply-signup-mail.mjs');
  assert.deepEqual(await main({}), {event: 'TECH_PHASE_SIGNUP_MAIL_APPLY_DISABLED'});
  const error = await main({TECH_PHASE_APPLY_SIGNUP_MAIL: 'live', TECH_PHASE_APPLY_DB_URL: 'postgresql://w:s3cret@evil.example.com/tech_phase_billing_live'}).catch(e => e);
  assert.deepEqual(failureLine(error), {event: 'TECH_PHASE_SIGNUP_MAIL_APPLY_FAILED', step: 'scope', code: 'URL_HOST'});
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  const client = {query: async (sql, args) => args ? db.query(sql, args) : (await db.exec(sql)).at(-1) ?? {rows: []}};
  const docker = read('../services/tech-phase-robot-payment-apply/Dockerfile');
  const all = {queueTable: true, firstPaymentTrigger: true, cardMailTable: true, cardMailTrigger: true};
  assert.deepEqual(await applySignupMail(client, 'live'), all);
  assert.deepEqual(await applySignupMail(client, 'live'), all);
  assert.ok(docker.includes('db/tech-phase/016_card_payment_mails.sql'));
  assert.ok(docker.includes('db/tech-phase/015_signup_mail.sql')); assert.ok(docker.includes('scripts/tech-phase/apply-signup-mail.mjs'));
});

test('the billing server runs the signup email only behind its own flag', () => {
  const server = read('../services/tech-phase-billing/server.mjs'), runtime = read('../services/tech-phase-billing/live-runtime.mjs');
  assert.match(runtime, /env\.TECH_PHASE_SIGNUP_MAIL_ENABLED==='true'\?/);
  assert.match(server, /if\(live&&runtime\.signupMail\)/);
});
