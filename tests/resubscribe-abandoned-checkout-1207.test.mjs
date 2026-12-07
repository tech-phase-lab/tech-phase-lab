// Dec 7 (production, after release #1218): a FREE member who opened a PayPal checkout and left it could not subscribe again. /research/pro
// showed 「契約の状態を確認できませんでした。再確認」 with 申し込む disabled: the contract API answers such a member with the #1214 answer
// (verification 'pending', reason 'approval-pending'; HQ test members 03/04/05, PayPal already answers 404 for their Dec 6 checkout), and the
// card treated anything but "verified, no contract" as unconfirmed. Behind the button the open checkout row also blocked any new checkout
// for another plan or by card (EXISTING_SUBSCRIPTION), and the same plan failed on PayPal's 404.
// Rule (stale-checkout.mjs lapsedCheckout): before a new checkout, ask PayPal about the member's open, never-paid PayPal checkout.
//   - 404 / CANCELLED / EXPIRED with no payment: it can no longer be approved or charged -> closed ('expired'), a new checkout opens.
//   - still APPROVAL_PENDING (or anything else, or PayPal unreachable): kept. The same plan resumes it (its approval link); another plan or
//     the card stays EXISTING_SUBSCRIPTION, so there are never two approvable PayPal links (PayPal cannot cancel APPROVAL_PENDING, and an
//     approval on a closed row would be reconciled, paid and granted by the webhook with no review hold: shown at the end).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {checkoutService} from '../services/tech-phase-billing/checkout.mjs';
import {reconciliationService, monthlyBoundary} from '../services/tech-phase-billing/settlement.mjs';
import {webhookService} from '../services/tech-phase-billing/webhook.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {accountDeletionCheck} from '../services/tech-phase-billing/account-deletion-check.mjs';
import {liveHandler} from '../services/tech-phase-billing/live-http.mjs';
import {lapsedCheckout, CREATE_WINDOW_MS} from '../services/tech-phase-billing/stale-checkout.mjs';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const S = 'tech_phase_billing_live';
const CONSENT = '2026-12-07T00:00:00.000Z';
const PLANS = {JPY: 'P-' + 'J'.repeat(24), USD: 'P-' + 'U'.repeat(24), JPY_YEAR: 'P-' + 'Y'.repeat(24), USD_YEAR: 'P-' + 'V'.repeat(24)};
const OLD = 'I-OLDCHECKOUT01';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const hoursAgo = h => new Date(Date.now() - h * 3600000);
const notFound = () => Error('PAYPAL_SUBSCRIPTION_NOT_FOUND');
const link = token => [{rel: 'approve', href: `https://www.paypal.com/webapps/billing/subscriptions?ba_token=${token}`}];

async function ledger(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql']) await db.exec(read('../db/tech-phase/' + file));
  const pool = {query: (...a) => db.query(...a), connect: async () => ({query: (...a) => db.query(...a), release() {}})};
  return {db, store: billingStore(pool, 'live'), cards: cardStore(pool, 'live')};
}
/** The production case: a monthly JPY PayPal checkout opened 10 hours ago (Dec 6 14:19Z for HQ member 03), never approved, nothing paid. */
async function abandoned(db, user, {minor = 2980, currency = 'JPY', created = hoursAgo(10), id = crypto.randomUUID(), paypalId = OLD} = {}) {
  await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,paypal_id,currency,minor,terms_version,terms_consent_at,state,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,'pro-live-v1',$6,'approval_pending',$7,$7)`, [id, user, paypalId, currency, minor, new Date(CONSENT), created]);
  return id;
}
/** A PayPal double: get() answers per subscription id ('missing' -> authenticated 404, Error -> thrown, object -> returned). */
let serial = 0;
function paypalDouble(answers = {}) {
  const created = [];
  return {created, environment: 'live',
    async get(id) { const a = answers[id]; if (a === 'missing' || a === undefined) throw notFound(); if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; },
    async create({id, currency, period}) {
      const providerId = `I-NEWCHECKOUT${String(++serial).padStart(2, '0')}`;
      created.push({id, currency, period, providerId});
      return {id: providerId, approvalUrl: `https://www.paypal.com/webapps/billing/subscriptions?ba_token=BA-${providerId.slice(2)}`};
    }};
}
const rowOf = async (db, id) => (await db.query(`SELECT * FROM ${S}.subscriptions WHERE id=$1`, [id])).rows[0];
const openRows = async (db, user) => (await db.query(`SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired')`, [user])).rows;

