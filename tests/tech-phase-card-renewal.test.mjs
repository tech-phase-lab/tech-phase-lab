// Tech Phase PRO card renewals, webhooks, cancellation, account views, erasure, receipts and the Sandbox acceptance
// script. Everything against mocks and PGlite: no PayPal, Clerk, Resend or database call leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T0, CONSENT, env, database, fakePaypal } from './support/card-billing.mjs';
import { cardCheckoutService } from '../services/tech-phase-billing/card-checkout.mjs';
import { checkoutService } from '../services/tech-phase-billing/checkout.mjs';
import { cardRenewalJob, cardExpired, SAME_KEY_WINDOW, PENDING_LIMIT } from '../services/tech-phase-billing/card-renewal.mjs';
import { RENEWAL_MARGIN, noticeKey } from '../services/tech-phase-billing/card-store.mjs';
import { cardWebhook, refundedCapture } from '../services/tech-phase-billing/card-webhook.mjs';
import { webhookService } from '../services/tech-phase-billing/webhook.mjs';
import { accountContract } from '../services/tech-phase-billing/account-view.mjs';
import { accountDeletionCheck } from '../services/tech-phase-billing/account-deletion-check.mjs';
import { cardMessage, cardNotifier, primaryEmail, resendMail, clerkUsers } from '../services/tech-phase-billing/card-mail.mjs';
import { runCardRenewals } from '../services/tech-phase-billing/card-renewal-entry.mjs';
import { runCardAcceptance } from '../scripts/tech-phase/sandbox-card-acceptance.mjs';
import { monthlyBoundary } from '../services/tech-phase-billing/settlement.mjs';

const DAY = 86400000;
/** A paid card contract for `user` at T0, with a movable clock. */
async function paid(store, cards, { user = 'user_member1', currency = 'JPY', period = 'month', paypal: given = null } = {}) {
  const clock = paid.clock ?? (paid.clock = { time: T0 });
  const paypal = given ?? fakePaypal({ clock: () => clock.time });
  const svc = cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, now: () => clock.time });
  const s = await svc.start(user, currency, 'sandbox-v1', period, CONSENT);
  paypal.approve(s.orderId);
  assert.equal((await svc.capture(user, s.id, s.orderId)).status, 'verified');
  return { id: s.id, paypal, svc, clock };
}
const job = (store, cards, paypal, clock, extra = {}) => cardRenewalJob({ store, cards, paypal, enabled: true, now: () => clock.time, ...extra })();
const count = async (db, sql, args = []) => (await db.query(sql, args)).rows[0].n;

test('renewal: monthly JPY and yearly USD charged once per period from the original anchor, as MIT SUBSEQUENT with the first network reference', async () => {
  for (const [currency, period, months] of [['JPY', 'month', 1], ['USD', 'year', 12]]) await database('sandbox', async ({ db, store, cards }) => {
    paid.clock = { time: T0 };
    const { id, paypal, clock } = await paid(store, cards, { currency, period });
    const end1 = monthlyBoundary(new Date(T0).toISOString(), months);
    // not due before the period ends (plus the clock margin)
    clock.time = Date.parse(end1) - 1000;
    assert.equal((await job(store, cards, paypal, clock)).charged, 0);
    clock.time = Date.parse(end1) + RENEWAL_MARGIN;
    const report = await job(store, cards, paypal, clock);
    assert.equal(report.charged, 1);
    const charge = paypal.calls.find(c => c[0] === 'charge');
    assert.equal(charge[3].network_reference_id, '123456789012345');
    const c = await cards.contract(id);
    assert.equal(c.periods_paid, 2); assert.equal(c.current_period_end, monthlyBoundary(new Date(T0).toISOString(), 2 * months));
    assert.equal((await store.summary('user_member1', clock.time)).plan, 'pro');
    assert.equal((await store.summary('user_member1', clock.time)).proExpiresAt, c.current_period_end);
    // the same run again, or a second worker, never charges the same period twice
    assert.equal((await job(store, cards, paypal, clock)).charged, 0);
    assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 1);
    assert.equal(await count(db, 'SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments'), 2);
    // the audit invariants of docs/TECH-PHASE-BILLING-READONLY-AUDIT.sql hold
    assert.equal(await count(db, `SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.periods g JOIN tech_phase_billing_sandbox.payments p USING(transaction_id)
      WHERE p.paid_at<g.period_start OR p.paid_at>=g.period_end`), 0);
  });
});

