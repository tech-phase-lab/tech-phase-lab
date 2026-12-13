// RESOLUTE bought by card renews every year by ROBOT PAYMENT's automatic billing (owner order Dec 13). PayPal and bank transfer
// stay without automatic renewal. Ledger: db/resolute/041_card_renewal.sql; engine, card-renewal-store, renewal job, receipt mails,
// account page and the owner's buyer sheet.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/resolute-api/payments/robot-payment.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';
import {renewalStore} from '../services/resolute-api/payments/renewal-store.mjs';
import {cardRenewalStore, cardNoticeKey} from '../services/resolute-api/payments/card-renewal-store.mjs';
import {cardRenewalMessage, renewalJob} from '../services/resolute-api/payments/renewal.mjs';
import {guestIdentity} from '../services/resolute-api/payments/guest.mjs';
import {recoveryMail} from '../services/resolute-api/payments/recovery.mjs';
import {memberReceiptMail} from '../services/resolute-api/payments/member-receipt-mail.mjs';
import {buyerRow} from '../services/resolute-api/buyer-list.mjs';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {cardCheckoutAllowed} from '../lib/membership/card-payment.ts';
import * as apply from '../scripts/resolute/apply-card-renewal.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
// The account page's reader, loaded as the account page tests load account-data.ts.
const {readResoluteRenewal} = (() => {
  const out = ts.transpileModule(read('../app/research/account/account-data.ts'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  const mod = {exports: {}};
  new Function('require', 'module', 'exports', out)(id => id === '@/lib/research/display-time' ? require('../lib/research/display-time.ts') : require(id), mod, mod.exports);
  return mod.exports;
})();
const kick = fields => new URLSearchParams(fields).toString();
const sha = s => createHash('sha256').update(s).digest('hex');
const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const PRO_UNTIL = '2027-12-31T00:00:00.000Z';
const account = (id, {email = `${id.toLowerCase()}@example.test`, pro = false} = {}) => ({id, primaryEmailAddressId: 'e1',
  emailAddresses: [{id: 'e1', emailAddress: email, verification: {status: 'verified'}}], privateMetadata: pro ? {plan: 'pro', proExpiresAt: PRO_UNTIL} : {}});
const body = (extra = {}) => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, ...extra});
const paid = (cod, extra = {}) => ({gid: '8001', rst: '1', ap: 'TestMod', ec: '', god: '1', cod, am: '7980', tx: '0', sf: '0', ta: '7980', acid: '7001', actp: '8', acam: '5980', ...extra});
const auto = (cod, extra = {}) => ({gid: '9001', rst: '1', ap: 'TestMod', ec: '', god: '1', cod, acid: '7001', am: '5980', tx: '0', sf: '0', ta: '5980', ...extra});
const guest = () => guestIdentity(sha(randomUUID()));

async function ledger(t, {card = true, buyerList = true} = {}) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  await db.exec('CREATE ROLE resolute_api_reader NOLOGIN');
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql',
    '025_auto_renewal.sql', '034_member_receipt_queue.sql', '036_bank_orders.sql', '037_guest_card_buyers.sql', ...(buyerList ? ['039_buyer_list_reader.sql'] : []),
    ...(card ? ['041_card_renewal.sql'] : [])]) await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})};
  const store = paymentStore(pool, {environment: 'live'});
  return {db, query, pool, store, renewals: renewalStore(pool, store, {environment: 'live'}), cards: cardRenewalStore(pool, store)};
}
const audits = async (query, id) => (await query(`SELECT code FROM resolute_payments_live.audit WHERE order_id=$1 ORDER BY id`, [id])).rows.map(r => r.code);
function engineFor(l, {clock, users = {}, cardOn = true, api = null, allowGuest = true}) {
  return paymentEngine({store: l.store, paypal: {get: async () => assert.fail('no PayPal call'), create: async () => assert.fail('no PayPal order')}, environment: 'live', merchantId: 'M',
    getUser: async id => users[id] ?? account(id), now: () => clock.at, allowGuest: () => allowGuest, card: rp.robotPaymentConfig(ON), renewals: l.renewals,
    cardRenewals: l.cards, cardAutoRenewal: () => cardOn, cardApi: api, recovery: null});
}

