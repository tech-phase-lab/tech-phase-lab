// RESOLUTE bank transfer: ROBOT PAYMENT バンクチェック, HTML link method (owner pack resolute-bank-1209).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {memberReceiptMail} from '../services/resolute-api/payments/member-receipt-mail.mjs';
import {bankNoticeMail, bankNoticeWorker} from '../services/resolute-api/payments/bank-notice-mail.mjs';
import {quote} from '../services/resolute-api/payments/policy.mjs';
import {bankCheckoutAllowed, cardCheckoutAllowed, handleCardKickback} from '../lib/membership/card-payment.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {bankStatusFromAnswer, payByLabel, yenLabel, BANK_COPY} from '../lib/resolute/bank-order.ts';
import {bankForm, resoluteBankUrl} from '../lib/membership/billing-client.ts';
import * as apply from '../scripts/resolute/apply-bank-orders.mjs';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const BANK = {...ON, ROBOT_PAYMENT_BANK_ENABLED: 'true'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const q = fields => new URLSearchParams(fields);
const COD = 'R12345678123442348234123456789abc';
const ACCOUNT = '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment収納代行用';
const account = id => ({id, primaryEmailAddressId: 'email_1', emailAddresses: [{id: 'email_1', emailAddress: `${id}@example.test`, verification: {status: 'verified'}}], privateMetadata: {}});
const accepted = (cod, extra = {}) => ({gid: '9001', rst: '1', ap: 'BANK', ec: '', god: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980', bank: ACCOUNT, exp: '20261227', ...extra});
const deposit = (cod, extra = {}) => ({gid: '9001', rst: '1', ap: 'BAN_SAL', ec: '', god: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980', mf: '1', nk: '7980', nkd: '20261222', bank: ACCOUNT, exp: '20261227', ...extra});

test('flag: bank transfer is off unless ROBOT_PAYMENT_BANK_ENABLED is exactly "true" on top of card; same audience as card; owner accounts always', () => {
  assert.equal(rp.robotPaymentConfig({}).bank, false);
  assert.equal(rp.robotPaymentConfig(ON).bank, false);
  assert.equal(rp.robotPaymentConfig({...ON, ROBOT_PAYMENT_BANK_ENABLED: 'TRUE'}).bank, false);
  assert.equal(rp.robotPaymentConfig({ROBOT_PAYMENT_BANK_ENABLED: 'true'}).bank, false, 'never without card itself');
  assert.equal(rp.robotPaymentConfig(BANK).bank, true);
  // Testers audience (the default): a tester and the owner accounts, nobody else.
  const env = {...BANK, ROBOT_PAYMENT_TESTER_IDS: 'user_Tester1'};
  assert.equal(bankCheckoutAllowed(env, 'user_Tester1'), true);
  assert.equal(bankCheckoutAllowed(env, 'user_Someone'), false);
  assert.equal(bankCheckoutAllowed(env, null), false);
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(bankCheckoutAllowed(env, owner), true, 'AGENTS.md: the owner accounts can use every feature');
    assert.equal(bankCheckoutAllowed(ON, owner), false, 'but not while the bank flag is off');
    assert.equal(cardCheckoutAllowed(ON, owner), true, 'card unchanged');
  }
  assert.equal(bankCheckoutAllowed({...BANK, ROBOT_PAYMENT_AUDIENCE: 'everyone'}, 'user_Someone'), true);
});

test('form: ROBOT PAYMENT bankcheck URL, server price, R order code, 支払期限 = JST day + 7; nothing else', () => {
  const config = rp.robotPaymentConfig(BANK), id = '12345678-1234-4234-8234-123456789abc';
  assert.equal(rp.BANK_PAYMENT_DAYS, 7);
  // 2026-12-09 23:30 JST is still Dec 9 in Japan → Dec 16; 00:30 JST on Dec 10 → Dec 17.
  assert.equal(rp.bankPayBy(Date.parse('2026-12-09T14:30:00Z')), '20261216');
  assert.equal(rp.bankPayBy(Date.parse('2026-12-09T15:30:00Z')), '20261217');
  const form = rp.bankFormFields(config, {id, minor: 7980, now: Date.parse('2026-12-09T03:00:00Z')});
  assert.deepEqual(form, {action: 'https://credit.j-payment.co.jp/link/bankcheck', fields: {aid: '135796', cod: COD, jb: 'CAPTURE', am: '7980', tx: '0', sf: '0', exp: '20261216'}});
  assert.throws(() => rp.bankFormFields(rp.robotPaymentConfig(ON), {id, minor: 7980}), /BANK_DISABLED/);
  assert.throws(() => rp.bankFormFields(config, {id, minor: 0}), /INVALID_AMOUNT/);
  // The browser posts only a checked copy of that form.
  assert.deepEqual(bankForm(form), form);
  for (const bad of [{...form, action: rp.FORM_URL}, {...form, fields: {...form.fields, inm: 'x'}}, {...form, fields: {...form.fields, exp: '2026'}}, {...form, fields: {...form.fields, cod: 'P' + COD.slice(1)}}])
    assert.throws(() => bankForm(bad), /billing-unavailable/);
  assert.equal(resoluteBankUrl('12345678-1234-4234-8234-123456789abc'), '/resolute/bank?order=12345678-1234-4234-8234-123456789abc');
});

test('CRITICAL: a 受付 (ap=BANK) notice is never a payment; 入金 (BAN_SAL) pays only on match or overpayment; card notices unchanged', () => {
  const k = rp.parseKickback('payment', q(accepted(COD)));
  assert.equal(k.method, 'bank'); assert.equal(k.stage, 'accepted'); assert.equal(k.total, 7980); assert.equal(k.exp, '20261227');
  assert.deepEqual(k.bank, {bankCode: '0005', bankName: 'りそな銀行', branchCode: '001', branchName: '平成第一支店', type: '普通', number: '1234567', holder: '株式会社RobotPayment収納代行用'});
  assert.equal(rp.kickbackOutcome(k), 'bank-accepted');
  assert.notEqual(rp.kickbackOutcome(k), 'paid');
  // URL-encoded account (the spec: decode before showing) arrives decoded; a holder with a dot keeps it.
  const encoded = rp.parseKickback('payment', new URLSearchParams(`gid=1&rst=1&ap=BANK&cod=${COD}&am=7980&tx=0&sf=0&ta=7980&exp=20261227&bank=${encodeURIComponent('0005.テスト銀行.999.テスト支店.普通.9999999.ｶ)ｸﾗｳﾄﾞ.ﾍﾟｲ')}`));
  assert.equal(encoded.bank.holder, 'ｶ)ｸﾗｳﾄﾞ.ﾍﾟｲ');
  assert.equal(rp.kickbackOutcome(rp.parseKickback('payment', q({gid: '1', rst: '2', ap: 'BANK', cod: COD, ec: 'ER701'}))), 'bank-refused');
  const outcome = extra => rp.kickbackOutcome(rp.parseKickback('payment', q(deposit(COD, extra))));
  assert.equal(outcome({}), 'bank-paid');
  assert.equal(outcome({mf: '2', nk: '7000'}), 'bank-underpaid');
  assert.equal(outcome({mf: '3', nk: '8000'}), 'bank-overpaid');
  assert.equal(rp.kickbackOutcome(rp.parseKickback('payment', q({gid: '1', rst: '2', ap: 'BAN_SAL', cod: COD}))), 'bank-deposit-failed');
  // The two notices of one payment share gid and rst: their idempotency keys differ (and differ from a card key).
  const keys = [rp.noticeKey(k), rp.noticeKey(rp.parseKickback('payment', q(deposit(COD)))), rp.noticeKey(rp.parseKickback('payment', q(deposit(COD, {mf: '2', nk: '7000'})))),
    rp.noticeKey(rp.parseKickback('payment', q({gid: '9001', rst: '1', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980'})))];
  assert.equal(new Set(keys).size, 4); assert.equal(keys[3], 'rp:payment:9001:1');
  // Malformed bank notices are refused; anything bank-like is never read as a card payment.
  for (const bad of [accepted(COD, {bank: 'nope'}), accepted(COD, {exp: '2026'}), {...accepted(COD), bank: undefined}, deposit(COD, {mf: '4'}), deposit(COD, {nkd: 'x'}),
    deposit(COD, {nk: ''}), accepted(COD, {ta: '1'}), {gid: '1', rst: '1', ap: 'BANK_X', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980'},
    {gid: '1', rst: '1', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980', mf: '1'}, {gid: '1', rst: '1', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980', bank: ACCOUNT}]) {
    const fields = Object.fromEntries(Object.entries(bad).filter(([, v]) => v !== undefined));
    assert.throws(() => rp.parseKickback('payment', q(fields)), /INVALID_KICKBACK/, JSON.stringify(bad));
  }
  // Card notices: exactly as before (test mode sends ap=TestMod).
  const card = rp.parseKickback('payment', q({gid: '5', rst: '1', ap: 'TestMod', cod: COD, am: '7980', tx: '0', sf: '0', ta: '7980'}));
  assert.equal(rp.kickbackOutcome(card), 'paid'); assert.equal(card.method, undefined);
  assert.equal(rp.kickbackOutcome(rp.parseKickback('payment', q({gid: '5', rst: '2', cod: COD}))), 'declined');
});

test('PRO never takes a bank notice: ap=BANK or BAN_SAL for a PRO code is refused before any contract is read', async () => {
  const pro = 'P' + COD.slice(1);
  const service = cardService({cards: new Proxy({}, {get: () => () => assert.fail('no contract may be read')}), store: {}, config: {enabled: true}, api: null});
  await assert.rejects(service.kickback('payment', kick(accepted(pro))), /INVALID_KICKBACK/);
  await assert.rejects(service.kickback('payment', kick(deposit(pro))), /INVALID_KICKBACK/);
});

test('web gateway: a bank notice for a RESOLUTE code goes to the RESOLUTE service (same secret path, same source IPs)', async () => {
  const forwarded = [], logs = [];
  const forward = {pro: async () => assert.fail('never PRO'), resolute: async (kind, query) => { forwarded.push([kind, query]); return {status: 200, result: {result: 'processed'}}; }};
  const url = `https://techphase.app/api/billing/robot-payment/kickback/payment/tok?${kick(accepted(COD))}`;
  const env = {...BANK, ROBOT_PAYMENT_KICKBACK_TOKEN: 'tok'};
  const refused = await handleCardKickback(new Request(url, {headers: {'x-vercel-forwarded-for': '1.2.3.4'}}), 'payment', 'tok', env, forward, l => logs.push(l));
  assert.equal(refused.status, 403);
  const ok = await handleCardKickback(new Request(url, {headers: {'x-vercel-forwarded-for': '54.95.223.30'}}), 'payment', 'tok', env, forward, l => logs.push(l));
  assert.equal(ok.status, 200); assert.match(await ok.text(), /^<html>/);
  assert.equal(forwarded.length, 1); assert.equal(logs.at(-1).bank, 'accepted');
  assert.equal((await handleCardKickback(new Request(url, {headers: {'x-vercel-forwarded-for': '54.95.223.30'}}), 'payment', null, env, forward)).status, 404, 'wrong secret path');
});

async function ledger(t, withBank = true) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  const files = ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql',
    '025_auto_renewal.sql', '034_member_receipt_queue.sql', ...(withBank ? ['036_bank_orders.sql'] : [])];
  for (const f of files) await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})};
  return {db, query, pool, store: paymentStore(pool, {environment: 'live'})};
}
const body = (extra = {}) => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, ...extra});
const grants = async (query, user) => (await query(`SELECT count(*)::int AS n FROM resolute_payments_live.grants WHERE user_id=$1`, [user])).rows[0].n;
const bankRow = async (query, id) => (await query(`SELECT state,gid,matching,deposited,overpaid,late,notice_state,to_char(pay_by,'YYYYMMDD') AS pay_by FROM resolute_payments_live.bank_orders WHERE order_id=$1`, [id])).rows[0];
const audits = async (query, id) => (await query(`SELECT code FROM resolute_payments_live.audit WHERE order_id=$1 ORDER BY id`, [id])).rows.map(r => r.code);

test('fail safe: flag off, Japanese only, and without migration 036 the bank option stays hidden and nothing is created', async t => {
  const {store} = await ledger(t, false);
  const clock = Date.parse('2026-12-20T03:00:00Z');
  const make = env => paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(env)});
  await assert.rejects(make(ON).bankCreate('user_B1', body()), /PAYMENT_DISABLED/);
  await assert.rejects(make(BANK).bankCreate('user_B1', body()), /PAYMENT_DISABLED/, 'table missing');
  assert.deepEqual(await make(BANK).bankPending('user_B1'), {available: false, orderId: null, sandbox: false});
  assert.equal(await store.bankReady(), false);
});

test('bank transfer end to end: order → 受付 (account, no access) → 入金 match → RESOLUTE opens, receipt queued, once', async t => {
  const {query, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {get: async () => assert.fail('a bank order never calls PayPal'), create: async () => assert.fail()}, environment: 'live',
    merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(BANK)});
  assert.deepEqual(await engine.bankPending('user_B1'), {available: true, orderId: null, sandbox: false});
  await assert.rejects(engine.bankCreate('user_B1', body({language: 'en'})), /INVALID_PAYMENT_INPUT/);
  // A guest bank order needs guest checkout and 037 (Dec 12: the e-mail step; tests/pro-guest-checkout-1212.test.mjs).
  await assert.rejects(engine.bankCreate('guest_' + 'a'.repeat(64), body()), /PAYMENT_DISABLED/);
  const first = body(), order = await engine.bankCreate('user_B1', first);
  assert.equal(order.state, 'created'); assert.equal(order.quote.provider, 'robotpayment-bank'); assert.equal(order.quote.minor, 7980);
  assert.equal(order.form.action, 'https://credit.j-payment.co.jp/link/bankcheck'); assert.equal(order.form.fields.am, '7980'); assert.equal(order.form.fields.exp, '20261227');
  const cod = order.form.fields.cod;
  // The same request again (a lost answer) returns the same order. Before its 受付 it sends nobody to 案内 (the form may be abandoned).
  assert.equal((await engine.bankCreate('user_B1', first)).orderId, order.orderId);
  assert.equal((await engine.bankPending('user_B1')).orderId, null);
  // 準備中 until ROBOT PAYMENT's 受付 notice; nobody else can read it; PayPal capture never touches it.
  assert.deepEqual((await engine.bankOrder('user_B1', order.orderId)).bank, {status: 'preparing', amount: 7980, payBy: null, account: null});
  await assert.rejects(engine.bankOrder('user_Other', order.orderId), /ORDER_NOT_FOUND/);
  await assert.rejects(engine.capture('user_B1', {orderId: order.orderId}), /ORDER_NOT_CAPTURABLE/);
  assert.equal((await engine.status('user_B1', order.orderId)).provider, 'bank');
  assert.equal((await engine.cardConfirm('user_B1', {orderId: order.orderId, gid: '9001'})).provider, 'bank', 'the return never settles a bank order');
  // 受付: wrong amount refused; the right one stores the account and deadline and grants NOTHING.
  await assert.rejects(engine.cardKickback('payment', kick(accepted(cod, {am: '1', ta: '1'}))), /PAYMENT_MISMATCH/);
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(cod))), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(cod))), {result: 'duplicate'});
  assert.equal(await grants(query, 'user_B1'), 0, 'an accepted transfer never unlocks RESOLUTE');
  // Once accepted it waits for money: 案内, and another bank order is refused.
  assert.equal((await engine.bankPending('user_B1')).orderId, order.orderId);
  await assert.rejects(engine.bankCreate('user_B1', body()), /BANK_PENDING/);
  assert.equal((await store.get(order.orderId)).state, 'created');
  const waiting = (await engine.bankOrder('user_B1', order.orderId)).bank;
  assert.deepEqual(waiting, {status: 'waiting', amount: 7980, payBy: '20261227', account: {bankCode: '0005', bankName: 'りそな銀行', branchCode: '001', branchName: '平成第一支店', type: '普通', number: '1234567', holder: '株式会社RobotPayment収納代行用'}});
  assert.equal((await store.get(order.orderId)).expires_at, '2026-12-27T15:00:00.000Z', 'open until the end of the deadline day in Japan');
  // A second 受付 with another payment number is flagged, never applied.
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(cod, {gid: '9999'}))), {result: 'review-required'});
  // Underpaid (mf=2): recorded and flagged, no access, the account still shows.
  clock = Date.parse('2026-12-22T01:00:00Z');
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(cod, {mf: '2', nk: '7000'}))), {result: 'processed'});
  assert.equal(await grants(query, 'user_B1'), 0);
  assert.equal((await engine.bankOrder('user_B1', order.orderId)).bank.status, 'underpaid');
  // ROBOT PAYMENT then reports the full total (nk is the sum of all deposits) as a match: RESOLUTE opens.
  clock = Date.parse('2026-12-22T02:00:00Z');
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(cod, {nk: '7980'}))), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(cod, {nk: '7980'}))), {result: 'duplicate'});
  const paid = await store.get(order.orderId);
  assert.equal(paid.state, 'paid'); assert.equal(paid.capture_id, 'RB9001');
  assert.equal(await grants(query, 'user_B1'), 1);
  assert.equal((await engine.bankOrder('user_B1', order.orderId)).bank.status, 'paid');
  assert.equal((await engine.bankPending('user_B1')).orderId, null);
  assert.deepEqual(await bankRow(query, order.orderId), {state: 'paid', gid: '9001', matching: 1, deposited: 7980, overpaid: null, late: false, notice_state: 'none', pay_by: '20261227'});
  // The member's 「入金を確認しました」 mail is queued once by the existing purchase-complete queue (034).
  assert.equal((await query(`SELECT count(*)::int AS n FROM resolute_payments_live.member_receipts WHERE order_id=$1`, [order.orderId])).rows[0].n, 1);
  assert.deepEqual(await audits(query, order.orderId), ['ORDER_CREATED', 'BANK_AMOUNT_MISMATCH', 'BANK_TRANSFER_ACCEPTED', 'BANK_SECOND_ACCEPT', 'BANK_UNDERPAID', 'BANK_DEPOSIT_NOTIFIED', 'LIVE_ACCESS_GRANTED']);
  // Already owns RESOLUTE: no second purchase by bank.
  await assert.rejects(engine.bankCreate('user_B1', body()), /ALREADY_PURCHASED/);
  // HTTP: members only, the three bank routes.
  const http = paymentHttp({engine, store, environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => 'user_B9', guestEnabled: () => true, authenticateGuest: async () => 'guest_' + 'b'.repeat(64)});
  const call = (path, method = 'GET', payload) => http(new Request('https://api.test/internal/v1/live-payments/' + path, {method, ...(payload ? {headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)} : {})}));
  const made = await call('bank-orders', 'POST', body());
  assert.equal(made.status, 200); const madeBody = await made.json();
  assert.equal((await (await call('bank-pending')).json()).orderId, null, 'no 受付 yet: nothing waits');
  assert.equal((await (await call('bank-orders/' + madeBody.orderId)).json()).bank.status, 'preparing');
  assert.equal((await call('guest/bank-orders', 'POST', body())).status, 503, 'guest bank orders: only with guest checkout and 037 on');
});

