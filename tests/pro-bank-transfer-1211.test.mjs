// Tech Phase PRO yearly by bank transfer (ROBOT PAYMENT バンクチェック; owner order Dec 11 「大至急作って」). RESOLUTE's bank transfer
// (resolute-bank-1209) is the pattern: 受付 never grants, 入金 grants once, expiry is read from the deadline, PRO bought another way
// cancels the waiting order with 「お振り込みは不要になりました」, one receipt from Tech Phase, owner accounts always allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {cardWiring} from '../services/tech-phase-billing/card-wiring.mjs';
import {bankView} from '../services/tech-phase-billing/bank.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {accountDeletionCheck} from '../services/tech-phase-billing/account-deletion-check.mjs';
import {proBuyerList, proBankStatus} from '../services/tech-phase-billing/buyer-list.mjs';
import {signupMail, signupMailWorker, proBankNoticeMail, proBankNoticeWorker, HQ_TEST_IDS} from '../services/tech-phase-billing/signup-mail.mjs';
import {liveHandler} from '../services/tech-phase-billing/live-http.mjs';
import {applyProBankOrders, main as applyMain} from '../scripts/tech-phase/apply-pro-bank-orders.mjs';
import {bankCheckoutAllowed, cardCheckoutAllowed, handleCardKickback, proBankCheckoutAllowed} from '../lib/membership/card-payment.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {bankForm, proBankUrl, returnTarget} from '../lib/membership/billing-client.ts';
import {proBankLeave, PRO_BANK_COPY} from '../lib/membership/pro-bank.ts';
import {bankStatusFromAnswer} from '../lib/resolute/bank-order.ts';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const BANK = {...ON, ROBOT_PAYMENT_BANK_ENABLED: 'true'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const S = 'tech_phase_billing_live';
const DAY = 86400000;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
const ACCOUNT = '0005.りそな銀行.001.平成第一支店.普通.1234567.株式会社RobotPayment収納代行用';
const ymd = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10).replaceAll('-', '');
const accepted = (cod, gid, exp, extra = {}) => kick({gid, rst: '1', ap: 'BANK', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', bank: ACCOUNT, exp, ...extra});
const deposit = (cod, gid, exp, extra = {}) => kick({gid, rst: '1', ap: 'BAN_SAL', ec: '', god: '1', cod, am: '29800', tx: '0', sf: '0', ta: '29800', mf: '1', nk: '29800', nkd: ymd(Date.now()), bank: ACCOUNT, exp, ...extra});
const clerkUser = id => ({id, primary_email_address_id: 'idn_1', email_addresses: [{id: 'idn_1', email_address: `${id}@example.test`, verification: {status: 'verified'}}]});

async function ledger({erasure = false} = {}) {
  const db = new PGlite();
  for (const role of ['tech_phase_billing_live_writer', 'tech_phase_member_erasure']) await db.exec(`CREATE ROLE ${role}`);
  const files = ['005_billing_live', ...(erasure ? ['006_live_recovery', '009_member_erasure', '013_member_erasure_protected', '017_member_erasure_unapproved_checkout'] : []),
    '008_yearly_plans', '010_terms_consent', '014_robot_payment', '015_signup_mail', '016_card_payment_mails', '018_pro_bank_orders', '018_pro_bank_orders'];
  for (const f of files) await db.exec(read(`../db/tech-phase/${f}.sql`));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  const store = billingStore(pool, 'live', {cardGrace: true});
  let clock = Date.now();
  const wiring = cardWiring({env: BANK, pool, store, mode: 'live', termsVersion: 'pro-live-v1', now: () => clock});
  return {db, query, pool, store, wiring, bank: wiring.bank, tick: ms => { clock += ms; }, now: () => clock};
}

test('who sees 銀行振込 on PRO: the card audience with the bank flag (public together with card), owner accounts always, kill switch', () => {
  const env = {...BANK, ROBOT_PAYMENT_TESTER_IDS: 'user_Tester1'};
  assert.equal(proBankCheckoutAllowed(env, 'user_Tester1'), true);
  assert.equal(proBankCheckoutAllowed(env, 'user_Someone'), false, 'testers audience: not everyone yet');
  assert.equal(proBankCheckoutAllowed(env, null), false);
  assert.equal(proBankCheckoutAllowed({...BANK, ROBOT_PAYMENT_AUDIENCE: 'everyone'}, 'user_Someone'), true, 'goes public with card');
  assert.equal(proBankCheckoutAllowed(ON, 'user_Tester1'), false, 'never without the bank flag');
  assert.equal(proBankCheckoutAllowed({...env, ROBOT_PAYMENT_PRO_BANK_ENABLED: 'false'}, 'user_Tester1'), false, 'PRO kill switch');
  assert.equal(bankCheckoutAllowed({...env, ROBOT_PAYMENT_PRO_BANK_ENABLED: 'false'}, 'user_Tester1'), true, 'RESOLUTE bank unaffected');
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(proBankCheckoutAllowed(env, owner), true, 'AGENTS.md: the owner accounts can use every feature');
    assert.equal(proBankCheckoutAllowed(BANK, owner), true);
    assert.equal(cardCheckoutAllowed(env, owner), true);
  }
  // The web gateway answers proBank next to card, and gates bank-create with the same rule.
  const live = read('../lib/membership/billing-live.ts');
  assert.match(live, /proBank:Boolean\(userId\)&&allowed&&proBankCheckoutAllowed\(process\.env,userId\)/);
  // Members: the same rule; a signed-out PRO buyer (owner Dec 12, pro-guest.ts) only with the guest bank row.
  assert.match(live, /if\(action==="bank-create"&&!\(userId\?proBankCheckoutAllowed\(process\.env,userId\):Boolean\(guestId\)&&guest\.bank\)\)return reply\(\{error:"bank-disabled"\},403\);/);
  assert.match(read('../app/research/account/render.tsx'), /const bankAvailable = cardAvailable && "userId" in member && proBankCheckoutAllowed\(process\.env, member\.userId\);/);
});

test('sheet: 銀行振込 only on the yearly yen sheet of the Japanese page; monthly never; the same rows as RESOLUTE', async () => {
  const {proBankRow} = await importCard();
  assert.equal(proBankRow({ja: true, period: 'year', currency: 'JPY', allowed: true}), true);
  assert.equal(proBankRow({ja: true, period: 'month', currency: 'JPY', allowed: true}), false, 'monthly: no bank row');
  assert.equal(proBankRow({ja: false, period: 'year', currency: 'JPY', allowed: true}), false, 'English: no bank row');
  assert.equal(proBankRow({ja: true, period: 'year', currency: 'USD', allowed: true}), false);
  assert.equal(proBankRow({ja: true, period: 'year', currency: 'JPY', allowed: false}), false);
  // The PRO sheet's PayPal and bank lines are RESOLUTE's (owner, Dec 11: both sheets look exactly alike).
  const {RESOLUTE_PAYPAL_SUB} = await import('../app/resolute/pay-rows.ts');
  const sheet = read('../app/research/pay-sheet.tsx');
  assert.ok(sheet.includes(`paypalSub: "${RESOLUTE_PAYPAL_SUB.ja}"`) && sheet.includes(`paypalSub: "${RESOLUTE_PAYPAL_SUB.en}"`));
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /onBankSubscribe=\{!bankAvailable \? undefined : preview \? \(\) => undefined : consentAt => void subscribeByBank\(consentAt\)\}/);
  assert.match(view, /if \(pay === "bank"\) \{ if \(period === "year"\) void subscribeByBank\(at\); \}/);
});
let card;
async function importCard() {
  if (card) return card;
  const {build} = await import('esbuild');
  const {mkdtemp} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const dir = await mkdtemp(join(process.cwd(), '.pro-bank-')), outfile = join(dir, 'card.cjs');
  const stubs = {name: 'stubs', setup(b) {
    b.onResolve({filter: /^next\/(font\/local|font\/google|link)$/}, a => ({path: a.path, namespace: 'stub'}));
    b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({loader: 'js', contents: 'const f=()=>({className:"",variable:"v",style:{}});module.exports=new Proxy(f,{get:(t,k)=>k==="__esModule"?false:f});'}));
  }};
  await build({entryPoints: ['app/research/pro-offer-card.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', '/fonts/*'], loader: {'.css': 'empty'}, alias: {'@': '.'}, plugins: [stubs]});
  card = createRequire(import.meta.url)(outfile);
  (await import('node:fs/promises')).rm(dir, {recursive: true, force: true});
  return card;
}