test('ROBOT PAYMENT fields: the RESOLUTE first purchase registers yearly automatic billing; notices keep the amount; the two copies stay equal', () => {
  assert.equal(read('../services/resolute-api/payments/robot-payment.mjs'), read('../services/tech-phase-billing/robot-payment.mjs'));
  const config = rp.robotPaymentConfig(ON), id = '12345678-1234-4234-8234-123456789abc';
  const form = rp.resoluteAutoFormFields(config, {id, minor: 7980, renewalMinor: 3980, renewalAt: '2027-12-19T16:30:00.000Z', email: 'm@example.com', language: 'en'});
  assert.deepEqual(form.fields, {aid: '135796', jb: 'CAPTURE', cod: 'R12345678123442348234123456789abc', inm: 'RESOLUTE', em: 'm@example.com', lang: 'en',
    am: '7980', tx: '0', sf: '0', actp: '8', acam: '3980', actx: '0', acsf: '0', ac4: '2027/12/20'}, 'ac4 is the renewal day in Japan time');
  assert.throws(() => rp.resoluteAutoFormFields(config, {id, minor: 7980, renewalMinor: 0, renewalAt: '2027-12-20T03:00:00Z'}), /INVALID_AMOUNT/);
  assert.throws(() => rp.resoluteAutoFormFields(rp.robotPaymentConfig({}), {id, minor: 7980, renewalMinor: 5980, renewalAt: '2027-12-20T03:00:00Z'}), /CARD_DISABLED/);
  const cod = form.fields.cod;
  // A paid RESOLUTE card payment keeps the address even with automatic billing (a guest's only address); PRO never does.
  assert.equal(rp.parseKickback('payment', new URLSearchParams(paid(cod, {em: 'g@example.com'}))).email, 'g@example.com');
  assert.equal('email' in rp.parseKickback('payment', new URLSearchParams(paid('P' + cod.slice(1), {em: 'g@example.com'}))), false);
  // Automatic-billing notices: the charged amount (ta) when sent, null otherwise; outcomes as for PRO.
  assert.equal(rp.parseKickback('auto', new URLSearchParams(auto(cod))).total, 5980);
  assert.equal(rp.parseKickback('auto', new URLSearchParams({gid: '1', rst: '4', cod, acid: '7001'})).total, null);
  assert.deepEqual(['1', '3', '5', '2', '4'].map(rst => rp.kickbackOutcome(rp.parseKickback('auto', new URLSearchParams(auto(cod, {rst}))))),
    ['renewed', 'retrying', 'retrying', 'stopped-after-failure', 'stopped']);
});

test('switch off: a card first purchase stays a one-time payment; switch on without 041: refused, nothing created', async t => {
  const clock = {at: Date.parse('2026-12-20T03:00:00Z')};
  const l = await ledger(t);
  const off = await engineFor(l, {clock, cardOn: false}).cardCreate('user_Off1', body());
  for (const f of ['actp', 'acam', 'ac4']) assert.equal(off.form.fields[f], undefined);
  assert.equal(off.quote.cardRenewal, undefined); assert.equal(off.cardRenewal, undefined);
  const bare = await ledger(t, {card: false});
  await assert.rejects(engineFor(bare, {clock}).cardCreate('user_NoTable1', body()), /PAYMENT_DISABLED/);
  assert.equal((await bare.query('SELECT count(*)::int AS n FROM resolute_payments_live.orders')).rows[0].n, 0);
  // PayPal never asks to save a payment method while its own flag is off, whatever the card switch says.
  const engine = read('../services/resolute-api/payments/engine.mjs');
  assert.match(engine, /if\(renewals && autoRenewal\(\) && !isGuest\(userId\) && order\.quote\.kind === 'initial'\) order=await renewals\.offer\(order\);/);
});