test('the rule: only a never-paid checkout PayPal can no longer approve, older than the create window', () => {
  const now = Date.now();
  const row = (over = {}) => ({id: 'p1', paypal_id: OLD, state: 'approval_pending', created_at: hoursAgo(10), has_payments: false, has_events: false, held: false, ...over});
  const remote = (over = {}) => ({id: OLD, custom_id: 'p1', status: 'CANCELLED', ...over});
  assert.equal(lapsedCheckout(row(), {error: notFound()}, now), true);
  assert.equal(lapsedCheckout(row({state: 'creating'}), {error: notFound()}, now), true);
  assert.equal(lapsedCheckout(row({created_at: hoursAgo(80)}), {error: notFound()}, now), true); // past 72h too (the recovery job closes those anyway)
  assert.equal(lapsedCheckout(row(), {remote: remote()}, now), true);
  assert.equal(lapsedCheckout(row(), {remote: remote({status: 'EXPIRED'})}, now), true);
  // PayPal can still approve it, or it was approved / paid, or PayPal could not answer: kept.
  for (const outcome of [{remote: remote({status: 'APPROVAL_PENDING'})}, {remote: remote({status: 'APPROVED'})}, {remote: remote({status: 'ACTIVE'})},
    {remote: remote({status: 'SUSPENDED'})}, {remote: remote({billing_info: {last_payment: {time: 'x'}}})}, {remote: remote({id: 'I-SOMEONEELSE1'})},
    {remote: remote({custom_id: 'p2'})}, {error: Error('PAYPAL_UNAVAILABLE')}, {}])
    assert.equal(lapsedCheckout(row(), outcome, now), false, JSON.stringify(outcome));
  // Ledger facts: a payment, a webhook event, a review hold, an unknown flag, or a row that is not an open PayPal checkout: kept.
  for (const over of [{has_payments: true}, {has_events: true}, {held: true}, {has_payments: undefined}, {has_events: undefined}, {held: undefined},
    {state: 'active'}, {state: 'suspended'}, {state: 'cancelled'}, {state: 'expired'}, {paypal_id: null}, {created_at: null},
    {created_at: new Date(now - CREATE_WINDOW_MS + 60000)}])
    assert.equal(lapsedCheckout(row(over), {error: notFound()}, now), false, JSON.stringify(over));
});

test('production case, same plan: PayPal 404 for the old checkout -> it is closed and a new PayPal checkout opens', async t => {
  const {db, store} = await ledger(t);
  const user = 'user_HqTest03', old = await abandoned(db, user);
  // Before: the account card answers the #1214 interrupted checkout (the UI now lets this member subscribe).
  const paypal = paypalDouble({[OLD]: 'missing'});
  const before = await accountContract({store, paypal: {getDetails: paypal.get}, plans: PLANS}, user);
  assert.equal(before.verification, 'pending'); assert.equal(before.reason, 'approval-pending');
  const svc = checkoutService({store, paypal, termsVersion: 'pro-live-v1'});
  const result = await svc.start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.match(result.approvalUrl, /ba_token=BA-NEWCHECKOUT\d\d$/);
  assert.deepEqual(paypal.created.map(c => [c.currency, c.period]), [['JPY', 'month']]);
  assert.equal((await rowOf(db, old)).state, 'expired');
  const open = await openRows(db, user);
  assert.equal(open.length, 1); assert.equal(open[0].id, result.id); assert.equal(open[0].paypal_id, paypal.created[0].providerId);
  // Repeating the click resumes the new checkout (it is fresh and PayPal holds it): no third subscription.
  const again =paypalDouble({'I-NEWCHECKOUT01': {id: 'I-NEWCHECKOUT01', custom_id: result.id, status: 'APPROVAL_PENDING', links: link('BA-NEW1AAAAAA')}});
  const resumed = await checkoutService({store, paypal: again, termsVersion: 'pro-live-v1'}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(resumed.id, result.id); assert.equal(again.created.length, 0); assert.match(resumed.approvalUrl, /BA-NEW1AAAAAA/);
});

test('different plan / currency: PayPal 404 -> replaced; a yearly first-time checkout and a USD checkout both open', async t => {
  const {db, store} = await ledger(t);
  for (const [user, currency, period, paypalId] of [['user_HqTest04', 'JPY', 'year', 'I-OLDCHECKOUT04'], ['user_HqTest05', 'USD', 'month', 'I-OLDCHECKOUT05']]) {
    const old = await abandoned(db, user, {paypalId}), paypal = paypalDouble();
    const result = await checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, currency, 'pro-live-v1', period, CONSENT);
    assert.ok(result.approvalUrl); assert.deepEqual(paypal.created.map(c => [c.currency, c.period]), [[currency, period]]);
    assert.equal((await rowOf(db, old)).state, 'expired');
    assert.equal((await openRows(db, user)).length, 1);
  }
});