test('a bank notice for a card order (its code sent to the bank form) is flagged and never grants', async t => {
  const {query, store} = await ledger(t);
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => Date.parse('2026-12-20T03:00:00Z'), card: rp.robotPaymentConfig(BANK)});
  const card = await engine.cardCreate('user_C1', body());
  const cod = card.form.fields.cod;
  await assert.rejects(engine.cardKickback('payment', kick(accepted(cod))), /PAYMENT_MISMATCH/);
  await assert.rejects(engine.cardKickback('payment', kick(deposit(cod))), /PAYMENT_MISMATCH/);
  assert.equal(await grants(query, 'user_C1'), 0);
  assert.equal((await store.get(card.orderId)).state, 'created');
  assert.ok((await audits(query, card.orderId)).includes('BANK_NOTICE_FOR_OTHER_ORDER'));
});

test('overpaid grants and is flagged; paid after the deadline grants when ROBOT PAYMENT reports a match, and is recorded; expired orders lapse', async t => {
  const {query, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(BANK)});
  const over = await engine.bankCreate('user_O1', body());
  await engine.cardKickback('payment', kick(accepted(over.form.fields.cod, {gid: '7001'})));
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(over.form.fields.cod, {gid: '7001', mf: '3', nk: '9000'}))), {result: 'processed'});
  assert.equal(await grants(query, 'user_O1'), 1);
  assert.equal((await bankRow(query, over.orderId)).overpaid, 1020);
  assert.ok((await audits(query, over.orderId)).includes('BANK_OVERPAID'));
  // Expired: the deadline day passed in Japan with no money → no 案内 any more, the member is a normal non-buyer again.
  const late = await engine.bankCreate('user_L1', body());
  await engine.cardKickback('payment', kick(accepted(late.form.fields.cod, {gid: '7002'})));
  clock = Date.parse('2026-12-27T14:59:00Z'); // 23:59 JST on the deadline day
  assert.equal((await engine.bankPending('user_L1')).orderId, late.orderId);
  clock = Date.parse('2026-12-27T15:01:00Z'); // 00:01 JST the next day
  assert.equal((await engine.bankPending('user_L1')).orderId, null);
  assert.equal((await engine.bankOrder('user_L1', late.orderId)).bank.status, 'expired');
  assert.equal(await grants(query, 'user_L1'), 0);
  // ROBOT PAYMENT decides: a late transfer it still reports as a match grants, and is recorded for the owner.
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(late.form.fields.cod, {gid: '7002', nkd: '20261228'}))), {result: 'processed'});
  assert.equal(await grants(query, 'user_L1'), 1);
  assert.equal((await bankRow(query, late.orderId)).late, true);
  assert.ok((await audits(query, late.orderId)).includes('BANK_PAID_LATE'));
  // An order whose 受付 never came lapses after an hour (the member abandoned ROBOT PAYMENT's form).
  clock = Date.parse('2026-12-28T00:00:00Z');
  const abandoned = await engine.bankCreate('user_A1', body());
  clock += 61 * 60000;
  assert.equal((await engine.bankPending('user_A1')).orderId, null);
  assert.equal((await engine.bankOrder('user_A1', abandoned.orderId)).bank.status, 'expired');
});

