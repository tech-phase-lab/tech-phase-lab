import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlans, main, paypalPlans } from '../services/tech-phase-billing/plan-check.mjs';
import { offer, planKey } from '../services/tech-phase-billing/paypal.mjs';

// Dec 7 production: the live yearly JPY plan was refused with mismatch=auto_bill_outstanding (planAutoBillOutstanding=true).
const P = c => 'P-' + c.repeat(24);
const ids = { JPY: P('J'), USD: P('U'), JPY_YEAR: P('Y'), USD_YEAR: P('Z') };
const plan = (currency, period, autoBill = false) => ({ id: ids[planKey(currency, period)], status: 'ACTIVE', quantity_supported: false,
  billing_cycles: [{ tenure_type: 'REGULAR', sequence: 1, total_cycles: 0, frequency: { interval_unit: period === 'year' ? 'YEAR' : 'MONTH', interval_count: 1 },
    pricing_scheme: { fixed_price: { currency_code: currency, value: offer(currency, period).value } } }],
  payment_preferences: { auto_bill_outstanding: autoBill, setup_fee: { currency_code: currency, value: '0' } } });
const config = { base: 'https://api-m.paypal.com', clientId: 'id', secret: 'secret', plans: ids };

function fakePlans(state) {
  const calls = [];
  return { calls, read: async id => { calls.push(['read', id]); return structuredClone(state[id]); },
    stopAutoBillOutstanding: async id => { calls.push(['patch', id]); state[id].payment_preferences.auto_bill_outstanding = false; return null; } };
}

test('check mode reads every plan and names the failed check, changing nothing', async () => {
  const state = { [ids.JPY]: plan('JPY', 'month'), [ids.USD]: plan('USD', 'month'), [ids.JPY_YEAR]: plan('JPY', 'year', true), [ids.USD_YEAR]: plan('USD', 'year') };
  const plans = fakePlans(state);
  const results = await checkPlans({ config, mode: 'check', plans });
  assert.deepEqual(results.map(r => [r.key, r.ok, r.mismatch ?? null]), [['JPY', true, null], ['USD', true, null], ['JPY_YEAR', false, 'auto_bill_outstanding'], ['USD_YEAR', true, null]]);
  assert.ok(plans.calls.every(([op]) => op === 'read'), 'check mode never patches');
});

test('fix mode patches only a plan whose sole problem is auto_bill_outstanding, then re-checks it', async () => {
  const wrongPrice = plan('USD', 'year', true); wrongPrice.billing_cycles[0].pricing_scheme.fixed_price.value = '199.00';
  const state = { [ids.JPY]: plan('JPY', 'month'), [ids.USD]: plan('USD', 'month'), [ids.JPY_YEAR]: plan('JPY', 'year', true), [ids.USD_YEAR]: wrongPrice };
  const plans = fakePlans(state);
  const results = await checkPlans({ config, mode: 'fix', plans });
  const yearly = results.find(r => r.key === 'JPY_YEAR'), usdYear = results.find(r => r.key === 'USD_YEAR');
  assert.equal(yearly.patched, true); assert.deepEqual(yearly.after, { ok: true });
  assert.equal(usdYear.patched, undefined, 'a plan with another problem is left alone');
  assert.equal(usdYear.mismatch, 'fixed_price,auto_bill_outstanding');
  assert.deepEqual(plans.calls.filter(([op]) => op === 'patch'), [['patch', ids.JPY_YEAR]]);
});

test('a missing yearly plan is reported as not configured; a PayPal refusal reports only op/status/debug id', async () => {
  const plans = { read: async id => { if (id === ids.USD) { const e = Error('PAYPAL_REFUSED'); e.detail = { op: 'plan-read', status: 403, debugId: 'abc123' }; throw e; } return plan('JPY', 'month'); },
    stopAutoBillOutstanding: async () => assert.fail('no patch in check mode') };
  const results = await checkPlans({ config: { ...config, plans: { JPY: ids.JPY, USD: ids.USD } }, mode: 'check', plans });
  assert.deepEqual(results, [{ key: 'JPY', configured: true, ok: true }, { key: 'USD', configured: true, ok: false, error: { op: 'plan-read', status: 403, debugId: 'abc123' } },
    { key: 'JPY_YEAR', configured: false }, { key: 'USD_YEAR', configured: false }]);
});

test('the PayPal calls: OAuth once, plan GET, and the one documented PATCH of auto_bill_outstanding', async () => {
  const seen = [];
  const fetcher = async (url, options) => {
    seen.push([options.method, new URL(url).pathname, options.body ?? null]);
    if (url.endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'T', expires_in: 3600 });
    if (options.method === 'PATCH') return new Response(null, { status: 204 });
    return Response.json({ id: ids.JPY_YEAR });
  };
  const api = paypalPlans(config, fetcher);
  await api.read(ids.JPY_YEAR); await api.stopAutoBillOutstanding(ids.JPY_YEAR);
  assert.deepEqual(seen, [['POST', '/v1/oauth2/token', 'grant_type=client_credentials'], ['GET', `/v1/billing/plans/${ids.JPY_YEAR}`, null],
    ['PATCH', `/v1/billing/plans/${ids.JPY_YEAR}`, JSON.stringify([{ op: 'replace', path: '/payment_preferences/auto_bill_outstanding', value: false }])]]);
});

test('inert without TECH_PHASE_PLAN_CHECK; the log never carries credentials or plan ids', async () => {
  const lines = [];
  assert.equal(await main({}, l => lines.push(l)), 0);
  assert.deepEqual(lines, [{ event: 'TECH_PHASE_PLAN_CHECK', outcome: 'DISABLED' }]);
  lines.length = 0;
  assert.equal(await main({ TECH_PHASE_PLAN_CHECK: 'check', TECH_PHASE_PAYPAL_ENV: 'sandbox' }, l => lines.push(l)), 1);
  assert.deepEqual(lines, [{ event: 'TECH_PHASE_PLAN_CHECK', outcome: 'CONFIG_INVALID' }]);
  const results = await checkPlans({ config, mode: 'check', plans: fakePlans({ [ids.JPY]: plan('JPY', 'month'), [ids.USD]: plan('USD', 'month'),
    [ids.JPY_YEAR]: plan('JPY', 'year', true), [ids.USD_YEAR]: plan('USD', 'year') }) });
  const text = JSON.stringify(results);
  for (const secret of [...Object.values(ids), 'secret']) assert.ok(!text.includes(secret), 'no plan id or credential in the output');
});
