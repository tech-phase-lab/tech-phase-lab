// Tech Phase PRO without logging in (owner order Dec 11-12: about 40% of sales were lost at the sign-in step). A signed-out buyer gives
// one e-mail address in the pay sheet, pays (card / PayPal monthly or yearly, bank transfer yearly), gets ONE mail
// 「Tech Phase PROのお申し込みありがとうございます」 with a claim link, and the link attaches the paid PRO to the account they sign in to
// or create. Until then nothing is unlocked on the site; a guest who never claims is never lost (buyer sheet 区分 ゲスト, re-send).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID, createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {cardWiring} from '../services/tech-phase-billing/card-wiring.mjs';
import {CLAIM_LIFETIME, HQ_TEST_ADDRESS, guestEmail, guestMail, guestMailWorker, guestStore, isProGuest} from '../services/tech-phase-billing/guest.mjs';
import {signupMailWorker} from '../services/tech-phase-billing/signup-mail.mjs';
import {proBuyerList} from '../services/tech-phase-billing/buyer-list.mjs';
import {liveHandler, liveMember, liveGuest, GUEST_ACTIONS, OPEN_ACTIONS} from '../services/tech-phase-billing/live-http.mjs';
import {liveGateway} from '../services/tech-phase-billing/live-transport.mjs';
import {liveMembership} from '../services/tech-phase-billing/live-membership.mjs';
import {webhookService} from '../services/tech-phase-billing/webhook.mjs';
import {billingAbuse, GUEST_POOL} from '../services/tech-phase-billing/abuse.mjs';
import {applyProGuestBuyers} from '../scripts/tech-phase/apply-pro-guest-buyers.mjs';

const BANK = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_BANK_ENABLED: 'true'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const S = 'tech_phase_billing_live';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const ACCOUNT = '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment収納代行用';
const ymd = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10).replaceAll('-', '');
const accepted = (cod, gid, exp) => kick({gid, rst: '1', ap: 'BANK', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', bank: ACCOUNT, exp});
const deposit = (cod, gid, exp) => kick({gid, rst: '1', ap: 'BAN_SAL', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', mf: '1', nk: '29800', nkd: ymd(Date.now()), bank: ACCOUNT, exp});
const guestId = seed => `guest_${createHash('sha256').update(seed).digest('hex')}`;
const MIGRATIONS = ['005_billing_live', '008_yearly_plans', '010_terms_consent', '014_robot_payment', '015_signup_mail', '016_card_payment_mails', '018_pro_bank_orders', '019_pro_renewal_mails', '020_pro_guest_buyers'];

async function ledger(t, {clock = null} = {}) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  for (const f of MIGRATIONS) await db.exec(read(`../db/tech-phase/${f}.sql`));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  const now = clock ? () => clock.at : Date.now;
  const store = billingStore(pool, 'live', {cardGrace: true});
  const wiring = cardWiring({env: BANK, pool, store, mode: 'live', termsVersion: 'pro-live-v1', now});
  const guests = guestStore(pool, 'live');
  let gid = 9000;
  const cardPay = async (form, period) => { const g = String(++gid); await wiring.kickback('payment', kick({gid: g, rst: '1', cod: form.fields.cod, am: period === 'year' ? '29800' : '2980',
    tx: '0', sf: '0', ta: period === 'year' ? '29800' : '2980', actp: period === 'year' ? '8' : '4', acam: period === 'year' ? '29800' : '2980', acid: g})); return g; };
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail, tag) => { sent.push({id, to, mail, tag}); return randomUUID(); }, inspect: async () => 'delivered'};
  const mails = (at = () => Date.now() + 1000) => guestMailWorker({pool, provider, origin: 'https://techphase.app', guests, enabled: true, now: at})();
  const linkOf = mail => mail.text.match(/\/research\/pro\/claim(?:\?lang=en)?#([A-Za-z0-9_-]{43})/)[1];
  return {db, query, pool, store, wiring, guests, cardPay, sent, provider, mails, linkOf};
}

test('migration 020: additive, idempotent, applied only on top of 015/014; existing rows untouched; one-time apply script checks it', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  for (const f of MIGRATIONS.slice(0, -1)) await db.exec(read(`../db/tech-phase/${f}.sql`));
  await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,state) VALUES ($1,'user_Old','JPY',2980,'pro-live-v1','active')`, [randomUUID()]);
  const before = (await db.query(`SELECT * FROM ${S}.subscriptions`)).rows;
  const sql = read('../db/tech-phase/020_pro_guest_buyers.sql');
  await db.exec(sql); await db.exec(sql);
  assert.deepEqual((await db.query(`SELECT * FROM ${S}.subscriptions`)).rows, before);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${S}.guest_mails`)).rows[0].n, 0, 'no backfill');
  const grants = (await db.query(`SELECT has_table_privilege('tech_phase_billing_live_writer', '${S}.guest_buyers', 'UPDATE') AS a,
    has_table_privilege('tech_phase_billing_live_writer', '${S}.guest_mails', 'INSERT') AS b`)).rows[0];
  assert.deepEqual(grants, {a: true, b: true});
  // Without 015 it refuses.
  const bare = new PGlite(); t.after(() => bare.close());
  await bare.exec(read('../db/tech-phase/005_billing_live.sql').replaceAll('tech_phase_billing_live_writer', 'public'));
  await assert.rejects(bare.exec(sql), /Migration 015 required/);
  // The apply script: owner check, then 020 and its verification (names and booleans only).
  const client = {query: (sql, params) => params ? db.query(sql, params) : db.exec(sql)};
  const checks = await applyProGuestBuyers(client, 'live');
  assert.deepEqual(checks, {guestTable: true, mailTable: true, mailTrigger: true, writerGrant: true});
  assert.match(read('../services/tech-phase-robot-payment-apply/Dockerfile'), /COPY db\/tech-phase\/020_pro_guest_buyers\.sql/);
  assert.match(read('../services/tech-phase-live-backup/backup.py'), /'guest_buyers', 'guest_mails'/);
});