test('bought another way while a bank order waits: the bank order is cancelled with the new right, 「お振り込みは不要になりました」 is mailed once', async t => {
  const {query, pool, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(BANK)});
  const bank = await engine.bankCreate('user_X1', body());
  await engine.cardKickback('payment', kick(accepted(bank.form.fields.cod, {gid: '8001'})));
  const opened = await engine.bankCreate('user_X2', body()); // no 受付 yet
  // Card for both.
  for (const user of ['user_X1', 'user_X2']) {
    const card = await engine.cardCreate(user, body());
    assert.deepEqual(await engine.cardKickback('payment', kick({gid: user === 'user_X1' ? '8101' : '8102', rst: '1', cod: card.form.fields.cod, am: '7980', tx: '0', sf: '0', ta: '7980'})), {result: 'processed'});
  }
  assert.deepEqual([(await bankRow(query, bank.orderId)).state, (await bankRow(query, bank.orderId)).notice_state], ['cancelled', 'ready']);
  assert.deepEqual([(await bankRow(query, opened.orderId)).state, (await bankRow(query, opened.orderId)).notice_state], ['cancelled', 'none'], 'no account was ever shown: no mail');
  assert.equal((await engine.bankPending('user_X1')).orderId, null);
  assert.equal((await engine.bankOrder('user_X1', bank.orderId)).bank.status, 'cancelled');
  // The mail, once.
  const sent = [], provider = {from: 'RESOLUTE <noreply@techphase.app>', send: async (id, to, mail) => { sent.push({id, to, mail}); return randomUUID(); }, inspect: async () => 'delivered'};
  const worker = bankNoticeWorker({pool, provider, getUser: async id => account(id), origin: 'https://techphase.app', enabled: true, now: () => clock});
  const first = await worker();
  assert.equal(first.accepted, 1);
  assert.deepEqual(sent.map(s => [s.id, s.to, s.mail.subject]), [[bank.orderId, 'user_X1@example.test', 'お振り込みは不要になりました']]);
  clock += 11 * 60000;
  assert.equal((await worker()).delivered, 1);
  assert.equal((await worker()).accepted, 0); assert.equal(sent.length, 1);
  // A transfer made anyway (ROBOT PAYMENT cannot be told to cancel): recorded and held for the owner, never a second right.
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(bank.form.fields.cod, {gid: '8001'}))), {result: 'review-required'});
  assert.equal(await grants(query, 'user_X1'), 1);
  assert.equal((await store.get(bank.orderId)).state, 'held');
  assert.ok((await audits(query, bank.orderId)).includes('BANK_PAID_AFTER_CANCEL'));
  assert.equal(bankNoticeMail({id: bank.orderId}, 'https://techphase.app').text.split('\n')[0], 'お振り込みは不要になりました');
});