test('declines: retry the next day and two days later, then end the contract, delete the card, and stop at the paid period', async () => database('sandbox', async ({ db, store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards);
  const end = Date.parse((await cards.contract(id)).current_period_end);
  paypal.renewals.push('DECLINE', 'DECLINE', 'DECLINE');
  clock.time = end + RENEWAL_MARGIN;
  assert.equal((await job(store, cards, paypal, clock)).declined, 1);
  let c = await cards.contract(id);
  assert.equal(c.state, 'past_due'); assert.equal(Date.parse(c.next_attempt_at), clock.time + DAY);
  assert.equal((await store.get('user_member1', id)).state, 'suspended');
  assert.equal((await store.summary('user_member1', clock.time)).plan, 'free'); // nothing paid for this period
  clock.time += DAY / 2; assert.equal((await job(store, cards, paypal, clock)).declined, 0); // waits for the retry time
  clock.time += DAY / 2; assert.equal((await job(store, cards, paypal, clock)).declined, 1);
  c = await cards.contract(id); assert.equal(Date.parse(c.next_attempt_at), clock.time + 2 * DAY);
  clock.time += 2 * DAY;
  const last = await job(store, cards, paypal, clock);
  assert.equal(last.ended, 1); assert.equal(last.tokensDeleted, 1); // the card is deleted in the same run
  c = await cards.contract(id);
  assert.equal(c.state, 'ended'); assert.equal(c.end_reason, 'DECLINED'); assert.equal(c.vault_id, null); assert.equal(c.last4, '4242');
  assert.equal((await store.get('user_member1', id)).state, 'expired');
  assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 3);
  clock.time += 30 * DAY; assert.equal((await job(store, cards, paypal, clock)).declined, 0);
  assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 3);
  // a member whose renewals failed can subscribe again
  const again = cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, now: () => clock.time });
  assert.notEqual((await again.start('user_member1', 'JPY', 'sandbox-v1', 'month', new Date(clock.time - 1000).toISOString())).id, id);
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments'), 1);
}));

test('a decline then success on the retry grants the period from the original anchor; PAYER_ACTION_REQUIRED counts as a decline', async () => database('sandbox', async ({ store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards);
  const end = (await cards.contract(id)).current_period_end;
  paypal.renewals.push('PAYER_ACTION', 'COMPLETED');
  clock.time = Date.parse(end) + RENEWAL_MARGIN;
  assert.equal((await job(store, cards, paypal, clock)).declined, 1);
  clock.time += DAY;
  assert.equal((await job(store, cards, paypal, clock)).charged, 1);
  const c = await cards.contract(id);
  assert.equal(c.state, 'active'); assert.equal(c.failures, 0); assert.equal(c.current_period_end, monthlyBoundary(new Date(T0).toISOString(), 2));
  assert.equal((await store.get('user_member1', id)).state, 'active');
}));