test('PayPal still holds the old link (APPROVAL_PENDING): same plan resumes it, another plan stays 409, never two approvable links', async t => {
  const {db, store} = await ledger(t);
  const user = 'user_Pending1', old = await abandoned(db, user, {created: hoursAgo(2)});
  const paypal = paypalDouble({[OLD]: {id: OLD, custom_id: old, status: 'APPROVAL_PENDING', links: link('BA-OLDLINK0001')}});
  const svc = checkoutService({store, paypal, termsVersion: 'pro-live-v1'});
  const resumed = await svc.start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(resumed.id, old); assert.match(resumed.approvalUrl, /BA-OLDLINK0001/); assert.equal(resumed.status, 'APPROVAL_PENDING');
  for (const [currency, period] of [['JPY', 'year'], ['USD', 'month'], ['USD', 'year']])
    await assert.rejects(svc.start(user, currency, 'pro-live-v1', period, CONSENT), /EXISTING_SUBSCRIPTION/);
  assert.equal(paypal.created.length, 0);
  assert.equal((await rowOf(db, old)).state, 'approval_pending');
  // APPROVED / ACTIVE (approval landed, payment not yet recorded): kept as well.
  for (const status of ['APPROVED', 'ACTIVE']) {
    const p = paypalDouble({[OLD]: {id: OLD, custom_id: old, status}});
    await assert.rejects(checkoutService({store, paypal: p, termsVersion: 'pro-live-v1'}).start(user, 'USD', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/);
    assert.equal((await rowOf(db, old)).state, 'approval_pending');
  }
});

test('PayPal unreachable, a fresh checkout, or ledger evidence: nothing is closed (today\'s behaviour)', async t => {
  const {db, store} = await ledger(t);
  // PayPal unreachable: another plan is still 409, the same plan fails as before (no new PayPal subscription is created).
  const u1 = 'user_Down1', o1 = await abandoned(db, u1), down = paypalDouble({[OLD]: Error('PAYPAL_UNAVAILABLE')});
  const svc = checkoutService({store, paypal: down, termsVersion: 'pro-live-v1'});
  await assert.rejects(svc.start(u1, 'USD', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/);
  await assert.rejects(svc.start(u1, 'JPY', 'pro-live-v1', 'month', CONSENT), /PAYPAL_UNAVAILABLE/);
  assert.equal((await rowOf(db, o1)).state, 'approval_pending'); assert.equal(down.created.length, 0);
  // A 404 within the create window (PayPal may not be consistent yet): kept.
  const u2 = 'user_Fresh1', o2 = await abandoned(db, u2, {created: new Date(Date.now() - 60000), paypalId: 'I-FRESHCHECK01'});
  await assert.rejects(checkoutService({store, paypal: paypalDouble(), termsVersion: 'pro-live-v1'}).start(u2, 'USD', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/);
  assert.equal((await rowOf(db, o2)).state, 'approval_pending');
  // A payment row, a webhook event or a review hold on the row: kept even on a 404.
  const evidence = {
    payment: id => db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ('TX-EV-1',$1,'JPY',2980,now())`, [id]),
    event: id => db.query(`INSERT INTO ${S}.events(event_id,event_type,subscription_id,transaction_id) VALUES ('WH-EV-1','BILLING.SUBSCRIPTION.ACTIVATED',$1,'TX-EV-2')`, [id]),
    hold: id => db.query(`INSERT INTO ${S}.review_holds(subscription_id,reason) VALUES ($1,'DISPUTED')`, [id])};
  let n = 0;
  for (const [name, add] of Object.entries(evidence)) {
    const user = `user_Evidence${++n}`, paypalId = `I-EVIDENCE0000${n}`, id = await abandoned(db, user, {paypalId});
    await add(id);
    await assert.rejects(checkoutService({store, paypal: paypalDouble(), termsVersion: 'pro-live-v1'}).start(user, 'USD', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/, name);
    assert.equal((await rowOf(db, id)).state, 'approval_pending', name);
    // The store's own statement re-checks the same conditions (a caller that skipped lapsedCheckout still cannot close it).
    assert.equal(await store.closeLapsedCheckout(user, id, paypalId), false, name);
  }
  // Another member's row, or a mismatched PayPal id: never closed.
  assert.equal(await store.closeLapsedCheckout('user_Other', o1, OLD), false);
  assert.equal(await store.closeLapsedCheckout(u1, o1, 'I-NOTTHISONE01'), false);
});

test('PayPal end to end: abandoned checkout -> new checkout -> approval + payment webhook -> PRO; the closed row is never granted', async t => {
  const {db, store} = await ledger(t);
  const user = 'user_HqTest03', old = await abandoned(db, user);
  const contracts = {[OLD]: 'missing'};
  const paypal = {...paypalDouble(contracts), verify: async () => true,
    async transactions(id) {
      const row = contracts[id];
      return {transactions: [{id: 'TX-NEW-1', status: 'COMPLETED', time: row.billing_info.last_payment.time, amount_with_breakdown: {gross_amount: row.billing_info.last_payment.amount}}]};
    }};
  paypal.get = async id => { const a = contracts[id]; if (a === 'missing' || a === undefined) throw notFound(); return a; };
  const created = paypal.created;
  const reconciliation = reconciliationService({store, paypal, plans: PLANS});
  const webhook = webhookService({store, paypal, reconciliation, allowedUser: () => true});
  const started = await checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  const providerId = created[0].providerId;
  // The member approves the new link; PayPal charges the first month and sends the signed notification.
  const start = new Date(Date.now() - 1000).toISOString(), amount = {currency_code: 'JPY', value: '2980'};
  contracts[providerId] = {id: providerId, custom_id: started.id, plan_id: PLANS.JPY, status: 'ACTIVE', start_time: start,
    billing_info: {last_payment: {amount, time: start}, outstanding_balance: {currency_code: 'JPY', value: '0'}, failed_payments_count: 0,
      next_billing_time: monthlyBoundary(start, 1), cycle_executions: [{tenure_type: 'REGULAR', sequence: 1, cycles_completed: 1}]}};
  const result = await webhook({}, {id: 'WH-NEW-1', event_type: 'PAYMENT.SALE.COMPLETED', resource: {billing_agreement_id: providerId}});
  assert.equal(result.status, 'verified'); assert.equal(result.plan, 'pro');
  assert.equal((await store.entitlement(user)).plan, 'pro');
  assert.equal((await rowOf(db, started.id)).state, 'active');
  // Only the new contract was paid; the closed row has no payment and stays closed. A late notification for the old id is answered by
  // PayPal with 404 (it no longer exists), so it can neither be charged nor reconciled into a grant.
  const paid = (await db.query(`SELECT subscription_id FROM ${S}.payments`)).rows.map(r => r.subscription_id);
  assert.deepEqual(paid, [started.id]);
  assert.equal((await rowOf(db, old)).state, 'expired');
  await assert.rejects(webhook({}, {id: 'WH-OLD-1', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED', resource: {id: OLD}}), /PAYPAL_SUBSCRIPTION_NOT_FOUND/);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${S}.payments`)).rows[0].n, 1);
  // The account card and deletion check now see the paid contract.
  const view = await accountContract({store, paypal: {getDetails: paypal.get}, plans: PLANS}, user);
  assert.equal(view.verification, 'verified'); assert.equal(view.status, 'active');
  assert.equal((await accountDeletionCheck({store, paypal, plans: PLANS}, user)).reason, 'auto-renew-active');
});

test('why an APPROVAL_PENDING checkout is never closed: an approval on a closed row is reconciled and granted with no review hold', async t => {
  // Today's webhook path, shown on purpose: findSubscription has no state filter, so a payment for a subscription whose row we had closed
  // is recorded and granted, and the row stays 'expired'. That is the double-charge risk lapsedCheckout() avoids by closing only what PayPal
  // can no longer approve.
  const {db, store} = await ledger(t);
  const user = 'user_Orphan1', id = await abandoned(db, user);
  await db.query(`UPDATE ${S}.subscriptions SET state='expired' WHERE id=$1`, [id]);
  const start = new Date(Date.now() - 1000).toISOString(), amount = {currency_code: 'JPY', value: '2980'};
  const remote = {id: OLD, custom_id: id, plan_id: PLANS.JPY, status: 'ACTIVE', start_time: start,
    billing_info: {last_payment: {amount, time: start}, outstanding_balance: {currency_code: 'JPY', value: '0'}, failed_payments_count: 0,
      next_billing_time: monthlyBoundary(start, 1), cycle_executions: [{tenure_type: 'REGULAR', sequence: 1, cycles_completed: 1}]}};
  const paypal = {verify: async () => true, get: async () => remote,
    transactions: async () => ({transactions: [{id: 'TX-ORPHAN-1', status: 'COMPLETED', time: start, amount_with_breakdown: {gross_amount: amount}}]})};
  const reconciliation = reconciliationService({store, paypal, plans: PLANS});
  const result = await webhookService({store, paypal, reconciliation, allowedUser: () => true})({}, {id: 'WH-ORPHAN-1', event_type: 'PAYMENT.SALE.COMPLETED', resource: {billing_agreement_id: OLD}});
  assert.equal(result.status, 'verified'); assert.equal(result.plan, 'pro');
  assert.equal((await rowOf(db, id)).state, 'expired');
  assert.equal(await store.hasReviewHold(user, id), false);
});

test('card after an abandoned PayPal checkout: live card-create closes the 404 checkout, the card form opens, the kickback grants PRO', async t => {
  const {db, store, cards} = await ledger(t);
  const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app', ...ON};
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1'});
  const request = body => new Request('https://techphase.app/live/card-create', {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: JSON.stringify(body)});
  const handler = (user, paypal) => liveHandler({env, identity: async () => user,
    services: async () => ({store, checkout: checkoutService({store, paypal, termsVersion: 'pro-live-v1'}), card: {releaseUnpaid: userId => cards.releaseUnpaid(userId), service: card}})});
  // PayPal still holds the old link: the card is refused as before (409), nothing is closed.
  const pendingUser = 'user_CardPending', pendingRow = await abandoned(db, pendingUser);
  const error = console.error; console.error = () => {};
  try {
    const refused = await handler(pendingUser, paypalDouble({[OLD]: {id: OLD, custom_id: pendingRow, status: 'APPROVAL_PENDING'}}))(request({period: 'month', acceptedTerms: 'pro-live-v1', consentAt: CONSENT}), 'card-create');
    assert.equal(refused.status, 409);
  } finally { console.error = error; }
  assert.equal((await rowOf(db, pendingRow)).state, 'approval_pending');
  // PayPal answers 404: the card checkout opens.
  const user = 'user_HqTest04', old = await abandoned(db, user, {paypalId: 'I-OLDCHECKOUT04'});
  const response = await handler(user, paypalDouble())(request({period: 'month', acceptedTerms: 'pro-live-v1', consentAt: CONSENT}), 'card-create');
  assert.equal(response.status, 200);
  const started = await response.json();
  assert.equal(started.form.fields.am, '2980');
  assert.equal((await rowOf(db, old)).state, 'expired');
  // ROBOT PAYMENT's kickback for the first charge: PRO, and the account card shows the card contract.
  const kick = new URLSearchParams({gid: '5551207', rst: '1', cod: started.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', acid: '7771207'}).toString();
  assert.equal(await card.kickback('payment', kick), 'processed');
  assert.equal((await store.entitlement(user)).plan, 'pro');
  const view = await accountContract({store, paypal: {}, plans: PLANS, card: {service: card}}, user);
  assert.equal(view.status, 'active'); assert.equal(view.paymentMethod.provider, 'card');
  assert.deepEqual((await db.query(`SELECT subscription_id FROM ${S}.payments`)).rows.map(r => r.subscription_id), [started.id]);
});

test('owner accounts: the same server rule (nothing owner-specific is closed or refused), and the UI never blocks the owner', async t => {
  const {db, store} = await ledger(t);
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    const old = await abandoned(db, owner, {paypalId: owner === OWNER_ACCOUNT_ID ? 'I-OWNERCHECK001' : 'I-OWNERCHECK002'});
    const result = await checkoutService({store, paypal: paypalDouble(), termsVersion: 'pro-live-v1'}).start(owner, 'JPY', 'pro-live-v1', 'month', CONSENT);
    assert.ok(result.approvalUrl); assert.equal((await rowOf(db, old)).state, 'expired');
  }
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /const freeUnverified = effective === "free" && !preview && !owner && \(contract\.state === "unknown" \|\| \(c !== null && !freeMayCheckout\(c\)\)\);/);
});

// ---- UI: the contract answer that lets a FREE member subscribe -------------------------------------------------------------------
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
function load(path) {
  const out = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  const mod = {exports: {}};
  new Function('require', 'module', 'exports', out)(id => {
    if (id.startsWith('@/')) { for (const ext of ['.ts', '.tsx']) if (existsSync(new URL(id.slice(2) + ext, root))) return load(id.slice(2) + ext); }
    return require(id);
  }, mod, mod.exports);
  return mod.exports;
}

test('UI: an interrupted checkout (pending / approval-pending) is a FREE member who can subscribe; anything unconfirmed is not', () => {
  const {readContract, freeMayCheckout} = load('app/research/account/account-data.ts');
  // Exactly what production's contract API answers for HQ members 03/04/05.
  const interrupted = {accessPlan: 'free', verification: 'pending', status: null, autoRenew: null, amount: null, currency: 'JPY', nextBillingAt: null,
    accessExpiresAt: null, startedAt: null, paymentMethod: null, payments: [], unavailableFields: ['status', 'amount', 'nextBillingAt', 'accessExpiresAt'],
    reason: 'approval-pending', yearlyEligible: true};
  assert.equal(readContract(interrupted).reason, 'approval-pending');
  assert.equal(freeMayCheckout(readContract(interrupted)), true);
  // A card checkout left unpaid gives the same answer with no currency.
  assert.equal(freeMayCheckout(readContract({...interrupted, currency: null})), true);
  assert.equal(freeMayCheckout(readContract({...interrupted, verification: 'verified', status: 'none', reason: undefined})), true);
  for (const over of [{reason: undefined}, {reason: 'review-required'}, {reason: 'provider-state-unconfirmed'}, {verification: 'unavailable'},
    {verification: 'unavailable', reason: 'approval-pending'}, {accessPlan: 'pro'}, {verification: 'verified', status: 'active', reason: null},
    {verification: 'verified', status: 'renewal-stopped', reason: null}, {verification: 'verified', status: null, reason: null}])
    assert.equal(freeMayCheckout(readContract({...interrupted, ...over})), false, JSON.stringify(over));
});
