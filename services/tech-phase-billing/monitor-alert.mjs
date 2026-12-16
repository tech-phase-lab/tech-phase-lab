// System-level billing failures to the monitor's incident alerts (owner, Dec 14: 重大な警告はスマホへ、ただし顧客ごとには送らない).
// The same file is in services/tech-phase-billing/ and services/resolute-api/payments/ (each image copies only its own folder; a test
// keeps the two identical). The monitor (scripts/research/billing_alert.py) opens one critical incident per service, code and JST day,
// and the owner's phone gets it at once.
//
// Only our own system's failures are reported, with a fixed code: our webhook or kickback handler failing, PayPal signatures failing
// SIGNATURE_LIMIT times within SIGNATURE_WINDOW_MS, the payment service failing to start, a scheduled job failing as a whole. A declined
// card, an abandoned checkout or a wrong card number is never reported. No customer, e-mail, name, amount or card digit is ever sent.
//
// Configuration (the same names and values as the daily-checks cron): RESEARCH_CRON_REPORT_URL (the monitor's https base URL) and
// RESEARCH_CRON_REPORT_TOKEN. Unset: nothing is sent. A report never delays or changes a payment answer, and never throws.
import {createHash} from 'node:crypto';
export const CODES = Object.freeze(['webhook-error', 'webhook-signature', 'kickback-error', 'handler-error', 'payment-setup-failed',
  'renewal-job-failed', 'recovery-job-failed']);
export const JOBS = Object.freeze(['billing-live', 'resolute-payments']);
export const REPEAT_MS = 10 * 60000;         // one report per code per process in this time (the monitor keeps one alert a day anyway)
export const SIGNATURE_LIMIT = 5;            // PayPal signature failures ...
export const SIGNATURE_WINDOW_MS = 15 * 60000; // ... within this time: a misconfiguration, not one stray request

// Dec 15 (owner): a bank transfer paid more than asked (ROBOT PAYMENT 入金 mf=3, 過入金あり（要確認）) reaches the owner's phone once per
// ORDER: ROBOT PAYMENT does not refund, the owner does. The code carries the first 12 hex characters of a SHA-256 of the order id, so each
// order is its own alert without sending the id; no buyer, e-mail or amount. Underpaid (mf=2) is not reported.
const OVERPAID = /^bank-overpaid-[0-9a-f]{12}$/;
/** 'bank-overpaid-<hash>' for a newly recorded overpaid bank deposit (k: parseKickback's result; result: our answer), else null. A
 * repeated notice for the same order ('duplicate') is null; the monitor also keeps one alert per order. */
export function bankOverpaidCode(k, result) {
  if (k?.method !== 'bank' || k.stage !== 'deposit' || k.rst !== 1 || k.mf !== 3 || typeof k.order?.id !== 'string') return null;
  if (typeof result !== 'string' || result === 'duplicate') return null;
  return 'bank-overpaid-' + createHash('sha256').update('bank-overpaid:' + k.order.id).digest('hex').slice(0, 12);
}

// Dec 16 (owner): a successful card payment we could not apply and held for review (our answer 'review-required'; e.g. a second payment
// by someone who already has RESOLUTE, 12/16 12:54) reaches the owner's phone once per ORDER, like an overpaid deposit: the owner checks
// it in ROBOT PAYMENT and cancels or refunds. Only the hash of the order id travels; no buyer, e-mail or amount.
const CARD_REVIEW = /^card-review-[0-9a-f]{12}$/;
/** 'card-review-<hash>' for a successful card payment notice (kind 'payment', rst 1, not bank) answered 'review-required', else null. */
export function cardReviewCode(k, result) {
  if (k?.kind !== 'payment' || k.method === 'bank' || k.rst !== 1 || typeof k.order?.id !== 'string') return null;
  if (result !== 'review-required') return null;
  return 'card-review-' + createHash('sha256').update('card-review:' + k.order.id).digest('hex').slice(0, 12);
}

function target(env) {
  const token = String(env?.RESEARCH_CRON_REPORT_TOKEN ?? ''), base = String(env?.RESEARCH_CRON_REPORT_URL ?? '').trim().replace(/\/+$/, '');
  if (token.length < 32 || token.length > 512 || /[\r\n]/.test(token)) return null;
  let url;
  try { url = new URL(base); } catch { return null; }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) return null;
  return { url: base + '/internal/cron-report', token };
}

/** One reporter per service process. report(code) and signatureFailed() return a promise of a fixed word; never reject. */
export function monitorAlert({ env = process.env, job, fetcher = fetch, now = Date.now, log = line => console.log(JSON.stringify(line)) } = {}) {
  if (!JOBS.includes(job)) throw Error('INVALID_ALERT_JOB');
  const last = new Map();
  let signatures = [];
  async function report(code) {
    try {
      if (!CODES.includes(code) && !OVERPAID.test(code) && !CARD_REVIEW.test(code)) return 'invalid';
      const config = target(env);
      if (!config) return 'not-configured';
      const at = now();
      if (last.has(code) && at - last.get(code) < REPEAT_MS) return 'repeated';
      last.set(code, at);
      let outcome = 'failed';
      try {
        const response = await fetcher(config.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json', 'User-Agent': 'TechPhaseBillingAlert/1.0' },
          body: JSON.stringify({ job, ok: false, codes: [code] }) });
        await response.body?.cancel?.();
        outcome = response.ok ? 'delivered' : 'failed';
      } catch { outcome = 'failed'; }
      if (outcome !== 'delivered') last.delete(code);
      log({ event: 'BILLING_MONITOR_ALERT', job, code, outcome });
      return outcome;
    } catch { return 'failed'; }
  }
  function signatureFailed() {
    const at = now();
    signatures = [...signatures.filter(t => at - t < SIGNATURE_WINDOW_MS), at];
    if (signatures.length < SIGNATURE_LIMIT) return Promise.resolve('counted');
    signatures = [];
    return report('webhook-signature');
  }
  return { report, signatureFailed };
}