test('lost answers: retried with the same request id inside the window (never charged twice); outside it, review', async () => {
  await database('sandbox', async ({ db, store, cards }) => {
    paid.clock = { time: T0 };
    const { id, paypal, clock } = await paid(store, cards);
    paypal.renewals.push('LOST_AFTER');
    clock.time = Date.parse((await cards.contract(id)).current_period_end) + RENEWAL_MARGIN;
    assert.equal((await job(store, cards, paypal, clock)).uncertain, 1);
    clock.time += 10 * 60000;
    const next = await job(store, cards, paypal, clock);
    assert.equal(next.charged, 1);
    assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 2); // same order id both times
    assert.equal(new Set(paypal.calls.filter(x => x[0] === 'charge').map(x => x[1])).size, 1);
    assert.equal(paypal.charges.size, 1);
    assert.equal(await count(db, 'SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments'), 2);
  });
  await database('sandbox', async ({ store, cards }) => {
    paid.clock = { time: T0 };
    const { id, paypal, clock } = await paid(store, cards);
    paypal.renewals.push('LOST_BEFORE');
    clock.time = Date.parse((await cards.contract(id)).current_period_end) + RENEWAL_MARGIN;
    assert.equal((await job(store, cards, paypal, clock)).uncertain, 1);
    clock.time += SAME_KEY_WINDOW + 1;
    assert.equal((await job(store, cards, paypal, clock)).review, 1);
    assert.equal((await cards.contract(id)).state, 'review');
    clock.time += 40 * DAY;
    const later = await job(store, cards, paypal, clock);
    assert.equal(later.charged + later.declined, 0); // a contract in review is never charged
  });
});

test('pending renewal waits and settles; one pending for too long goes to review', async () => {
  for (const settleLater of [true, false]) await database('sandbox', async ({ store, cards }) => {
    paid.clock = { time: T0 };
    const { id, paypal, clock } = await paid(store, cards);
    paypal.renewals.push('PENDING');
    clock.time = Date.parse((await cards.contract(id)).current_period_end) + RENEWAL_MARGIN;
    assert.equal((await job(store, cards, paypal, clock)).pending, 1);
    const orderId = [...paypal.charges.values()][0], order = paypal.orders.get(orderId);
    if (settleLater) {
      order.status = 'COMPLETED'; order.purchase_units[0].payments.captures[0].status = 'COMPLETED';
      clock.time += 3600000;
      assert.equal((await job(store, cards, paypal, clock)).charged, 1);
    } else {
      clock.time += PENDING_LIMIT + 1;
      assert.equal((await job(store, cards, paypal, clock)).review, 1);
    }
  });
});

test('expired card: a newer expiry from PayPal is used; otherwise the contract ends without a charge and the member is told', async () => database('sandbox', async ({ db, store, cards }) => {
  assert.equal(cardExpired('2026-11', Date.parse('2026-12-01T00:00:00Z')), true);
  assert.equal(cardExpired('2026-12', Date.parse('2026-12-31T23:00:00Z')), false);
  assert.equal(cardExpired(null, Date.now()), false);
  paid.clock = { time: T0 };
  const a = await paid(store, cards, { user: 'user_exp1' });
  const b = await paid(store, cards, { user: 'user_exp2', paypal: a.paypal });
  const { clock, paypal } = a;
  await db.query("UPDATE tech_phase_billing_sandbox.card_contracts SET expiry='2020-01'");
  const updated = (await cards.contract(a.id)).vault_id, stale = (await cards.contract(b.id)).vault_id;
  paypal.tokens.set(updated, { expiry: '2031-05' }); paypal.tokens.set(stale, { expiry: '2020-01' });
  clock.time = Date.parse((await cards.contract(a.id)).current_period_end) + RENEWAL_MARGIN;
  const notices = [];
  const report = await job(store, cards, paypal, clock, { notify: async n => { notices.push(n.kind); return 'mail'; } });
  assert.equal(report.charged, 1); assert.equal(report.ended, 1);
  assert.equal((await cards.contract(a.id)).expiry, '2031-05');
  const ended = await cards.contract(b.id);
  assert.equal(ended.state, 'ended'); assert.equal(ended.end_reason, 'CARD_EXPIRED');
  assert.equal(paypal.calls.filter(x => x[0] === 'charge' && x[2] === stale).length, 0);
  assert.ok(notices.includes('card_expired')); assert.ok(notices.includes('receipt'));
  assert.equal((await store.summary('user_exp2', clock.time)).plan, 'free');
}));

