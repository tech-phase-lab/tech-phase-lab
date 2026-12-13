// RESOLUTE: 「購入する」 → PRO's お支払い方法 sheet, and card purchase without an account (owner pack resolute-paysheet-1209).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import ts from 'typescript';
import {createRequire} from 'node:module';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import * as rpResolute from '../services/resolute-api/payments/robot-payment.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {guestIdentity} from '../services/resolute-api/payments/guest.mjs';
import {recoveryTokens} from '../services/resolute-api/payments/recovery.mjs';
import {receiptWorker} from '../services/resolute-api/payments/receipt-mail.mjs';
import {bankCheckoutAllowed, cardCheckoutAllowed, guestCardCheckoutAllowed, handleCardKickback} from '../lib/membership/card-payment.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {pendingCardCheckout, resoluteCardReturnUrl} from '../lib/membership/billing-client.ts';
import * as apply from '../scripts/resolute/apply-guest-card-buyers.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const q = fields => new URLSearchParams(fields);
const kick = fields => new URLSearchParams(fields).toString();
const sha = s => createHash('sha256').update(s).digest('hex');
const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const RESOLUTE = {RESOLUTE_PAYPAL_LIVE_ENABLED: 'true', RESOLUTE_GUEST_CHECKOUT_ENABLED: 'true'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const COD = 'R12345678123442348234123456789abc';
const account = (id, email = `${id.toLowerCase()}@example.test`) => ({id, primaryEmailAddressId: 'email_1', emailAddresses: [{id: 'email_1', emailAddress: email, verification: {status: 'verified'}}], privateMetadata: {}});
const body = (extra = {}) => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, ...extra});
const paidCard = (cod, extra = {}) => ({gid: '8001', rst: '1', ap: 'TestMod', ec: '', god: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980', ...extra});
const guest = () => guestIdentity(sha(randomUUID()));

test('kickback e-mail (em): kept only for a paid RESOLUTE card payment, strictly checked; PRO, declines, auto and bank drop it', () => {
  assert.equal(read('../services/resolute-api/payments/robot-payment.mjs'), read('../services/tech-phase-billing/robot-payment.mjs'), 'the two copies stay byte-identical');
  assert.equal(rp.parseKickback('payment', q(paidCard(COD, {em: 'Buyer.Name+r@example.co.jp'}))).email, 'Buyer.Name+r@example.co.jp');
  assert.equal(rpResolute.parseKickback('payment', q(paidCard(COD, {em: 'a@example.com'}))).email, 'a@example.com');
  // Not kept: PRO, a refused card, automatic billing fields, notices for automatic billing, and bank notices.
  assert.equal('email' in rp.parseKickback('payment', q(paidCard('P' + COD.slice(1), {em: 'a@example.com'}))), false);
  assert.equal('email' in rp.parseKickback('payment', q({gid: '1', rst: '2', cod: COD, em: 'a@example.com'})), false);
  // Dec 13: a RESOLUTE card first purchase registers the yearly automatic billing; its paid notice keeps the address too (a guest's only one).
  assert.equal(rp.parseKickback('payment', q(paidCard(COD, {em: 'a@example.com', acid: '5', actp: '8', acam: '5980'}))).email, 'a@example.com');
  assert.equal('email' in rp.parseKickback('auto', q({gid: '1', rst: '1', cod: COD, acid: '5', em: 'a@example.com'})), false);
  assert.equal('email' in rp.parseKickback('payment', q({gid: '1', rst: '1', ap: 'BANK', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980', exp: '20261227',
    bank: '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment', em: 'a@example.com'})), false);
  // A bad address never fails the payment; it is simply not kept.
  for (const bad of ['x@y', 'a b@example.com', 'a@b.c', '<a@example.com>', 'a@example.com\n', 'a@@example.com', '"a"@example.com', 'a@example..com', 'a@-example.com',
    `${'a'.repeat(65)}@example.com`, `a@${'b'.repeat(250)}.com`, 'a@example.com,b@example.com', 'a@example.com;', 'あ@example.com']) {
    const k = rp.parseKickback('payment', q(paidCard(COD, {em: bad})));
    assert.equal(k.email, undefined, JSON.stringify(bad)); assert.equal(rp.kickbackOutcome(k), 'paid');
  }
  const twice = new URLSearchParams(kick(paidCard(COD, {em: 'a@example.com'})) + '&em=b@example.com');
  assert.equal(rp.parseKickback('payment', twice).email, undefined, 'two addresses: none kept');
  // The web gateway's log lines never carry it.
  const logs = [];
  return handleCardKickback(new Request(`https://techphase.app/api/billing/robot-payment/kickback/payment?${kick(paidCard(COD, {em: 'secret.buyer@example.com'}))}`,
    {headers: {'x-vercel-forwarded-for': '54.95.223.30'}}), 'payment', null, ON, {pro: async () => assert.fail(), resolute: async () => ({status: 200, result: {result: 'processed'}})}, l => logs.push(l))
    .then(response => { assert.equal(response.status, 200); assert.equal(JSON.stringify(logs).includes('secret.buyer'), false); });
});

test('who sees card without an account: only while card is open to everyone (a guest has no user id); members and owner accounts as before', () => {
  assert.equal(guestCardCheckoutAllowed({...ON, ...RESOLUTE}), false, 'testers-only mode (the default): hidden from guests');
  assert.equal(guestCardCheckoutAllowed({...ON, ...RESOLUTE, ROBOT_PAYMENT_AUDIENCE: 'everyone'}), true);
  assert.equal(guestCardCheckoutAllowed({...ON, ROBOT_PAYMENT_AUDIENCE: 'everyone', RESOLUTE_PAYPAL_LIVE_ENABLED: 'true'}), false, 'guest checkout off');
  assert.equal(guestCardCheckoutAllowed({...ON, ROBOT_PAYMENT_AUDIENCE: 'everyone', RESOLUTE_GUEST_CHECKOUT_ENABLED: 'true'}), false, 'live ledger off');
  assert.equal(guestCardCheckoutAllowed({...RESOLUTE, ROBOT_PAYMENT_AUDIENCE: 'everyone'}), false, 'card off');
  // AGENTS.md: the owner accounts can always use every feature, in every environment.
  const env = {...ON, ROBOT_PAYMENT_BANK_ENABLED: 'true', ROBOT_PAYMENT_TESTER_IDS: 'user_Tester1'};
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(cardCheckoutAllowed(env, owner), true); assert.equal(bankCheckoutAllowed(env, owner), true);
  }
  assert.equal(cardCheckoutAllowed(env, 'user_Someone'), false);
  // card-available answers guestCard only for a signed-out visitor; PRO reads `card` and (yearly) `proBank`.
  const live = read('../lib/membership/billing-live.ts');
  assert.match(live, /reply\(\{card:Boolean\(userId\)&&allowed,bank:Boolean\(userId\)&&allowed&&bankCheckoutAllowed\(process\.env,userId\),proBank:Boolean\(userId\)&&allowed&&proBankCheckoutAllowed\(process\.env,userId\),guestCard:!userId&&guestCardCheckoutAllowed\(process\.env\),\n\s+\.\.\.\(!userId\?\{guestBank:guestBankCheckoutAllowed\(process\.env\),proGuest:guest\}:\{\}\)\}\)/);
});

test('web proxy: guests may create card orders (bank since Dec 12, behind its own gate); the audience gate and the owner/HQ refusal cover the guest path too', () => {
  const route = read('../app/api/resolute/live-payments/[...action]/route.ts');
  assert.match(route, /if \(guest && route === "card-orders" && !guestCardCheckoutAllowed\(process\.env\)\)\n\s+return Response\.json\(\{ error: "PAYMENT_DISABLED" \}, \{ status: 503, headers \}\);/);
  assert.match(route, /\(guest \? \["session", "orders", "card-orders", "bank-orders", "capture"\] :/);
  // Dec 12: guest bank orders, behind their own gate (guestBankCheckoutAllowed: guest card's gate, the bank flag, RESOLUTE_GUEST_BANK_ENABLED).
  assert.match(route, /if \(guest && route === "bank-orders" && !guestBankCheckoutAllowed\(process\.env\)\)/);
  assert.match(route, /\(route === "orders" \|\| route === "card-orders" \|\| route === "bank-orders"\) && userId\) \{/);
  assert.match(route.match(/guest \? \[[^\]]+\]/)[0], /bank-orders/, 'Dec 12: guest bank orders (the sheet sends the address with them)');
});

async function ledger(t, files = ['036_bank_orders.sql', '037_guest_card_buyers.sql']) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql',
    '025_auto_renewal.sql', '034_member_receipt_queue.sql', ...files]) await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})};
  return {db, query, pool, store: paymentStore(pool, {environment: 'live'})};
}
const audits = async (query, id) => (await query(`SELECT code FROM resolute_payments_live.audit WHERE order_id=$1 ORDER BY id`, [id])).rows.map(r => r.code);

