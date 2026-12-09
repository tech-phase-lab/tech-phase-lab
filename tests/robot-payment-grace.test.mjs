// Card-failure grace for Tech Phase PRO paid by ROBOT PAYMENT (owner, Dec 5). Test mode cannot produce failures, so the
// failure kickbacks (自動課金結果通知 rst=3 / rst=2) are simulated here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {cardPaymentMail, cardPaymentMailWorker, signupMailProvider, HQ_TEST_IDS} from '../services/tech-phase-billing/signup-mail.mjs';
import {PAYMENT_NOTICE, paymentNoticeHref, paymentNoticeShown} from '../lib/membership/payment-notice.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount, resolveAdmin} from '../lib/membership/entitlements.ts';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const S = 'tech_phase_billing_live';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const DAY = 86400000;
const clerkUser = id => ({id, primary_email_address_id: 'idn_1', email_addresses: [{id: 'idn_1', email_address: `${id}@example.test`, verification: {status: 'verified'}}]});

async function subscribed(user) {
  const db = new PGlite();
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql', '015_signup_mail.sql', '016_card_payment_mails.sql', '016_card_payment_mails.sql'])
    await db.exec(read('../db/tech-phase/' + file));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  const store = billingStore(pool, 'live', {cardGrace: true}), cards = cardStore(pool, 'live');
  // Real time: the mail queue rows take the database clock.
  let clock = Date.now() - 45 * DAY;
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const started = await card.start(user, 'month', 'pro-live-v1', new Date(clock - 60000).toISOString());
  await card.kickback('payment', kick({gid: '100', rst: '1', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', actp: '4', acam: '2980', acid: '9000'}));
  // The automatic charge runs on the billing day from 05:00 JST; the paid month ends at 12:00 JST that day.
  const paidUntil = Date.parse((await cards.get(user, started.id)).next_billing_at), failAt = paidUntil - 7 * 3600000;
  const auto = (gid, rst, extra = {}) => card.kickback('auto', kick({gid, rst, cod: started.form.fields.cod, acid: '9000', ec: '', ...extra}));
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail, tag) => { sent.push({id, to, mail, tag}); return randomUUID(); }, inspect: async () => 'delivered'};
  const mails = () => cardPaymentMailWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => Date.now() + 1000})();
  const queued = async () => (await query(`SELECT kind,state FROM ${S}.card_payment_mails ORDER BY created_at`)).rows.map(r => ({...r}));
  return {db, store, cards, card, started, auto, failAt, paidUntil, sent, mails, queued, query, set: ms => { clock = ms; },
    plan: ms => store.entitlement(user, ms), contract: () => accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user)};
}

test('the card payment emails and the notice: exact words, no parentheses, links to the card change and to PRO signup', () => {
  assert.deepEqual(cardPaymentMail('failed', 'ja', 'https://techphase.app'), {subject: 'カードのお支払いができませんでした',
    text: 'カードのお支払いができませんでした。カードを変更してください。\n\nカードの変更はこちらから\nhttps://techphase.app/research/account/billing'});
  assert.deepEqual(cardPaymentMail('stopped', 'ja', 'https://techphase.app'), {subject: 'Tech Phase PROを停止しました',
    text: 'お支払いができなかったため、PROを停止しました。\n\nもう一度申し込む場合はこちらから\nhttps://techphase.app/research/pro'});
  assert.deepEqual(cardPaymentMail('failed', 'en', 'https://techphase.app'), {subject: 'Your card payment did not go through',
    text: "Your card payment didn't go through. Please use a different card.\n\nUpdate your payment card here:\nhttps://techphase.app/research/account/billing?lang=en"});
  assert.deepEqual(cardPaymentMail('stopped', 'en', 'https://techphase.app'), {subject: 'Your Tech Phase PRO access has ended',
    text: "We couldn't process your payment, so your PRO access has ended.\n\nTo subscribe again:\nhttps://techphase.app/research/pro?lang=en"});
  assert.equal(PAYMENT_NOTICE.ja, 'カードのお支払いができませんでした。カードを変更してください。');
  assert.equal(PAYMENT_NOTICE.en, "Your card payment didn't go through. Please use a different card.");
  assert.ok(cardPaymentMail('failed', 'ja', 'https://techphase.app').text.startsWith(PAYMENT_NOTICE.ja));
  for (const kind of ['failed', 'stopped']) for (const lang of ['ja', 'en']) { const m = cardPaymentMail(kind, lang, 'https://techphase.app'); assert.doesNotMatch(m.subject + m.text, /[()（）]/); }
  for (const text of Object.values(PAYMENT_NOTICE)) assert.doesNotMatch(text, /[()（）]/);
  assert.equal(paymentNoticeHref('ja'), '/research/account/billing'); assert.equal(paymentNoticeHref('en'), '/research/account/billing?lang=en');
  assert.equal(paymentNoticeShown('card-failed', '/research/news'), true);
  assert.equal(paymentNoticeShown('card-failed', '/research/account/billing'), false); // the billing page has its own notice
  assert.equal(paymentNoticeShown(null, '/research/news'), false);
});