test('refund, reversal or dispute on a card payment: access held and no further charge', async () => database('sandbox', async ({ db, store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards);
  const capture = (await db.query('SELECT transaction_id FROM tech_phase_billing_sandbox.payments')).rows[0].transaction_id;
  const handle = cardWebhook({ store, cards, paypal, allowedUser: () => true, now: () => clock.time });
  const refund = { id: 'WH-1', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: 'REFUND1', status: 'COMPLETED',
    links: [{ rel: 'up', href: `https://api.sandbox.paypal.com/v2/payments/captures/${capture}` }, { rel: 'self', href: 'https://api.sandbox.paypal.com/v2/payments/refunds/REFUND1' }] } };
  assert.deepEqual(await handle(refund.event_type, refund), { status: 'review-required' });
  assert.equal((await store.summary('user_member1', clock.time)).reviewRequired, true);
  assert.equal((await store.summary('user_member1', clock.time)).plan, 'free');
  assert.equal((await cards.contract(id)).state, 'review');
  clock.time = Date.parse((await cards.contract(id)).current_period_end) + RENEWAL_MARGIN;
  assert.equal((await job(store, cards, paypal, clock)).charged, 0);
  assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 0);
  assert.equal(refundedCapture({ links: [{ rel: 'up', href: 'https://evil.example/v2/payments/captures/X1234' }] }), null);
  assert.equal(refundedCapture({ links: [] }), null);
}));

test('webhooks: capture events re-read our order; vault events attach or stop; unknown and flag-off events are ignored', async () => database('sandbox', async ({ db, store, cards }) => {
  paid.clock = { time: T0 };
  // a first period whose capture was PENDING
  const paypal = fakePaypal({ capture: 'PENDING', vault: 'APPROVED', clock: () => paid.clock.time });
  const svc = cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, now: () => paid.clock.time });
  const s = await svc.start('user_wh', 'USD', 'sandbox-v1', 'month', CONSENT); paypal.approve(s.orderId);
  assert.equal((await svc.capture('user_wh', s.id, s.orderId)).status, 'payment-pending');
  const verify = async () => true;
  const card = cardWebhook({ store, cards, paypal, allowedUser: () => true, now: () => paid.clock.time });
  const service = webhookService({ store, paypal: { verify }, reconciliation: {}, allowedUser: () => true, card, cards });
  const order = paypal.orders.get(s.orderId); order.status = 'COMPLETED'; order.purchase_units[0].payments.captures[0].status = 'COMPLETED';
  const completed = { id: 'WH-2', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP' + s.orderId, status: 'COMPLETED', amount: { currency_code: 'USD', value: '1.00' },
    supplementary_data: { related_ids: { order_id: s.orderId } } } };
  assert.deepEqual(await service(new Headers(), completed), { status: 'verified' });
  assert.equal((await store.summary('user_wh', paid.clock.time)).plan, 'pro'); // from the fresh read, not the event's amount
  assert.deepEqual(await service(new Headers(), completed), { status: 'verified' }); // replay
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments'), 1);
  // the card was still being saved: the token arrives by notification
  assert.equal((await cards.contract(s.id)).vault_id, null);
  const created = { id: 'WH-3', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'tok_late', customer: { id: 'cust_9' }, metadata: { order_id: s.orderId } } };
  assert.deepEqual(await service(new Headers(), created), { status: 'verified' });
  assert.equal((await cards.contract(s.id)).vault_id, 'tok_late');
  // the member removed the card at PayPal: renewals stop, access stays
  const deleted = { id: 'WH-4', event_type: 'VAULT.PAYMENT-TOKEN.DELETED', resource: { id: 'tok_late' } };
  assert.deepEqual(await service(new Headers(), deleted), { status: 'verified' });
  const c = await cards.contract(s.id);
  assert.equal(c.state, 'stopped'); assert.equal(c.end_reason, 'TOKEN_DELETED'); assert.equal(c.vault_id, null);
  assert.equal((await store.summary('user_wh', paid.clock.time)).plan, 'pro');
  // RESOLUTE shares the Sandbox app: captures and tokens that are not ours are ignored
  assert.deepEqual(await service(new Headers(), { ...completed, id: 'WH-5', resource: { id: 'OTHERCAP1', supplementary_data: { related_ids: { order_id: 'OTHERORDER1' } } } }), { status: 'ignored' });
  assert.deepEqual(await service(new Headers(), { ...deleted, id: 'WH-6', resource: { id: 'tok_resolute' } }), { status: 'ignored' });
  await assert.rejects(service(new Headers(), { ...completed, id: 'WH-7', resource: { id: 'bad id!' } }), /INVALID_EVENT/);
  // a member outside the allowed cohort is ignored
  const strangers = cardWebhook({ store, cards, paypal, allowedUser: () => false });
  assert.deepEqual(await strangers(created.event_type, created), { status: 'ignored' });
  // flag off: the card handler is not passed, and these events are ignored exactly as before
  const before = webhookService({ store, paypal: { verify }, reconciliation: {}, allowedUser: () => true });
  for (const e of [completed, created, deleted]) assert.deepEqual(await before(new Headers(), { ...e, id: e.id + 'x' }), { status: 'ignored' });
  // disputes on a card payment hold the contract too
  const dispute = { id: 'WH-8', event_type: 'CUSTOMER.DISPUTE.CREATED', resource: { dispute_id: 'PP-D-1', disputed_transactions: [{ seller_transaction_id: 'CAP' + s.orderId }] } };
  assert.deepEqual(await service(new Headers(), dispute), { status: 'review-required' });
  assert.equal((await cards.contract(s.id)).state, 'stopped'); // already stopped: stays stopped (hold only moves renewing contracts)
}));