test('guest card monthly: address first, pay, ONE mail with the claim link, nothing unlocked until claimed, then PRO on the account and renewals extend it', async t => {
  const clock = {at: Date.now()};
  const {store, wiring, guests, cardPay, sent, mails, linkOf, query} = await ledger(t, {clock});
  const g = guestId('browser-1'), member = 'user_Claimer1';
  assert.equal(isProGuest(g), true); assert.equal(liveMember(g), false, 'a guest id is never a member');
  await assert.rejects(guests.remember(g, 'not-an-address'), /INVALID_INPUT/);
  assert.deepEqual(await guests.remember(g, 'Buyer@Example.com', 'ja'), {ok: true});
  const started = await wiring.service.start(g, 'month', 'pro-live-v1', CONSENT, {email: 'Buyer@Example.com', language: 'ja'});
  assert.equal(started.form.fields.em, 'Buyer@Example.com', 'the card form is prefilled with the address');
  await cardPay(started.form, 'month');
  // The guest's contract is PRO in the ledger, but only under the guest id: no member sees it.
  assert.equal((await store.entitlement(g, clock.at)).plan, 'pro');
  assert.equal((await store.entitlement(member, clock.at)).plan, 'free');
  // The member signup mail is never sent to a guest (no Clerk account); the guest mail is sent exactly once.
  const signup = []; await signupMailWorker({pool: {query}, provider: {from: 'a@b.cd', send: async () => { signup.push(1); return randomUUID(); }}, getUser: async () => { throw Error('no'); }, origin: 'https://techphase.app', enabled: true})();
  assert.equal(signup.length, 0);
  await mails(); await mails();
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'Buyer@Example.com'); assert.equal(sent[0].tag, 'techphase_pro_guest');
  assert.equal(sent[0].mail.subject, 'Tech Phase PROのお申し込みありがとうございます');
  assert.match(sent[0].mail.text, /プラン：Tech Phase PRO 月額\n金額：2,980円 税込\nお支払い：カード\n決済日：/);
  const token = linkOf(sent[0].mail);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.guest_buyers WHERE claim_hash IS NOT NULL`)).rows[0].n, 1);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.guest_buyers WHERE claim_hash LIKE $1`, [`%${token}%`])).rows[0].n, 0, 'the link itself is never stored');
  // The claim page reads the link (no account needed).
  assert.deepEqual(await guests.preview(token), {state: 'ready', email: 'Buyer@Example.com', language: 'ja'});
  assert.deepEqual(await guests.preview('x'.repeat(43)), {state: 'invalid'});
  // Claiming needs a signed-in account; then PRO moves to it.
  await assert.rejects(guests.claim(token, g), /AUTH_REQUIRED/);
  assert.equal(await guests.claim(token, member, clock.at), 'claimed');
  assert.equal((await store.entitlement(member, clock.at)).plan, 'pro');
  assert.equal((await store.entitlement(g, clock.at)).plan, 'free');
  assert.equal(await guests.claim(token, member, clock.at), 'already-claimed', 'idempotent for the same account');
  await assert.rejects(guests.claim(token, 'user_Someone2', clock.at), /INVALID_CLAIM_LINK/, 'single use: another account is refused');
  assert.deepEqual(await guests.preview(token), {state: 'claimed'});
  const row = (await query(`SELECT email,claimed_by_hash FROM ${S}.guest_buyers WHERE guest_id=$1`, [g])).rows[0];
  assert.equal(row.email, null, 'the address is removed once claimed'); assert.equal(row.claimed_by_hash, createHash('sha256').update(member).digest('hex'));
  // The same browser token cannot buy again (the web side gives a new one).
  await assert.rejects(guests.remember(g, 'buyer@example.com'), /GUEST_CLAIMED/);
  // ROBOT PAYMENT's automatic charge a month later keeps billing and extends the claimed account.
  const before = Date.parse((await store.entitlement(member, clock.at)).proExpiresAt);
  clock.at += 30 * 86400000;
  const sub = (await query(`SELECT rp_acid,rp_code FROM ${S}.subscriptions WHERE user_id=$1`, [member])).rows[0];
  assert.equal(await wiring.kickback('auto', kick({gid: '9999001', rst: '1', cod: started.form.fields.cod, acid: sub.rp_acid, ec: ''})), 'processed');
  assert.ok(Date.parse((await store.entitlement(member, clock.at)).proExpiresAt) > before);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.guest_mails`)).rows[0].n, 1, 'renewals never queue another mail');
});

test('guest bank transfer yearly: 受付 then 入金 queue the mail with bank wording; claim before 入金 is refused (CLAIM_NOT_PAID), buyer sheet shows ゲスト', async t => {
  const {pool, wiring, guests, sent, mails, linkOf, query, store} = await ledger(t);
  const g = guestId('browser-bank');
  await guests.remember(g, 'bank.buyer@example.jp');
  const order = await wiring.bank.create(g, 'pro-live-v1', CONSENT);
  assert.equal(order.state, 'created');
  await wiring.kickback('payment', accepted(order.form.fields.cod, '7701', order.form.fields.exp));
  // Waiting for money: in the buyer sheet as ゲスト with the address, 入金待ち, アカウント未連携.
  let list = await proBuyerList(pool);
  let row = list.rows.find(r => r.orderId === order.orderId);
  assert.equal(row.memberId, null); assert.equal(row.email, 'bank.buyer@example.jp'); assert.match(row.status, /^入金待ち（期限 .+）・アカウント未連携$/);
  await mails(); assert.equal(sent.length, 0, 'no mail before the money');
  // A re-send before payment sends nothing (nothing to claim yet).
  assert.deepEqual(await guests.resend('bank.buyer@example.jp'), {ok: true, queued: 0});
  await wiring.kickback('payment', deposit(order.form.fields.cod, '7701', order.form.fields.exp));
  await mails();
  assert.equal(sent.length, 1);
  assert.match(sent[0].mail.text, /お振り込みを確認しました。/); assert.match(sent[0].mail.text, /お支払い：銀行振込\n入金確認日：.+\n自動更新：なし/);
  list = await proBuyerList(pool);
  row = list.rows.find(r => r.orderId === order.orderId);
  assert.equal(row.memberId, null); assert.equal(row.email, 'bank.buyer@example.jp'); assert.equal(row.status, '有効（自動更新なし）・アカウント未連携');
  // Claim: the bank order and its subscription move to the account; the buyer sheet then reads it as the member's.
  assert.equal(await guests.claim(linkOf(sent[0].mail), 'user_BankClaim'), 'claimed');
  assert.equal((await store.entitlement('user_BankClaim')).plan, 'pro');
  assert.equal((await query(`SELECT user_id FROM ${S}.bank_orders WHERE id=$1`, [order.orderId])).rows[0].user_id, 'user_BankClaim');
  row = (await proBuyerList(pool)).rows.find(r => r.orderId === order.orderId);
  assert.equal(row.memberId, 'user_BankClaim'); assert.equal(row.status, '有効（自動更新なし）');
  // Not paid yet: a claim is refused, the row stays.
  const g2 = guestId('browser-bank-2');
  await guests.remember(g2, 'second@example.jp');
  await wiring.bank.create(g2, 'pro-live-v1', CONSENT);
  await query(`UPDATE ${S}.guest_buyers SET claim_hash=$2,claim_expires_at=now()+interval '1 day' WHERE guest_id=$1`, [g2, createHash('sha256').update(`tech-phase-pro-claim-v1\n${'A'.repeat(43)}`).digest('hex')]);
  await assert.rejects(guests.claim('A'.repeat(43), 'user_Early'), /CLAIM_NOT_PAID/);
  assert.equal((await guests.preview('A'.repeat(43))).state, 'waiting');
});

test('claim rules: expired link, re-send (once per 10 minutes, same answer for unknown addresses), a new link replaces the old one, HQ test addresses get no mail', async t => {
  const {wiring, guests, cardPay, sent, mails, linkOf, query} = await ledger(t);
  const g = guestId('browser-resend');
  await guests.remember(g, 'resend@example.com', 'en');
  const s = await wiring.service.start(g, 'year', 'pro-live-v1', CONSENT, {email: 'resend@example.com', language: 'en'});
  await cardPay(s.form, 'year');
  await mails();
  assert.equal(sent[0].mail.subject, 'Thank you for joining Tech Phase PRO');
  assert.match(sent[0].mail.text, /\/research\/pro\/claim\?lang=en#/); assert.match(sent[0].mail.text, /Plan: Tech Phase PRO yearly/);
  const first = linkOf(sent[0].mail);
  // Expired: refused with its own code; the page offers a new link.
  assert.equal((await guests.preview(first, Date.now() + CLAIM_LIFETIME + 1000)).state, 'expired');
  await assert.rejects(guests.claim(first, 'user_Late', Date.now() + CLAIM_LIFETIME + 1000), /CLAIM_EXPIRED/);
  // Re-send: the address in any case; an unknown address gets the same answer and nothing is queued.
  assert.deepEqual(await guests.resend('nobody@example.com'), {ok: true, queued: 0});
  await assert.rejects(guests.resend('bad'), /INVALID_INPUT/);
  assert.equal((await guests.resend('RESEND@example.com', Date.now() + 11 * 60000)).queued, 1);
  assert.equal((await guests.resend('resend@example.com', Date.now() + 12 * 60000)).queued, 0, 'at most once every 10 minutes');
  await mails(() => Date.now() + 13 * 60000);
  assert.equal(sent.length, 2);
  const second = linkOf(sent[1].mail);
  assert.notEqual(second, first);
  assert.deepEqual(await guests.preview(first), {state: 'invalid'}, 'the new link replaces the old one');
  assert.equal(await guests.claim(second, 'user_Resent'), 'claimed');
  // HQ test address: closed unsent.
  assert.equal(HQ_TEST_ADDRESS.test('hq-member-3@techphase.app'), true);
  const h = guestId('browser-hq');
  await guests.remember(h, 'hq-member-3@techphase.app');
  const hs = await wiring.service.start(h, 'month', 'pro-live-v1', CONSENT, {email: 'hq-member-3@techphase.app'});
  await cardPay(hs.form, 'month');
  const report = await mails();
  assert.equal(report.closed, 1); assert.equal(sent.length, 2);
  assert.equal((await query(`SELECT state FROM ${S}.guest_mails WHERE guest_id=$1`, [h])).rows[0].state, 'closed');
});

test('claim into an account: its never-attached checkout is closed; a running paid contract on both sides is refused (ALREADY_SUBSCRIBED) and nothing moves', async t => {
  const {store, wiring, guests, cardPay, sent, mails, linkOf, query} = await ledger(t);
  // Account with an abandoned card form (never charged): the claim closes it and moves the guest contract in.
  const g = guestId('browser-a');
  await guests.remember(g, 'a@example.com');
  await cardPay((await wiring.service.start(g, 'month', 'pro-live-v1', CONSENT)).form, 'month');
  await wiring.service.start('user_HasForm', 'month', 'pro-live-v1', CONSENT);
  await mails();
  assert.equal(await guests.claim(linkOf(sent[0].mail), 'user_HasForm'), 'claimed');
  assert.equal((await store.entitlement('user_HasForm')).plan, 'pro');
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.subscriptions WHERE user_id='user_HasForm' AND state NOT IN ('cancelled','expired')`)).rows[0].n, 1);
  // Account already paying monthly by card: refused, the guest keeps its purchase (claimable later, after the owner sorts it out).
  const h = guestId('browser-b');
  await guests.remember(h, 'b@example.com');
  await cardPay((await wiring.service.start(h, 'month', 'pro-live-v1', CONSENT)).form, 'month');
  await cardPay((await wiring.service.start('user_Paying', 'month', 'pro-live-v1', CONSENT)).form, 'month');
  await mails();
  await assert.rejects(guests.claim(linkOf(sent[1].mail), 'user_Paying'), /ALREADY_SUBSCRIBED/);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.subscriptions WHERE user_id=$1`, [h])).rows[0].n, 1, 'nothing moved');
  assert.deepEqual((await guests.preview(linkOf(sent[1].mail))).state, 'ready');
});

test('PayPal guest: the checkout row is held under the guest id; signed PayPal notifications for it are reconciled (allowedUser), then claim moves it', async t => {
  const {store, guests} = await ledger(t);
  const g = guestId('browser-paypal');
  await guests.remember(g, 'pp@example.com');
  const row = await store.reserve(g, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(row.user_id, g);
  await store.attach(g, row.id, 'I-GUESTPAYPAL01');
  const reconciled = [];
  const webhook = webhookService({store, paypal: {verify: async () => true}, reconciliation: {reconcile: async (u, id) => { reconciled.push([u, id]); return {status: 'verified'}; }},
    allowedUser: id => liveMember(id) || liveGuest(id)});
  assert.deepEqual(await webhook(new Headers(), {id: 'WH-1', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED', resource: {id: 'I-GUESTPAYPAL01'}}), {status: 'verified'});
  assert.deepEqual(reconciled, [[g, row.id]]);
});

test('HTTP (billing service): guests only after the flag and the address; never account/entitlement/cancel; claim needs a member; open reads need nothing', async t => {
  const {store, wiring, guests} = await ledger(t);
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app', TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'true', ...BANK};
  const g = guestId('browser-http');
  let who = g;
  const services = async () => ({card: wiring, guests, store, checkout: {releaseLapsed: async () => false}});
  const handler = (e = env) => liveHandler({env: e, identity: async () => who, services});
  const post = (action, body, e) => handler(e)(new Request(`https://techphase.app/live/${action}`, {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: JSON.stringify(body)}), action);
  const card = {period: 'month', acceptedTerms: 'pro-live-v1', consentAt: CONSENT, language: 'ja'};
  assert.deepEqual(await (await post('card-create', card)).json(), {error: 'guest-email-required'});
  assert.equal((await post('guest-email', {email: 'nope'})).status, 400);
  assert.equal((await post('guest-email', {email: 'http@example.com', language: 'ja'})).status, 200);
  const created = await (await post('card-create', card)).json();
  assert.equal(created.form.fields.em, 'http@example.com');
  for (const action of ['account', 'entitlement', 'deletion-check']) assert.equal((await handler()(new Request(`https://techphase.app/live/${action}`), action)).status, 401, action);
  assert.equal((await post('cancel', {id: created.id})).status, 401);
  assert.equal((await post('guest-claim', {token: 'A'.repeat(43)})).status, 401, 'a guest cannot claim');
  // Flag off: a guest is signed out for everything (members unchanged).
  const off = {...env, TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'false'};
  assert.equal((await post('card-create', card, off)).status, 401);
  assert.equal((await post('guest-email', {email: 'http@example.com'}, off)).status, 401);
  // The claim page's reads need no identity and keep working with the flag off (a paid guest is never stranded).
  who = null;
  assert.deepEqual(await (await post('guest-claim-preview', {token: 'B'.repeat(43)}, off)).json(), {state: 'invalid'});
  assert.deepEqual(await (await post('guest-resend', {email: 'http@example.com'}, off)).json(), {ok: true});
  who = 'user_Member9';
  assert.deepEqual(await (await post('guest-claim', {token: 'B'.repeat(43)})).json(), {error: 'invalid-claim-link'});
  // Members: the guest step is not theirs.
  assert.equal((await post('guest-email', {email: 'm@example.com'})).status, 401);
  assert.deepEqual([...GUEST_ACTIONS].sort(), ['bank-create', 'bank-order', 'bank-pending', 'card-create', 'card-status', 'create', 'guest-email', 'paypal-client', 'reconcile', 'status']);
  assert.deepEqual([...OPEN_ACTIONS], ['guest-claim-preview', 'guest-resend']);
});

