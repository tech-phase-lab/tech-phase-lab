// Dec 14 (owner: 重大な警告はスマホへ、ただし顧客ごとには送らない): the billing services report only system-level failures to the monitor
// (monitor-alert.mjs → POST /internal/cron-report → scripts/research/billing_alert.py), codes only, never a customer's own outcome.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {monitorAlert, REPEAT_MS, SIGNATURE_LIMIT, SIGNATURE_WINDOW_MS} from '../services/tech-phase-billing/monitor-alert.mjs';
import {alertOnAnswer, liveBackend} from '../services/tech-phase-billing/live-transport.mjs';
import {runRecoveryJob} from '../services/tech-phase-billing/live-recovery-job.mjs';
import {alertCode, paymentHttp} from '../services/resolute-api/payments/http.mjs';
import {livePaymentRuntime} from '../services/resolute-api/payments/live-runtime.mjs';
import {PaymentError} from '../services/resolute-api/payments/policy.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const ENV = {RESEARCH_CRON_REPORT_URL: 'https://monitor.example/', RESEARCH_CRON_REPORT_TOKEN: 'k'.repeat(40)};
const recorder = () => { const sent = []; return {sent, fetcher: async (url, init) => { sent.push({url, init, body: JSON.parse(init.body)}); return new Response('{}', {status: 200}); }}; };

test('the two copies of monitor-alert.mjs are identical (each image copies only its own folder)', () => {
  assert.equal(read('../services/resolute-api/payments/monitor-alert.mjs'), read('../services/tech-phase-billing/monitor-alert.mjs'));
});

test('a report is the job and one fixed code to the cron-report route with its token; nothing without configuration', async () => {
  const {sent, fetcher} = recorder(), logs = [];
  const alert = monitorAlert({env: ENV, job: 'billing-live', fetcher, log: l => logs.push(l)});
  assert.equal(await alert.report('webhook-error'), 'delivered');
  assert.equal(sent[0].url, 'https://monitor.example/internal/cron-report');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer ' + 'k'.repeat(40));
  assert.deepEqual(sent[0].body, {job: 'billing-live', ok: false, codes: ['webhook-error']});
  assert.deepEqual(logs, [{event: 'BILLING_MONITOR_ALERT', job: 'billing-live', code: 'webhook-error', outcome: 'delivered'}]);
  assert.equal(await alert.report('card-declined'), 'invalid', 'only the fixed codes');
  assert.equal(await monitorAlert({env: {}, job: 'billing-live', fetcher: () => assert.fail()}).report('webhook-error'), 'not-configured');
  assert.equal(await monitorAlert({env: {...ENV, RESEARCH_CRON_REPORT_URL: 'http://monitor.example'}, job: 'billing-live', fetcher: () => assert.fail()}).report('webhook-error'), 'not-configured');
  assert.throws(() => monitorAlert({env: ENV, job: 'other'}), /INVALID_ALERT_JOB/);
});

test('the same code is sent once per ten minutes; a failed delivery is retried next time and never throws', async () => {
  let at = 0, calls = 0, answer = 503;
  const alert = monitorAlert({env: ENV, job: 'resolute-payments', now: () => at, log: () => {},
    fetcher: async () => { calls++; if (answer === 0) throw Error('network'); return new Response('', {status: answer}); }});
  assert.equal(await alert.report('kickback-error'), 'failed');
  answer = 0; assert.equal(await alert.report('kickback-error'), 'failed');
  answer = 200; assert.equal(await alert.report('kickback-error'), 'delivered');
  assert.equal(await alert.report('kickback-error'), 'repeated');
  at = REPEAT_MS; assert.equal(await alert.report('kickback-error'), 'delivered');
  assert.equal(calls, 4);
});

test('PayPal signature failures alert only when repeated within the window', async () => {
  let at = 0;
  const {sent, fetcher} = recorder();
  const alert = monitorAlert({env: ENV, job: 'billing-live', now: () => at, fetcher, log: () => {}});
  for (let i = 1; i < SIGNATURE_LIMIT; i++) assert.equal(await alert.signatureFailed(), 'counted');
  at = SIGNATURE_WINDOW_MS + 1; // the earlier ones fell out of the window
  assert.equal(await alert.signatureFailed(), 'counted');
  for (let i = 1; i < SIGNATURE_LIMIT - 1; i++) await alert.signatureFailed();
  assert.equal(await alert.signatureFailed(), 'delivered');
  assert.deepEqual(sent.map(s => s.body.codes[0]), ['webhook-signature']);
});