test('cancellation: auto-renew off stops scheduling, keeps access to the period end and deletes the saved card (retried if PayPal fails)', async () => {
  for (const deleteFails of [0, 1]) await database('sandbox', async ({ store, cards }) => {
    paid.clock = { time: T0 };
    const { id, paypal, clock } = await paid(store, cards);
    const vault = (await cards.contract(id)).vault_id;
    paypal.deleteFails = deleteFails;
    const checkout = checkoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', now: () => clock.time });
    await assert.rejects(checkout.cancel('user_other', id), /SUBSCRIPTION_NOT_FOUND/);
    assert.deepEqual(await checkout.cancel('user_member1', id), { status: 'cancelled' });
    let c = await cards.contract(id);
    assert.equal(c.state, 'stopped'); assert.equal(c.end_reason, 'MEMBER_CANCELLED');
    assert.equal(c.vault_id, deleteFails ? vault : null); assert.equal(c.token_delete_pending, Boolean(deleteFails));
    assert.equal((await store.get('user_member1', id)).state, 'cancelled');
    assert.equal((await store.summary('user_member1', clock.time)).plan, 'pro');
    assert.deepEqual(await checkout.cancel('user_member1', id), { status: 'cancelled' }); // idempotent
    clock.time = Date.parse(c.current_period_end) + RENEWAL_MARGIN;
    const report = await job(store, cards, paypal, clock);
    assert.equal(report.charged, 0); assert.equal(paypal.calls.filter(x => x[0] === 'charge').length, 0);
    c = await cards.contract(id); assert.equal(c.vault_id, null); assert.equal(c.token_delete_pending, false);
    assert.equal((await store.summary('user_member1', clock.time)).plan, 'free');
    const realNow = Date.now;
    try { Date.now = () => clock.time; assert.equal((await accountContract({ store, paypal, plans: {}, cards }, 'user_member1')).status, 'none'); }
    finally { Date.now = realNow; }
  });
});

