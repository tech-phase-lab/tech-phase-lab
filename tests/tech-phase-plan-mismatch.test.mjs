import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPlan, offer, planKey } from '../services/tech-phase-billing/paypal.mjs';
import { liveHandler } from '../services/tech-phase-billing/live-http.mjs';

// Dec 6 production: a live yearly JPY checkout failed with PLAN_MISMATCH and the log could not say which plan check failed.
const CONSENT = '2025-01-01T00:00:00.000Z';
const P = c => 'P-' + c.repeat(24);
const ids = { JPY: P('J'), USD: P('U'), JPY_YEAR: P('Y'), USD_YEAR: P('Z') };
const plan = (currency = 'JPY', period = 'year') => ({ id: ids[planKey(currency, period)], status: 'ACTIVE', quantity_supported: false,
  billing_cycles: [{ tenure_type: 'REGULAR', sequence: 1, total_cycles: 0, frequency: { interval_unit: period === 'year' ? 'YEAR' : 'MONTH', interval_count: 1 },
    pricing_scheme: { fixed_price: { currency_code: currency, value: offer(currency, period).value } } }], payment_preferences: { auto_bill_outstanding: false } });
const refusal = (p, currency = 'JPY', period = 'year') => {
  try { assertPlan(p, ids[planKey(currency, period)], currency, period); } catch (error) { return error; }
  assert.fail('the plan was accepted');
};

test('a matching plan is still accepted and carries no detail', () => {
  assert.equal(assertPlan(plan(), ids.JPY_YEAR, 'JPY', 'year').minor, 29800);
  assert.equal(assertPlan(plan('USD', 'month'), ids.USD, 'USD', 'month').minor, 2000);
});

test('PLAN_MISMATCH names each failed check and the observed plan facts', () => {
  const p = plan();
  p.billing_cycles[0].pricing_scheme.fixed_price.value = '29800.0';                      // still the same price
  p.payment_preferences = { auto_bill_outstanding: true, setup_fee: { currency_code: 'JPY', value: '100' } };
  p.taxes = { percentage: '10', inclusive: false };
  const error = refusal(p);
  assert.equal(error.message, 'PLAN_MISMATCH');
  assert.deepEqual({ ...error.detail }, { mismatch: 'taxes,setup_fee', expectedIntervalUnit: 'YEAR', expectedCurrency: 'JPY',
    expectedValue: '29800', planIdMatches: true, planStatus: 'ACTIVE', planQuantitySupported: false, planCycles: 1, planTenureType: 'REGULAR',
    planSequence: 1, planTotalCycles: 0, planIntervalUnit: 'YEAR', planIntervalCount: 1, planPriceCurrency: 'JPY', planPriceValue: '29800.0',
    planSetupFee: true, planSetupFeeCurrency: 'JPY', planSetupFeeValue: '100', planTaxes: true, planTaxPercentage: '10', planTaxInclusive: false,
    planAutoBillOutstanding: true });
});

test('each original condition is still refused and reported by its own name', () => {
  for (const [name, change] of [
    ['id', p => { p.id = P('Q'); }], ['status', p => { p.status = 'INACTIVE'; }], ['quantity_supported', p => { p.quantity_supported = true; }],
    ['cycles', p => { p.billing_cycles.push({ ...p.billing_cycles[0], tenure_type: 'TRIAL' }); }], ['tenure_type', p => { p.billing_cycles[0].tenure_type = 'TRIAL'; }],
    ['sequence', p => { p.billing_cycles[0].sequence = 2; }], ['total_cycles', p => { p.billing_cycles[0].total_cycles = 12; }],
    ['interval_unit', p => { p.billing_cycles[0].frequency.interval_unit = 'MONTH'; }], ['interval_count', p => { p.billing_cycles[0].frequency.interval_count = 12; }],
    ['fixed_price', p => { p.billing_cycles[0].pricing_scheme.fixed_price = { currency_code: 'JPY', value: '2980' }; }],
    ['pricing_model', p => { p.billing_cycles[0].pricing_scheme.pricing_model = 'VOLUME'; }],
    ['tiers', p => { p.billing_cycles[0].pricing_scheme.tiers = [{ starting_quantity: '1' }]; }],
    ['taxes', p => { p.taxes = { percentage: '0', inclusive: false }; }],
    ['setup_fee', p => { p.payment_preferences.setup_fee = { currency_code: 'USD', value: '0' }; }],
    ['auto_bill_outstanding', p => { p.payment_preferences.auto_bill_outstanding = 'true'; }],
  ]) {
    const p = plan(); change(p);
    assert.equal(refusal(p).detail.mismatch, name, name);
  }
  // A zero setup fee and zero inclusive tax stay allowed, as before.
  const p = plan(); p.payment_preferences.setup_fee = { currency_code: 'JPY', value: '0' }; p.taxes = { percentage: '0', inclusive: true };
  assert.equal(assertPlan(p, ids.JPY_YEAR, 'JPY', 'year').minor, 29800);
  // A plan of several cycles reports the count and the first cycle; a missing plan still refuses.
  const two = plan(); two.billing_cycles.unshift({ tenure_type: 'TRIAL', sequence: 1, total_cycles: 1, frequency: { interval_unit: 'MONTH', interval_count: 1 } });
  assert.equal(refusal(two).detail.planCycles, 2); assert.equal(refusal(two).detail.planTenureType, 'TRIAL');
  assert.match(refusal(null).detail.mismatch, /^id,status,cycles$/);
});

