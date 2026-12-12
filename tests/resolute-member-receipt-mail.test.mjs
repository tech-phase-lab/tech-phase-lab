// Purchase confirmation email for signed-in RESOLUTE members (owner, Dec 5: 「ログインするとなぜメールが届かないんだ？」).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { paymentStore } from '../services/resolute-api/payments/store.mjs';
import { paymentEngine } from '../services/resolute-api/payments/engine.mjs';
import { guestIdentity } from '../services/resolute-api/payments/guest.mjs';
import { quote } from '../services/resolute-api/payments/policy.mjs';
import { memberReceiptMail, memberReceiptWorker, MEMBER_RECEIPT_WINDOW } from '../services/resolute-api/payments/member-receipt-mail.mjs';
import * as rp from '../services/resolute-api/payments/robot-payment.mjs';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount, resolveAdmin } from '../lib/membership/entitlements.ts';

const hash = s => createHash('sha256').update(s).digest('hex');
const S = 'resolute_payments_live';
const account = (id, status = 'verified') => ({ id, primaryEmailAddressId: 'e1', emailAddresses: [
  { id: 'e0', emailAddress: `old-${id}@example.test`, verification: { status: 'verified' } },
  { id: 'e1', emailAddress: `${id}@example.test`, verification: { status } }] });
const kick = fields => new URLSearchParams(fields).toString();

async function ledger(t) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({ database: 'resolute', loadDataDir: data }); t.after(() => db.close());
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql',
    '023_guest_receipt_sender.sql', '025_auto_renewal.sql', '034_member_receipt_queue.sql'])
    await db.exec(await readFile(new URL('../db/resolute/' + f, import.meta.url), 'utf8'));
  const query = db.query.bind(db), pool = { query, connect: async () => ({ query, release() {} }) };
  return { db, query, pool, store: paymentStore(pool, { environment: 'live' }) };
}
// A member's PayPal purchase as the engine records it (create → bind → capture → paid).
async function paypalPaid(store, user, clock, kind = 'initial', language = 'ja') {
  let o = await store.create(user, randomUUID(), r => quote(kind, language, { pro: false, proUntil: null }, r, clock), clock);
  o = await store.bind(o, 'ORDER' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase());
  o = await store.prepare(o, { proUntil: null }, clock, () => {});
  const payment = { captureId: 'CAP' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(), paidAt: new Date(clock).toISOString() };
  return { order: o, payment };
}

