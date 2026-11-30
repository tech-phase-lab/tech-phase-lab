// RESOLUTE card payments: PayPal Sandbox acceptance (owner / operator runs it; never part of the app or CI).
//
// Run it in the Railway Sandbox service's context, so the Sandbox PayPal credentials come from that service's environment
// and are never typed, copied or printed:
//   railway run --service <resolute-api sandbox service> node services/resolute-api/payments/card-sandbox-acceptance.mjs [scenario]
// Scenarios (default: all of save, guest, liability, decline):
//   save       card order that saves the card (vault ON_SUCCESS + stored credential FIRST), 3-D Secure SCA_ALWAYS, capture,
//              then a merchant-initiated renewal charge on the saved card (MERCHANT / RECURRING / SUBSEQUENT, no CVV)
//   guest      card order without saving, 3-D Secure, capture
//   liability  reads the 3-D Secure answer and shows what the liability-shift gate decides (no capture when refused)
//   decline    a card PayPal Sandbox declines (card name CCREJECT-REFUSED): the capture must be refused, nothing taken
// The test card comes from RESOLUTE_SANDBOX_TEST_CARD="<number>|<YYYY-MM>|<cvv>" (a Sandbox card from the PayPal
// developer dashboard's card generator, or one from PayPal's 3-D Secure test-card list for a challenge). Required; it is
// a Sandbox test card, set only for this one command, e.g. RESOLUTE_SANDBOX_TEST_CARD="4...|2030-12|123" railway run ...
// When PayPal asks for a 3-D Secure challenge, the script prints the Sandbox challenge link and waits (up to 5 minutes)
// while you complete it in a browser; then it continues by itself.
//
// Prints one JSON line per step: statuses, PayPal's short error codes and debug ids, the 3-D Secure fields, brand and
// whether a last-4 / network reference / saved token came back. Never prints a credential, token value, card number,
// name, address or e-mail. Uses only the Sandbox API host; refuses to start otherwise. Touches no database.
import { randomUUID } from 'node:crypto';
import { paypalConfig, createPaypal, readJson } from './paypal.mjs';
import { liabilityRefusal, PaymentError } from './policy.mjs';
import { savedMethod, networkReference } from './engine.mjs';

const SANDBOX = 'https://api-m.sandbox.paypal.com';
const out = line => console.log(JSON.stringify(line));
// PAYER_CANNOT_PAY = PayPal takes no card payment for this account / currency (seen for every JPY card order in Sandbox,
// Nov 29); the app answers CARD_UNAVAILABLE and the page offers PayPal instead.
const fail = (step, e) => out({ step, ok: false, code: e instanceof PaymentError ? e.code : 'ERROR', paypal: e?.detail ?? undefined,
  ...(e?.detail?.issue === 'PAYER_CANNOT_PAY' ? { cardUnavailable: true } : {}) });
// Both currencies the checkout sells in (ja → JPY, en → USD), with today's prices. Generic: nothing below assumes JPY.
const CURRENCIES = Object.freeze({
  JPY: { language: 'ja', initial: { value: '7980', minor: 7980 }, renewal: { value: '5980', minor: 5980 } },
  USD: { language: 'en', initial: { value: '59.00', minor: 5900 }, renewal: { value: '39.00', minor: 3900 } },
});
let CUR = 'JPY';
const quoteFor = kind => ({ kind, language: CURRENCIES[CUR].language, currency: CUR, ...CURRENCIES[CUR][kind], sku: `resolute_v1:${kind}` });
const mask = value => typeof value === 'string' && value.length > 0;

function testCard(env) {
  const [number, expiry, cvv] = (env.RESOLUTE_SANDBOX_TEST_CARD ?? '').split('|');
  if (!/^[0-9]{13,19}$/.test(number ?? '') || !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(expiry ?? '') || !/^[0-9]{3,4}$/.test(cvv ?? ''))
    throw Error('RESOLUTE_SANDBOX_TEST_CARD must be "<number>|<YYYY-MM>|<cvv>"');
  return { number, expiry, security_code: cvv };
}