test('fail safe: without migration 037 (or guest checkout off) a guest card order is refused and nothing is created', async t => {
  const {query, store} = await ledger(t, []);
  const make = allowGuest => paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => Date.parse('2026-12-20T03:00:00Z'),
    allowGuest: () => allowGuest, card: rp.robotPaymentConfig(ON)});
  await assert.rejects(make(true).cardCreate(guest(), body()), /PAYMENT_DISABLED/);
  assert.equal(await store.guestCardReady(), false);
  const ready = await ledger(t);
  await assert.rejects(paymentEngine({store: ready.store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => Date.now(),
    allowGuest: () => false, card: rp.robotPaymentConfig(ON)}).cardCreate(guest(), body()), /PAYMENT_DISABLED/);
  assert.equal((await query('SELECT count(*)::int AS n FROM resolute_payments_live.orders')).rows[0].n, 0);
});

test('guest card end to end: order (no address on the form) → notice with em → paid, address kept, guest receipt queued, claim to an account', async t => {
  const {query, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {get: async () => assert.fail('a card order never calls PayPal')}, environment: 'live', merchantId: 'M',
    getUser: async id => account(id), now: () => clock, allowGuest: () => true, recovery: recoveryTokens('c'.repeat(64), () => clock), card: rp.robotPaymentConfig(ON)});
  const g = guest();
  await assert.rejects(engine.cardCreate(g, body({kind: 'renewal'})), /AUTH_REQUIRED/);
  const first = body({language: 'en'}), order = await engine.cardCreate(g, first);
  assert.equal(order.state, 'created'); assert.equal(order.quote.currency, 'JPY'); assert.equal(order.quote.minor, 7980);
  assert.equal(order.form.fields.em, undefined, 'the guest types the address on ROBOT PAYMENT\'s form');
  assert.equal(order.form.fields.lang, 'en');
  assert.equal((await engine.cardCreate(g, first)).orderId, order.orderId, 'a lost answer returns the same order');
  const row = await store.get(order.orderId);
  assert.equal(row.guest_id, g); assert.equal(row.user_id, g);
  // Status for the guest: waiting, a card order, to be claimed later. Nobody else can read it.
  assert.deepEqual((({state, provider, claimRequired}) => ({state, provider, claimRequired}))(await engine.status(g, order.orderId)), {state: 'created', provider: 'card', claimRequired: true});
  await assert.rejects(engine.status(guest(), order.orderId), /ORDER_NOT_FOUND/);
  // ROBOT PAYMENT's notice: paid, with the address typed on its form.
  const cod = order.form.fields.cod;
  assert.deepEqual(await engine.cardKickback('payment', kick(paidCard(cod, {em: 'Guest.Buyer@example.com'}))), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('payment', kick(paidCard(cod, {em: 'other@example.com'}))), {result: 'duplicate'});
  const paid = await store.get(order.orderId);
  assert.equal(paid.state, 'paid'); assert.equal(paid.capture_id, 'RP8001');
  assert.deepEqual((await query('SELECT email,email_key FROM resolute_payments_live.guest_card_buyers WHERE order_id=$1', [order.orderId])).rows,
    [{email: 'Guest.Buyer@example.com', email_key: sha('guest.buyer@example.com')}], 'the first notice\'s address, once');
  assert.equal((await query('SELECT count(*)::int AS n FROM resolute_payments_live.guest_receipts WHERE order_id=$1', [order.orderId])).rows[0].n, 1, 'guest receipt queued');
  assert.equal((await query('SELECT count(*)::int AS n FROM resolute_payments_live.member_receipts WHERE order_id=$1', [order.orderId])).rows[0].n, 0);
  assert.deepEqual(await audits(query, order.orderId), ['ORDER_CREATED', 'CARD_PAYMENT_NOTIFIED', 'GUEST_PAYMENT_VERIFIED']);
  // The status answer never carries the address.
  const status = await engine.status(g, order.orderId);
  assert.equal(status.state, 'paid'); assert.equal(status.claimRequired, true); assert.equal(JSON.stringify(status).includes('example.com'), false);
  // Claim (引き継ぎ): the same flow as a PayPal guest; the first year keeps the payment date.
  assert.deepEqual(await engine.claim('user_Claimer1', g, {orderId: order.orderId}), {state: 'claimed', sandbox: false});
  const grant = (await query('SELECT user_id,kind,starts_at FROM resolute_payments_live.grants WHERE order_id=$1', [order.orderId])).rows[0];
  assert.equal(grant.user_id, 'user_Claimer1'); assert.equal(new Date(grant.starts_at).toISOString(), new Date(paid.paid_at).toISOString());
  assert.equal((await engine.status('user_Claimer1', order.orderId)).claimRequired, false);
  // HTTP: guests reach card orders through the guest path; bank stays members only.
  const http = paymentHttp({engine, store, environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => 'user_M1', guestEnabled: () => true, authenticateGuest: async () => guest()});
  const call = (path, payload) => http(new Request('https://api.test/internal/v1/live-payments/' + path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)}));
  const made = await call('guest/card-orders', body());
  assert.equal(made.status, 200); assert.equal((await made.json()).form.action, 'https://credit.j-payment.co.jp/link/creditcard');
  // Dec 12: guest bank orders exist, but only with the bank switch on (this engine has card only) and with the address.
  assert.equal((await call('guest/bank-orders', body())).status, 503);
  assert.equal((await call('guest/card-confirm', {orderId: order.orderId, gid: '1'})).status, 404);
});