test('web gateway: a guest id passes only for guest actions with the flag on; open actions send no identity; the site never reads a guest as a member', async () => {
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app', TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SERVICE_URL: 'https://billing-live.up.railway.app', TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN: 'a'.repeat(43)};
  const seen = [];
  const fetcher = async (url, init) => { seen.push({url, user: init.headers.get('x-tech-phase-user')}); return Response.json({ok: true}); };
  const g = guestId('gw');
  const call = (action, identity, e = env, method = 'POST') => liveGateway({env: e, identity: async () => identity, fetcher})(new Request(`https://techphase.app/api/research/billing/live/${action}`,
    method === 'POST' ? {method, headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: '{}'} : {method}), action);
  assert.equal((await call('guest-email', g)).status, 200); assert.equal(seen.at(-1).user, g);
  assert.equal((await call('entitlement', g, env, 'GET')).status, 401);
  assert.equal((await call('account', g, env, 'GET')).status, 401);
  assert.equal((await call('guest-email', g, {...env, TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'false'})).status, 401);
  assert.equal((await call('guest-claim-preview', null)).status, 200); assert.equal(seen.at(-1).user, null);
  assert.equal((await call('guest-claim', g)).status, 401);
  assert.equal((await call('guest-claim', 'user_Abc')).status, 200); assert.equal(seen.at(-1).user, 'user_Abc');
  // The site's membership check refuses a guest id outright (PRO is never unlocked for a guest browser).
  await assert.rejects(liveMembership(env, g, fetcher), /BILLING_ENTITLEMENT_UNAVAILABLE/);
});