test('form and return: ROBOT PAYMENT bankcheck, 29,800 yen, P code, 支払期限 = JST day + 7; the return goes to PRO お振込のご案内', () => {
  const config = rp.robotPaymentConfig(BANK), id = '12345678-1234-4234-8234-123456789abc';
  const form = rp.bankFormFields(config, {id, minor: 29800, now: Date.parse('2026-12-12T03:00:00Z'), line: 'P'});
  assert.deepEqual(form, {action: 'https://credit.j-payment.co.jp/link/bankcheck', fields: {aid: '135796', cod: 'P12345678123442348234123456789abc', jb: 'CAPTURE', am: '29800', tx: '0', sf: '0', exp: '20261219'}});
  assert.throws(() => rp.bankFormFields(rp.robotPaymentConfig({...BANK, ROBOT_PAYMENT_PRO_BANK_ENABLED: 'false'}), {id, minor: 29800, line: 'P'}), /BANK_DISABLED/);
  assert.deepEqual(bankForm(form, 'P'), form);
  assert.throws(() => bankForm(form), /billing-unavailable/, 'the RESOLUTE check never posts a P code');
  assert.equal(proBankUrl(id), `/research/pro/bank?order=${id}`);
  // ROBOT PAYMENT may append the code: a bank order started here still goes to its guide.
  assert.deepEqual(returnTarget({kind: 'pro', id}, {kind: 'pro-bank', id}), {kind: 'pro-bank', id});
  assert.deepEqual(returnTarget(null, {kind: 'pro-bank', id}), {kind: 'pro-bank', id});
  assert.deepEqual(returnTarget({kind: 'pro', id, gid: '1'}, {kind: 'pro', id}), {kind: 'pro', id, gid: '1'}, 'card returns unchanged');
  assert.match(read('../app/research/account/billing/screen.tsx'), /if \(pending\.kind === "pro-bank"\) \{ window\.location\.replace\(proBankUrl\(pending\.id\)\); return; \}/);
  assert.equal(proBankLeave('waiting'), null); assert.equal(proBankLeave('preparing'), null); assert.equal(proBankLeave('underpaid'), null);
  assert.equal(proBankLeave('paid'), '/research/account'); assert.equal(proBankLeave('expired'), '/research/pro'); assert.equal(proBankLeave('cancelled'), '/research/pro');
  assert.equal(PRO_BANK_COPY.term, '1年間・自動更新なし'); assert.equal(PRO_BANK_COPY.lead, '入金を確認したら、メールでお知らせします');
});