test('guest card: a missing address and a second purchase with the same address are recorded and flagged for the owner, never refused', async t => {
  const {query, store} = await ledger(t);
  const clock = Date.parse('2026-12-20T03:00:00Z');
  const users = {user_Bank1: account('user_Bank1', 'Waiting@Example.com'), user_Bank2: account('user_Bank2', 'Abandoned@Example.com')};
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => users[id] ?? account(id), now: () => clock,
    allowGuest: () => true, card: rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_BANK_ENABLED: 'true'})});
  // No address in the notice: paid, flagged.
  const a = await engine.cardCreate(guest(), body());
  assert.deepEqual(await engine.cardKickback('payment', kick(paidCard(a.form.fields.cod, {gid: '1'}))), {result: 'processed'});
  assert.equal((await store.get(a.orderId)).state, 'paid');
  assert.ok((await audits(query, a.orderId)).includes('GUEST_CARD_EMAIL_MISSING'));
  // Same address as an earlier paid guest card order (any letter case): paid, flagged.
  const b = await engine.cardCreate(guest(), body()), c = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(b.form.fields.cod, {gid: '2', em: 'twice@example.com'})));
  assert.equal((await audits(query, b.orderId)).includes('GUEST_CARD_SAME_EMAIL'), false);
  assert.deepEqual(await engine.cardKickback('payment', kick(paidCard(c.form.fields.cod, {gid: '3', em: 'TWICE@example.com'}))), {result: 'processed'});
  assert.equal((await store.get(c.orderId)).state, 'paid');
  assert.ok((await audits(query, c.orderId)).includes('GUEST_CARD_SAME_EMAIL'));
  // Same address as a paid order whose receipt went there (e.g. a PayPal guest; only the hash is stored).
  const d = await engine.cardCreate(guest(), body());
  await query(`UPDATE resolute_payments_live.guest_receipts SET recipient_hash=$2 WHERE order_id=$1`, [a.orderId, sha('paypal.buyer@example.com')]);
  await engine.cardKickback('payment', kick(paidCard(d.form.fields.cod, {gid: '4', em: 'paypal.buyer@example.com'})));
  assert.ok((await audits(query, d.orderId)).includes('GUEST_CARD_SAME_EMAIL'));
  // Same address as a member whose bank transfer still waits for money (their Clerk address). Only once its 受付 is in: an order
  // whose ROBOT PAYMENT form may have been abandoned is not waiting.
  assert.equal((await engine.bankCreate('user_Bank2', body())).state, 'created');
  const early = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(early.form.fields.cod, {gid: '7', em: 'abandoned@example.com'})));
  assert.equal((await audits(query, early.orderId)).includes('GUEST_CARD_SAME_EMAIL'), false);
  const bank = await engine.bankCreate('user_Bank1', body());
  assert.equal(bank.state, 'created');
  assert.deepEqual(await engine.cardKickback('payment', kick({gid: '9001', rst: '1', ap: 'BANK', ec: '', god: '1', cod: bank.form.fields.cod, am: '7980', tx: '0', sf: '0', ta: '7980',
    bank: '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment収納代行用', exp: '20261227'})), {result: 'processed'});
  const e = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(e.form.fields.cod, {gid: '5', em: 'waiting@example.com'})));
  assert.ok((await audits(query, e.orderId)).includes('GUEST_CARD_SAME_EMAIL'));
  assert.equal((await store.get(e.orderId)).state, 'paid');
  // A different address: no flag.
  const f = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(f.form.fields.cod, {gid: '6', em: 'someone.new@example.com'})));
  assert.equal((await audits(query, f.orderId)).some(code => code.startsWith('GUEST_CARD_')), false);
});

