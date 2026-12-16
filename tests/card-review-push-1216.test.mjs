// Dec 16 (owner): a successful card payment that we held for review ('review-required'; 12/16 12:54 a buyer who already had RESOLUTE
// paid a second time) reaches the owner's phone once per ORDER. The audit row's alert_outbox had no sender, so nothing was pushed.
// Codes only: a hash of the order id, never the id, buyer, e-mail or amount.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardReviewCode, monitorAlert} from '../services/resolute-api/payments/monitor-alert.mjs';
import {parseKickback} from '../services/resolute-api/payments/robot-payment.mjs';
import {paymentHttp} from '../services/resolute-api/payments/http.mjs';

const HEX_A = '0a1b2c3d4e5f4a6b8c7d0e1f2a3b4c5d', HEX_B = '1b2c3d4e5f604a6b8c7d0e1f2a3b4c5e';
const card = (hex, rst = 1, gid = '131592080') => rst === 1 ? `gid=${gid}&rst=1&cod=R${hex}&am=7980&tx=0&sf=0&ta=7980` : `gid=${gid}&rst=2&cod=R${hex}`;
const k = q => parseKickback('payment', new URLSearchParams(q));

test('the code is per order, only for a successful card payment answered review-required', () => {
  const a = cardReviewCode(k(card(HEX_A)), 'review-required');
  assert.match(a, /^card-review-[0-9a-f]{12}$/);
  assert.equal(cardReviewCode(k(card(HEX_A, 1, '131592081')), 'review-required'), a, 'the same order, the same code');
  assert.notEqual(cardReviewCode(k(card(HEX_B)), 'review-required'), a);
  assert.ok(!HEX_A.includes(a.slice(12)));
  for (const result of ['processed', 'duplicate', 'ignored', undefined]) assert.equal(cardReviewCode(k(card(HEX_A)), result), null);
  assert.equal(cardReviewCode(k(card(HEX_A, 2)), 'review-required'), null, 'a declined card is never reported');
});

test('the reporter accepts the per-order code and sends no customer data', async () => {
  const sent = [];
  const alert = monitorAlert({env: {RESEARCH_CRON_REPORT_URL: 'https://monitor.example', RESEARCH_CRON_REPORT_TOKEN: 'k'.repeat(40)},
    job: 'resolute-payments', log: () => {}, fetcher: async (url, init) => { sent.push(init.body); return new Response('{}', {status: 200}); }});
  const code = cardReviewCode(k(card(HEX_A)), 'review-required');
  assert.equal(await alert.report(code), 'delivered');
  assert.deepEqual(JSON.parse(sent[0]), {job: 'resolute-payments', ok: false, codes: [code]});
  assert.doesNotMatch(sent[0], /0a1b2c3d|7980|131592080|@/);
  assert.equal(await alert.report('card-review-XYZ'), 'invalid');
});

test('RESOLUTE kickback route: a held card payment is reported; a normal one, a decline or a bank deposit is not', async () => {
  const reports = [];
  const answers = new Map([[HEX_A, 'review-required'], [HEX_B, 'processed']]);
  const http = paymentHttp({environment: 'live', enabled: true, allowedUsers: null, authenticate: async () => null, authenticateService: () => true,
    store: {flag: async () => {}}, alert: {report: async code => reports.push(code), signatureFailed: async () => {}},
    engine: {cardKickback: async (kind, query) => { const p = parseKickback(kind, new URLSearchParams(query));
      return {result: p.rst === 1 ? answers.get(p.order.id.replaceAll('-', '')) ?? 'processed' : 'processed'}; }}});
  const kick = query => http(new Request('https://internal.test/internal/v1/live-payments/card-kickback', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind: 'payment', query})}));
  for (const query of [card(HEX_A, 2), card(HEX_B), card(HEX_A)]) assert.equal((await kick(query)).status, 200);
  assert.deepEqual(reports, [cardReviewCode(k(card(HEX_A)), 'review-required')]);
});