test('ledger: order → 受付 (no PRO) → 入金不足 (no PRO) → 入金 (PRO one year, no renewal, one receipt), idempotent kickbacks', async t => {
  const {db, query, pool, store, wiring, bank, now} = await ledger(); t.after(() => db.close());
  const member = 'user_BankPro1';
  const created = await bank.create(member, 'pro-live-v1', CONSENT);
  assert.equal(created.state, 'created');
  const cod = created.form.fields.cod, exp = created.form.fields.exp;
  assert.equal(cod, 'P' + created.orderId.replaceAll('-', '')); assert.equal(created.form.fields.am, '29800');
  assert.equal((await bank.order(member, created.orderId)).bank.status, 'preparing');
  await assert.rejects(bank.order('user_Other', created.orderId), /SUBSCRIPTION_NOT_FOUND/, 'only the owner of the order reads it');
  // 受付: account and deadline; never PRO. Twice → duplicate.
  assert.equal(await wiring.kickback('payment', accepted(cod, '7001', exp)), 'processed');
  assert.equal(await wiring.kickback('payment', accepted(cod, '7001', exp)), 'duplicate');
  assert.equal((await store.entitlement(member, now())).plan, 'free');
  const view = await bank.order(member, created.orderId);
  assert.equal(view.bank.status, 'waiting'); assert.equal(view.bank.account.number, '1234567'); assert.equal(view.bank.payBy, exp);
  assert.deepEqual(bankStatusFromAnswer(view)?.status, 'waiting', 'the guide page reads the answer with RESOLUTE\'s checker');
  assert.equal((await bank.pending(member)).orderId, created.orderId);
  // A second 申し込む while it waits: no new order, the member goes to 案内.
  assert.deepEqual(await bank.create(member, 'pro-live-v1', CONSENT), {state: 'waiting', orderId: created.orderId});
  // The amount must be ours.
  await assert.rejects(wiring.kickback('payment', deposit(cod, '7001', exp, {am: '2980', ta: '2980', nk: '2980'})), /PAYMENT_MISMATCH/);
  // 入金不足 (mf=2): recorded, no PRO.
  assert.equal(await wiring.kickback('payment', deposit(cod, '7001', exp, {mf: '2', nk: '20000'})), 'underpaid');
  assert.equal((await store.entitlement(member, now())).plan, 'free');
  assert.equal((await bank.order(member, created.orderId)).bank.status, 'underpaid');
  // 入金 (mf=1): PRO for one year from the payment, never renewing; the same entitlement source as every PRO purchase.
  assert.equal(await wiring.kickback('payment', deposit(cod, '7001', exp)), 'processed');
  assert.equal(await wiring.kickback('payment', deposit(cod, '7001', exp)), 'duplicate');
  const ent = await store.entitlement(member, now());
  assert.equal(ent.plan, 'pro');
  const days = (Date.parse(ent.proExpiresAt) - now()) / DAY;
  assert.ok(days > 364 && days < 366, `one year (${days})`);
  const sub = (await query(`SELECT * FROM ${S}.subscriptions WHERE user_id=$1`, [member])).rows;
  assert.equal(sub.length, 1); assert.equal(sub[0].provider, 'robotpayment-bank'); assert.equal(sub[0].state, 'cancelled'); assert.equal(sub[0].minor, 29800);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.payments`)).rows[0].n, 1);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.signup_mails`)).rows[0].n, 1, 'one receipt queued');
  assert.equal((await bank.order(member, created.orderId)).bank.status, 'paid');
  // A different gid for the same order is never a second PRO.
  await assert.rejects(wiring.kickback('payment', deposit(cod, '7002', exp)), /PAYMENT_CONFLICT/);
  // The account page: 有効期限 and 自動更新なし (renewal off), bank as the payment method, nothing to cancel.
  const contract = await accountContract({store, paypal: {}, plans: {}, card: wiring}, member);
  assert.equal(contract.status, 'renewal-stopped'); assert.equal(contract.autoRenew, false); assert.equal(contract.nextBillingAt, null);
  assert.equal(contract.accessExpiresAt, ent.proExpiresAt); assert.deepEqual(contract.paymentMethod, {provider: 'bank', brand: null, last4: null});
  assert.equal(contract.period, 'year'); assert.equal(contract.amount, '29800'); assert.equal(contract.payments.length, 1);
  assert.equal(contract.yearlyEligible, false);
  // Account deletion: nothing renews.
  const deletion = await accountDeletionCheck({store, paypal: {}, plans: {}, bankWaiting: async id => (await bank.pending(id)).orderId}, member);
  assert.equal(deletion.reason, 'no-renewing-contract'); assert.equal(deletion.proAccessLostAtDeletion, ent.proExpiresAt);
  // Already PRO / yearly first-time only: no second purchase.
  await assert.rejects(bank.create(member, 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  await assert.rejects(wiring.service.start(member, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  // The receipt: one mail from Tech Phase, bank wording, 有効期限 and 自動更新：なし.
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail) => { sent.push({id, to, mail}); return randomUUID(); }, inspect: async () => 'delivered'};
  const run = signupMailWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => Date.now() + 1000});
  await run(); await run();
  assert.equal(sent.length, 1); assert.equal(sent[0].to, `${member}@example.test`);
  assert.match(sent[0].mail.text, /プラン：Tech Phase PRO 年額\n金額：29,800円 税込\nお支払い：銀行振込\n入金確認日：\d{4}年\d+月\d+日\n有効期限：\d{4}年\d+月\d+日まで\n自動更新：なし\n/);
  assert.doesNotMatch(sent[0].mail.text, /解約/);
  // Buyer sheet: 銀行振込, 有効（自動更新なし）.
  const list = await proBuyerList(pool);
  const row = list.rows.find(r => r.memberId === member);
  assert.equal(row.method, '銀行振込'); assert.equal(row.status, '有効（自動更新なし）'); assert.equal(row.autoRenewal, '自動更新なし'); assert.equal(row.orderId, created.orderId);
  assert.equal(list.total, list.rows.length);
});