test('member card: the form is filled with the member\'s verified address (as PRO does); the notice\'s address is never stored for a member', async t => {
  const {query, store} = await ledger(t);
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id, 'member.one@example.com'),
    now: () => Date.parse('2026-12-20T03:00:00Z'), allowGuest: () => true, card: rp.robotPaymentConfig(ON)});
  const order = await engine.cardCreate('user_Member1', body());
  assert.equal(order.form.fields.em, 'member.one@example.com');
  await engine.cardKickback('payment', kick(paidCard(order.form.fields.cod, {em: 'typed@example.com'})));
  assert.equal((await store.get(order.orderId)).state, 'paid');
  assert.equal((await query('SELECT count(*)::int AS n FROM resolute_payments_live.guest_card_buyers')).rows[0].n, 0);
  // Unverified address: nothing is filled in (the member types it on ROBOT PAYMENT's form).
  const unverified = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', now: () => Date.parse('2026-12-20T03:00:00Z'), card: rp.robotPaymentConfig(ON),
    getUser: async id => ({...account(id), emailAddresses: [{id: 'email_1', emailAddress: 'x@example.com', verification: {status: 'verified'}}, {id: 'email_2', emailAddress: 'y@example.com'}]})});
  assert.equal((await unverified.cardCreate('user_Member2', body())).form.fields.em, 'x@example.com');
});