// The browser's card fields send the card to PayPal themselves; this script stands in for them with PayPal's
// confirm-payment-source call, which is the only call here that is not the app's own code (paypal.mjs).
function rawClient(config) {
  let token;
  return async (path, body) => {
    if (!token) {
      const res = await fetch(`${config.base}/v1/oauth2/token`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials' });
      if (!res.ok) throw new PaymentError('PAYPAL_UNAVAILABLE', 503);
      token = (await readJson(res)).access_token;
    }
    const res = await fetch(config.base + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new PaymentError('PAYPAL_UNAVAILABLE', 503); e.detail = { stage: 'confirm-payment-source', status: res.status, name: data?.name, issue: data?.details?.[0]?.issue, debugId: data?.debug_id }; throw e; }
    return data;
  };
}

const authFields = remote => {
  const a = remote?.payment_source?.card?.authentication_result;
  return { liabilityShift: a?.liability_shift ?? null, enrollment: a?.three_d_secure?.enrollment_status ?? null, authentication: a?.three_d_secure?.authentication_status ?? null };
};
const payerAction = remote => remote?.links?.find(l => l.rel === 'payer-action')?.href;

async function waitForChallenge(paypal, id, step) {
  for (let i = 0; i < 60; i++) {
    const remote = await paypal.get(id);
    if (remote.status !== 'PAYER_ACTION_REQUIRED') return remote;
    await new Promise(r => setTimeout(r, 5000));
  }
  out({ step, ok: false, code: 'THREE_DS_NOT_COMPLETED' }); return null;
}

async function cardOrder(paypal, confirm, { save, guest, card, name, step }) {
  const local = { id: randomUUID(), capture_key: randomUUID(), auto_renewal_offered: save, ...(guest ? { guest_id: 'guest_' + '0'.repeat(64) } : {}),
    quote: { ...quoteFor('initial'), method: 'card' } };
  const created = await paypal.create(local);
  out({ step: `${step}:create`, ok: /^[A-Z0-9]{8,32}$/.test(created.id ?? ''), status: created.status });
  local.paypal_id = created.id;
  let remote = await confirm(`/v2/checkout/orders/${created.id}/confirm-payment-source`, { payment_source: { card: { ...card, ...(name ? { name } : {}),
    attributes: { verification: { method: 'SCA_ALWAYS' } } } } });
  out({ step: `${step}:confirm`, ok: true, status: remote.status, ...authFields(remote) });
  if (remote.status === 'PAYER_ACTION_REQUIRED') {
    const link = payerAction(remote);
    const url = link ? new URL(link) : null;
    // The Sandbox challenge page for this test order (no credential in it). Open it, complete the test challenge.
    out({ step: `${step}:3ds-challenge`, open: url && url.hostname.endsWith('sandbox.paypal.com') ? link : null, waiting: '5 minutes' });
    remote = await waitForChallenge(paypal, created.id, step);
    if (!remote) return null;
  } else remote = await paypal.get(created.id);
  const refusal = liabilityRefusal(remote, 'card');
  out({ step: `${step}:liability-gate`, status: remote.status, ...authFields(remote), decision: refusal ? `refuse ${refusal}` : 'capture' });
  return { local, remote, refusal };
}

async function capture(paypal, order, step) {
  try {
    const captured = await paypal.capture(order.local);
    const completed = await paypal.get(order.local.paypal_id);
    const c = completed.purchase_units?.[0]?.payments?.captures?.[0];
    const saved = savedMethod(captured, completed);
    const vault = completed.payment_source?.card?.attributes?.vault ?? captured.payment_source?.card?.attributes?.vault;
    out({ step: `${step}:capture`, ok: c?.status === 'COMPLETED', order: completed.status, capture: c?.status ?? null,
      softDescriptor: completed.purchase_units?.[0]?.soft_descriptor ?? null, vault: vault?.status ?? null,
      saved: saved ? { type: saved.type, brand: saved.brand, last4: mask(saved.last4), customer: mask(saved.customer) } : null,
      networkReference: Boolean(networkReference(captured, completed)) });
    return { saved, captured, completed };
  } catch (e) { fail(`${step}:capture`, e); return null; }
}

async function main() {
  // node card-sandbox-acceptance.mjs [scenario] [JPY|USD|both]   (defaults: all, both)
  const env = process.env, scenario = process.argv[2] ?? 'all', currency = process.argv[3] ?? 'both';
  if (!['all', 'save', 'guest', 'liability', 'decline'].includes(scenario)) throw Error('Unknown scenario');
  if (!['JPY', 'USD', 'both'].includes(currency)) throw Error('Currency must be JPY, USD or both');
  const config = paypalConfig(env); // RESOLUTE_PAYPAL_ENV must be sandbox; never the live credentials.
  if (config.base !== SANDBOX) throw Error('Sandbox only');
  const paypal = createPaypal(config), confirm = rawClient(config), card = testCard(env);
  out({ step: 'start', environment: 'sandbox', scenario, currency, softDescriptor: config.softDescriptor });
  for (CUR of currency === 'both' ? ['USD', 'JPY'] : [currency]) {
    out({ step: 'currency', currency: CUR });
    await run(paypal, confirm, card, scenario);
  }
  out({ step: 'done' });
}

async function run(paypal, confirm, card, scenario) {
  if (['all', 'save'].includes(scenario)) {
    try {
      const order = await cardOrder(paypal, confirm, { save: true, guest: false, card, step: 'save' });
      if (order && !order.refusal) {
        const result = await capture(paypal, order, 'save');
        let saved = result?.saved;
        if (!saved && result) {
          // APPROVED (not yet VAULTED): the app waits for VAULT.PAYMENT-TOKEN.CREATED. Here we read the token by polling the order.
          out({ step: 'save:vault-pending', note: 'the app enrols on the VAULT.PAYMENT-TOKEN.CREATED webhook' });
          for (let i = 0; i < 12 && !saved; i++) { await new Promise(r => setTimeout(r, 5000)); saved = savedMethod(await paypal.get(order.local.paypal_id)); }
        }
        if (saved?.type === 'card') {
          const token = await paypal.vaultToken(saved.id);
          out({ step: 'save:vault-token', ok: token.id === saved.id, card: Boolean(token.payment_source?.card), brand: token.payment_source?.card?.brand ?? null });
          const renewal = { id: randomUUID(), capture_key: randomUUID(),
            quote: quoteFor('renewal') };
          try {
            const charged = await paypal.charge(renewal, { method: 'card', id: saved.id, networkReference: networkReference(result.captured, result.completed) });
            out({ step: 'save:renewal-charge', ok: charged.status === 'COMPLETED', status: charged.status,
              capture: charged.purchase_units?.[0]?.payments?.captures?.[0]?.status ?? null });
            const replay = await paypal.charge(renewal, { method: 'card', id: saved.id, networkReference: networkReference(result.captured, result.completed) });
            out({ step: 'save:renewal-replay', ok: replay.id === charged.id, note: 'same PayPal-Request-Id returns the same order (no second charge)' });
          } catch (e) { fail('save:renewal-charge', e); }
        } else out({ step: 'save:vault', ok: false, code: 'NOT_SAVED' });
      }
    } catch (e) { fail('save', e); }
  }
  if (['all', 'guest'].includes(scenario)) {
    try {
      const order = await cardOrder(paypal, confirm, { save: false, guest: true, card, step: 'guest' });
      if (order && !order.refusal) await capture(paypal, order, 'guest');
    } catch (e) { fail('guest', e); }
  }
  if (['all', 'liability'].includes(scenario)) {
    try { await cardOrder(paypal, confirm, { save: false, guest: false, card, step: 'liability' }); }
    catch (e) { fail('liability', e); }
  }
  if (['all', 'decline'].includes(scenario)) {
    try {
      const order = await cardOrder(paypal, confirm, { save: false, guest: false, card, name: 'CCREJECT-REFUSED', step: 'decline' });
      if (order && !order.refusal) {
        try { await paypal.capture(order.local); const after = await paypal.get(order.local.paypal_id);
          const c = after.purchase_units?.[0]?.payments?.captures?.[0];
          out({ step: 'decline:capture', ok: c?.status !== 'COMPLETED', order: after.status, capture: c?.status ?? null });
        } catch (e) { out({ step: 'decline:capture', ok: e instanceof PaymentError && e.code === 'PAYPAL_DECLINED', code: e?.code, paypal: e?.detail }); }
      }
    } catch (e) { fail('decline', e); }
  }
  out({ step: 'scenarios-done', currency: CUR });
}

try { await main(); }
catch (e) { out({ step: 'setup', ok: false, code: e instanceof PaymentError ? e.code : 'SETUP_FAILED', message: e instanceof PaymentError ? undefined : String(e?.message ?? '').slice(0, 120) }); process.exitCode = 1; }