test('ledger: PRO bought another way while the bank order waits → 取消（別の方法で購入済み） and one 「お振り込みは不要になりました」; a later 入金 still counts', async t => {
  const {db, pool, store, wiring, bank, tick, now} = await ledger(); t.after(() => db.close());
  const member = 'user_BankThenCard';
  const created = await bank.create(member, 'pro-live-v1', CONSENT), cod = created.form.fields.cod, exp = created.form.fields.exp;
  await wiring.kickback('payment', accepted(cod, '8001', exp));
  // Card monthly is still open to them (the member changed their mind); paying cancels the bank order in the same transaction.
  const card = await wiring.service.start(member, 'month', 'pro-live-v1', CONSENT);
  assert.equal(await wiring.kickback('payment', kick({gid: '8100', rst: '1', cod: card.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', actp: '4', acam: '2980', acid: '81'})), 'processed');
  assert.equal((await bank.order(member, created.orderId)).bank.status, 'cancelled');
  assert.equal((await bank.pending(member)).orderId, null);
  const list = await proBuyerList(pool);
  assert.equal(list.rows.find(r => r.orderId === created.orderId).status, '振込：取消（別の方法で購入済み）');
  const sent = [];
  const provider = {from: 'support@techphase.app', send: async (id, to, mail, tag) => { sent.push({id, to, mail, tag}); return randomUUID(); }, inspect: async () => 'delivered'};
  const run = proBankNoticeWorker({pool, provider, getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true});
  assert.equal((await run()).accepted, 1); await run();
  assert.equal(sent.length, 1); assert.equal(sent[0].tag, 'techphase_pro_bank_notice');
  assert.deepEqual(sent[0].mail, proBankNoticeMail({id: created.orderId}, 'https://techphase.app'));
  assert.equal(sent[0].mail.subject, 'お振り込みは不要になりました');
  assert.match(sent[0].mail.text, /Tech Phase PROのお支払いが別の方法で完了したため、銀行振込のご注文は取り消しました。こちらのご注文へのお振り込みは不要です。/);
  // The member transferred anyway: the money is never lost. The year follows the PRO they have, flagged for the owner.
  const before = (await store.entitlement(member, now())).proExpiresAt;
  tick(1000);
  assert.equal(await wiring.kickback('payment', deposit(cod, '8001', exp)), 'processed');
  const after = (await store.entitlement(member, now())).proExpiresAt;
  assert.ok(Date.parse(after) - Date.parse(before) > 364 * DAY, 'the year starts where the current PRO ends');
  const flagged = (await proBuyerList(pool)).rows.find(r => r.orderId === created.orderId);
  assert.match(flagged.status, /^有効（自動更新なし・取消後の入金（要確認））$/);
});

test('ledger: expiry, refusal, abandoned form, existing contract, HQ test accounts get no mail', async t => {
  const {db, query, pool, store, wiring, bank} = await ledger(); t.after(() => db.close());
  // Deadline passed with no money: read as expired (no job), the account is no longer shown, a new order may start.
  const late = await bank.create('user_Late', 'pro-live-v1', CONSENT);
  const pastExp = ymd(Date.now() - 2 * DAY);
  await wiring.kickback('payment', accepted(late.form.fields.cod, '9001', pastExp));
  assert.equal((await bank.order('user_Late', late.orderId)).bank.status, 'expired');
  assert.equal((await bank.order('user_Late', late.orderId)).bank.account, null);
  assert.equal(bankView({state: 'pending', pay_by: '2026-12-01', account_number: '1', minor: 29800}, Date.parse('2026-12-02T00:00:00Z')).status, 'expired');
  assert.equal(proBankStatus({state: 'pending', pay_by: '2026-12-01'}, Date.parse('2026-12-02T00:00:00Z')), '振込：期限切れ（入金なし）');
  assert.equal(proBankStatus({state: 'pending', pay_by: '2026-12-19'}, Date.parse('2026-12-12T00:00:00Z')), '入金待ち（期限 2026-12-19）');
  assert.equal(proBankStatus({state: 'underpaid'}), '入金不足（要確認）');
  assert.equal(proBankStatus({state: 'cancelled'}), '振込：取消（別の方法で購入済み）');
  assert.equal(proBankStatus({state: 'opened', requested_pay_by: '2099-01-01'}), '振込：受付前（振込先の発行待ち）');
  assert.equal((await bank.pending('user_Late')).orderId, null);
  const again = await bank.create('user_Late', 'pro-live-v1', CONSENT);
  assert.equal(again.state, 'created');
  // 受付 refused (rst=2).
  assert.equal(await wiring.kickback('payment', kick({gid: '9002', rst: '2', ap: 'BANK', cod: again.form.fields.cod, ec: 'ER701'})), 'processed');
  assert.equal((await bank.order('user_Late', again.orderId)).bank.status, 'refused');
  // Abandoned form (no 受付): a new 申し込む replaces it, never listed as a purchase.
  const first = await bank.create('user_Abandon', 'pro-live-v1', CONSENT), second = await bank.create('user_Abandon', 'pro-live-v1', CONSENT);
  assert.notEqual(first.orderId, second.orderId);
  assert.equal((await bank.order('user_Abandon', first.orderId)).bank.status, 'cancelled');
  assert.ok(!(await proBuyerList(pool)).rows.some(r => r.orderId === first.orderId));
  // An open paid card contract refuses a bank order (same refusal as today).
  const c = await wiring.service.start('user_Card', 'month', 'pro-live-v1', CONSENT);
  await wiring.kickback('payment', kick({gid: '9100', rst: '1', cod: c.form.fields.cod, am: '2980', tx: '0', sf: '0', ta: '2980', actp: '4', acam: '2980', acid: '91'}));
  await assert.rejects(bank.create('user_Card', 'pro-live-v1', CONSENT), /EXISTING_SUBSCRIPTION/);
  // An unpaid card checkout does not block the bank (the member moved on).
  await wiring.service.start('user_Switch', 'year', 'pro-live-v1', CONSENT);
  assert.equal((await bank.create('user_Switch', 'pro-live-v1', CONSENT)).state, 'created');
  // HQ test members: the receipt is closed unsent (same rule as every PRO mail).
  const hq = HQ_TEST_IDS[1], order = await bank.create(hq, 'pro-live-v1', CONSENT), cod = order.form.fields.cod, exp = order.form.fields.exp;
  await wiring.kickback('payment', accepted(cod, '9200', exp));
  await wiring.kickback('payment', deposit(cod, '9200', exp));
  const sent = [];
  const run = signupMailWorker({pool, provider: {from: 'support@techphase.app', send: async (...a) => { sent.push(a); return randomUUID(); }, inspect: async () => 'delivered'},
    getUser: async id => clerkUser(id), origin: 'https://techphase.app', enabled: true, now: () => Date.now() + 1000});
  assert.equal((await run()).closed >= 1, true);
  assert.equal(sent.filter(a => a[1].startsWith(hq)).length, 0);
  assert.equal((await query(`SELECT state FROM ${S}.signup_mails WHERE subscription_id=$1`, [order.orderId])).rows[0].state, 'closed');
  // Overpaid and late are granted and flagged.
  const over = await bank.create('user_Over', 'pro-live-v1', CONSENT);
  await wiring.kickback('payment', accepted(over.form.fields.cod, '9300', over.form.fields.exp));
  await wiring.kickback('payment', deposit(over.form.fields.cod, '9300', over.form.fields.exp, {mf: '3', nk: '30000'}));
  assert.equal((await store.entitlement('user_Over')).plan, 'pro');
  assert.equal((await proBuyerList(pool)).rows.find(r => r.orderId === over.orderId).status, '有効（自動更新なし・過入金あり（要確認））');
});

test('owner accounts: may buy by bank like anyone (testing on production) and keep full access', async t => {
  const {db, store, wiring, bank} = await ledger(); t.after(() => db.close());
  const created = await bank.create(PRODUCTION_OWNER_ACCOUNT_ID, 'pro-live-v1', CONSENT);
  assert.equal(created.state, 'created');
  await wiring.kickback('payment', accepted(created.form.fields.cod, '9400', created.form.fields.exp));
  await wiring.kickback('payment', deposit(created.form.fields.cod, '9400', created.form.fields.exp));
  assert.equal((await store.entitlement(PRODUCTION_OWNER_ACCOUNT_ID)).plan, 'pro');
  // Site-wide access for the owner never depends on billing (lib/membership/entitlements.ts).
  const entitlements = read('../lib/membership/entitlements.ts');
  assert.match(entitlements, /OWNER_ACCOUNT_ID/); assert.match(entitlements, /PRODUCTION_OWNER_ACCOUNT_ID/);
});

test('flags and readiness: closed until 018 is applied and while the flag is off; the order stays readable', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  for (const f of ['005_billing_live', '008_yearly_plans', '010_terms_consent', '014_robot_payment', '015_signup_mail']) await db.exec(read(`../db/tech-phase/${f}.sql`));
  const query = (...a) => db.query(...a), pool = {query, connect: async () => ({query, release() {}})};
  const store = billingStore(pool, 'live');
  const before = cardWiring({env: BANK, pool, store, mode: 'live', termsVersion: 'pro-live-v1'});
  await assert.rejects(before.bank.create('user_X', 'pro-live-v1', CONSENT), /BANK_DISABLED/);
  assert.deepEqual(await before.bank.pending('user_X'), {available: false, orderId: null});
  // A PRO bank kickback before 018: refused (ROBOT PAYMENT retries), never read as a card payment.
  await assert.rejects(before.kickback('payment', accepted('P12345678123442348234123456789abc', '1', '20261219')), /BANK_DISABLED/);
  await db.exec(read('../db/tech-phase/018_pro_bank_orders.sql'));
  const off = cardWiring({env: ON, pool, store, mode: 'live', termsVersion: 'pro-live-v1'});
  await assert.rejects(off.bank.create('user_X', 'pro-live-v1', CONSENT), /BANK_DISABLED/, 'flag off');
  assert.equal((await off.bank.pending('user_X')).available, false);
  const on = cardWiring({env: BANK, pool, store, mode: 'live', termsVersion: 'pro-live-v1'});
  assert.equal((await on.bank.pending('user_X')).available, true);
  await assert.rejects(on.bank.create('user_X', 'wrong', CONSENT), /TERMS_REQUIRED/);
});

test('HTTP: bank-create / bank-order / bank-pending on the live handler; the web kickback route sends PRO bank notices to the billing service', async () => {
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app', ...BANK};
  const calls = [];
  const bank = {create: async (...a) => { calls.push(['create', ...a]); return {state: 'waiting', orderId: '12345678-1234-4234-8234-123456789abc'}; },
    order: async (...a) => { calls.push(['order', ...a]); return {ok: true}; }, pending: async (...a) => { calls.push(['pending', ...a]); return {available: true, orderId: null}; }};
  const handler = liveHandler({env, identity: async () => 'user_Member1', services: async () => ({card: {bank}, checkout: {releaseLapsed: async () => false}})});
  const post = (action, body) => handler(new Request(`https://techphase.app/live/${action}`, {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: JSON.stringify(body)}), action);
  assert.equal((await post('bank-create', {acceptedTerms: 'pro-live-v1', consentAt: CONSENT})).status, 200);
  assert.equal((await post('bank-create', {acceptedTerms: 'pro-live-v1', consentAt: CONSENT, period: 'month'})).status, 400, 'no period: yearly only');
  assert.equal((await post('bank-order', {id: '12345678-1234-4234-8234-123456789abc'})).status, 200);
  assert.equal((await handler(new Request('https://techphase.app/live/bank-pending'), 'bank-pending')).status, 200);
  assert.deepEqual(calls.map(c => c[0]), ['create', 'order', 'pending']);
  assert.equal((await handler(new Request('https://techphase.app/live/bank-create'), 'bank-create')).status, 405);
  // Web kickback route: a P-code bank notice goes to the PRO forwarder (billing service), never to RESOLUTE.
  const forwarded = [];
  const forward = {pro: async (kind, query) => { forwarded.push(['pro', query]); return {status: 200, result: {result: 'processed'}}; }, resolute: async () => { forwarded.push(['resolute']); return {status: 200, result: {}}; }};
  const request = new Request(`https://techphase.app/api/robot-payment/kickback/payment?${accepted('P12345678123442348234123456789abc', '1', '20261219')}`, {headers: {'x-vercel-forwarded-for': rp.KICKBACK_SOURCE_IPS[0]}});
  const response = await handleCardKickback(request, 'payment', null, BANK, forward, () => {});
  assert.equal(response.status, 200); assert.equal(forwarded[0][0], 'pro');
});

test('migration 018: additive, idempotent, erase_member covers bank orders; apply job is inert by default and scoped', async t => {
  const {db, query, bank, wiring} = await ledger({erasure: true}); t.after(() => db.close());
  // The provider check accepts the bank provider only as a non-renewing 29,800 yen contract.
  await assert.rejects(query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,provider,rp_code,state) VALUES ($1,'user_A','JPY',2980,'v','robotpayment-bank',$2,'cancelled')`,
    ['00000000-0000-4000-8000-000000000001', 'P00000000000040008000000000000001']));
  await assert.rejects(query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,provider,rp_code,state) VALUES ($1,'user_A','JPY',29800,'v','robotpayment-bank',$2,'active')`,
    ['00000000-0000-4000-8000-000000000002', 'P00000000000040008000000000000002']));
  // erase_member: a waiting bank order is an open contract; a paid one is kept under the pseudonym.
  const w = await bank.create('user_Wait', 'pro-live-v1', CONSENT);
  await wiring.kickback('payment', accepted(w.form.fields.cod, '9500', w.form.fields.exp));
  const erase = id => db.query(`SELECT ${S}.erase_member($1) AS r`, [id]).then(r => r.rows[0].r, e => e.message);
  assert.equal(await erase('user_Wait'), 'open-contract');
  const p = await bank.create('user_Paid', 'pro-live-v1', CONSENT);
  await wiring.kickback('payment', accepted(p.form.fields.cod, '9501', p.form.fields.exp));
  await wiring.kickback('payment', deposit(p.form.fields.cod, '9501', p.form.fields.exp));
  assert.equal(await erase('user_Paid'), 'erased');
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.bank_orders WHERE user_id='user_Paid'`)).rows[0].n, 0);
  assert.equal((await query(`SELECT count(*)::int AS n FROM ${S}.bank_orders WHERE user_id ~ '^user_erased'`)).rows[0].n, 1);
  await bank.create('user_OnlyOpened', 'pro-live-v1', CONSENT);
  assert.equal(await erase('user_OnlyOpened'), 'nothing-to-erase', 'a never-accepted order is removed');
  assert.equal(await erase(OWNER_ACCOUNT_ID), 'owner-account');
  // The apply job.
  assert.deepEqual(await applyMain({}), {event: 'TECH_PHASE_PRO_BANK_APPLY_DISABLED'});
  await assert.rejects(applyMain({TECH_PHASE_APPLY_PRO_BANK: 'live', TECH_PHASE_APPLY_DB_URL: 'postgres://u:p@example.com/tech_phase_billing_live'}), /URL_HOST/);
  await assert.rejects(applyMain({TECH_PHASE_APPLY_PRO_BANK: 'live', TECH_PHASE_APPLY_DB_URL: 'postgres://u:p@postgres.railway.internal/resolute'}), /URL_DATABASE/);
  // node-postgres runs a parameterless multi-statement query as a simple query; PGlite's equivalent is exec.
  const checks = await applyProBankOrders({query: (sql, params) => params ? db.query(sql, params) : db.exec(sql)}, 'live');
  assert.deepEqual(checks, {bankTable: true, cancelTrigger: true, bankProvider: true, writerGrant: true, renewalMailTable: true, erasureCoversBank: true});
  const docker = read('../services/tech-phase-robot-payment-apply/Dockerfile');
  assert.match(docker, /COPY db\/tech-phase\/018_pro_bank_orders\.sql/); assert.match(docker, /node scripts\/tech-phase\/apply-pro-bank-orders\.mjs/);
});

test('receipt copy: yen bank receipt says 銀行振込, 有効期限 and 自動更新：なし with no parentheses; card and PayPal copy unchanged', () => {
  const mail = signupMail({currency: 'JPY', minor: 29800, transaction_id: 'RB123', paid_at: '2026-12-12T03:00:00.000Z', period_end: '2027-12-12T03:00:00.000Z'}, 'https://techphase.app');
  assert.deepEqual(mail, {subject: 'Tech Phase PROのお申し込みありがとうございます', text:
    'Tech Phase PROにお申し込みいただき、ありがとうございます。お振り込みを確認しました。今日からPROのすべての機能を使えます。\n\n' +
    'プラン：Tech Phase PRO 年額\n金額：29,800円 税込\nお支払い：銀行振込\n入金確認日：2026年12月12日\n有効期限：2027年12月12日まで\n自動更新：なし\n\n' +
    '自動で更新されることはありません。契約の確認は、アカウント画面からできます。\nhttps://techphase.app/research/account/billing'});
  assert.doesNotMatch(mail.subject + mail.text, /[()（）]/);
  assert.match(signupMail({currency: 'JPY', minor: 29800, transaction_id: 'RP1', paid_at: '2026-12-12T03:00:00.000Z'}, 'https://techphase.app').text, /お支払い：カード\n/);
});