test('guest card receipt: the existing receipt with the 引き継ぎ link goes to the address from ROBOT PAYMENT\'s form; PayPal is never asked', async t => {
  const {query, store, pool} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const tokens = recoveryTokens('d'.repeat(64), () => clock), sent = [];
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, allowGuest: () => true, card: rp.robotPaymentConfig(ON)});
  const order = await engine.cardCreate(guest(), body({language: 'en'}));
  await engine.cardKickback('payment', kick(paidCard(order.form.fields.cod, {em: 'card.guest@example.com'})));
  const provider = {from: 'receipts@example.test', send: async (id, to, mail) => { sent.push({id, to, mail}); return randomUUID(); }, inspect: async () => 'delivered'};
  const run = receiptWorker({pool, paypal: {get: async () => assert.fail('no PayPal for a card order')}, provider, tokens, origin: 'https://techphase.app', merchantId: 'M', enabled: true, now: () => clock});
  const report = await run();
  assert.equal(report.accepted, 1); assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'card.guest@example.com'); assert.equal(sent[0].id, order.orderId);
  assert.match(sent[0].mail.subject, /activate your access/, 'the English page language, although card orders are priced in yen');
  const link = sent[0].mail.text.match(/https:\/\/techphase\.app\/resolute\/receive\?lang=en#(\S+)/);
  assert.ok(link); assert.equal(tokens.read(link[1]).id, order.orderId);
  assert.equal((await query('SELECT recipient_hash,state FROM resolute_payments_live.guest_receipts WHERE order_id=$1', [order.orderId])).rows[0].recipient_hash, sha('card.guest@example.com'));
  // Japanese guest, and a guest card order without an address: never sent, retried, then left for review.
  const ja = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(ja.form.fields.cod, {gid: '8002', em: 'ja.guest@example.com'})));
  const none = await engine.cardCreate(guest(), body());
  await engine.cardKickback('payment', kick(paidCard(none.form.fields.cod, {gid: '8003'})));
  clock += 11 * 60000;
  const second = await run();
  assert.equal(second.accepted, 1); assert.equal(second.errors, 1);
  assert.equal(sent.at(-1).to, 'ja.guest@example.com'); assert.match(sent.at(-1).mail.subject, /受け取りのご案内/);
  assert.equal(sent.some(s => s.id === none.orderId), false);
});