test('the member confirmation email: plain copy, no parentheses, page language, card or PayPal', () => {
  const order = { id: '0b7c0f2e-1d3a-4c5b-9e8f-112233445566', paid_at: '2026-12-05T03:00:00.000Z',
    quote: { kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', provider: 'robotpayment', pageLanguage: 'ja' } };
  const ja = memberReceiptMail(order, 'https://techphase.app');
  assert.deepEqual(ja, { subject: 'RESOLUTEのご購入ありがとうございます', text:
    'RESOLUTEをご購入いただき、ありがとうございます。今日からRESOLUTEを使えます。\n\n商品：RESOLUTE\n金額：7,980円 税込\nお支払い：カード\n決済日：2026年12月5日\n' +
    '注文番号：0b7c0f2e-1d3a-4c5b-9e8f-112233445566\n\n自動では更新されません。期限の30日前までにメールでご案内します。\n\nRESOLUTEはこちらから\nhttps://techphase.app/resolute' });
  const en = memberReceiptMail({ ...order, quote: { ...order.quote, pageLanguage: 'en' } }, 'https://techphase.app');
  assert.equal(en.subject, 'Thank you for purchasing RESOLUTE');
  assert.match(en.text, /^Thank you for purchasing RESOLUTE\. You can start using it today\.\n\nProduct: RESOLUTE\nAmount: ¥7,980 tax incl\.\nPayment method: Card\nPayment date: December 5, 2026\n/);
  assert.match(en.text, /https:\/\/techphase\.app\/resolute\?lang=en$/);
  const usd = memberReceiptMail({ ...order, quote: { kind: 'initial', language: 'en', currency: 'USD', value: '59.00' } }, 'https://techphase.app');
  assert.match(usd.text, /Amount: \$59\nPayment method: PayPal\n/);
  const renewal = memberReceiptMail({ ...order, quote: { kind: 'renewal', language: 'ja', currency: 'JPY', value: '3980' } }, 'https://techphase.app');
  assert.equal(renewal.subject, 'RESOLUTE 通知機能の更新ありがとうございます');
  assert.match(renewal.text, /^RESOLUTEの通知機能を更新いただき、ありがとうございます。通知機能を1年間延長しました。\n\n商品：RESOLUTE 通知機能の更新\n金額：3,980円 税込\nお支払い：PayPal\n/);
  for (const mail of [ja, en, usd, renewal]) assert.doesNotMatch(mail.subject + mail.text, /[()（）]/);
  assert.throws(() => memberReceiptMail(order, 'http://techphase.app'), /Public origin/);
});

test('member purchases by PayPal and by card are each emailed exactly once, to the verified Clerk primary address', async t => {
  const { query, pool, store, db } = await ledger(t);
  // The queue rows take the database clock (next_check_at), so the worker runs on real time here.
  let clock = Date.now() + 1000, fail = false, event = 'delivered';
  const sent = [];
  const provider = { from: 'support@techphase.app', send: async (id, to, mail) => { sent.push({ id, to, mail }); if (fail) throw Error('network'); return randomUUID(); }, inspect: async () => event };
  const lookups = [];
  const getUser = async id => { lookups.push(id); return account(id); };
  const run = memberReceiptWorker({ pool, provider, getUser, origin: 'https://techphase.app', enabled: true, now: () => clock });
  const row = async id => (await query(`SELECT * FROM ${S}.member_receipts WHERE order_id=$1`, [id])).rows[0];

  await t.test('off by default: nothing is read', async () => {
    assert.equal((await memberReceiptWorker({ pool: { query() { throw Error('must not read'); } } })()).enabled, false);
  });

  let paypalOrder;
  await t.test('PayPal: capture, webhook retry and status read queue one row; one email', async () => {
    const { order, payment } = await paypalPaid(store, 'user_PaypalMember', clock);
    paypalOrder = order;
    assert.equal(await store.paid(order, payment), 'paid');
    // PayPal's webhook (PAYMENT.CAPTURE.COMPLETED) retried, and the thanks page's status read: already paid, nothing new.
    assert.equal(await store.paid(order, payment), 'already-paid');
    assert.equal(await store.paid(order, payment), 'already-paid');
    assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.member_receipts`)).rows[0].n, 1);
    assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.guest_receipts`)).rows[0].n, 0);
    let report = await run();
    assert.equal(report.accepted, 1); assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'user_PaypalMember@example.test'); assert.equal(sent[0].id, order.id);
    assert.equal(sent[0].mail.subject, 'RESOLUTEのご購入ありがとうございます');
    assert.match(sent[0].mail.text, /お支払い：PayPal/);
    // Neither the address nor the text is stored: hashes only.
    const stored = await row(order.id);
    assert.equal(stored.state, 'accepted'); assert.equal(stored.recipient_hash, hash('user_PaypalMember@example.test'));
    assert.ok(!JSON.stringify(stored).includes('@example.test'));
    // Later runs check delivery and never send again.
    report = await run(); assert.equal(sent.length, 1);
    clock += 11 * 60000; report = await run();
    assert.equal(report.delivered, 1); assert.equal(sent.length, 1); assert.equal((await row(order.id)).state, 'delivered');
    clock += 11 * 60000; await run(); assert.equal(sent.length, 1);
  });

  await t.test('card: ROBOT PAYMENT kickback retried and the buyer\'s return confirm do not queue a second email', async () => {
    let delivery = false;
    const engine = paymentEngine({ store, paypal: { get: async () => assert.fail() }, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock,
      card: rp.robotPaymentConfig({ ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796' }), memberReceipts: () => delivery });
    const created = await engine.cardCreate('user_CardMember', { kind: 'initial', language: 'en', requestKey: randomUUID(), consentAt: '2026-12-01T00:00:00.000Z' });
    const paid = kick({ gid: '8', rst: '1', cod: created.form.fields.cod, am: '7980', tx: '0', sf: '0', ta: '7980' });
    assert.deepEqual(await engine.cardKickback('payment', paid), { result: 'processed' });
    assert.deepEqual(await engine.cardKickback('payment', paid), { result: 'duplicate' });
    assert.deepEqual(await engine.cardKickback('payment', paid), { result: 'duplicate' });
    // Member delivery off (RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED unset): the thanks page is as before. A card purchase
    // shows the address ROBOT PAYMENT's form used; a PayPal member is not told an address our mail went to.
    assert.equal((await engine.status('user_CardMember', created.orderId)).email, 'user_CardMember@example.test');
    assert.equal('email' in (await engine.status('user_PaypalMember', paypalOrder.id)), false);
    // Delivery on: the page shows the address the confirmation goes to, card and PayPal alike.
    delivery = true;
    assert.equal((await engine.status('user_CardMember', created.orderId)).email, 'user_CardMember@example.test');
    assert.equal((await engine.status('user_PaypalMember', paypalOrder.id)).email, 'user_PaypalMember@example.test');
    // Only the exact flag value turns it on; the default engine keeps it off.
    delivery = 'true';
    assert.equal('email' in (await engine.status('user_PaypalMember', paypalOrder.id)), false);
    const plain = paymentEngine({ store, paypal: { get: async () => assert.fail() }, environment: 'live', merchantId: 'M', getUser: async id => account(id), now: () => clock });
    assert.equal('email' in (await plain.status('user_PaypalMember', paypalOrder.id)), false);
    assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.member_receipts WHERE order_id=$1`, [created.orderId])).rows[0].n, 1);
    const before = sent.length;
    await run(); await run();
    assert.equal(sent.length, before + 1);
    const mail = sent.at(-1);
    assert.equal(mail.to, 'user_CardMember@example.test');
    assert.equal(mail.mail.subject, 'Thank you for purchasing RESOLUTE'); // English page, yen price
    assert.match(mail.mail.text, /Amount: ¥7,980 tax incl\.\nPayment method: Card\n/);
  });

  await t.test('two workers at once: the claim lets only one send', async () => {
    const { order, payment } = await paypalPaid(store, 'user_Race', clock); await store.paid(order, payment);
    const before = sent.length;
    const results = await Promise.all([run(), run()]);
    assert.equal(sent.filter(s => s.id === order.id).length, 1); assert.equal(sent.length, before + 1);
    assert.equal(results.reduce((n, r) => n + r.accepted, 0), 1);
  });

  await t.test('a lost answer from the mail provider is never resent automatically', async () => {
    const { order, payment } = await paypalPaid(store, 'user_Lost', clock); await store.paid(order, payment);
    fail = true; const before = sent.length;
    const report = await run(); fail = false;
    assert.equal(report.uncertain, 1); assert.equal(sent.length, before + 1);
    assert.equal((await row(order.id)).state, 'uncertain');
    clock += 11 * 60000; await run(); clock += 11 * 60000; await run();
    assert.equal(sent.filter(s => s.id === order.id).length, 1);
    assert.ok(report.needsReview >= 1);
    await query(`UPDATE ${S}.member_receipts SET state='closed' WHERE order_id=$1`, [order.id]);
  });

  await t.test('no verified primary address: retried later, nothing sent', async () => {
    const { order, payment } = await paypalPaid(store, 'user_Unverified', clock); await store.paid(order, payment);
    const unverified = memberReceiptWorker({ pool, provider, getUser: async id => account(id, 'unverified'), origin: 'https://techphase.app', enabled: true, now: () => clock });
    const before = sent.length;
    const report = await unverified();
    assert.equal(report.errors, 1); assert.equal(sent.length, before); assert.equal((await row(order.id)).state, 'ready');
    await query(`UPDATE ${S}.member_receipts SET state='closed' WHERE order_id=$1`, [order.id]);
  });

  await t.test('guests, claimed guest orders, automatic renewal charges and old orders are not emailed here', async () => {
    // Guest: the guest receipt (022) handles it.
    const guest = guestIdentity(hash(randomUUID()));
    const g = await paypalPaid(store, guest, clock); await store.paid(g.order, g.payment);
    assert.equal((await row(g.order.id)), undefined);
    assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.guest_receipts WHERE order_id=$1`, [g.order.id])).rows[0].n, 1);
    // Claiming the guest order later does not add a member email (the guest already got the receipt).
    assert.equal(await store.claim(guest, 'user_Claimer', g.order.id, clock), 'claimed');
    assert.equal((await row(g.order.id)), undefined);
    // An automatic renewal charge (renewal_charges row) is not a purchase the member made on the page.
    const { order, payment } = await paypalPaid(store, 'user_Auto', clock); await store.paid(order, payment);
    await query(`UPDATE ${S}.member_receipts SET state='closed' WHERE order_id=$1`, [order.id]);
    const renewal = await store.create('user_Auto', randomUUID(), r => quote('renewal', 'ja', { pro: false, proUntil: null }, r, clock), clock);
    await query(`UPDATE ${S}.orders SET state='capturing',capture_key=$2,capture_checked_at=$3 WHERE id=$1`, [renewal.id, randomUUID(), new Date(clock)]);
    await query(`INSERT INTO ${S}.renewal_charges(order_id,user_id,period_end,attempt,state) VALUES ($1,'user_Auto',$2,1,'charging')`, [renewal.id, new Date(clock + 365 * 86400000)]);
    assert.equal(await store.paid(await store.get(renewal.id), { captureId: 'CAPAUTO12345', paidAt: new Date(clock).toISOString() }), 'paid');
    assert.equal((await row(renewal.id)), undefined);
    // Paid too long ago (e.g. the sender was switched on late): closed, never sent.
    const old = await paypalPaid(store, 'user_Old', clock); await store.paid(old.order, old.payment);
    const before = sent.length;
    const late = memberReceiptWorker({ pool, provider, getUser, origin: 'https://techphase.app', enabled: true, now: () => clock + MEMBER_RECEIPT_WINDOW + 1 });
    const report = await late();
    assert.ok(report.closed >= 1); assert.equal(sent.length, before); assert.equal((await row(old.order.id)).state, 'closed');
  });

  await t.test('the scoped sender role can run the worker; the writer cannot touch the sender columns', async () => {
    const { order, payment } = await paypalPaid(store, 'user_Scoped', clock); await store.paid(order, payment);
    await db.exec('SET ROLE resolute_guest_mail_sender');
    try { const report = await run(); assert.equal(report.accepted, 1); }
    finally { await db.exec('RESET ROLE'); }
    await db.exec('SET ROLE resolute_payment_live_writer');
    try { await assert.rejects(query(`UPDATE ${S}.member_receipts SET state='ready'`)); }
    finally { await db.exec('RESET ROLE'); }
  });

  await t.test('owner accounts buy and are emailed like any member, and keep full access', async () => {
    for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
      const { order, payment } = await paypalPaid(store, owner, clock); await store.paid(order, payment);
      await run();
      assert.equal(sent.filter(s => s.id === order.id).length, 1);
      assert.equal(sent.find(s => s.id === order.id).to, `${owner}@example.test`);
      assert.equal(isOwnerAccount(owner), true); assert.equal(resolveAdmin(owner, {}), true);
    }
  });
});

