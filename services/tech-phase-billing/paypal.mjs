// Tech Phase recurring billing. Explicit Sandbox and Live environments.
// Explicit PRO configuration only. The owner approved sharing the Sandbox app
// credentials; payment tables, plans, webhook and entitlement writers stay separate.
const BASE = 'https://api-m.sandbox.paypal.com';
const environments = Object.freeze({
 sandbox: Object.freeze({base:BASE,approvalOrigin:'https://www.sandbox.paypal.com',certHosts:['api.sandbox.paypal.com','api-m.sandbox.paypal.com']}),
 live: Object.freeze({base:'https://api-m.paypal.com',approvalOrigin:'https://www.paypal.com',certHosts:['api.paypal.com','api-m.paypal.com']})
});
function environment(name) {
 if(name!=='sandbox'&&name!=='live')fail('BILLING_DISABLED');
 return environments[name];
}
export function liveReturnUrl(value) {
 let url;try{url=new URL(value);}catch{fail('BILLING_DISABLED');}
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
 !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)||/(?:^|\.)(?:localhost|test|invalid|example|vercel\.app)$/.test(url.hostname)||
 /^[0-9.]+$/.test(url.hostname)||value!==url.origin)fail('BILLING_DISABLED');
 return url.origin+'/research/account/billing';
}
export function liveConfig(env) {
 if(env.TECH_PHASE_PAYPAL_ENV!=='live')fail('BILLING_DISABLED');
 for(const key of ['CLIENT_ID','CLIENT_SECRET','WEBHOOK_ID'])if(typeof env[`TECH_PHASE_PAYPAL_LIVE_${key}`]!=='string'||!env[`TECH_PHASE_PAYPAL_LIVE_${key}`].trim())fail('BILLING_DISABLED');
 // Yearly plans are optional until configured: without them yearly checkout is refused, monthly is unaffected.
 const plans=Object.freeze({JPY:planId(env.TECH_PHASE_PAYPAL_LIVE_PLAN_JPY),USD:planId(env.TECH_PHASE_PAYPAL_LIVE_PLAN_USD),
  ...yearlyPlans(env.TECH_PHASE_PAYPAL_LIVE_PLAN_JPY_YEAR,env.TECH_PHASE_PAYPAL_LIVE_PLAN_USD_YEAR)});
 assertDistinctPlans(plans);
 return Object.freeze({environment:'live',base:environments.live.base,returnUrl:liveReturnUrl(env.TECH_PHASE_BILLING_LIVE_ORIGIN),clientId:env.TECH_PHASE_PAYPAL_LIVE_CLIENT_ID,secret:env.TECH_PHASE_PAYPAL_LIVE_CLIENT_SECRET,webhookId:env.TECH_PHASE_PAYPAL_LIVE_WEBHOOK_ID,plans});
}
export const RETURN_URL = 'https://tech-phase-lab-git-codex-research-preview-chehon7144-5412.vercel.app/research/account/billing';
export const OFFERS = Object.freeze({
  JPY: Object.freeze({ currency: 'JPY', minor: 2980, value: '2980', period: 'month' }),
  USD: Object.freeze({ currency: 'USD', minor: 2000, value: '20.00', period: 'month' }),
});
// Yearly = 10 months' price (17% off 12 months). Selected by currency + period on the server only.
export const YEARLY_OFFERS = Object.freeze({
  JPY: Object.freeze({ currency: 'JPY', minor: 29800, value: '29800', period: 'year' }),
  USD: Object.freeze({ currency: 'USD', minor: 20000, value: '200.00', period: 'year' }),
});
const fail = (code = 'PAYPAL_UNAVAILABLE') => { throw new Error(code); };
class ProviderSubscriptionNotFound extends Error {
  constructor() { super('PAYPAL_SUBSCRIPTION_NOT_FOUND'); }
}
// Same PAYPAL_UNAVAILABLE as before, plus where it failed (auth | request | timeout | network | response)
// and the bare HTTP status. Never the provider body, headers, ids or credentials. Recovery logs only these
// allowlisted fields so a failed reconciliation can be explained without a diagnostic redeploy.
class ProviderUnavailable extends Error {
  constructor(stage, status) {
    super('PAYPAL_UNAVAILABLE');
    this.detail = Object.freeze({ stage, ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}) });
  }
}
const unavailable = (stage, status) => { throw new ProviderUnavailable(stage, status); };
// Card path (Orders v2 / vault): a 4xx answer to a capture or a merchant-initiated charge is PayPal's final refusal
// (nothing was captured), unless it is auth, not found, idempotency in progress or rate limiting. Only PayPal's short
// issue code (e.g. INSTRUMENT_DECLINED) is kept, never the body. A 404 on a vault token or order read is "not found".
class ProviderDeclined extends Error {
  constructor(status, issue) {
    super('PAYPAL_DECLINED');
    this.detail = Object.freeze({ stage: 'request', status, ...(typeof issue === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(issue) ? { issue } : {}) });
  }
}
class ProviderNotFound extends Error {
  constructor() { super('PAYPAL_RESOURCE_NOT_FOUND'); }
}
async function issueOf(response) {
  const reader = response.body?.getReader(); if (!reader) return undefined;
  try {
    const chunks = []; let size = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 16384) return undefined; chunks.push(value); }
    const issue = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.details?.[0]?.issue;
    return typeof issue === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(issue) ? issue : undefined;
  } catch { return undefined; }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