test('failure → PRO kept with the notice and one email → card changed and paid → notice gone, PRO continues', async t => {
  const s = await subscribed('user_Grace'); t.after(() => s.db.close());
  const t0 = s.failAt;
  // The first automatic charge fails (rst=3). ROBOT PAYMENT sends the notice; it may send it again.
  s.set(t0); assert.equal(await s.auto('201', '3', {ec: 'G12'}), 'processed');
  assert.equal(await s.auto('201', '3', {ec: 'G12'}), 'duplicate');
  // From the failure until the retry (about 7 days), the member keeps PRO and the PRO screens show the notice.
  for (const at of [t0 + 1000, t0 + 3 * DAY, t0 + 7 * DAY]) {
    const e = await s.plan(at);
    assert.equal(e.plan, 'pro', new Date(at).toISOString()); assert.equal(e.paymentNotice, 'card-failed');
  }
  assert.equal((await s.contract()).card.notice, 'retrying');
  // One email: 「カードのお支払いができませんでした。カードを変更してください。」 with the card-change link.
  assert.deepEqual(await s.queued(), [{kind: 'failed', state: 'ready'}]);
  let report = await s.mails();
  assert.equal(report.accepted, 1); assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].to, 'user_Grace@example.test'); assert.equal(s.sent[0].tag, 'techphase_card_payment');
  assert.equal(s.sent[0].mail.text, 'カードのお支払いができませんでした。カードを変更してください。\n\nカードの変更はこちらから\nhttps://techphase.app/research/account/billing');
  await s.mails(); await s.mails(); assert.equal(s.sent.length, 1);
  // A second failure notice in the same cycle (rst=5, retrying again) sends no second email.
  s.set(t0 + 2 * DAY); assert.equal(await s.auto('202', '5', {ec: 'G12'}), 'processed');
  assert.equal((await s.queued()).length, 1);
  // The member changes the card (ROBOT PAYMENT's form) and the retry is paid (rst=1): the notice goes away, PRO continues.
  s.set(t0 + 7 * DAY); assert.equal(await s.auto('203', '1'), 'processed');
  const after = await s.plan(t0 + 7 * DAY + 1000);
  assert.equal(after.plan, 'pro'); assert.equal(after.paymentNotice, null);
  assert.ok(Date.parse(after.proExpiresAt) - (t0 + 7 * DAY) > 20 * DAY);
  assert.equal((await s.contract()).card.notice, null);
  await s.mails(); assert.equal(s.sent.length, 1); // nothing else is sent
});