test('member erasure: a queued email is not sent to an erased member, and the purge removes the row', async t => {
  const { query, pool, store } = await ledger(t);
  const clock = Date.now() + 1000;
  const { order, payment } = await paypalPaid(store, 'user_Erase', clock); await store.paid(order, payment);
  await query(`UPDATE ${S}.grants SET user_id='user_erasedabc' WHERE user_id='user_Erase'`);
  await query(`UPDATE ${S}.orders SET user_id='user_erasedabc' WHERE user_id='user_Erase'`);
  const sent = [];
  const report = await memberReceiptWorker({ pool, provider: { from: 'support@techphase.app', send: async () => { sent.push(1); return randomUUID(); } },
    getUser: async () => assert.fail('no lookup for an erased member'), origin: 'https://techphase.app', enabled: true, now: () => clock })();
  assert.equal(report.closed, 1); assert.equal(sent.length, 0);
  await query(`DELETE FROM ${S}.audit WHERE order_id=$1`, [order.id]);
  await query(`DELETE FROM ${S}.grants WHERE order_id=$1`, [order.id]);
  await query(`DELETE FROM ${S}.orders WHERE id=$1`, [order.id]);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.member_receipts`)).rows[0].n, 0);
});

test('resolute-api shows the member address on the thanks page only behind the same delivery flag', async () => {
  const source = await readFile(new URL('../services/resolute-api/payments/live-services.mjs', import.meta.url), 'utf8');
  assert.match(source, /memberReceipts:\(\)=>env\.RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED === 'true'/);
});

test('the receipt job runs the member emails only behind their own flag, after the guest receipts', async () => {
  const source = await readFile(new URL('../services/resolute-api/payments/receipt-worker.mjs', import.meta.url), 'utf8');
  assert.match(source, /env\.RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED==='true'/);
  assert.ok(source.indexOf('receiptWorker({pool') < source.indexOf('memberReceiptWorker({pool'));
});

test("HQ test accounts (hq-member-NN@techphase.app) never get a receipt, so a bounce can't fail the job (Dec 9)", async () => {
  const { HQ_TEST_ADDRESS } = await import("../services/resolute-api/payments/member-receipt-mail.mjs");
  for (const a of ["hq-member-02@techphase.app", "HQ-Member-3@TechPhase.app"]) assert.ok(HQ_TEST_ADDRESS.test(a), a);
  for (const a of ["support@techphase.app", "hq-member-02@techphase.app.evil.com", "x.hq-member-02@techphase.app", "someone@gmail.com"]) assert.ok(!HQ_TEST_ADDRESS.test(a), a);
});