test('abuse windows: guests are counted per guest and all together; e-mail rules', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  await db.exec(read('../db/tech-phase/007_billing_security.sql'));
  const abuse = billingAbuse({query: (...a) => db.query(...a)});
  for (let i = 0; i < 5; i++) await abuse.attempt(guestId('same'));
  await assert.rejects(abuse.attempt(guestId('same')), /RATE_LIMITED/);
  for (let i = 0; i < 55; i++) await abuse.attempt(guestId(`g${i}`));
  await assert.rejects(abuse.attempt(guestId('one-more')), /RATE_LIMITED/, 'all guests together: 60 per ten minutes');
  await abuse.attempt('user_Member1');
  await assert.rejects(abuse.attempt('guest_xyz'), /INVALID_IDENTITY/);
  assert.equal(typeof GUEST_POOL, 'string');
  assert.equal(guestEmail(' a.b@example.co.jp '), 'a.b@example.co.jp');
  for (const bad of ['a@b', 'a b@example.com', '<a@example.com>', 'a@example.c', '', null]) assert.equal(guestEmail(bad), null, String(bad));
  assert.throws(() => guestMail({language: 'ja', currency: 'JPY', minor: 2980, paid_at: new Date().toISOString()}, 'short', 'https://techphase.app'), /Invalid link/);
});