test('account views: card brand and last 4, next billing date, stopped and pending states, deletion evidence', async () => database('sandbox', async ({ store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards, { currency: 'USD', period: 'year' });
  const now = Date.now;
  try {
    Date.now = () => clock.time + 1000;
    const active = await accountContract({ store, paypal, plans: {}, cards }, 'user_member1');
    assert.equal(active.verification, 'verified'); assert.equal(active.status, 'active'); assert.equal(active.autoRenew, true);
    assert.equal(active.amount, '200.00'); assert.equal(active.currency, 'USD'); assert.equal(active.period, 'year');
    assert.deepEqual(active.paymentMethod, { provider: 'card', brand: 'VISA', last4: '4242' });
    assert.equal(active.nextBillingAt, (await cards.contract(id)).current_period_end);
    assert.equal(JSON.stringify(active).includes('tok_'), false);
    assert.equal((await accountDeletionCheck({ store, paypal, plans: {}, cards }, 'user_member1')).reason, 'auto-renew-active');
    await checkoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', now: () => clock.time }).cancel('user_member1', id);
    const stopped = await accountContract({ store, paypal, plans: {}, cards }, 'user_member1');
    assert.equal(stopped.status, 'renewal-stopped'); assert.equal(stopped.autoRenew, false); assert.ok(stopped.accessExpiresAt);
    assert.equal((await accountDeletionCheck({ store, paypal, plans: {}, cards }, 'user_member1')).reason, 'no-renewing-contract');
    // an interrupted card checkout reads as pending, never as a contract
    await cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, now: () => clock.time }).start('user_pending', 'JPY', 'sandbox-v1', 'month', CONSENT);
    const pending = await accountContract({ store, paypal, plans: {}, cards }, 'user_pending');
    assert.equal(pending.verification, 'pending'); assert.equal(pending.reason, 'approval-pending');
    // without the card store (flag/migration absent) a card row is "could not check", never a guess
    assert.equal((await accountContract({ store, paypal, plans: {} }, 'user_member1')).verification, 'unavailable');
  } finally { Date.now = now; }
}));

test('receipts and the yearly pre-renewal notice: once each, with the address read at send time; mail texts', async () => database('sandbox', async ({ store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards, { currency: 'JPY', period: 'year' });
  const sent = [];
  const users = { user_member1: { id: 'user_member1', primary_email_address_id: 'e1', email_addresses: [{ id: 'e1', email_address: 'member@example.org', verification: { status: 'verified' } }] } };
  const notify = cardNotifier({ cards, getUser: async u => users[u] ?? null, send: async (key, to, mail) => { sent.push({ key, to, subject: mail.subject, text: mail.text }); } });
  await job(store, cards, paypal, clock, { notify });
  assert.equal(sent.length, 1); assert.match(sent[0].subject, /領収書/); assert.match(sent[0].text, /29,800円/); assert.match(sent[0].text, /Visa ••••4242/);
  await job(store, cards, paypal, clock, { notify });
  assert.equal(sent.length, 1);
  // 30 days before the yearly renewal
  clock.time = Date.parse((await cards.contract(id)).current_period_end) - 29 * DAY;
  await job(store, cards, paypal, clock, { notify });
  assert.equal(sent.length, 2); assert.match(sent[1].subject, /更新のお知らせ/); assert.match(sent[1].text, /1年分自動で更新/);
  await job(store, cards, paypal, clock, { notify });
  assert.equal(sent.length, 2);
  // a monthly contract gets no pre-renewal notice under the current terms
  assert.throws(() => cardMessage('nope'), /Unknown card notice/);
  for (const kind of ['failed', 'card_expired', 'not_saved']) assert.match(cardMessage(kind).text, /techphase\.app\/research\/account\/billing/);
  assert.equal(primaryEmail({ primary_email_address_id: 'e1', email_addresses: [{ id: 'e1', email_address: 'x@example.org', verification: { status: 'unverified' } }] }), null);
  assert.equal(noticeKey({ subscription_id: id, kind: 'receipt', order_id: 'o' }).length, 32);
  // Resend and Clerk clients: fixed hosts, idempotency key, no address echoed in errors
  const calls = [];
  const send = resendMail({ apiKey: 're_' + 'a'.repeat(20), from: 'billing@techphase.app' }, async (url, o) => { calls.push([url, o.headers['Idempotency-Key']]); return new Response('{}', { status: 200 }); });
  await send('a'.repeat(32), 'member@example.org', { subject: 's', text: 't' });
  assert.deepEqual(calls[0], ['https://api.resend.com/emails', 'tech-phase-card-' + 'a'.repeat(32)]);
  assert.throws(() => resendMail({ apiKey: 'bad', from: 'billing@techphase.app' }), /unavailable/);
  const lookup = clerkUsers('sk_test_' + 'b'.repeat(20), async url => { calls.push([url]); return Response.json({ id: 'user_member1' }); });
  assert.equal((await lookup('user_member1')).id, 'user_member1'); assert.equal(calls.at(-1)[0], 'https://api.clerk.com/v1/users/user_member1');
  assert.equal(await lookup('../admin'), null);
}));