test('member, card: form with yearly billing at the renewal fee → paid and enrolled → yearly charge recorded → retry, stop and the account page', async t => {
  const clock = {at: Date.parse('2026-12-20T03:00:00Z')};
  const l = await ledger(t), users = {user_Pro1: account('user_Pro1', {pro: true})};
  const engine = engineFor(l, {clock, users});
  // A PRO member registers the member renewal fee (3,980円); a FREE member the standard one (5,980円).
  const pro = await engine.cardCreate('user_Pro1', body());
  assert.equal(pro.form.fields.acam, '3980'); assert.deepEqual(pro.cardRenewal, {minor: 3980, at: '2027-12-20T03:00:00.000Z'});
  const order = await engine.cardCreate('user_Card1', body());
  assert.equal(order.quote.minor, 7980); assert.deepEqual(order.quote.cardRenewal, {minor: 5980});
  assert.deepEqual([order.form.fields.am, order.form.fields.actp, order.form.fields.acam, order.form.fields.ac4], ['7980', '8', '5980', '2027/12/20']);
  const cod = order.form.fields.cod;
  // The first payment's notice carries 自動課金番号 (acid): the plan is kept, once.
  assert.deepEqual(await engine.cardKickback('payment', kick(paid(cod))), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('payment', kick(paid(cod))), {result: 'duplicate'});
  const plan = await l.cards.byOrder(order.orderId);
  assert.equal(plan.state, 'active'); assert.equal(plan.rp_gid, '8001'); assert.equal(plan.rp_acid, '7001'); assert.equal(plan.card_minor, 5980);
  assert.equal(plan.next_renewal_at, '2027-12-20T03:00:00.000Z'); assert.equal(plan.user_id, 'user_Card1');
  assert.ok((await audits(l.query, order.orderId)).includes('CARD_AUTO_RENEWAL_ENROLLED'));
  // Account page: card renewal on, fee and numbers; the deletion check reads 'active'.
  const view = await engine.autoRenewal('user_Card1');
  assert.deepEqual({available: view.available, enabled: view.enabled, state: view.state, method: view.method, amount: view.card.amount, stopUrl: view.card.stopUrl},
    {available: true, enabled: true, state: 'active', method: 'card', amount: 5980, stopUrl: 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796'});
  // No renewal by hand while the card renews it (no double charge for the same year).
  await assert.rejects(engine.cardCreate('user_Card1', body({kind: 'renewal'})), /CARD_AUTO_RENEWAL_ACTIVE/);
  await assert.rejects(engine.create('user_Card1', body({kind: 'renewal'})), /CARD_AUTO_RENEWAL_ACTIVE/);
  // A notice for another automatic billing number is refused; the renewal day comes: ROBOT PAYMENT charged 5,980円.
  await assert.rejects(engine.cardKickback('auto', kick(auto(cod, {acid: '7999'}))), /ORDER_NOT_FOUND/);
  clock.at = Date.parse('2027-12-19T21:00:00Z'); // 06:00 JST on the renewal day
  assert.deepEqual(await engine.cardKickback('auto', kick(auto(cod))), {result: 'processed'});
  assert.deepEqual(await engine.cardKickback('auto', kick(auto(cod))), {result: 'duplicate'});
  const renewal = (await l.query(`SELECT * FROM resolute_payments_live.orders WHERE quote->>'renewalOf'=$1`, [order.orderId])).rows;
  assert.equal(renewal.length, 1); assert.equal(renewal[0].state, 'paid'); assert.equal(renewal[0].capture_id, 'RP9001');
  assert.equal(renewal[0].quote.kind, 'renewal'); assert.equal(renewal[0].quote.minor, 5980); assert.equal(renewal[0].quote.provider, 'robotpayment');
  const grant = (await l.query('SELECT starts_at,expires_at FROM resolute_payments_live.grants WHERE order_id=$1', [renewal[0].id])).rows[0];
  assert.equal(new Date(grant.starts_at).toISOString(), '2027-12-20T03:00:00.000Z', 'the new year starts where the first ends');
  assert.equal(new Date(grant.expires_at).toISOString(), '2028-12-20T03:00:00.000Z');
  assert.equal((await l.cards.byOrder(order.orderId)).next_renewal_at, '2028-12-20T03:00:00.000Z');
  assert.equal((await l.query('SELECT count(*)::int AS n FROM resolute_payments_live.member_receipts WHERE order_id=$1', [renewal[0].id])).rows[0].n, 1, 'renewal receipt queued');
  // Next year the charge fails: ROBOT PAYMENT retries (account page shows it), then stops after failures.
  clock.at = Date.parse('2028-12-19T21:00:00Z');
  assert.deepEqual(await engine.cardKickback('auto', kick(auto(cod, {gid: '9002', rst: '3', ec: 'G12'}))), {result: 'processed'});
  const retry = await engine.autoRenewal('user_Card1');
  assert.equal(retry.card.retrying, true); assert.equal(retry.state, 'active');
  assert.equal(retry.card.changeUrl, 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/update?aid=135796');
  assert.deepEqual(await engine.cardKickback('auto', kick(auto(cod, {gid: '9003', rst: '2', ec: 'G12'}))), {result: 'processed'});
  const failed = await engine.autoRenewal('user_Card1');
  assert.deepEqual({available: failed.available, state: failed.state}, {available: false, state: 'failed'});
  assert.ok((await audits(l.query, order.orderId)).includes('CARD_AUTO_RENEWAL_FAILED'));
  // Failed for good: renewing by hand is open again.
  const byHand = await engine.cardCreate('user_Card1', body({kind: 'renewal'}));
  assert.equal(byHand.quote.kind, 'renewal'); assert.equal(byHand.quote.cardRenewal, undefined, 'a renewal by hand is a one-time card payment');
  assert.equal(byHand.form.fields.actp, undefined);
});

test('stopping card renewal: link method (ROBOT PAYMENT stop form until its notice) and stop API (at once)', async t => {
  const clock = {at: Date.parse('2026-12-20T03:00:00Z')};
  const l = await ledger(t), stops = [];
  const link = engineFor(l, {clock});
  const a = await link.cardCreate('user_Link1', body());
  await link.cardKickback('payment', kick(paid(a.form.fields.cod)));
  const asked = await link.setAutoRenewal('user_Link1', {enabled: false});
  // Not stopped until ROBOT PAYMENT says so: the row says 停止の手続き中 with the form and both numbers; the deletion check still sees 'active'.
  assert.deepEqual({enabled: asked.enabled, state: asked.state, stopRequested: asked.card.stopRequested, payment: asked.card.paymentNumber, acid: asked.card.autoChargeNumber, api: asked.card.stopApi},
    {enabled: true, state: 'active', stopRequested: true, payment: '8001', acid: '7001', api: false});
  // The member changes their mind before finishing the form: it simply stays on.
  assert.equal((await link.setAutoRenewal('user_Link1', {enabled: true})).card.stopRequested, false);
  await link.setAutoRenewal('user_Link1', {enabled: false});
  assert.deepEqual(await link.cardKickback('auto', kick(auto(a.form.fields.cod, {gid: '8001', rst: '4'}))), {result: 'processed'});
  const done = await link.autoRenewal('user_Link1');
  assert.deepEqual({available: done.available, enabled: done.enabled, state: done.state, stopUrl: done.card.stopUrl}, {available: false, enabled: false, state: 'stopped', stopUrl: null});
  assert.equal((await l.cards.byOrder(a.orderId)).end_reason, 'STOPPED_BY_MEMBER');
  await assert.rejects(link.setAutoRenewal('user_Link1', {enabled: true}), /AUTO_RENEWAL_UNAVAILABLE/, 'a stopped card billing is registered again only by a new card payment');
  // Stop API through the registered-IP transport: stopped at once, with the plan's automatic billing number.
  const api = engineFor(l, {clock, api: {available: true, stopAutoBilling: async acid => { stops.push(acid); return 'OK'; }}});
  const b = await api.cardCreate('user_Api1', body());
  await api.cardKickback('payment', kick(paid(b.form.fields.cod, {gid: '8002', acid: '7002'})));
  const stopped = await api.setAutoRenewal('user_Api1', {enabled: false});
  assert.deepEqual(stops, ['7002']); assert.equal(stopped.state, 'stopped'); assert.equal(stopped.enabled, false);
  // A charge that still arrives after a stop the member asked for is recorded and flagged for the owner (refund by hand).
  const c = await link.cardCreate('user_Late1', body());
  await link.cardKickback('payment', kick(paid(c.form.fields.cod, {gid: '8003', acid: '7003'})));
  await link.setAutoRenewal('user_Late1', {enabled: false});
  clock.at = Date.parse('2027-12-19T21:00:00Z');
  assert.deepEqual(await link.cardKickback('auto', kick(auto(c.form.fields.cod, {gid: '9103', acid: '7003'}))), {result: 'processed'});
  assert.ok((await audits(l.query, c.orderId)).includes('CARD_RENEWAL_CHARGED_AFTER_STOP'));
});

test('guest card buyer: registered too; address kept; receipt names the stop form and numbers; the plan follows the claim; unclaimed renewal goes to the owner', async t => {
  const clock = {at: Date.parse('2026-12-20T03:00:00Z')};
  const l = await ledger(t);
  const engine = engineFor(l, {clock});
  const g = guest(), order = await engine.cardCreate(g, body({language: 'en'}));
  assert.deepEqual([order.form.fields.actp, order.form.fields.acam, order.form.fields.lang], ['8', '5980', 'en']);
  assert.deepEqual(await engine.cardKickback('payment', kick(paid(order.form.fields.cod, {em: 'Guest@example.com'}))), {result: 'processed'});
  assert.equal((await l.query('SELECT email FROM resolute_payments_live.guest_card_buyers WHERE order_id=$1', [order.orderId])).rows[0].email, 'Guest@example.com');
  const plan = await l.cards.byOrder(order.orderId);
  assert.equal(plan.user_id, g); assert.equal(plan.language, 'en'); assert.equal(plan.next_renewal_at, '2027-12-20T03:00:00.000Z');
  // The guest receipt: automatic renewal, the fee, and ROBOT PAYMENT's stop form with both numbers (no account yet).
  const row = await l.store.get(order.orderId);
  const mail = recoveryMail(row, 'token', 'https://techphase.app', {plan, storeId: '135796'});
  assert.match(mail.text, /You paid by card, so they renew automatically on the same card after one year\. The renewal payment is ¥5,980\./);
  assert.match(mail.text, /auto-charge\/stop\?aid=135796\nPayment number: 8001\nAutomatic billing number: 7001/);
  const ja = recoveryMail({...row, quote: {...row.quote, pageLanguage: 'ja'}}, 'token', 'https://techphase.app', {plan, storeId: '135796'});
  assert.match(ja.text, /カードでお支払いいただいたので、1年後に同じカードで自動的に更新されます。更新時のお支払いは5,980円です。/);
  assert.match(ja.text, /決済番号：8001\n自動課金番号：7001/);
  // Unclaimed at the renewal day: nothing to extend. Recorded and flagged for the owner; the plan waits for review.
  const g2 = guest(), o2 = await engine.cardCreate(g2, body());
  await engine.cardKickback('payment', kick(paid(o2.form.fields.cod, {gid: '8102', acid: '7102', em: 'other@example.com'})));
  clock.at = Date.parse('2027-12-19T21:00:00Z');
  assert.deepEqual(await engine.cardKickback('auto', kick(auto(o2.form.fields.cod, {gid: '9102', acid: '7102'}))), {result: 'processed'});
  assert.equal((await l.cards.byOrder(o2.orderId)).state, 'review');
  assert.ok((await audits(l.query, o2.orderId)).includes('CARD_RENEWAL_GUEST_UNCLAIMED'));
  // Claimed: the plan is the member's (the order's user_id), shown on their account page.
  clock.at = Date.parse('2026-12-21T03:00:00Z');
  await l.query(`UPDATE resolute_payments_live.orders SET user_id=$2 WHERE id=$1`, [order.orderId, 'user_Claimed1']);
  const view = await engine.autoRenewal('user_Claimed1');
  assert.equal(view.method, 'card'); assert.equal(view.enabled, true);
});

test('renewal job: card e-mails (30 days before, retry, failed), HQ addresses skipped, no PayPal charge while its switch is off, the owner\'s checks', async t => {
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const l = await ledger(t);
  const users = {user_Member1: account('user_Member1', {email: 'member@example.com'}), user_Hq1: account('user_Hq1', {email: 'hq-member-07@techphase.app'}),
    user_Pro2: account('user_Pro2', {email: 'pro@example.com'})};
  const engine = paymentEngine({store: l.store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => users[id] ?? account(id), now: () => clock,
    allowGuest: () => true, card: rp.robotPaymentConfig(ON), renewals: l.renewals, cardRenewals: l.cards, cardAutoRenewal: () => true});
  const buy = async (who, n, em) => { const o = await engine.cardCreate(who, body()); await engine.cardKickback('payment', kick(paid(o.form.fields.cod, {gid: `80${n}`, acid: `70${n}`, ...(em ? {em} : {})}))); return o; };
  const member = await buy('user_Member1', 1), hq = await buy('user_Hq1', 2), g = await buy(guest(), 3, 'guest@example.com'), pro = await buy('user_Pro2', 4);
  // A PayPal member (no card plan) whose alerts also end: the renew-by-hand notice, as before.
  void hq; void g;
  const sent = [];
  const mail = {send: async (key, to, message) => { sent.push({key, to, ...message}); return 'id'; }};
  const job = () => renewalJob({store: l.store, renewals: l.renewals, paypal: {charge: async () => assert.fail('no PayPal charge while its switch is off')}, merchantId: 'M',
    getUser: async id => users[id] ?? account(id), mail, now: () => clock, enabled: true, charge: false, cardRenewals: l.cards, storeId: '135796'})();
  // After purchase, the PRO member stops being PRO: the registered fee (5,980円) is what the terms say for them at renewal.
  users.user_Pro2 = account('user_Pro2', {email: 'pro@example.com', pro: true});
  clock = Date.parse('2027-11-25T03:00:00Z'); // 25 days before the renewal day
  const report = await job();
  assert.equal(report.charge, false); assert.equal(report.cardNotices, 3); assert.equal(report.cardSkipped, 1, 'hq-member-07@techphase.app gets none');
  assert.equal(report.cardPriceDiffers, 1, 'the PRO member: the terms say 3,980円, ROBOT PAYMENT holds 5,980円 → owner told');
  assert.ok((await audits(l.query, pro.orderId)).includes('CARD_RENEWAL_PRICE_DIFFERS'));
  const toMember = sent.find(m => m.to === 'member@example.com');
  assert.equal(toMember.subject, 'RESOLUTE 通知機能の自動更新のお知らせ');
  assert.match(toMember.text, /^12月20日に、RESOLUTEの通知機能を1年分自動で更新します。\n更新料5,980円を、ご登録のカードでお支払いいただきます。\n停止をご希望の方は、更新日の前日までにお手続きください。/);
  assert.match(toMember.text, /アカウント画面から止められます。\nhttps:\/\/techphase\.app\/research\/account/);
  assert.match(toMember.text, /auto-charge\/stop\?aid=135796\n決済番号：801\n自動課金番号：701$/);
  const toGuest = sent.find(m => m.to === 'guest@example.com');
  assert.ok(toGuest && !toGuest.text.includes('アカウント画面から止められます'), 'a buyer without an account gets the stop form only');
  assert.match(sent.find(m => m.to === 'pro@example.com').text, /更新料3,980円/);
  assert.equal((await job()).cardNotices, 0, 'once');
  // The renew-by-hand notice never goes to a buyer whose card renews.
  assert.equal(sent.filter(m => m.subject === 'RESOLUTE 通知機能の更新のお知らせ').length, 0);
  // Retry and failure e-mails.
  clock = Date.parse('2027-12-20T00:00:00Z');
  await engine.cardKickback('auto', kick(auto(member.form.fields.cod, {gid: '9201', rst: '3', acid: '701'})));
  await job();
  assert.match(sent.at(-1).text, /7日後に、同じカードでもう一度お支払いを試みます。/);
  assert.match(sent.at(-1).text, /auto-charge\/update\?aid=135796/);
  await engine.cardKickback('auto', kick(auto(member.form.fields.cod, {gid: '9202', rst: '2', acid: '701'})));
  await job();
  assert.equal(sent.at(-1).subject, 'RESOLUTE 通知機能を自動で更新できませんでした');
  // A renewal day passed with no notice from ROBOT PAYMENT at all: flagged for the owner, once.
  clock = Date.parse('2027-12-23T03:00:00Z');
  const late = await job();
  assert.ok(late.cardOverdue >= 1);
  assert.ok((await audits(l.query, pro.orderId)).includes('CARD_RENEWAL_NOT_NOTIFIED'));
  // Notice keys hold no address.
  assert.match(cardNoticeKey(member.orderId, '2027-12-20T03:00:00.000Z', 'upcoming_card'), /^[a-f0-9]{32}$/);
});

test('renewal notices go out with every charging switch off: a card buyer without automatic billing gets the renew-by-hand notice (audit 1213 #2)', async t => {
  let clock = Date.parse('2026-12-20T03:00:00Z');
  const l = await ledger(t);
  const users = {user_Off2: account('user_Off2', {email: 'off@example.com'}), user_Off3: account('user_Off3', {email: 'off3@example.com'})};
  const engine = paymentEngine({store: l.store, paypal: {}, environment: 'live', merchantId: 'M', getUser: async id => users[id] ?? account(id), now: () => clock,
    allowGuest: () => true, card: rp.robotPaymentConfig(ON), renewals: l.renewals, cardRenewals: l.cards, cardAutoRenewal: () => false});
  for (const [who, gid] of [['user_Off2', '8301'], ['user_Off3', '8302']]) {
    const o = await engine.cardCreate(who, body());
    await engine.cardKickback('payment', kick(paid(o.form.fields.cod, {gid, acid: ''})));
  }
  const sent = [];
  const mail = {send: async (key, to, message) => { sent.push({key, to, ...message}); return 'id'; }};
  const job = () => renewalJob({store: l.store, renewals: l.renewals, paypal: {charge: async () => assert.fail('no charge')}, merchantId: 'M',
    getUser: async id => users[id] ?? account(id), mail, now: () => clock, enabled: true, charge: false, cardRenewals: l.cards, storeId: '135796'})();
  clock = Date.parse('2027-11-19T03:00:00Z');
  assert.equal((await job()).notices, 0, 'not before 30 days');
  clock = Date.parse('2027-11-25T03:00:00Z');
  const report = await job();
  assert.equal(report.notices, 2); assert.equal(report.noticeErrors, 0); assert.equal(report.cardNotices, 0);
  assert.equal(sent.find(m => m.to === 'off@example.com').text, '12月20日でRESOLUTEの通知機能のご利用期間が終わります。続けてご利用の方は、アカウント画面から更新のお手続きをお願いします。');
  assert.equal((await job()).notices, 0, 'once');
});

test('renewal job without the card ledger: nothing breaks; worker switches: PayPal charging only with its own flag', async t => {
  const l = await ledger(t, {card: false});
  const report = await renewalJob({store: l.store, renewals: l.renewals, paypal: {}, merchantId: 'M', getUser: async id => account(id), mail: null,
    now: () => Date.parse('2027-01-01T00:00:00Z'), enabled: true, charge: false, cardRenewals: l.cards, storeId: '135796'})();
  assert.equal(report.errors, 0); assert.equal(report.cardNotices, 0);
  const worker = read('../services/resolute-api/payments/renewal-worker.mjs');
  // The renewal e-mails do not wait for a charging switch (audit resolute-promise-1213 #2): only live payments gate the run.
  assert.match(worker, /if \(env\.RESOLUTE_PAYPAL_LIVE_ENABLED !== 'true'\) \{\n\s+console\.log\(JSON\.stringify\(\{ enabled: false \}\)\);/);
  assert.doesNotMatch(worker, /!paypalCharging && !cardRenewal/);
  assert.match(worker, /enabled: true, charge: paypalCharging,/);
  assert.match(worker, /cardRenewals: card\.storeId \? cardRenewalStore\(pool, store\) : null, storeId: card\.storeId/);
  const renewal = read('../services/resolute-api/payments/renewal.mjs');
  assert.match(renewal, /for \(const c of charge \? await renewals\.openCharges\(\) : \[\]\) \{/);
  assert.match(renewal, /for \(const p of charge \? await renewals\.plansDue\(time\) : \[\]\) \{/);
  assert.throws(() => cardRenewalMessage('upcoming_card', 'ja', '2027-12-20T03:00:00Z', {price: '5,980円', gid: 'x', acid: '1', storeId: '135796'}), /numbers required/);
});

test('member receipt: card = automatic renewal with the day and the fee; PayPal and bank = none, an e-mail 30 days before', () => {
  const base = {id: '12345678-1234-4234-8234-123456789abc', paid_at: '2026-12-20T03:00:00.000Z'};
  const card = memberReceiptMail({...base, quote: {kind: 'initial', currency: 'JPY', value: '7980', minor: 7980, provider: 'robotpayment', pageLanguage: 'ja', cardRenewal: {minor: 5980}}}, 'https://techphase.app');
  assert.match(card.text, /カードでお支払いいただいたので、2027年12月20日に同じカードで自動的に更新されます。更新時のお支払いは5,980円です。更新日の30日前にメールでご案内します。更新日の前日まで、アカウントページから止められます。/);
  const paypal = memberReceiptMail({...base, quote: {kind: 'initial', currency: 'JPY', value: '7980', minor: 7980, language: 'ja'}}, 'https://techphase.app');
  assert.match(paypal.text, /PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内します。/);
  const bank = memberReceiptMail({...base, quote: {kind: 'initial', currency: 'JPY', value: '7980', minor: 7980, provider: 'robotpayment-bank', language: 'ja'}}, 'https://techphase.app');
  assert.match(bank.text, /自動では更新されません。/);
  const en = memberReceiptMail({...base, quote: {kind: 'initial', currency: 'JPY', value: '7980', minor: 7980, provider: 'robotpayment', pageLanguage: 'en', cardRenewal: {minor: 5980}}}, 'https://techphase.app');
  assert.match(en.text, /You paid by card, so your alerts renew automatically on the same card on December 20, 2027\. The renewal payment is ¥5,980\./);
  const guestPaypal = recoveryMail({...base, quote: {kind: 'initial', currency: 'JPY', value: '7980', minor: 7980, language: 'ja'}}, 'tok', 'https://techphase.app');
  assert.match(guestPaypal.text, /PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内しますので、続けて使う方だけ更新してください。/);
  assert.ok(!guestPaypal.text.includes('お支払いはPayPal'));
});

test('account page reader, buyer sheet words, migration 041 and its one-off job', async t => {
  assert.equal(readResoluteRenewal({sandbox: true, available: true}), null);
  assert.deepEqual(readResoluteRenewal({sandbox: false, available: true, enabled: true}), {available: true, enabled: true, card: null});
  const card = readResoluteRenewal({sandbox: false, available: true, enabled: true, method: 'card', card: {amount: 5980, retrying: false, stopRequested: true,
    paymentNumber: '8001', autoChargeNumber: '7001', stopUrl: 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796', changeUrl: 'https://evil.example/x'}});
  assert.deepEqual(card.card, {amount: 5980, retrying: false, stopRequested: true, paymentNumber: '8001', autoChargeNumber: '7001',
    stopUrl: 'https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796', changeUrl: null});
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /\{!\(renewal\?\.available && renewal\.card\) && <Link/, 'no renew-by-hand button while the card renews');
  assert.ok(view.includes('function ResoluteCardRenewalRows('));
  // Buyer sheet: the card plan's state in the same column.
  const row = s => buyerRow({order_id: 'o', member_id: 'user_A', kind: 'initial', price_class: 'launch', currency: 'JPY', minor: 7980, provider: 'robotpayment',
    order_state: 'paid', paid_at: '2026-12-20T03:00:00Z', access_until: '2027-12-20T03:00:00Z', grant_state: 'active', renewal_state: s}).autoRenewal;
  assert.deepEqual(['card_active', 'card_retrying', 'card_stop_requested', 'card_stopped', 'card_failed', 'card_review', 'active'].map(row),
    ['カード自動更新オン', 'カード自動更新：決済失敗・再課金待ち', 'カード自動更新：停止手続き中', 'カード自動更新停止', 'カード自動更新失敗（更新できず）', 'カード自動更新（要確認）', '自動更新オン']);
  // 041 on a database with 039: same view columns, renewal_state from the card plan.
  const l = await ledger(t);
  const clock = {at: Date.parse('2026-12-20T03:00:00Z')}, engine = engineFor(l, {clock});
  const o = await engine.cardCreate('user_Sheet1', body());
  await engine.cardKickback('payment', kick(paid(o.form.fields.cod)));
  const listed = (await l.query('SELECT renewal_state FROM resolute_payments_live.buyer_list WHERE order_id=$1', [o.orderId])).rows[0];
  assert.equal(listed.renewal_state, 'card_active');
  const cols = (await l.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='resolute_payments_live' AND table_name='buyer_list' ORDER BY ordinal_position`)).rows.map(r => r.column_name);
  assert.equal(cols.at(-1), 'renewal_state'); assert.equal(cols.length, 20);
  // Safe to run twice.
  await l.db.exec(await readFile(new URL('../db/resolute/041_card_renewal.sql', import.meta.url), 'utf8'));
  const sql = read('../db/resolute/041_card_renewal.sql');
  assert.ok(!/card_number|cvc|expiry|token/i.test(sql.replace(/--.*$/gm, '')), 'no card data');
  assert.match(read('../services/resolute-live-db-setup/Dockerfile'), /scripts\/resolute\/apply-card-renewal\.mjs/);
  assert.match(read('../services/resolute-live-db-setup/Dockerfile'), /db\/resolute\/041_card_renewal\.sql/);
  // The one-off job: off by default; scope checks; output names and codes only.
  assert.deepEqual(await apply.main({}), {event: 'RESOLUTE_CARD_RENEWAL_APPLY_DISABLED'});
  await assert.rejects(apply.main({RESOLUTE_APPLY_CARD_RENEWAL: 'apply', RESOLUTE_APPLY_DB_URL: 'postgres://u:p@example.com/resolute'}), err => err.step === 'scope' && err.code === 'URL_HOST');
  await assert.rejects(apply.main({RESOLUTE_APPLY_CARD_RENEWAL: 'apply', RESOLUTE_APPLY_DB_URL: 'postgres://resolute_payment_live_writer:p@postgres.railway.internal/resolute'}), err => err.code === 'SCOPED_ROLE');
  const fresh = await ledger(t, {card: false});
  const checks = await apply.applyCardRenewal({query: (q, p) => p ? fresh.db.query(q, p) : fresh.db.exec(q).then(r => r.at(-1) ?? {rows: []})});
  assert.deepEqual(checks, {cardRenewalPlans: true, cardRenewalEvents: true, cardRenewalNotices: true, writerGrant: true, buyerListCard: true});
  assert.deepEqual(apply.failureLine(new apply.ApplyError('migrate', '42P01')), {event: 'RESOLUTE_CARD_RENEWAL_APPLY_FAILED', step: 'migrate', code: '42P01'});
});

test('owner accounts keep full access: card checkout for both owner accounts in every mode; nothing here restricts them', () => {
  const env = {...ON, ROBOT_PAYMENT_TESTER_IDS: 'user_Tester1'};
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(cardCheckoutAllowed(env, owner), true);
  // The web proxy still answers the owner's own RESOLUTE purchase as already purchased (the owner has RESOLUTE without buying).
  assert.match(read('../app/api/resolute/live-payments/[...action]/route.ts'), /if \(isOwnerAccount\(userId\) \|\| isHqAuditAccount\(userId\)\) return Response\.json\(\{ error: "ALREADY_PURCHASED" \}/);
});