test('HQ test accounts get no card payment email; the owner and the owner\'s test account techphase.r3 do (Dec 6)', async t => {
  const R3 = 'user_3MlhdI4qTpJRYIObE5eQlargZlT';
  for (const [user, emailed] of [[HQ_TEST_IDS[0], false], [HQ_TEST_IDS[1], false], [PRODUCTION_OWNER_ACCOUNT_ID, true], [R3, true]]) {
    const s = await subscribed(user); t.after(() => s.db.close());
    s.set(s.failAt); await s.auto('401', '3', {ec: 'G12'});
    const report = await s.mails();
    assert.equal(s.sent.length, emailed ? 1 : 0, user);
    assert.equal(report.closed, emailed ? 0 : 1); assert.equal(report.blocked, 0); assert.equal(report.needsReview, 0);
    assert.deepEqual(await s.queued(), [{kind: 'failed', state: emailed ? 'accepted' : 'closed'}]);
  }
});

test('a failure email not yet sent when the card is changed and paid is closed, never sent late', async t => {
  const s = await subscribed('user_Quick'); t.after(() => s.db.close());
  const t0 = s.failAt;
  s.set(t0); await s.auto('301', '3', {ec: 'G12'});
  s.set(t0 + DAY); await s.auto('302', '1');
  const report = await s.mails();
  assert.equal(report.closed, 1); assert.equal(s.sent.length, 0);
});

test('failure → the retry 7 days later fails too → PRO stops (FREE) and one email to sign up again', async t => {
  const s = await subscribed('user_Final'); t.after(() => s.db.close());
  const t0 = s.failAt;
  s.set(t0); await s.auto('401', '3', {ec: 'G12'});
  await s.mails();
  assert.equal((await s.plan(t0 + 6 * DAY)).plan, 'pro');
  // Retry day: final failure (rst=2). Billing stops; the grace ends at once: FREE, no notice.
  s.set(t0 + 7 * DAY); assert.equal(await s.auto('402', '2', {ec: 'G12'}), 'processed');
  assert.equal(await s.auto('402', '2', {ec: 'G12'}), 'duplicate');
  const e = await s.plan(t0 + 7 * DAY + 1000);
  assert.equal(e.plan, 'free'); assert.equal(e.proExpiresAt, null); assert.equal(e.paymentNotice, null);
  const view = await s.contract();
  assert.equal(view.status, 'none'); assert.equal(view.card.notice, 'stopped-after-failure');
  // One email: 「お支払いができなかったため、PROを停止しました。」 with /research/pro.
  await s.mails(); await s.mails();
  assert.equal(s.sent.length, 2);
  assert.equal(s.sent[1].mail.subject, 'Tech Phase PROを停止しました');
  assert.equal(s.sent[1].mail.text, 'お支払いができなかったため、PROを停止しました。\n\nもう一度申し込む場合はこちらから\nhttps://techphase.app/research/pro');
  // The member can sign up again.
  assert.notEqual((await s.card.start('user_Final', 'month', 'pro-live-v1', new Date(t0 + 7 * DAY - 60000).toISOString())).id, s.started.id);
});

test('no retry answer: the grace ends one day after the retry day; a refund or dispute ends it at once', async t => {
  const s = await subscribed('user_Silent'); t.after(() => s.db.close());
  const t0 = s.failAt;
  s.set(t0); await s.auto('501', '3', {ec: 'G12'});
  assert.equal((await s.plan(t0 + 8 * DAY - 3600000)).plan, 'pro');
  assert.equal((await s.plan(t0 + 9 * DAY)).plan, 'free');
  assert.equal((await s.plan(t0 + 9 * DAY)).paymentNotice, null);
  await s.query(`INSERT INTO ${S}.adverse_transactions(transaction_id,reason) VALUES ('RP100','REFUNDED')`);
  assert.equal((await s.plan(t0 + DAY)).plan, 'free');
});