test('the scheduler is inert while TECH_PHASE_CARD_RENEWALS_ENABLED is off, and refuses a run outside its fence', async () => {
  const lines = [];
  assert.equal(await runCardRenewals({}, { log: l => lines.push(l) }), 0);
  assert.deepEqual(JSON.parse(lines[0]), { event: 'TECH_PHASE_CARD_RENEWALS', enabled: false });
  assert.equal(await runCardRenewals({ TECH_PHASE_CARD_RENEWALS_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_RUNTIME: 'railway-sandbox' }, { log: l => lines.push(l) }), 1);
  assert.equal(await runCardRenewals({ TECH_PHASE_CARD_RENEWALS_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'sandbox', TECH_PHASE_BILLING_RUNTIME: 'railway-sandbox', RAILWAY_GIT_BRANCH: 'main' }, { log: l => lines.push(l) }), 1);
  assert.deepEqual(JSON.parse(lines.at(-1)), { event: 'TECH_PHASE_CARD_RENEWALS_FAILED' });
  const report = await cardRenewalJob({ enabled: false })();
  assert.equal(report.enabled, false); assert.equal(report.charged, 0);
});

test('migration 012: erasure waits for the saved card to be deleted, clears card details, refuses the owners; purge removes card rows', async () => database('live', async ({ db, store, cards }) => {
  paid.clock = { time: T0 };
  const { id, paypal, clock } = await paid(store, cards, { user: 'user_erase1' });
  const erase = async user => (await db.query('SELECT tech_phase_billing_live.erase_member($1) AS r', [user])).rows[0].r;
  await assert.rejects(erase('user_erase1'), /open-contract/);
  await checkoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', now: () => clock.time }).cancel('user_erase1', id);
  assert.equal(await erase('user_erase1'), 'erased');
  const c = await cards.contract(id);
  assert.equal(c.last4, null); assert.equal(c.brand, null); assert.equal(c.network_reference_id, null);
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM tech_phase_billing_live.payments'), 1); // evidence stays
  // an unpaid card checkout does not block erasure
  await cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, now: () => clock.time }).start('user_erase2', 'JPY', 'sandbox-v1', 'month', CONSENT);
  assert.equal(await erase('user_erase2'), 'erased');
  for (const owner of ['user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb']) await assert.rejects(erase(owner), /owner-account/);
  await db.query("SELECT tech_phase_billing_live.purge_expired('2099-01-01T00:00:00Z')");
  for (const t of ['card_contracts', 'card_orders', 'card_notices', 'payments', 'subscriptions']) assert.equal(await count(db, `SELECT count(*)::int AS n FROM tech_phase_billing_live.${t}`), 0, t);
}, ['009_member_erasure.sql', '011_card_billing.sql', '012_card_member_erasure.sql', '012_card_member_erasure.sql']));