test('abandoned bank form (no 受付): nothing redirects or blocks; card proceeds and closes it without the 不要 mail; owner accounts too', async t => {
  const {query, pool, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(BANK)});
  for (const [user, gid] of [['user_U1', '5101'], [OWNER_ACCOUNT_ID, '5102'], [PRODUCTION_OWNER_ACCOUNT_ID, '5103']]) {
    const bank = await engine.bankCreate(user, body());
    assert.equal(bank.state, 'created');
    assert.deepEqual(await engine.bankPending(user), {available: true, orderId: null, sandbox: false}, 'no 案内 redirect, no 「お振込のご案内を見る」');
    assert.deepEqual(await store.bankWaitingUsers(clock), [], 'not counted by the same-address check');
    // The member's own return to 案内 still shows 準備中 (the normal flow).
    assert.equal((await engine.bankOrder(user, bank.orderId)).bank.status, 'preparing');
    clock += 5 * 60000;
    const card = await engine.cardCreate(user, body());
    assert.ok(card.form, 'card is not blocked');
    assert.deepEqual(await engine.cardKickback('payment', kick({gid, rst: '1', cod: card.form.fields.cod, am: '7980', tx: '0', sf: '0', ta: '7980'})), {result: 'processed'});
    assert.equal(await grants(query, user), 1);
    assert.deepEqual([(await bankRow(query, bank.orderId)).state, (await bankRow(query, bank.orderId)).notice_state], ['cancelled', 'none']);
  }
  const sent = [], provider = {from: 'RESOLUTE <noreply@techphase.app>', send: async (id, to, mail) => { sent.push({id, to, mail}); return randomUUID(); }, inspect: async () => 'delivered'};
  const worker = bankNoticeWorker({pool, provider, getUser: async id => account(id), origin: 'https://techphase.app', enabled: true, now: () => clock});
  assert.equal((await worker()).accepted, 0);
  assert.equal(sent.length, 0, '「お振り込みは不要になりました」 is never sent when no account was shown');
});