// ---- RESOLUTE bank transfer without an account (owner order Dec 12): the sheet's e-mail step sends the address with the order.
import {readFile} from 'node:fs/promises';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {receiptWorker} from '../services/resolute-api/payments/receipt-mail.mjs';
import {recoveryTokens} from '../services/resolute-api/payments/recovery.mjs';
import {guestBankCheckoutAllowed} from '../lib/membership/card-payment.ts';
import {resoluteSheetRows, GUEST_BANK_TRANSFER} from '../app/resolute/pay-rows.ts';

async function resoluteLedger(t) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql',
    '025_auto_renewal.sql', '034_member_receipt_queue.sql', '036_bank_orders.sql', '037_guest_card_buyers.sql']) await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})};
  return {query, pool, store: paymentStore(pool, {environment: 'live'})};
}
const rAccount = id => ({id, primaryEmailAddressId: 'email_1', emailAddresses: [{id: 'email_1', emailAddress: `${id}@example.test`, verification: {status: 'verified'}}], privateMetadata: {}});
const rGuest = () => 'guest_' + createHash('sha256').update(randomUUID()).digest('hex');
const rBody = (extra = {}) => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, ...extra});
const rAccepted = (cod, gid) => ({gid, rst: '1', ap: 'BANK', ec: '', god: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980', bank: ACCOUNT, exp: '20261227'});
const rDeposit = (cod, gid) => ({...rAccepted(cod, gid), ap: 'BAN_SAL', mf: '1', nk: '7980', nkd: '20261221'});

test('RESOLUTE guest bank: address with the order → 受付 → 入金 → the guest receipt (入金 + 受け取り link) goes to that address; HQ test address closed', async t => {
  const {query, pool, store} = await resoluteLedger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const tokens = recoveryTokens('e'.repeat(64), () => clock);
  const engine = paymentEngine({store, paypal: {get: async () => assert.fail('never PayPal')}, environment: 'live', merchantId: 'M', getUser: async id => rAccount(id), now: () => clock,
    allowGuest: () => true, recovery: tokens, card: rp.robotPaymentConfig(BANK)});
  const g = rGuest();
  await assert.rejects(engine.bankCreate(g, rBody()), /INVALID_PAYMENT_INPUT/, 'the address is required');
  await assert.rejects(engine.bankCreate(g, rBody({email: 'not an address'})), /INVALID_PAYMENT_INPUT/);
  const first = rBody({email: 'Bank.Guest@example.jp'}), order = await engine.bankCreate(g, first);
  assert.equal(order.state, 'created'); assert.equal(order.quote.provider, 'robotpayment-bank'); assert.equal(order.form.fields.am, '7980');
  assert.equal((await engine.bankCreate(g, {...first, email: 'other@example.jp'})).orderId, order.orderId, 'a lost answer returns the same order');
  assert.deepEqual((await query('SELECT email FROM resolute_payments_live.guest_card_buyers WHERE order_id=$1', [order.orderId])).rows, [{email: 'Bank.Guest@example.jp'}], 'the first address is kept');
  // The guest reads its own 案内; nobody else.
  assert.equal((await engine.bankOrder(g, order.orderId)).bank.status, 'preparing');
  await assert.rejects(engine.bankOrder(rGuest(), order.orderId), /ORDER_NOT_FOUND/);
  const cod = order.form.fields.cod;
  assert.deepEqual(await engine.cardKickback('payment', kick(rAccepted(cod, '9301'))), {result: 'processed'});
  assert.equal((await engine.bankOrder(g, order.orderId)).bank.status, 'waiting');
  clock = Date.parse('2026-12-21T03:00:00Z');
  assert.deepEqual(await engine.cardKickback('payment', kick(rDeposit(cod, '9301'))), {result: 'processed'});
  assert.equal((await store.get(order.orderId)).state, 'paid');
  const sent = [], provider = {from: 'receipts@example.test', send: async (id, to, mail) => { sent.push({id, to, mail}); return randomUUID(); }, inspect: async () => 'delivered'};
  const run = receiptWorker({pool, paypal: {get: async () => assert.fail('no PayPal for a bank order')}, provider, tokens, origin: 'https://techphase.app', merchantId: 'M', enabled: true, now: () => clock});
  assert.equal((await run()).accepted, 1);
  assert.equal(sent[0].to, 'Bank.Guest@example.jp');
  assert.match(sent[0].mail.text, /RESOLUTEをご購入いただき、ありがとうございます。お振り込みを確認しました。/);
  const link = sent[0].mail.text.match(/https:\/\/techphase\.app\/resolute\/receive\?lang=ja#(\S+)/);
  assert.equal(tokens.read(link[1]).id, order.orderId);
  // The link attaches it to an account (the existing claim).
  assert.equal((await engine.claimRecovery('user_BankGuestClaims', link[1], {orderId: order.orderId})).state, 'claimed');
  // HQ test address: the receipt is closed unsent.
  const h = rGuest(), hq = await engine.bankCreate(h, rBody({email: 'hq-member-2@techphase.app'}));
  await engine.cardKickback('payment', kick(rAccepted(hq.form.fields.cod, '9302')));
  await engine.cardKickback('payment', kick(rDeposit(hq.form.fields.cod, '9302')));
  await run();
  assert.equal(sent.length, 1);
  assert.equal((await query('SELECT state FROM resolute_payments_live.guest_receipts WHERE order_id=$1', [hq.orderId])).rows[0].state, 'closed');
  // HTTP: the guest routes for bank orders and their 案内.
  const http = paymentHttp({engine, store, environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => null, guestEnabled: () => true, authenticateGuest: async () => g});
  const call = (path, method = 'GET', payload) => http(new Request('https://api.test/internal/v1/live-payments/' + path, {method, ...(payload ? {headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)} : {})}));
  assert.equal((await call('guest/bank-orders/' + order.orderId)).status, 200);
  assert.equal((await call('guest/bank-pending')).status, 404, 'no waiting-order lookup for a guest');
});

test('RESOLUTE guest bank gate and rows: its own switch, card open to everyone, bank flag; Japanese only', () => {
  const everyone = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_AUDIENCE: 'everyone', ROBOT_PAYMENT_BANK_ENABLED: 'true',
    RESOLUTE_PAYPAL_LIVE_ENABLED: 'true', RESOLUTE_GUEST_CHECKOUT_ENABLED: 'true'};
  assert.equal(guestBankCheckoutAllowed(everyone), false, 'off until RESOLUTE_GUEST_BANK_ENABLED');
  assert.equal(guestBankCheckoutAllowed({...everyone, RESOLUTE_GUEST_BANK_ENABLED: 'true'}), true);
  assert.equal(guestBankCheckoutAllowed({...everyone, RESOLUTE_GUEST_BANK_ENABLED: 'true', ROBOT_PAYMENT_AUDIENCE: undefined}), false);
  assert.equal(guestBankCheckoutAllowed({...everyone, RESOLUTE_GUEST_BANK_ENABLED: 'true', ROBOT_PAYMENT_BANK_ENABLED: 'false'}), false);
  assert.equal(GUEST_BANK_TRANSFER, true);
  assert.deepEqual(resoluteSheetRows({en: false, member: false, memberCard: false, guestCard: true, bank: false, guestBank: true}), {card: true, bank: true});
  assert.deepEqual(resoluteSheetRows({en: false, member: false, memberCard: false, guestCard: true, bank: true}), {card: true, bank: false});
  assert.deepEqual(resoluteSheetRows({en: false, member: true, memberCard: true, guestCard: false, bank: true, guestBank: false}), {card: true, bank: true}, 'members unchanged');
});

// ---- Web side: switches, the browser token, and the owner accounts (AGENTS.md operator access).
import {proGuestRows, guestIdOf, newGuestToken, claimToken, PRO_GUEST_ACTIONS} from '../lib/membership/pro-guest.ts';
import {cardCheckoutAllowed, proBankCheckoutAllowed} from '../lib/membership/card-payment.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount} from '../lib/membership/entitlements.ts';
import {proPageAllowed} from '../lib/membership/pro-access.ts';

test('web: PRO without logging in is off unless its switch and live sales are on; card / bank rows only while card is open to everyone', () => {
  const live = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true'};
  assert.deepEqual(proGuestRows(live), {enabled: false, card: false, bank: false});
  const on = {...live, TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'true'};
  assert.deepEqual(proGuestRows(on), {enabled: true, card: false, bank: false}, 'PayPal only while card is testers-only');
  assert.deepEqual(proGuestRows({...on, ...BANK, ROBOT_PAYMENT_AUDIENCE: 'everyone'}), {enabled: true, card: true, bank: true});
  assert.deepEqual(proGuestRows({...on, ...BANK, ROBOT_PAYMENT_AUDIENCE: 'everyone', ROBOT_PAYMENT_PRO_BANK_ENABLED: 'false'}), {enabled: true, card: true, bank: false});
  assert.deepEqual(proGuestRows({...on, TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'false'}).enabled, false);
  assert.deepEqual(proGuestRows({...on, VERCEL_ENV: 'preview'}).enabled, false, 'never on a preview deployment');
  const token = newGuestToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(isProGuest(guestIdOf(token)), true); assert.notEqual(guestIdOf(token).slice(6), token, 'the service never sees the token');
  assert.equal(claimToken('A'.repeat(43)), 'A'.repeat(43)); assert.equal(claimToken('A'.repeat(42)), null);
  assert.deepEqual([...PRO_GUEST_ACTIONS].sort(), [...GUEST_ACTIONS].sort(), 'the web and the billing service allow the same guest actions');
});

test('owner accounts: full access whatever the guest switches say; a guest id is never an owner or a PRO page reader', () => {
  const env = {...BANK, ROBOT_PAYMENT_AUDIENCE: undefined, TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'true'};
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(cardCheckoutAllowed(env, owner), true);
    assert.equal(proBankCheckoutAllowed(env, owner), true);
    assert.equal(proPageAllowed({status: 'signed-in', plan: 'free', userId: owner}), true);
  }
  const g = guestId('owner-check');
  assert.equal(isOwnerAccount(g), false);
  assert.equal(proPageAllowed({status: 'signed-out', plan: 'pro', userId: g, accessExpiresAt: Date.now() + 1e9}), false);
  assert.equal(cardCheckoutAllowed(env, g), false, 'a guest id is never a tester or member');
});