test('Sandbox acceptance script: refuses outside the Sandbox service, covers JPY and USD, prints statuses only', async () => {
  const lines = [];
  const base = { ...env(), TECH_PHASE_BILLING_RUNTIME: 'railway-sandbox', TECH_PHASE_CARD_ACCEPTANCE_CONFIRM: 'sandbox-card-acceptance' };
  await assert.rejects(runCardAcceptance({ env: { ...base, TECH_PHASE_CARD_ACCEPTANCE_CONFIRM: undefined }, fetcher: async () => assert.fail('no call') }), /CONFIRM_REQUIRED/);
  await assert.rejects(runCardAcceptance({ env: { ...base, TECH_PHASE_PAYPAL_ENV: 'live' }, fetcher: async () => assert.fail('no call') }), /SANDBOX_SERVICE_REQUIRED/);
  await assert.rejects(runCardAcceptance({ env: { ...base, TECH_PHASE_BILLING_RUNTIME: 'railway-live' }, fetcher: async () => assert.fail('no call') }), /SANDBOX_SERVICE_REQUIRED/);
  // A PayPal Sandbox double: JPY card orders are refused (PAYER_CANNOT_PAY), USD completes, like HQ's probe (Nov 29).
  const hosts = new Set(); const orders = new Map(); const byKey = new Map(); const tokens = new Set(['tok_ok']); let n = 0;
  const json = (body, status = 200) => Response.json(body, { status });
  const fetcher = async (url, options) => {
    const u = new URL(url); hosts.add(u.host);
    if (u.pathname === '/v1/oauth2/token') return json({ access_token: 'fixture-access-token', expires_in: 300 });
    const body = options.body ? JSON.parse(options.body) : null, key = options.headers?.['PayPal-Request-Id'];
    if (u.pathname === '/v2/checkout/orders') {
      if (byKey.has(key)) return json(orders.get(byKey.get(key)));
      const unit = body.purchase_units[0], card = body.payment_source.card;
      if (unit.amount.currency_code === 'JPY') return json({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'PAYER_CANNOT_PAY' }] }, 422);
      const id = 'ORDERACC' + (++n);
      let o;
      if (!card.number && !card.vault_id) o = { id, status: card.attributes.verification.method === 'SCA_ALWAYS' ? 'PAYER_ACTION_REQUIRED' : 'CREATED' };
      else if (card.attributes?.verification?.method === 'SCA_ALWAYS') o = { id, status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/x' }] };
      else o = { id, intent: 'CAPTURE', status: 'COMPLETED', payment_source: { card: { brand: 'VISA', last_digits: '1881', expiry: '2030-12', name: 'Test Payer',
        ...(card.number ? { attributes: { vault: { id: 'tok_ok', status: 'VAULTED', customer: { id: 'cust_1' } } } } : {}) } },
        purchase_units: [{ custom_id: unit.custom_id, amount: unit.amount, payments: { captures: [{ id: 'CAPACC' + n, status: 'COMPLETED', amount: unit.amount, custom_id: unit.custom_id,
          create_time: new Date().toISOString(), network_transaction_reference: { id: 'NTR123', date: '1129', network: 'VISA' } }] } }] };
      orders.set(id, o); byKey.set(key, id); return json(o, 201);
    }
    if (u.pathname.startsWith('/v3/vault/payment-tokens/')) {
      const t = u.pathname.split('/').pop();
      if (options.method === 'DELETE') { tokens.delete(t); return new Response(null, { status: 204 }); }
      return tokens.has(t) ? json({ id: t, payment_source: { card: { expiry: '2030-12' } } }) : json({}, 404);
    }
    return json({}, 404);
  };
  const code = await runCardAcceptance({ env: base, fetcher, log: l => lines.push(l) });
  assert.equal(code, 0);
  assert.deepEqual([...hosts], ['api-m.sandbox.paypal.com']);
  const jpy = lines.filter(l => l.currency === 'JPY'), usd = lines.filter(l => l.currency === 'USD');
  assert.deepEqual(jpy.map(l => [l.step, l.status]), [['service-create', 'card-currency-unavailable']]);
  assert.deepEqual(usd.map(l => l.step), ['service-create', 'sca-always', 'first-vault', 'renewal', 'renewal-replay', 'token-read', 'token-delete', 'token-gone']);
  assert.ok(usd.every(l => l.ok === true), JSON.stringify(usd));
  const printed = JSON.stringify(lines);
  for (const secret of ['fixture-secret', 'fixture-access-token', 'tok_ok', 'Test Payer', '4012888888881881', 'NTR123', 'ORDERACC']) assert.equal(printed.includes(secret), false, secret);
});