test('a new bank order supersedes an un-accepted one; a late 受付 (or 入金) for the old one is recorded, flagged, never grants', async t => {
  const {query, store} = await ledger(t);
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const engine = paymentEngine({store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock, card: rp.robotPaymentConfig(BANK)});
  const oldBody = body(), old = await engine.bankCreate('user_S1', oldBody);
  clock += 10 * 60000;
  const next = await engine.bankCreate('user_S1', body());
  assert.notEqual(next.orderId, old.orderId); assert.ok(next.form, 'the new order gets its own form');
  assert.equal((await store.get(old.orderId)).state, 'declined');
  assert.deepEqual([(await bankRow(query, old.orderId)).state, (await bankRow(query, old.orderId)).notice_state], ['cancelled', 'closed']);
  assert.deepEqual(await audits(query, old.orderId), ['ORDER_CREATED', 'BANK_ORDER_SUPERSEDED']);
  assert.equal((await engine.bankCreate('user_S1', oldBody)).form, null, 'retrying the old request never reopens it');
  assert.equal((await engine.bankOrder('user_S1', old.orderId)).bank.status, 'cancelled', 'its 案内 leaves for RESOLUTE');
  assert.equal((await engine.bankOrder('user_S1', next.orderId)).bank.status, 'preparing');
  assert.equal((await engine.bankPending('user_S1')).orderId, null);
  // Late 受付 for the superseded order: recorded, flagged for the owner, no access, no 案内, no mail.
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(old.form.fields.cod, {gid: '6001'}))), {result: 'review-required'});
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(old.form.fields.cod, {gid: '6001'}))), {result: 'duplicate'});
  const lateRow = await bankRow(query, old.orderId);
  assert.deepEqual([lateRow.state, lateRow.gid, lateRow.notice_state, lateRow.pay_by], ['cancelled', '6001', 'closed', '20261227']);
  assert.equal((await store.get(old.orderId)).state, 'declined');
  assert.ok((await audits(query, old.orderId)).includes('BANK_ACCEPTED_AFTER_SUPERSEDE'));
  assert.equal((await query(`SELECT count(*)::int AS n FROM resolute_payments_live.alert_outbox x JOIN resolute_payments_live.audit a ON a.id=x.audit_id
    WHERE a.order_id=$1 AND a.code='BANK_ACCEPTED_AFTER_SUPERSEDE'`, [old.orderId])).rows[0].n, 1);
  assert.equal((await engine.bankPending('user_S1')).orderId, null);
  assert.equal(await grants(query, 'user_S1'), 0);
  // Money sent to the old account anyway: recorded and flagged, the order never moves to capturing, never a right.
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(old.form.fields.cod, {gid: '6001'}))), {result: 'review-required'});
  assert.equal((await store.get(old.orderId)).state, 'declined');
  assert.equal(await grants(query, 'user_S1'), 0);
  assert.ok((await audits(query, old.orderId)).includes('BANK_PAID_AFTER_CANCEL'));
  // The new order's normal flow is unchanged: 受付 → 案内 and BANK_PENDING → 入金 → RESOLUTE.
  assert.deepEqual(await engine.cardKickback('payment', kick(accepted(next.form.fields.cod, {gid: '6002'}))), {result: 'processed'});
  assert.equal((await engine.bankPending('user_S1')).orderId, next.orderId);
  await assert.rejects(engine.bankCreate('user_S1', body()), /BANK_PENDING/);
  assert.equal((await engine.bankOrder('user_S1', next.orderId)).bank.status, 'waiting');
  assert.deepEqual(await engine.cardKickback('payment', kick(deposit(next.form.fields.cod, {gid: '6002'}))), {result: 'processed'});
  assert.equal(await grants(query, 'user_S1'), 1);
  assert.equal((await engine.bankPending('user_S1')).orderId, null);
});

