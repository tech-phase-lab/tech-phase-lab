// Dec 15 (owner, launch 19:00): a bank transfer paid more than asked (ROBOT PAYMENT 入金 mf=3, 過入金あり（要確認）) reaches the owner's
// phone at once, once per ORDER, for Tech Phase PRO and RESOLUTE. ROBOT PAYMENT does not refund; the owner does. Codes only: no buyer,
// e-mail, name, order id or amount. Underpaid (mf=2) and normal deposits send nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bankOverpaidCode, monitorAlert} from '../services/tech-phase-billing/monitor-alert.mjs';
import {liveBackend} from '../services/tech-phase-billing/live-transport.mjs';
import {parseKickback} from '../services/tech-phase-billing/robot-payment.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';

const ENV = {RESEARCH_CRON_REPORT_URL: 'https://monitor.example', RESEARCH_CRON_REPORT_TOKEN: 'k'.repeat(40)};
const HEX_A = '0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', HEX_B = '1b2c3d4e5f604a6b8c7d0e1f2a3b4c5e';
const uuid = hex => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
const deposit = (line, hex, mf, gid = '7001') => `ap=BAN_SAL&gid=${gid}&rst=1&cod=${line}${hex}&am=29800&tx=0&sf=0&ta=29800&mf=${mf}&nk=${mf === 2 ? 20000 : mf === 3 ? 31000 : 29800}&nkd=20261215`;
const recorder = () => { const sent = []; return {sent, alert: monitorAlert({env: ENV, job: 'billing-live', log: () => {},
  fetcher: async (url, init) => { sent.push(init.body); return new Response('{}', {status: 200}); }})}; };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test('the code is per order: a hash, never the order id; only a newly recorded mf=3 deposit', () => {
  const k = q => parseKickback('payment', new URLSearchParams(q));
  const a = bankOverpaidCode(k(deposit('P', HEX_A, 3)), 'processed'), b = bankOverpaidCode(k(deposit('P', HEX_B, 3)), 'processed');
  assert.match(a, /^bank-overpaid-[0-9a-f]{12}$/);
  assert.notEqual(a, b, 'two overpaid orders are two alerts');
  assert.equal(bankOverpaidCode(k(deposit('P', HEX_A, 3, '7002')), 'review-required'), a, 'the same order, the same code');
  assert.ok(!HEX_A.includes(a.slice(14)) && !uuid(HEX_A).includes(a.slice(14)));
  assert.equal(bankOverpaidCode(k(deposit('P', HEX_A, 3)), 'duplicate'), null, 'a repeated notice is not reported');
  assert.equal(bankOverpaidCode(k(deposit('P', HEX_A, 1)), 'processed'), null, 'paid exactly');
  assert.equal(bankOverpaidCode(k(deposit('P', HEX_A, 2)), 'processed'), null, 'underpaid is not reported');
});

test('Tech Phase PRO: one report per overpaid order; a repeat, an exact or an underpaid deposit sends nothing; no customer data', async () => {
  const env = {TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'b', RAILWAY_GIT_BRANCH: 'b',
    TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN: 't'.repeat(43), TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app'};
  const {sent, alert} = recorder(), seen = new Set();
  // As bank.deposit: 'processed' the first time an order is paid, 'duplicate' after.
  const backend = liveBackend({env, alert, services: async () => ({card: {kickback: async (kind, query) => {
    const id = parseKickback(kind, new URLSearchParams(query)).order.id; if (seen.has(id)) return 'duplicate'; seen.add(id); return 'processed'; }}})});
  const kick = query => backend(new Request('https://billing.internal/robot-payment/kickback', {method: 'POST',
    headers: {Authorization: 'Bearer ' + 't'.repeat(43), 'content-type': 'application/json'}, body: JSON.stringify({kind: 'payment', query})}));
  for (const query of [deposit('P', HEX_A, 3), deposit('P', HEX_A, 3), deposit('P', HEX_B, 1), deposit('P', '2' + HEX_B.slice(1), 2)])
    assert.equal((await kick(query)).status, 200);
  await settle();
  assert.equal(sent.length, 1);
  const body = JSON.parse(sent[0]);
  assert.deepEqual(Object.keys(body), ['job', 'ok', 'codes']);
  assert.equal(body.job, 'billing-live');
  assert.match(body.codes[0], /^bank-overpaid-[0-9a-f]{12}$/);
  assert.doesNotMatch(sent[0], /0a1b2c3d|29800|31000|7001|@/);
  assert.equal((await kick(deposit('P', HEX_B.replace('1b', '3c'), 3))).status, 200);
  await settle();
  assert.equal(sent.length, 2, 'a second overpaid order the same day is its own report');
  assert.notEqual(JSON.parse(sent[1]).codes[0], body.codes[0]);
});

test('RESOLUTE: one report per overpaid order through the kickback route; nothing for exact, underpaid or repeated', async () => {
  const reports = [], seen = new Set();
  const http = paymentHttp({environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => null, authenticateService: () => true,
    store: {flag: async () => {}}, alert: {report: async code => reports.push(code), signatureFailed: async () => {}},
    engine: {cardKickback: async (kind, query) => { const id = parseKickback(kind, new URLSearchParams(query)).order.id;
      if (seen.has(id)) return {result: 'duplicate'}; seen.add(id); return {result: 'processed'}; }}});
  const kick = query => http(new Request('https://internal.test/internal/v1/live-payments/card-kickback', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind: 'payment', query})}));
  for (const query of [deposit('R', HEX_A, 3), deposit('R', HEX_A, 3), deposit('R', HEX_B, 1), deposit('R', '2' + HEX_B.slice(1), 2)])
    assert.equal((await kick(query)).status, 200);
  assert.equal(reports.length, 1);
  assert.match(reports[0], /^bank-overpaid-[0-9a-f]{12}$/);
});

test('the two copies of monitor-alert.mjs stay identical', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.equal(read('../services/resolute-api/payments/monitor-alert.mjs'), read('../services/tech-phase-billing/monitor-alert.mjs'));
});