test('PayPal and the sandbox are untouched: without card payments there is no grace and no notice field', async t => {
  const s = await subscribed('user_Plain'); t.after(() => s.db.close());
  const t0 = s.failAt;
  s.set(t0); await s.auto('601', '3', {ec: 'G12'});
  const pool = {query: (...a) => s.db.query(...a)};
  const plain = await billingStore(pool, 'live').entitlement('user_Plain', t0 + 3 * DAY);
  assert.equal(plain.plan, 'free'); assert.equal('paymentNotice' in plain, false);
});

test('the web membership carries the notice from the billing service; owner accounts keep full access', async () => {
  const source = read('../services/tech-phase-billing/live-membership.mjs');
  assert.match(source, /\.\.\.\(result\.paymentNotice==='card-failed'\?\{paymentNotice:'card-failed'\}:\{\}\)/);
  const server = read('../lib/membership/server.ts');
  // Owner accounts never read the billing ledger: full PRO whatever the card contract says, and no card notice.
  assert.match(server, /const live=productionOwner \|\| ownerMode \|\| hqAudit \? null : await liveMembership/);
  assert.match(server, /paymentNotice: live\?\.paymentNotice === "card-failed"/);
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) { assert.equal(isOwnerAccount(owner), true); assert.equal(resolveAdmin(owner, {}), true); }
  assert.match(read('../app/api/research/member/route.ts'), /paymentNotice: "paymentNotice" in membership \? membership\.paymentNotice : null/);
  assert.match(read('../app/research/layout.tsx'), /<MemberDisplayProvider first=\{first\}><PaymentNotice \/>\{children\}/);
});

test('an owner account paying by card also keeps PRO through a failed charge', async t => {
  const s = await subscribed(OWNER_ACCOUNT_ID); t.after(() => s.db.close());
  const t0 = s.failAt;
  s.set(t0); await s.auto('701', '3', {ec: 'G12'});
  assert.equal((await s.plan(t0 + 5 * DAY)).plan, 'pro');
});

test('the mail provider keeps the signup idempotency key and tags the card emails apart', async () => {
  const calls = [];
  const provider = signupMailProvider({apiKey: 're_' + 'a'.repeat(20), from: 'support@techphase.app'}, async (url, init) => { calls.push({url, init}); return Response.json({id: randomUUID()}); });
  const id = randomUUID();
  await provider.send(id, 'a@example.test', {subject: 's', text: 't'});
  await provider.send(id, 'a@example.test', {subject: 's', text: 't'}, 'techphase_card_payment');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'techphase-pro-signup-' + id);
  assert.equal(calls[1].init.headers['Idempotency-Key'], 'techphase-card-payment-' + id);
  assert.deepEqual(JSON.parse(calls[1].init.body).tags, [{name: 'techphase_card_payment', value: id}]);
  await assert.rejects(provider.send(id, 'a@example.test', {subject: 's', text: 't'}, 'other'), /Invalid/);
});

test('the live membership passes the card notice on and is unchanged without it', async () => {
  const {liveMembership} = await import('../services/tech-phase-billing/live-membership.mjs');
  const origin = 'https://techphase.app';
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_ORIGIN: origin, TECH_PHASE_BILLING_LIVE_SERVICE_URL: 'https://fixture.up.railway.app', TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN: 'fixture_'.repeat(8),
    TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'codex/research-preview', RAILWAY_GIT_BRANCH: 'codex/research-preview'};
  const until = new Date(Date.now() + 5 * DAY).toISOString();
  const answer = body => async () => Response.json({environment: 'live', plan: 'pro', proExpiresAt: until, ...body});
  assert.deepEqual(await liveMembership(env, 'user_First', answer({paymentNotice: 'card-failed'})), {plan: 'pro', accessExpiresAt: Date.parse(until), paymentNotice: 'card-failed'});
  assert.deepEqual(await liveMembership(env, 'user_First', answer({paymentNotice: null})), {plan: 'pro', accessExpiresAt: Date.parse(until)});
  assert.deepEqual(await liveMembership(env, 'user_First', answer({paymentNotice: 'other'})), {plan: 'pro', accessExpiresAt: Date.parse(until)});
});