test('back from ROBOT PAYMENT without an account: the shared return page hands a RESOLUTE order to its purchase-complete page as a guest', async () => {
  const page = read('../app/research/account/billing/page.tsx');
  const compiled = ts.transpileModule(page, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  let user = null, guestCookie = false; const m = {exports: {}};
  new Function('require', 'module', 'exports', compiled)(name => {
    if (name === '@clerk/nextjs/server') return {auth: async () => ({userId: user})};
    if (name === 'next/navigation') return {notFound: () => { throw Error('404'); }, redirect: path => { throw Error('REDIRECT:' + path); }};
    if (name === '@/lib/site-indexing') return {privatePageRobots: () => ({})};
    if (name === '@/lib/membership/entitlements') return {OWNER_ACCOUNT_ID: 'o', isOwnerAccount: () => false};
    if (name === '@/services/tech-phase-billing/access.mjs') return {sandboxMemberAllowed: () => false};
    if (name === '@/services/tech-phase-billing/live-http.mjs') return {liveEnabled: () => true};
    if (name === './screen') return {default: function Screen() { return null; }};
    if (name === './guest-card-return') return {default: function GuestCardReturn() { return null; }};
    if (name === 'next/headers') return {cookies: async () => ({has: name => guestCookie && name === '__Host-tech-phase-pro-guest'})};
    if (name === '@/lib/membership/pro-guest') return {PRO_GUEST_COOKIE: '__Host-tech-phase-pro-guest'};
    return require(name);
  }, m, m.exports);
  const call = search => m.exports.default({searchParams: Promise.resolve(search)});
  assert.equal((await call({cod: COD, gid: '1', em: 'x@example.com'})).type.name, 'GuestCardReturn');
  await assert.rejects(call({cod: 'P' + COD.slice(1)}), /REDIRECT:\/research\/account/, 'PRO needs the account as before');
  await assert.rejects(call({}), /REDIRECT:\/research\/account/);
  // Dec 12, PRO bought without logging in: a browser with the PRO guest token comes back the same way (card P code, PayPal, bank form).
  guestCookie = true;
  assert.equal((await call({cod: 'P' + COD.slice(1)})).type.name, 'GuestCardReturn');
  assert.equal((await call({billing: '12345678-1234-4234-8234-123456789abc'})).type.name, 'GuestCardReturn');
  assert.equal((await call({})).type.name, 'GuestCardReturn');
  guestCookie = false;
  user = 'user_M1'; assert.equal((await call({cod: COD})).type.name, 'Screen', 'a member goes on as before');
  // The hand-off: the page language kept on this device, guest=1, ROBOT PAYMENT's query (it may carry em) dropped from the address bar.
  const hand = read('../app/research/account/billing/guest-card-return.tsx');
  assert.match(hand, /window\.history\.replaceState\(window\.history\.state, "", window\.location\.pathname\);/);
  assert.match(hand, /window\.location\.replace\(resoluteCardReturnUrl\(language, returned\.id, returned\.gid, true\)\);/);
  assert.equal(resoluteCardReturnUrl('en', '12345678-1234-4234-8234-123456789abc', '9', true), '/resolute/thanks?lang=en&order=12345678-1234-4234-8234-123456789abc&gid=9&guest=1');
  const saved = globalThis.sessionStorage;
  try {
    const store = new Map(); globalThis.sessionStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)};
    store.set('tech-phase:card-checkout:v1', JSON.stringify({kind: 'resolute', id: '12345678-1234-4234-8234-123456789abc', lang: 'en', at: Date.now()}));
    assert.deepEqual(pendingCardCheckout(), {kind: 'resolute', id: '12345678-1234-4234-8234-123456789abc', lang: 'en'});
    store.set('tech-phase:card-checkout:v1', JSON.stringify({kind: 'pro', id: '12345678-1234-4234-8234-123456789abc', at: Date.now()}));
    assert.deepEqual(pendingCardCheckout(), {kind: 'pro', id: '12345678-1234-4234-8234-123456789abc'});
  } finally { globalThis.sessionStorage = saved; }
  // The purchase-complete page reads a guest order through the guest path and offers the claim, as for PayPal guests.
  const thanks = read('../app/resolute/thanks/screen.tsx');
  assert.match(thanks, /gid && !guest\n?\s*\? await liveCheckoutRequest\("card-confirm"/);
  assert.match(thanks, /const start = order\?\.claimRequired \? checkoutUrl\(language, orderId, false, true\)/);
});