test('owner packs Dec 12: e-mail step wording, the claim page in black and gold, link previews on /research, /start and the RESOLUTE LP', async () => {
  // Dec 13 (owner pack fix-1213 §7): the note is now the shared one-liner 「お申し込みの確認と、ご案内をメールでお送りします。」.
  assert.match(read('../app/research/pro-offer-card.tsx'), /note: EMAIL_STEP_NOTE\[ja \? "ja" : "en"\]/);
  const {PRO_CLAIM} = await import('../app/research/pro/claim/copy.ts');
  assert.equal(PRO_CLAIM.ja.title, 'Tech Phase PROを受け取る');
  assert.equal(PRO_CLAIM.ja.intro, 'ログインすると、ご利用が始まります');
  assert.equal(PRO_CLAIM.ja.signUp, 'アカウントを作る');
  assert.equal(PRO_CLAIM.ja.noAccount, 'アカウントをお持ちでない方');
  const screen = read('../app/research/pro/claim/screen.tsx');
  assert.doesNotMatch(screen, /c\.address/, 'the purchase address is not shown as its own box');
  assert.match(screen, /<SignIn routing="hash" appearance=\{claimAppearance\}[^>]*initialValues=\{email \? \{ emailAddress: email \} : undefined\}/);
  assert.match(screen, /<SignUp routing="hash" appearance=\{claimAppearance\}[^>]*initialValues=\{email \? \{ emailAddress: email \} : undefined\}/);
  const {claimAppearance: a} = await import('../app/research/pro/claim/appearance.ts');
  assert.deepEqual([a.elements.header.display, a.elements.footer.display], ['none', 'none']);
  assert.equal(a.elements.cardBox.background, '#0c0a07'); assert.equal(a.elements.cardBox.border, '1px solid #6e5a2e'); assert.equal(a.elements.cardBox.borderRadius, '16px');
  assert.deepEqual([a.variables.colorForeground, a.variables.colorMutedForeground], ['#f3e2b8', '#c8b68c']);
  assert.deepEqual([a.elements.formFieldInput.background, a.elements.formFieldInput.borderColor, a.elements.formFieldInput.borderRadius, a.elements.formFieldInput.color], ['#0c0a07', '#e6c47a', '10px', '#f3e2b8']);
  assert.deepEqual([a.elements.formButtonPrimary.background, a.elements.formButtonPrimary.color, a.elements.formButtonPrimary.borderRadius], ['linear-gradient(90deg,#f1e1a8,#d9b665)', '#1a1409', '999px']);
  assert.match(read('../app/research/pro/claim/styles.module.css'), /\.card\{[^}]*radial-gradient\([^)]*#e6c47a33/);
  // Link previews: the finished images, absolute addresses, the pages' own title and description.
  for (const f of ['og-tech-phase.png', 'og-resolute.png']) {
    const png = readFileSync(new URL(`../public/og/${f}`, import.meta.url));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], f);
  }
  for (const [file, image, site, locale] of [['../app/research/page.tsx', 'og-tech-phase', 'Tech Phase', 'ja_JP'], ['../app/resolute/lp/page.tsx', 'og-resolute', 'RESOLUTE', 'ja_JP'], ['../app/resolute/lp/en/page.tsx', 'og-resolute', 'RESOLUTE', 'en_US']]) {
    const src = read(file), title = src.match(/\btitle: ("[^"]+")/)[1], description = src.match(/\bdescription: ("[^"]+")/)[1];
    assert.ok(src.includes(`openGraph: { title: ${title}, description: ${description}, type: "website", siteName: "${site}", locale: "${locale}", url: "https://techphase.app/`), file);
    assert.ok(src.includes(`images: [{ url: "https://techphase.app/og/${image}.png", width: 1200, height: 630,`), file);
    assert.ok(src.includes(`twitter: { card: "summary_large_image", title: ${title}, description: ${description}, images: ["https://techphase.app/og/${image}.png"] }`), file);
    assert.match(src, /robots: publicPageRobots\(\)/, 'robots untouched');
  }
  const start = read('../public/start/index.html');
  assert.match(start, /<meta property="og:image" content="https:\/\/techphase\.app\/og\/og-tech-phase\.png">/);
  assert.match(start, /<meta name="twitter:card" content="summary_large_image">/);
});