test('Dec 7 production: auto_bill_outstanding true or false is accepted, and a missing value takes PayPal\'s default', () => {
  const yearly = plan('JPY', 'year'); yearly.payment_preferences.auto_bill_outstanding = true;
  assert.equal(assertPlan(yearly, ids.JPY_YEAR, 'JPY', 'year').minor, 29800);
  const monthly = plan('JPY', 'month'); monthly.payment_preferences.auto_bill_outstanding = false;
  assert.equal(assertPlan(monthly, ids.JPY, 'JPY', 'month').minor, 2980);
  const missing = plan(); delete missing.payment_preferences.auto_bill_outstanding;
  assert.equal(assertPlan(missing, ids.JPY_YEAR, 'JPY', 'year').minor, 29800);
  // Another failed check still reports the value.
  yearly.status = 'INACTIVE';
  assert.equal(refusal(yearly).detail.planAutoBillOutstanding, true);
});

test('free text in a plan never reaches the detail', () => {
  const p = plan(); p.status = 'not a code, has spaces'; p.billing_cycles[0].pricing_scheme.fixed_price.value = '29,800 yen';
  p.name = 'Tech Phase PRO'; p.description = 'secret-ish text';
  const { detail } = refusal(p);
  assert.equal(detail.planStatus, undefined); assert.equal(detail.planPriceValue, undefined);
  assert.equal(JSON.stringify(detail).includes('Tech Phase PRO'), false); assert.equal(JSON.stringify(detail).includes('secret-ish'), false);
});

test('TECH_PHASE_CHECKOUT_FAILED carries the PLAN_MISMATCH reason in the same log line, and the checkout is still refused', async () => {
  const env = { VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app' };
  const p = plan(); p.billing_cycles[0].total_cycles = 1; p.payment_preferences.setup_fee = { currency_code: 'JPY', value: '500' };
  const failing = refusal(p);
  // Anything outside the allowlist that ends up on the detail is never logged.
  const tampered = Object.assign(new Error('PLAN_MISMATCH'), { detail: { ...failing.detail, member: 'user_Member', planName: 'free text here', secret: 'x' } });
  for (const error of [failing, tampered]) {
    const logged = [], original = console.error; console.error = line => logged.push(line);
    let response;
    try {
      const live = liveHandler({ env, identity: async () => 'user_Member', services: async () => ({ card: null, checkout: { start: async () => { throw error; } } }) });
      response = await live(new Request('https://techphase.app/live/create', { method: 'POST', headers: { origin: 'https://techphase.app', 'content-type': 'application/json' },
        body: JSON.stringify({ currency: 'JPY', period: 'year', acceptedTerms: 'pro-live-v1', consentAt: CONSENT }) }), 'create');
    } finally { console.error = original; }
    assert.ok(response.status >= 400);
    assert.deepEqual(logged.map(line => JSON.parse(line)), [{ event: 'TECH_PHASE_CHECKOUT_FAILED', action: 'create', code: 'PLAN_MISMATCH',
      mismatch: 'total_cycles,setup_fee', expectedIntervalUnit: 'YEAR', expectedCurrency: 'JPY', expectedValue: '29800', planIdMatches: true,
      planStatus: 'ACTIVE', planQuantitySupported: false, planCycles: 1, planTenureType: 'REGULAR', planSequence: 1, planTotalCycles: 1,
      planIntervalUnit: 'YEAR', planIntervalCount: 1, planPriceCurrency: 'JPY', planPriceValue: '29800', planSetupFee: true,
      planSetupFeeCurrency: 'JPY', planSetupFeeValue: '500', planTaxes: false, planAutoBillOutstanding: false }]);
    assert.equal(logged.join('').includes('user_Member'), false);
  }
});