test('mail: 入金確認 copy for a bank order; other receipts unchanged', () => {
  const order = {id: '0b7c0f2e-1d3a-4c5b-9e8f-112233445566', paid_at: '2026-12-22T02:00:00.000Z', quote: {kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', provider: 'robotpayment-bank', pageLanguage: 'ja'}};
  const mail = memberReceiptMail(order, 'https://techphase.app');
  assert.equal(mail.subject, '入金を確認しました。RESOLUTEが使えるようになりました');
  assert.equal(mail.text, '入金を確認しました。RESOLUTEが使えるようになりました\n\n商品：RESOLUTE\n金額：7,980円 税込\nお支払い：銀行振込\n入金確認日：2026年12月22日\n' +
    '注文番号：0b7c0f2e-1d3a-4c5b-9e8f-112233445566\n\nPayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内します。\n\nRESOLUTEはこちらから\nhttps://techphase.app/resolute');
  assert.equal(memberReceiptMail({...order, quote: {...order.quote, provider: 'robotpayment'}}, 'https://techphase.app').subject, 'RESOLUTEのご購入ありがとうございます');
});

test('お振込のご案内: checked data, the sample\'s words, amount and deadline labels', () => {
  const answer = {orderId: '12345678-1234-4234-8234-123456789abc', provider: 'bank', sandbox: false, bank: {status: 'waiting', amount: 7980, payBy: '20261220',
    account: {bankCode: '0010', bankName: 'りそな銀行', branchCode: '001', branchName: '平成第一支店', type: '普通', number: '1234567', holder: 'ロボットペイメント シュウノウダイコウ'}}};
  assert.equal(bankStatusFromAnswer(answer).account.number, '1234567');
  assert.equal(bankStatusFromAnswer({...answer, sandbox: true}), null);
  assert.equal(bankStatusFromAnswer({...answer, bank: {...answer.bank, account: null}}), null, 'waiting needs the account');
  assert.equal(bankStatusFromAnswer({...answer, bank: {...answer.bank, account: {...answer.bank.account, number: '12<b>'}}}), null);
  assert.deepEqual(bankStatusFromAnswer({...answer, bank: {status: 'preparing', amount: 7980, payBy: null, account: null}}).account, null);
  assert.equal(yenLabel(7980), '¥7,980');
  assert.equal(payByLabel('20261220'), '期限 12月20日（日）');
  assert.deepEqual([BANK_COPY.title, BANK_COPY.lead, BANK_COPY.amount, BANK_COPY.back, BANK_COPY.note, BANK_COPY.preparing],
    ['お振込のご案内', '入金を確認したら、メールでお知らせします', 'お振込金額', 'Tech Phaseに戻る', '※購入した時の名前でお振り込みください', '準備中']);
  const page = read('../app/resolute/bank/page.tsx') + read('../app/resolute/bank/guide.tsx'), css = read('../app/resolute/bank/styles.module.css');
  assert.match(page, /href=\{TECH_PHASE_HOME\}/);
  assert.match(css, /\.note\{[^}]*white-space:nowrap/);
  assert.match(css, /\.word\{[^}]*monospace[^}]*letter-spacing:\.42em/);
  // The account comes only from the payment service, never from the address bar.
  assert.doesNotMatch(page, /p\.bank|params\.bank|searchParams\.bank/);
});

test('お支払い方法 rows (owner pack resolute-paysheet-1209): member JA with bank = カード / PayPal / 銀行振込; English and guests never bank; PRO unchanged', async () => {
  const rows = await import('../app/resolute/pay-rows.ts');
  // Dec 12: the e-mail step is built (pay-sheet.tsx EmailStep); the guest row then follows the server's guestBank answer only.
  assert.equal(rows.GUEST_BANK_TRANSFER, true);
  assert.deepEqual(rows.resoluteSheetRows({en: false, member: false, memberCard: false, guestCard: true, bank: false, guestBank: true}), {card: true, bank: true});
  assert.deepEqual(rows.resoluteSheetRows({en: true, member: false, memberCard: false, guestCard: true, bank: false, guestBank: true}), {card: true, bank: false}, 'English: never bank');
  const r = o => rows.resoluteSheetRows({en: false, member: true, memberCard: true, guestCard: false, bank: true, ...o});
  assert.deepEqual(r({}), {card: true, bank: true});
  assert.deepEqual(r({en: true}), {card: true, bank: false});
  assert.deepEqual(r({memberCard: false}), {card: false, bank: false}, 'bank goes with card for members');
  assert.deepEqual(r({member: false, guestCard: true}), {card: true, bank: false});
  assert.deepEqual(r({member: false, guestCard: false}), {card: false, bank: false});
  assert.equal(rows.sheetWanted({card: false, bank: false}), false);
  assert.deepEqual(rows.RESOLUTE_PAYPAL_SUB, {ja: 'PayPalのアカウントで支払う', en: 'Pay with your PayPal account'});
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const dir = await mkdtemp(join(process.cwd(), '.pay-sheet-')), require = createRequire(import.meta.url);
  try {
    const outfile = join(dir, 'ps.cjs');
    await build({entryPoints: ['app/research/pay-sheet.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: {'.css': 'empty'}, alias: {'@': '.'}});
    const Sheet = require(outfile).default, React = require('react'), {renderToStaticMarkup} = require('react-dom/server');
    const html = props => renderToStaticMarkup(React.createElement(Sheet, {onChoose() {}, onClose() {}, ...props}));
    const pays = h => [...h.matchAll(/data-pay="(\w+)"/g)].map(m => m[1]);
    const text = h => h.replace(/<[^>]+>/g, '');
    const ja3 = html({ja: true, bank: true, paypalSub: rows.RESOLUTE_PAYPAL_SUB.ja});
    assert.deepEqual(pays(ja3), ['card', 'paypal', 'bank']);
    assert.equal(text(ja3), 'お支払い方法カードVISA・Mastercard・JCB・AMEX・Diners›PayPalPayPalのアカウントで支払う›銀行振込ネットバンキング・ATMから振り込む›');
    assert.deepEqual(pays(html({ja: false, bank: true, paypalSub: rows.RESOLUTE_PAYPAL_SUB.en})), ['card', 'paypal'], 'English never shows bank');
    // PRO (owner, Dec 11): the same rows and words as RESOLUTE's sheet.
    assert.equal(text(html({ja: true})), 'お支払い方法カードVISA・Mastercard・JCB・AMEX・Diners›PayPalPayPalのアカウントで支払う›');
    assert.equal(text(html({ja: false})), 'Payment methodCardVISA・Mastercard・JCB・AMEX・Diners›PayPalPay with your PayPal account›');
    assert.deepEqual(pays(html({ja: true, card: false})), ['paypal']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('LP: bank allowed → the sheet has 銀行振込 and that row posts the bank form; a waiting order → 「お振込のご案内を見る」 only; English never bank', async () => {
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const {JSDOM} = await import('jsdom');
  const dir = await mkdtemp(join(process.cwd(), '.buy-bank-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'sessionStorage'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'buy.cjs');
    await build({entryPoints: ['app/resolute/lp/buy-button.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: {'.css': 'empty'}, alias: {'@': '.'}});
    const BuyButton = require(outfile).default;
    const ID = '12345678-1234-4234-8234-123456789abc';
    const run = async ({language = 'ja', waiting = null}) => {
      const dom = new JSDOM('<div id="root"></div>', {url: 'https://techphase.app/resolute/lp'}), calls = [], went = [], posted = [];
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document], ['sessionStorage', dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      dom.window.HTMLFormElement.prototype.submit = function () { posted.push({action: this.action, fields: Object.fromEntries([...this.querySelectorAll('input')].map(i => [i.name, i.value]))}); };
      globalThis.fetch = async (url, options) => {
        url = String(url); calls.push(url);
        if (url === '/api/resolute/entitlements') return Response.json({canUseTools: false, canReceiveNotifications: false});
        if (url === '/api/research/billing/live/card-available') return Response.json({card: true, bank: true});
        if (url === '/api/resolute/live-payments/bank-pending') return Response.json({available: true, orderId: waiting, sandbox: false});
        if (url === '/api/resolute/live-payments/bank-orders') {
          const sent = JSON.parse(options.body);
          assert.deepEqual(Object.keys(sent).sort(), ['consentAt', 'kind', 'language', 'requestKey']); assert.equal(sent.language, 'ja');
          return Response.json({orderId: ID, sandbox: false, state: 'created', form: {action: 'https://credit.j-payment.co.jp/link/bankcheck', fields: {aid: '135796', cod: COD, jb: 'CAPTURE', am: '7980', tx: '0', sf: '0', exp: '20261216'}}});
        }
        return Response.json({error: 'NOT_FOUND'}, {status: 404});
      };
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(BuyButton, {language, shownValue: '7980', className: 'cta', navigate: url => went.push(url), note: React.createElement('p', {'data-note': ''}, 'ログインなしでも購入できます')}, 'RESOLUTEを手に入れる')));
      for (let i = 0; i < 4; i++) await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
      return {dom, root, calls, went, posted};
    };
    const click = async (r, el) => { await React.act(async () => { el.dispatchEvent(new r.dom.window.MouseEvent('click', {bubbles: true, cancelable: true})); }); await React.act(async () => { await new Promise(res => setTimeout(res, 0)); }); };
    const r = await run({});
    // The purchase screen (見本の左): the tick, 「購入する」 and 「ログインなしでも購入できます」, no boxes.
    assert.deepEqual([...document.querySelector('#root').children].map(e => e.getAttribute('data-consent') !== null ? 'consent' : e.getAttribute('data-buy') ?? e.getAttribute('data-note')), ['consent', 'sheet', '']);
    assert.equal(document.querySelector('[data-buy]').textContent, '購入する');
    assert.equal(document.querySelector('[data-pay]'), null);
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await click(r, document.querySelector('[data-buy]'));
    assert.deepEqual([...document.querySelectorAll('[data-pay-sheet] [data-pay]')].map(b => b.getAttribute('data-pay')), ['card', 'paypal', 'bank']);
    await click(r, document.querySelector('[data-pay-sheet] [data-pay="bank"]'));
    assert.deepEqual(r.posted, [{action: 'https://credit.j-payment.co.jp/link/bankcheck', fields: {aid: '135796', cod: COD, jb: 'CAPTURE', am: '7980', tx: '0', sf: '0', exp: '20261216'}}]);
    assert.equal(JSON.parse(sessionStorage.getItem('tech-phase:card-checkout:v1')).kind, 'resolute-bank');
    assert.equal(r.calls.includes('/api/resolute/live-payments/card-orders') || r.calls.includes('/api/resolute/live-payments/orders'), false);
    await React.act(async () => r.root.unmount()); r.dom.window.close();
    // A bank order waiting for money: the same gold button, 「お振込のご案内を見る」, to お振込のご案内; no tick, no sheet, no new purchase.
    const w = await run({waiting: ID});
    const links = [...document.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href'), a.className]);
    assert.deepEqual(links, [['お振込のご案内を見る', `/resolute/bank?order=${ID}`, 'cta']]);
    assert.equal(document.querySelector('[data-pay]'), null); assert.equal(document.querySelector('[data-consent]'), null);
    await React.act(async () => w.root.unmount()); w.dom.window.close();
    // English: カード / PayPal only (the card row says the yen amount), never bank, never the guide.
    const e = await run({language: 'en', waiting: ID});
    assert.equal(document.querySelector('[data-buy]').textContent, 'Buy now');
    await React.act(async () => { document.querySelector('[data-consent] input').click(); });
    await click(e, document.querySelector('[data-buy]'));
    assert.deepEqual([...document.querySelectorAll('[data-pay-sheet] [data-pay]')].map(b => b.getAttribute('data-pay')), ['card', 'paypal']);
    assert.match(document.querySelector('[data-pay-sheet]').textContent, /Payment methodCardVISA・Mastercard・JCB・AMEX・DinersRenews automatically on the same card after one year\. The renewal payment is ¥5,980, or ¥3,980 for PRO members\. You can stop it on your account page until the day before\.¥(7,980|9,800)Charged in Japanese yen\. About \$(59|69); your card company sets the exact rate\.›PayPalPay with your PayPal accountDoesn’t renew automatically\. We’ll email you at least 30 days before it expires\.›/);
    assert.equal([...document.querySelectorAll('a')].some(a => a.textContent === 'お振込のご案内を見る'), false);
    await React.act(async () => e.root.unmount()); e.dom.window.close();
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('entry, checkout, PC menu and return pages lead a waiting bank order to お振込のご案内', () => {
  const entry = read('../app/resolute/page.tsx'), checkout = read('../app/resolute/checkout/page.tsx'), parts = read('../app/resolute/lp/parts.tsx'),
    pc = read('../app/resolute/lp/pc-buy.tsx'), billing = read('../app/research/account/billing/screen.tsx'), thanks = read('../app/resolute/thanks/screen.tsx');
  assert.match(entry, /if\(waiting\) redirect\(`\/resolute\/bank\?order=\$\{waiting\}`\);/);
  assert.match(checkout, /if\(waiting\) redirect\(`\/resolute\/bank\?order=\$\{waiting\}`\);/);
  assert.match(parts, /<PcBuy en=\{en\} className=\{s\.pcBuy\} label=\{en \? "Get RESOLUTE" : "RESOLUTEを手に入れる"\} \/>/);
  assert.match(pc, />お振込のご案内を見る<\/a>/);
  assert.match(billing, /if \(pending\.kind === "resolute-bank"\) \{ window\.location\.replace\(resoluteBankUrl\(pending\.id\)\); return; \}/);
  assert.match(thanks, /if \(next\.provider === "bank"\)/);
  // A-5 double-purchase guards on the web side: the checkout's bank button sends BANK_PENDING to 案内; the proxy refuses a bank order
  // from the owner / HQ accounts (they already have RESOLUTE) exactly like card and PayPal, and only for members allowed bank.
  const screen = read('../app/resolute/checkout/live-screen.tsx'), route = read('../app/api/resolute/live-payments/[...action]/route.ts');
  assert.match(screen, /if\(code==="BANK_PENDING"\)\{navigate\("\/resolute\/bank"\);return;\}/);
  assert.match(route, /if \(path === "bank-orders" && !bankCheckoutAllowed\(process\.env, userId\)\)/);
  assert.match(route, /\(route === "orders" \|\| route === "card-orders" \|\| route === "bank-orders"\) && userId\) \{\n\s+if \(isOwnerAccount\(userId\) \|\| isHqAuditAccount\(userId\)\) return Response\.json\(\{ error: "ALREADY_PURCHASED" \}/);
  const css = read('../app/resolute/lp/lp.module.css');
  assert.match(css, /\.pcBuy \{[^}]*white-space:nowrap/);
});

test('the one-off migration job for 036: off by default, scope checks, one transaction, verify; output names and codes only', async t => {
  assert.deepEqual(await apply.main({}), {event: 'RESOLUTE_BANK_ORDERS_APPLY_DISABLED'});
  for (const [url, code] of [['postgres://admin:x@db.example.com:5432/resolute', 'URL_HOST'], ['postgres://admin:x@postgres.railway.internal:5432/other', 'URL_DATABASE'],
    ['postgres://resolute_payment_live_writer:x@postgres.railway.internal:5432/resolute', 'SCOPED_ROLE'], ['nope', 'URL_UNREADABLE']])
    await assert.rejects(apply.main({RESOLUTE_APPLY_BANK_ORDERS: 'apply', RESOLUTE_APPLY_DB_URL: url}), e => e.code === code);
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql', '025_auto_renewal.sql'])
    await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const client = {query: (sql, params) => params ? db.query(sql, params) : db.exec(sql).then(r => r.at(-1) ?? {rows: []})};
  assert.deepEqual(await apply.applyBankOrders(client), {bankOrders: true, cancelTrigger: true, writerGrant: true});
  assert.deepEqual(await apply.applyBankOrders(client), {bankOrders: true, cancelTrigger: true, writerGrant: true}, 're-running is harmless');
  assert.deepEqual(apply.failureLine(new apply.ApplyError('verify', 'NOT_APPLIED')), {event: 'RESOLUTE_BANK_ORDERS_APPLY_FAILED', step: 'verify', code: 'NOT_APPLIED'});
});

test('quote helper reachable (policy unchanged): bank orders are priced like card, in yen', () => {
  const qte = quote('initial', 'ja', {pro: false, proUntil: null}, {use: false}, Date.parse('2026-12-20T03:00:00Z'));
  assert.equal(qte.minor, 7980); assert.equal(qte.currency, 'JPY');
});
