// One-off PayPal plan check for Tech Phase PRO (production, Dec 7: the live yearly JPY checkout was refused with
// PLAN_MISMATCH mismatch=auto_bill_outstanding — the PayPal plan bills an outstanding balance automatically, which
// the checkout refuses before sending a member to PayPal). Run once in a temporary Railway service built from this
// directory, with the billing service's PayPal and origin variables referenced, and the start command `node plan-check.mjs`.
//
//   TECH_PHASE_PLAN_CHECK=check  read only: every configured plan (JPY, USD, JPY_YEAR, USD_YEAR) is read from PayPal and checked
//                                with the same assertPlan() the checkout uses. One log line per plan: key, ok, failed checks.
//   TECH_PHASE_PLAN_CHECK=fix    the same, and for a plan whose ONLY failed check is auto_bill_outstanding, one PayPal
//                                PATCH of payment_preferences.auto_bill_outstanding to false, then read and check again.
//                                Nothing else on any plan is changed; a plan with any other problem is left alone.
//   anything else                prints DISABLED and exits 0 (inert).
// The output never contains credentials, plan ids, tokens or PayPal bodies: only the plan key, ok, the failed check names and
// PayPal's HTTP status / debug id on a refusal.
import { assertPlan, liveConfig } from './paypal.mjs';
import { pathToFileURL } from 'node:url';

const KEYS = Object.freeze({ JPY: ['JPY', 'month'], USD: ['USD', 'month'], JPY_YEAR: ['JPY', 'year'], USD_YEAR: ['USD', 'year'] });
const shortCode = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : undefined;

class Refused extends Error {
  constructor(op, status, debugId) { super('PAYPAL_REFUSED'); this.detail = { op, status, ...(debugId ? { debugId } : {}) }; }
}

export function paypalPlans({ base, clientId, secret }, fetcher = fetch) {
  let token;
  async function call(op, path, method = 'GET', body) {
    if (!token) {
      const res = await fetcher(base + '/v1/oauth2/token', { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Basic ' + Buffer.from(`${clientId}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials' });
      if (!res.ok) { await res.body?.cancel(); throw new Refused('auth', res.status); }
      const data = await res.json();
      if (typeof data?.access_token !== 'string' || !data.access_token) throw new Refused('auth', res.status);
      token = data.access_token;
    }
    const res = await fetcher(base + path, { method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok) { await res.body?.cancel(); throw new Refused(op, res.status, shortCode(res.headers.get('paypal-debug-id') ?? undefined)); }
    if (res.status === 204) return null;
    return res.json();
  }
  return {
    read: id => call('plan-read', `/v1/billing/plans/${id}`),
    // PayPal's documented plan update: payment_preferences.auto_bill_outstanding is one of the patchable fields.
    stopAutoBillOutstanding: id => call('plan-patch', `/v1/billing/plans/${id}`, 'PATCH',
      [{ op: 'replace', path: '/payment_preferences/auto_bill_outstanding', value: false }]),
  };
}

function verdict(plan, id, currency, period) {
  try { assertPlan(plan, id, currency, period); return { ok: true }; }
  catch (error) { return { ok: false, mismatch: error?.detail?.mismatch ?? error?.message ?? 'UNKNOWN' }; }
}

/** Check (and in fix mode repair auto_bill_outstanding on) each configured plan. Returns one result per plan key. */
export async function checkPlans({ config, mode, plans = paypalPlans(config) }) {
  if (!['check', 'fix'].includes(mode)) throw Error('INVALID_MODE');
  const results = [];
  for (const [key, [currency, period]] of Object.entries(KEYS)) {
    const id = config.plans[key];
    if (!id) { results.push({ key, configured: false }); continue; }
    try {
      let found = verdict(await plans.read(id), id, currency, period);
      const result = { key, configured: true, ...found };
      if (mode === 'fix' && !found.ok && found.mismatch === 'auto_bill_outstanding') {
        await plans.stopAutoBillOutstanding(id);
        found = verdict(await plans.read(id), id, currency, period);
        Object.assign(result, { patched: true, after: found });
      }
      results.push(result);
    } catch (error) {
      results.push({ key, configured: true, ok: false, error: error?.message === 'PAYPAL_REFUSED' ? error.detail : { op: 'unknown' } });
    }
  }
  return results;
}

export async function main(env = process.env, log = line => console.log(JSON.stringify(line))) {
  const mode = env.TECH_PHASE_PLAN_CHECK;
  if (!['check', 'fix'].includes(mode)) { log({ event: 'TECH_PHASE_PLAN_CHECK', outcome: 'DISABLED' }); return 0; }
  let config;
  try { config = liveConfig(env); } catch { log({ event: 'TECH_PHASE_PLAN_CHECK', outcome: 'CONFIG_INVALID' }); return 1; }
  const results = await checkPlans({ config, mode });
  for (const result of results) log({ event: 'TECH_PHASE_PLAN_CHECK', mode, ...result });
  const bad = results.some(r => r.configured && !(r.after?.ok ?? r.ok));
  log({ event: 'TECH_PHASE_PLAN_CHECK', mode, outcome: bad ? 'ATTENTION' : 'ALL_OK' });
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(code => { process.exitCode = code; }, () => { console.log(JSON.stringify({ event: 'TECH_PHASE_PLAN_CHECK', outcome: 'FAILED' })); process.exitCode = 1; });
}