test('Tech Phase billing: 5xx webhook/kickback answers and repeated bad signatures alert; customer outcomes (2xx/4xx) do not', async () => {
  const seen = [], alert = {report: async code => seen.push(code), signatureFailed: async () => seen.push('signature')};
  for (const status of [200, 400, 404, 409]) { alertOnAnswer(alert, 'webhook', new Response('', {status})); alertOnAnswer(alert, 'kickback', new Response('', {status})); }
  assert.deepEqual(seen, []);
  alertOnAnswer(alert, 'webhook', new Response('', {status: 401}));
  alertOnAnswer(alert, 'webhook', new Response('', {status: 503}));
  alertOnAnswer(alert, 'kickback', new Response('', {status: 503}));
  assert.deepEqual(seen, ['signature', 'webhook-error', 'kickback-error']);
  const env = {TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'b', RAILWAY_GIT_BRANCH: 'b',
    TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN: 't'.repeat(43), TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app'};
  const auth = {Authorization: 'Bearer ' + 't'.repeat(43), 'content-type': 'application/json'};
  seen.length = 0;
  // A kickback whose recording fails (database down) answers 503 and alerts; a refused kickback (409) does not.
  const failing = liveBackend({env, alert, services: async () => ({card: {kickback: async () => { throw Error('DB_DOWN'); }}})});
  const kick = () => new Request('https://billing.internal/robot-payment/kickback', {method: 'POST', headers: auth, body: JSON.stringify({kind: 'payment', query: 'gid=1'})});
  assert.equal((await failing(kick())).status, 503);
  const refused = liveBackend({env, alert, services: async () => ({card: {kickback: async () => { throw Error('PAYMENT_MISMATCH'); }}})});
  assert.equal((await refused(kick())).status, 409);
  // The PayPal webhook switched off answers 503 by design: no alert.
  assert.equal((await failing(new Request('https://billing.internal/webhooks/paypal/live', {method: 'POST', body: '{}'}))).status, 503);
  assert.deepEqual(seen, ['kickback-error']);
});

test('Tech Phase recovery job: the whole run failing alerts; a partial failure or a disabled job does not', async () => {
  const active = {TECH_PHASE_BILLING_LIVE_RECOVERY_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_RUNTIME: 'railway-live',
    TECH_PHASE_BILLING_LIVE_BRANCH: 'b', RAILWAY_GIT_BRANCH: 'b'};
  const run = async (env, outcome) => { const seen = [];
    await runRecoveryJob({env, runtime: {close: async () => {}}, ping: async () => 'sent', log: () => {}, alert: {report: async c => seen.push(c)},
      run: async () => { if (outcome === 'throw') throw Error('x'); return {outcome}; }});
    return seen; };
  assert.deepEqual(await run(active, 'throw'), ['recovery-job-failed']);
  assert.deepEqual(await run(active, 'partial-failure'), []);
  assert.deepEqual(await run({}, 'throw'), []);
});

test('RESOLUTE payments: which failures alert', async () => {
  assert.equal(alertCode('webhook', new PaymentError('INVALID_SIGNATURE', 400)), 'signature');
  assert.equal(alertCode('webhook', new PaymentError('INVALID_PAYMENT_INPUT', 400)), null);
  assert.equal(alertCode('webhook', Error('db')), 'webhook-error');
  assert.equal(alertCode('kickback', new PaymentError('PAYMENT_MISMATCH', 409)), null);
  assert.equal(alertCode('kickback', Error('db')), 'kickback-error');
  assert.equal(alertCode('route', new PaymentError('CARD_DECLINED', 402)), null, 'a customer\'s declined card stays silent');
  assert.equal(alertCode('route', Error('db')), 'handler-error');
  const seen = [], alert = {report: async c => seen.push(c), signatureFailed: async () => seen.push('signature')};
  const http = paymentHttp({environment: 'live', enabled: true, allowedUsers: null, alert, authenticate: async () => 'member',
    authenticateService: () => true, store: {flag: async () => {}},
    engine: {webhook: async () => { throw Error('db'); }, cardKickback: async () => { throw new PaymentError('PAYMENT_MISMATCH', 409); },
      create: async () => { throw new PaymentError('INVALID_PAYMENT_INPUT', 400); }}});
  const post = (path, body) => new Request('https://internal.test' + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  assert.equal((await http(post('/webhooks/paypal-live', {}))).status, 503);
  assert.equal((await http(post('/internal/v1/live-payments/card-kickback', {kind: 'payment', query: 'gid=1'}))).status, 409);
  assert.equal((await http(post('/internal/v1/live-payments/orders', {}))).status, 400);
  assert.deepEqual(seen, ['webhook-error']);
  // The live payment service failing to start alerts too.
  const started = [];
  const runtime = livePaymentRuntime({RESOLUTE_PAYPAL_LIVE_ENABLED: 'true'}, {}, () => { throw Error('setup'); }, {report: async c => started.push(c)});
  assert.equal((await runtime(new Request('https://internal.test/webhooks/paypal-live', {method: 'POST'}))).status, 503);
  assert.deepEqual(started, ['payment-setup-failed']);
});

test('the renewal cron reports only the whole run failing, and only for live payments', () => {
  const worker = read('../services/resolute-api/payments/renewal-worker.mjs');
  const fail = worker.slice(worker.indexOf('} catch {'));
  assert.match(fail, /if \(process\.env\.RESOLUTE_PAYPAL_LIVE_ENABLED === 'true'\) await monitorAlert\(\{ job: 'resolute-payments' \}\)\.report\('renewal-job-failed'\);/);
  assert.equal((worker.match(/monitorAlert\(/g) || []).length, 1, 'no alert for a customer\'s failed charge or e-mail');
});