const failureStage = error => error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network';
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const yearlyPlans = (jpy, usd) => ({ ...(jpy === undefined || jpy === '' ? {} : { JPY_YEAR: planId(jpy) }),
  ...(usd === undefined || usd === '' ? {} : { USD_YEAR: planId(usd) }) });
const assertDistinctPlans = plans => { const ids = Object.values(plans); if (new Set(ids).size !== ids.length) fail('INVALID_PLAN'); };
/** Key of a plan in the plans map: JPY / USD (monthly), JPY_YEAR / USD_YEAR (yearly). */
export const planKey = (currency, period = 'month') => period === 'year' ? `${currency}_YEAR` : currency;
export const MONTHS = Object.freeze({ month: 1, year: 12 });
export const isPeriod = value => value === 'month' || value === 'year';
/** The period of a stored contract follows from its price; no extra column is needed. */
export function periodOfMinor(currency, minor) {
  if (OFFERS[currency]?.minor === minor) return 'month';
  if (YEARLY_OFFERS[currency]?.minor === minor) return 'year';
  fail('INVALID_OFFER');
}
const planId = value => matches(value, /^P-[A-Z0-9]{24}$/) ? value : fail('INVALID_PLAN');
const subscriptionId = value => matches(value, /^I-[A-Z0-9]{8,32}$/) ? value : fail('INVALID_SUBSCRIPTION');
const requestId = value => matches(value, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i) ? value : fail('INVALID_REQUEST_KEY');
export function sandboxConfig(env) {
  if (env.TECH_PHASE_PAYPAL_ENV !== 'sandbox') fail('BILLING_DISABLED');
  for (const key of ['CLIENT_ID', 'CLIENT_SECRET', 'WEBHOOK_ID']) {
    if (!env[`TECH_PHASE_PAYPAL_${key}`]?.trim()) fail('BILLING_DISABLED');
  }
  return Object.freeze({ environment: 'sandbox', returnUrl: RETURN_URL, base: BASE, clientId: env.TECH_PHASE_PAYPAL_CLIENT_ID,
    secret: env.TECH_PHASE_PAYPAL_CLIENT_SECRET, webhookId: env.TECH_PHASE_PAYPAL_WEBHOOK_ID,
    plans: Object.freeze({ JPY: planId(env.TECH_PHASE_PAYPAL_PLAN_JPY), USD: planId(env.TECH_PHASE_PAYPAL_PLAN_USD),
      ...yearlyPlans(env.TECH_PHASE_PAYPAL_PLAN_JPY_YEAR, env.TECH_PHASE_PAYPAL_PLAN_USD_YEAR) }) });
}
export function offer(currency, period = 'month') {
  if (currency !== 'JPY' && currency !== 'USD') fail('INVALID_OFFER');
  if (period === 'year') return YEARLY_OFFERS[currency];
  if (period !== 'month') fail('INVALID_OFFER');
  return OFFERS[currency];
}
function moneyMatches(money, expected) {
  if (money?.currency_code !== expected.currency || typeof money.value !== 'string') return false;
  const pattern = expected.currency === 'JPY' ? /^(0|[1-9]\d*)(\.0{1,2})?$/ : /^(0|[1-9]\d*)(\.\d{1,2})?$/;
  return pattern.test(money.value) && Number(money.value) === Number(expected.value);
}
export function assertPlan(plan, id, currency, period = 'month') {
  const q = offer(currency, period), cycles = plan?.billing_cycles, cycle = cycles?.[0];
  // No trials, setup charges, volume pricing or additional tax. Refuse drift before checkout.
  if (plan?.id !== id || plan.status !== 'ACTIVE' || plan.quantity_supported === true ||
      !Array.isArray(cycles) || cycles.length !== 1 || cycle.tenure_type !== 'REGULAR' ||
      cycle.sequence !== 1 || cycle.total_cycles !== 0 || cycle.frequency?.interval_unit !== (period === 'year' ? 'YEAR' : 'MONTH') ||
      cycle.frequency.interval_count !== 1 || !moneyMatches(cycle.pricing_scheme?.fixed_price, q) ||
      cycle.pricing_scheme?.pricing_model || cycle.pricing_scheme?.tiers?.length ||
      (plan.taxes && (!/^(0|0\.0+)$/.test(String(plan.taxes.percentage)) || plan.taxes.inclusive !== true)) ||
      (plan.payment_preferences?.setup_fee && !moneyMatches(plan.payment_preferences.setup_fee, { ...q, value: '0' })) ||
      plan.payment_preferences?.auto_bill_outstanding !== false) fail('PLAN_MISMATCH');
  return q;
}
export function approvalUrl(remote, mode = 'sandbox') {
  const profile=environment(mode);
  subscriptionId(remote?.id);
  const links = remote.links?.filter(link => link.rel === 'approve');
  if (!links || links.length !== 1) fail();
  let url; try { url = new URL(links[0].href); } catch { fail(); }
  if (url.origin !== profile.approvalOrigin || url.pathname !== '/webapps/billing/subscriptions' ||
      url.username || url.password || url.hash || !matches(url.searchParams.get('ba_token'), /^BA-[A-Z0-9]{8,64}$/) ||
      [...url.searchParams].length !== 1) fail();
  return url.href;
}
async function json(response) {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    await response.body?.cancel().catch(() => {});
    fail();
  }
  const reader = response.body?.getReader();
  if (!reader) fail();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > 262144) fail(); chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { await reader.cancel().catch(() => {}); fail(); }
  finally { reader.releaseLock(); }
}
export function createPaypal(config, fetcher = fetch) {
  const mode=config.environment ?? 'sandbox', profile=environment(mode);
  const returnUrl=mode==='live'?liveReturnUrl(new URL(config.returnUrl).origin):RETURN_URL;
  if(config.base!==profile.base||config.returnUrl!==returnUrl||!config.clientId||!config.secret||!config.webhookId)fail('BILLING_DISABLED');
  const base=profile.base,clientId=config.clientId,secret=config.secret,webhookId=config.webhookId;
  const plans = { JPY: planId(config.plans?.JPY), USD: planId(config.plans?.USD), ...yearlyPlans(config.plans?.JPY_YEAR, config.plans?.USD_YEAR) };
  let token, expires = 0, tokenRequest;
  async function authorize() {
    if (token && Date.now() < expires) return token;
    if (!tokenRequest) tokenRequest = (async () => {
      const res = await fetcher(base + '/v1/oauth2/token', { method: 'POST', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(8000), headers: { Authorization: 'Basic ' + Buffer.from(`${clientId}:${secret}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
      if (!res.ok) { await res.body?.cancel(); unavailable('auth', res.status); }
      let data; try { data = await json(res); } catch { unavailable('auth', res.status); }
      if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 30) unavailable('auth', res.status);
      token = data.access_token; expires = Date.now() + (data.expires_in - 30) * 1000;
      return token;
    })().finally(() => { tokenRequest = undefined; });
    return tokenRequest;
  }
  async function call(path, method = 'GET', body, key, subscriptionRead = false, { definite = false, notFound = false } = {}) {
    try {
      const credential = await authorize();
      const res = await fetcher(base + path, { method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json', Prefer: 'return=representation',
          ...(key ? { 'PayPal-Request-Id': requestId(key) } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (!res.ok) {
        if (res.status === 401 && token === credential) token = undefined;
        if (definite && res.status >= 400 && res.status < 500 && ![401, 403, 404, 408, 409, 429].includes(res.status)) throw new ProviderDeclined(res.status, await issueOf(res));
        await res.body?.cancel();
        if (subscriptionRead && res.status === 404) throw new ProviderSubscriptionNotFound();
        if (notFound && res.status === 404) throw new ProviderNotFound();
        unavailable('request', res.status);
      }
      if (res.status === 204) return null;
      try { return await json(res); } catch { unavailable('response', res.status); }
    } catch (error) {
      if (error instanceof ProviderSubscriptionNotFound || error instanceof ProviderUnavailable ||
          error instanceof ProviderDeclined || error instanceof ProviderNotFound) throw error;
      unavailable(failureStage(error));
    } // Never expose provider error bodies, credentials or buyer details.
  }
  return {
    environment:mode,
    ...cardApi({ call, returnUrl, clientId }),
    async create({ id, currency, period = 'month' }) {
      requestId(id); const q = offer(currency, period);
      const plan = plans[planKey(currency, period)];
      if (!plan) fail('INVALID_OFFER'); // The yearly plan is not configured on this deployment.
      assertPlan(await call(`/v1/billing/plans/${plan}`), plan, currency, period);
      // No landing page setting here: the v1 Subscriptions application_context has only brand_name, locale,
      // shipping_preference, user_action, payment_method.payee_preferred, return_url and cancel_url (no landing_page,
      // unlike Orders v2's GUEST_CHECKOUT used for RESOLUTE). PayPal shows its 「銀行｜カード」 page for PRO already.
      const result = await call('/v1/billing/subscriptions', 'POST', { plan_id: plan, custom_id: id,
        plan: { billing_cycles: [{ sequence: 1, pricing_scheme: { fixed_price: { currency_code: q.currency, value: q.value } } }] },
        application_context: { brand_name: 'Tech Phase', shipping_preference: 'NO_SHIPPING', user_action: 'SUBSCRIBE_NOW',
          return_url: `${returnUrl}?billing=${id}`, cancel_url: `${returnUrl}?billing=${id}&cancel=1` } }, id);
      if (!result || result.plan_id !== plan || result.custom_id !== id) fail();
      return { id: subscriptionId(result.id), approvalUrl: approvalUrl(result,mode) };
    },
    get: id => call(`/v1/billing/subscriptions/${subscriptionId(id)}`, 'GET', undefined, undefined, true),
    getDetails: id => call(`/v1/billing/subscriptions/${subscriptionId(id)}?fields=plan`),
    cancel: id => call(`/v1/billing/subscriptions/${subscriptionId(id)}/cancel`, 'POST', { reason: 'Cancelled by the subscriber' }),
    async transactions(id, start, end) {
      subscriptionId(id);
      const from = Date.parse(start), to = Date.parse(end);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 31 * 86400000) fail('INVALID_PERIOD');
      const params = new URLSearchParams({ start_time: new Date(from).toISOString(), end_time: new Date(to).toISOString() });
      return call(`/v1/billing/subscriptions/${id}/transactions?${params}`);
    },
    async verify(headers, event) {
      const data = { webhook_id: webhookId, webhook_event: event };
      for (const [key, header] of Object.entries({ transmission_id: 'paypal-transmission-id', transmission_time: 'paypal-transmission-time',
        cert_url: 'paypal-cert-url', auth_algo: 'paypal-auth-algo', transmission_sig: 'paypal-transmission-sig' })) {
        data[key] = headers.get(header); if (!data[key] || data[key].length > 4096) return false;
      }
      let cert; try { cert = new URL(data.cert_url); } catch { return false; }
      if (cert.protocol !== 'https:' || !profile.certHosts.includes(cert.hostname) ||
          cert.port || cert.username || cert.password || cert.search || cert.hash || !/^\/v1\/notifications\/certs\/[A-Za-z0-9-]+$/.test(cert.pathname)) return false;
      return (await call('/v1/notifications/verify-webhook-signature', 'POST', data))?.verification_status === 'SUCCESS';
    },
  };
}

// ---- Card path (PayPal Expanded Checkout card fields + vault). The Subscriptions calls above are unchanged.
// Japan requires 3-D Secure, which Subscriptions v1 cannot do with card fields, so a card contract is a first Orders v2
// payment with 3-D Secure that saves the card, then merchant-initiated renewals on the saved card that we schedule.
// https://developer.paypal.com/docs/checkout/save-payment-methods/during-purchase/js-sdk/cards/
// https://developer.paypal.com/docs/checkout/save-payment-methods/purchase-later/payment-tokens-api/cards/
// https://developer.paypal.com/expanded/3d-secure
export const PAYPAL_ORDER = /^[A-Z0-9]{8,32}$/;
export const VAULT_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
const paypalOrderId = value => matches(value, PAYPAL_ORDER) ? value : fail('INVALID_ORDER');
const vaultToken = value => matches(value, VAULT_TOKEN) ? value : fail('INVALID_TOKEN');
/** The purchase unit of every card order (first period and renewals): our order id as custom_id and invoice_id, the
 * server price for the contract's currency and period, digital goods. Nothing in it comes from the browser. */
export function cardUnit(order) {
  requestId(order?.id);
  const q = offer(order.currency, periodOfMinor(order.currency, order.minor));
  const amount = { currency_code: q.currency, value: q.value };
  const name = q.period === 'year' ? 'Tech Phase PRO (yearly)' : 'Tech Phase PRO (monthly)';
  // soft_descriptor: what the card statement shows (PayPal cuts it at 22 characters; this one is 14).
  return { reference_id: 'TECH_PHASE_PRO', custom_id: order.id, invoice_id: `TPP-${order.id}`, description: name, soft_descriptor: 'TECH PHASE PRO',
    amount: { ...amount, breakdown: { item_total: amount } },
    items: [{ name, quantity: '1', category: 'DIGITAL_GOODS', unit_amount: amount }] };
}
function cardApi({ call, returnUrl, clientId }) {
  return {
    /** Public client id for the browser's PayPal JS SDK (card fields). Not a secret. */
    cardClientId: () => clientId,
    /** First period, member present: 3-D Secure always, save the card on success, customer-initiated FIRST recurring
     * transaction. The browser's card fields attach the card to this order; no card data ever reaches this service. */
    async createCardOrder(order) {
      if (order?.purpose !== 'first') fail('INVALID_ORDER');
      const result = await call('/v2/checkout/orders', 'POST', { intent: 'CAPTURE', purchase_units: [cardUnit(order)],
        payment_source: { card: {
          attributes: { verification: { method: 'SCA_ALWAYS' }, vault: { store_in_vault: 'ON_SUCCESS' } },
          stored_credential: { payment_initiator: 'CUSTOMER', payment_type: 'RECURRING', usage: 'FIRST' },
          experience_context: { shipping_preference: 'NO_SHIPPING', return_url: `${returnUrl}?card=${order.id}`, cancel_url: `${returnUrl}?card=${order.id}&cancel=1` },
        } } }, order.id, false, { definite: true });
      // With SCA_ALWAYS PayPal answers 201 PAYER_ACTION_REQUIRED (3-D Secure still to do in the card fields).
      if (!result || !['CREATED', 'PAYER_ACTION_REQUIRED'].includes(result.status)) fail();
      return { id: paypalOrderId(result.id), status: result.status };
    },
    getOrder: async id => call(`/v2/checkout/orders/${paypalOrderId(id)}`, 'GET', undefined, undefined, false, { notFound: true }),
    /** Capture the first period after 3-D Secure. The same PayPal-Request-Id on a retry: a lost answer never charges twice. */
    captureOrder: async (id, key) => call(`/v2/checkout/orders/${paypalOrderId(id)}/capture`, 'POST', {}, key, false, { definite: true }),
    /** Renewal: merchant-initiated SUBSEQUENT recurring charge on the saved card (no CVV, payer not present), linked to the
     * first charge by its network transaction reference. Our order id is the PayPal-Request-Id, so a retry after a lost
     * answer returns the same PayPal order instead of charging again. */
    async chargeVault(order, contract) {
      if (order?.purpose !== 'renewal') fail('INVALID_ORDER');
      const reference = contract?.network_reference_id ? { id: contract.network_reference_id,
        ...(contract.network_reference_date ? { date: contract.network_reference_date } : {}),
        ...(contract.network ? { network: contract.network } : {}) } : undefined;
      return call('/v2/checkout/orders', 'POST', { intent: 'CAPTURE', purchase_units: [cardUnit(order)],
        payment_source: { card: { vault_id: vaultToken(contract?.vault_id),
          stored_credential: { payment_initiator: 'MERCHANT', payment_type: 'RECURRING', usage: 'SUBSEQUENT',
            ...(reference ? { previous_network_transaction_reference: reference } : {}) } } } }, order.id, false, { definite: true });
    },
    getPaymentToken: async id => call(`/v3/vault/payment-tokens/${vaultToken(id)}`, 'GET', undefined, undefined, false, { notFound: true }),
    /** Remove the saved card at PayPal (auto-renew off, renewals that could not be paid, erasure). 204, or 404 when gone. */
    async deletePaymentToken(id) {
      try { await call(`/v3/vault/payment-tokens/${vaultToken(id)}`, 'DELETE', undefined, undefined, false, { notFound: true }); return 'deleted'; }
      catch (error) { if (error?.message === 'PAYPAL_RESOURCE_NOT_FOUND') return 'already-deleted'; throw error; }
    },
  };
}