test('the one-off migration job for 037: off by default, scope checks, verify; output names and codes only', async t => {
  assert.deepEqual(await apply.main({}), {event: 'RESOLUTE_GUEST_CARD_BUYERS_APPLY_DISABLED'});
  for (const [url, code] of [['postgres://admin@example.com/resolute', 'URL_HOST'], ['postgres://admin@postgres.railway.internal/other', 'URL_DATABASE'],
    ['postgres://resolute_payment_live_writer@postgres.railway.internal/resolute', 'SCOPED_ROLE']])
    await assert.rejects(apply.main({RESOLUTE_APPLY_GUEST_CARD_BUYERS: 'apply', RESOLUTE_APPLY_DB_URL: url}), e => e.code === code);
  const {db} = await ledger(t, []);
  const client = {query: (sql, params) => params ? db.query(sql, params) : db.exec(sql).then(r => r.at(-1) ?? {rows: []})};
  assert.deepEqual(await apply.applyGuestCardBuyers(client), {guestCardBuyers: true, writerGrant: true, senderGrant: true});
  assert.deepEqual(await apply.applyGuestCardBuyers(client), {guestCardBuyers: true, writerGrant: true, senderGrant: true}, 're-running is harmless');
  assert.deepEqual(apply.failureLine(new apply.ApplyError('verify', 'NOT_APPLIED')), {event: 'RESOLUTE_GUEST_CARD_BUYERS_APPLY_FAILED', step: 'verify', code: 'NOT_APPLIED'});
  // The stored address is checked by the database too (an order row exists, so only the address check can refuse).
  const id = randomUUID();
  await db.query(`INSERT INTO resolute_payments_live.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,'created',now(),now()+interval '1 hour')`,
    [id, 'user_Check1', randomUUID(), randomUUID(), {product: 'resolute_v1', kind: 'initial', provider: 'robotpayment'}]);
  for (const bad of ['a b@example.com', 'x@y', '<a@example.com>', 'a@example.com\n'])
    await assert.rejects(db.query(`INSERT INTO resolute_payments_live.guest_card_buyers(order_id,email,email_key) VALUES ($1,$2,$3)`, [id, bad, 'a'.repeat(64)]), undefined, bad);
  await db.query(`INSERT INTO resolute_payments_live.guest_card_buyers(order_id,email,email_key) VALUES ($1,$2,$3)`, [id, 'ok.buyer@example.com', 'a'.repeat(64)]);
});
