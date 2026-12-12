// RESOLUTE purchase page (owner, Dec 11): A) with ROBOT_PAYMENT_AUDIENCE=everyone a guest and an ordinary member always get the
// お支払い方法 sheet (also when they press before the answers arrive); B) the 「購入済みです」 button has the purchase button's size;
// C) the owner viewing as FREE sees the normal purchase, never 「購入済み」, for both owner accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {stripTypeScriptTypes} from 'node:module';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, HQ_AUDIT_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {bankCheckoutAllowed, cardCheckoutAllowed, guestCardCheckoutAllowed} from '../lib/membership/card-payment.ts';
import {isOwnerFreePreview} from '../lib/resolute/owner-free-preview.ts';
import {OWNER_FREE_VIEW_COPY, ownerFreeViewAnswer, ownerFreeViewRefusal, purchaseStateFromAnswer} from '../lib/resolute/purchase-state.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
// Production on launch night: card open to everyone, bank on, RESOLUTE live PayPal and purchase without an account on.
const EVERYONE = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_AUDIENCE: 'everyone', ROBOT_PAYMENT_BANK_ENABLED: 'true',
  RESOLUTE_PAYPAL_LIVE_ENABLED: 'true', RESOLUTE_GUEST_CHECKOUT_ENABLED: 'true'};
const TESTERS = {...EVERYONE, ROBOT_PAYMENT_AUDIENCE: undefined};
/** The /api/research/billing/live/card-available answer, as lib/membership/billing-live.ts builds it. */
const cardAnswer = (env, userId) => {
  const allowed = cardCheckoutAllowed(env, userId);
  return {card: allowed, bank: allowed && bankCheckoutAllowed(env, userId), guestCard: !userId && guestCardCheckoutAllowed(env)};
};
const freeMeta = now => ({membershipPreview: {plan: 'free', testUntil: new Date(now + 3_600_000).toISOString(), proExpiresAt: new Date(now + 3_600_000).toISOString()}});
const proMeta = now => ({membershipPreview: {plan: 'pro', testUntil: new Date(now + 3_600_000).toISOString(), proExpiresAt: new Date(now + 3_600_000).toISOString()}});

test('A: card-available with audience=everyone: a guest gets card without an account (no bank), an ordinary member card and bank', () => {
  assert.deepEqual(cardAnswer(EVERYONE, null), {card: false, bank: false, guestCard: true});
  assert.deepEqual(cardAnswer(EVERYONE, 'user_ordinaryMember'), {card: true, bank: true, guestCard: false});
  // Before the switch (testers only): the guest has PayPal only; that is the owner's Dec 11 screenshot.
  assert.deepEqual(cardAnswer(TESTERS, null), {card: false, bank: false, guestCard: false});
  // Guest card also needs RESOLUTE's own two switches.
  assert.equal(cardAnswer({...EVERYONE, RESOLUTE_GUEST_CHECKOUT_ENABLED: undefined}, null).guestCard, false);
});

test('C: the owner FREE view: both owner accounts, only in the FREE view, only where that view exists', () => {
  const now = Date.now();
  assert.equal(isOwnerFreePreview(PRODUCTION_OWNER_ACCOUNT_ID, freeMeta(now), 'production', now), true);
  assert.equal(isOwnerFreePreview(OWNER_ACCOUNT_ID, freeMeta(now), 'preview', now), true);
  for (const id of [PRODUCTION_OWNER_ACCOUNT_ID, OWNER_ACCOUNT_ID]) {
    for (const env of ['production', 'preview']) {
      assert.equal(isOwnerFreePreview(id, {}, env, now), false, `${id} owner view`);
      assert.equal(isOwnerFreePreview(id, proMeta(now), env, now), false, `${id} PRO view`);
      assert.equal(isOwnerFreePreview(id, freeMeta(now), env, now + 3_600_001), false, `${id} expired view`);
    }
  }
  assert.equal(isOwnerFreePreview(OWNER_ACCOUNT_ID, freeMeta(now), 'production', now), false);
  assert.equal(isOwnerFreePreview('user_member', freeMeta(now), 'production', now), false);
  assert.equal(isOwnerFreePreview(HQ_AUDIT_ACCOUNT_ID, freeMeta(now), 'production', now), false);
  assert.equal(ownerFreeViewRefusal('ALREADY_PURCHASED', true), 'OWNER_FREE_VIEW');
  assert.equal(ownerFreeViewRefusal('ALREADY_PURCHASED', false), 'ALREADY_PURCHASED');
  assert.equal(ownerFreeViewRefusal('PAYMENT_DISABLED', true), 'PAYMENT_DISABLED');
  assert.doesNotMatch(OWNER_FREE_VIEW_COPY.ja + OWNER_FREE_VIEW_COPY.en, /購入済み|契約中|already/i);
});

test('C: entitlements route: both owner accounts are 「購入済み」 in the owner view and a non-purchaser (ownerFreeView) in the FREE view', async () => {
  const source = read('../app/api/resolute/entitlements/route.ts')
    .replace('import { auth } from "@clerk/nextjs/server";', 'const auth = () => globalThis.__viewAuth();')
    .replace('import { membershipConfigured } from "@/lib/membership/server";', 'const membershipConfigured = () => true;')
    .replace('import { ResoluteRateLimited, ResoluteOwnerMfaRequired } from "@/lib/resolute/transport";', `import {ResoluteRateLimited,ResoluteOwnerMfaRequired} from ${JSON.stringify(new URL('../lib/resolute/transport.ts', import.meta.url).href)};`)
    .replace('import { getResoluteEntitlementsForSession, ownerFreeViewFor } from "@/lib/resolute/server";', 'const getResoluteEntitlementsForSession = (token, freeView) => globalThis.__viewRead(freeView); const ownerFreeViewFor = async id => globalThis.__viewFree.has(id);')
    .replace('import { isHqAuditAccount, isOwnerAccount } from "@/lib/membership/entitlements";', `import {isHqAuditAccount,isOwnerAccount} from ${JSON.stringify(new URL('../lib/membership/entitlements.ts', import.meta.url).href)};`);
  const {GET} = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
  // As lib/resolute/server.ts: the FREE view is a non-purchaser's answer; otherwise the owner's operational access.
  globalThis.__viewRead = async freeView => freeView ? {canUseTools: false, canReceiveNotifications: false} : {canUseTools: true, canReceiveNotifications: true, accessBasis: 'owner'};
  try {
    for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
      globalThis.__viewAuth = async () => ({userId: id, getToken: async () => 'token'});
      globalThis.__viewFree = new Set();
      let response = await GET(), body = await response.json();
      assert.equal(body.operatorAccount, true, id); assert.equal(purchaseStateFromAnswer(response.status, body).state, 'owned');
      globalThis.__viewFree = new Set([id]);
      response = await GET(); body = await response.json();
      assert.equal(body.operatorAccount, undefined, id); assert.equal(body.ownerFreeView, true); assert.equal(ownerFreeViewAnswer(body), true);
      assert.deepEqual(purchaseStateFromAnswer(response.status, body), {state: 'available'}, `${id} FREE view: the normal purchase`);
    }
    globalThis.__viewAuth = async () => ({userId: 'user_member', getToken: async () => 'token'});
    globalThis.__viewFree = new Set();
    globalThis.__viewRead = async () => ({canUseTools: false, canReceiveNotifications: false});
    const body = await (await GET()).json();
    assert.equal(body.ownerFreeView, undefined); assert.equal(ownerFreeViewAnswer(body), false);
  } finally { delete globalThis.__viewAuth; delete globalThis.__viewRead; delete globalThis.__viewFree; }
});

test('C: lib/resolute/server.ts gives both owner accounts in the FREE view a non-purchaser answer without calling the payment service', async () => {
  let source = read('../lib/resolute/server.ts')
    .replace('import "server-only";', '')
    .replace("import {auth,clerkClient} from '@clerk/nextjs/server';", 'const auth=async()=>globalThis.__srvSession;const clerkClient=async()=>({users:{getUser:async()=>globalThis.__srvUser}});')
    .replace('import { fetchResoluteEntitlements } from "./transport";', 'const fetchResoluteEntitlements=async()=>{globalThis.__srvCalls++;return {canUseTools:true};};');
  for (const [relative, path] of [['../membership/entitlements', '../lib/membership/entitlements.ts'], ['./owner-free-preview', '../lib/resolute/owner-free-preview.ts'], ['./entitlements', '../lib/resolute/entitlements.ts']])
    source = source.replace(`from '${relative}'`, `from ${JSON.stringify(new URL(path, import.meta.url).href)}`);
  const server = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
  const previous = process.env.VERCEL_ENV;
  try {
    for (const [id, env] of [[PRODUCTION_OWNER_ACCOUNT_ID, 'production'], [OWNER_ACCOUNT_ID, 'preview']]) {
      process.env.VERCEL_ENV = env; globalThis.__srvCalls = 0; globalThis.__srvSession = {userId: id};
      globalThis.__srvUser = {privateMetadata: freeMeta(Date.now())};
      assert.equal(await server.ownerFreeViewFor(id), true);
      assert.equal((await server.getResoluteEntitlementsForSession('token')).canUseTools, false); assert.equal(globalThis.__srvCalls, 0);
      globalThis.__srvUser = {privateMetadata: {}};
      assert.equal(await server.ownerFreeViewFor(id), false);
      assert.equal((await server.getResoluteEntitlementsForSession('token')).canUseTools, true); assert.equal(globalThis.__srvCalls, 1);
    }
    assert.equal(await server.ownerFreeViewFor('user_member'), false);
    assert.equal(await server.ownerFreeViewFor(null), false);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = previous;
    for (const k of ['__srvCalls', '__srvSession', '__srvUser']) delete globalThis[k];
  }
});

test('A/B/C: the LP purchase button with audience=everyone (guest, member, early press), the owner views', async () => {
  const {build} = await import('esbuild');
  const {JSDOM} = await import('jsdom');
  const dir = await mkdtemp(join(process.cwd(), '.buy-view-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'sessionStorage'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'buy.cjs');
    await build({entryPoints: ['app/resolute/lp/buy-button.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: {'.css': 'empty'}, alias: {'@': '.'}});
    const BuyButton = require(outfile).default;
    const tick = () => React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
    /** entitlement: [status, body]; userId: the session (null = signed out); hold: answers wait until released. */
    const run = async ({entitlement, userId, hold = false, orderStatus = null}) => {
      const dom = new JSDOM('<div id="root"></div>', {url: 'https://techphase.app/resolute/lp'}), calls = [], went = [];
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document], ['sessionStorage', dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      let release; const gate = hold ? new Promise(r => { release = r; }) : Promise.resolve();
      globalThis.fetch = async url => {
        url = String(url); calls.push(url); await gate;
        if (url === '/api/resolute/entitlements') return Response.json(entitlement[1], {status: entitlement[0]});
        if (url === '/api/research/billing/live/card-available') return Response.json(cardAnswer(EVERYONE, userId));
        if (url === '/api/resolute/live-payments/bank-pending') return Response.json({available: true, orderId: null, sandbox: false});
        if (url === '/api/resolute/live-payments/orders' && orderStatus) return Response.json({error: 'ALREADY_PURCHASED'}, {status: orderStatus});
        return Response.json({error: 'NOT_FOUND'}, {status: 404});
      };
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(BuyButton, {language: 'ja', shownValue: '7980', className: 'cta', navigate: u => went.push(u), note: React.createElement('p', {'data-note': ''}, 'ログインなしでも購入できます')}, 'RESOLUTEを手に入れる')));
      if (!hold) for (let i = 0; i < 6; i++) await tick();
      return {dom, root, calls, went, release: () => release?.()};
    };
    const click = async (r, el) => { await React.act(async () => { el.dispatchEvent(new r.dom.window.MouseEvent('click', {bubbles: true, cancelable: true})); }); await tick(); };
    const tickConsent = () => React.act(async () => { document.querySelector('[data-consent] input').click(); });
    const rows = () => [...document.querySelectorAll('[data-pay-sheet] [data-pay]')].map(b => b.getAttribute('data-pay'));
    const close = async r => { await React.act(async () => r.root.unmount()); r.dom.window.close(); };

    // A: guest (signed out), audience=everyone: the sheet with カード / PayPal (bank needs an account), never straight to PayPal.
    let r = await run({entitlement: [401, {error: 'AUTH_REQUIRED'}], userId: null});
    assert.equal(document.querySelector('[data-buy]').getAttribute('data-buy'), 'sheet');
    await tickConsent(); await click(r, document.querySelector('[data-buy]'));
    assert.deepEqual(rows(), ['card', 'paypal']); assert.deepEqual(r.went, []);
    await close(r);
    // A: the purchase check failed (503) for a signed-out visitor: the guest card is still asked, the sheet still opens.
    r = await run({entitlement: [503, {error: 'ENTITLEMENT_UNAVAILABLE'}], userId: null});
    await tickConsent(); await click(r, document.querySelector('[data-buy]'));
    assert.deepEqual(rows(), ['card', 'paypal']); assert.deepEqual(r.went, []);
    await close(r);
    // A: pressed before any answer arrived: waits, then the sheet (it used to go straight to PayPal).
    r = await run({entitlement: [401, {error: 'AUTH_REQUIRED'}], userId: null, hold: true});
    assert.equal(document.querySelector('[data-buy]').textContent, 'RESOLUTEを手に入れる');
    await tickConsent(); await click(r, document.querySelector('[data-buy]'));
    assert.deepEqual(rows(), []); assert.deepEqual(r.went, []);
    r.release(); for (let i = 0; i < 6; i++) await tick();
    assert.deepEqual(rows(), ['card', 'paypal']); assert.deepEqual(r.went, []);
    assert.equal(r.calls.some(u => u.endsWith('/orders')), false, 'no PayPal order before a method is chosen');
    await close(r);
    // A: an ordinary signed-in member (not a tester), audience=everyone: カード / PayPal / 銀行振込; early press too.
    for (const hold of [false, true]) {
      r = await run({entitlement: [200, {canUseTools: false, canReceiveNotifications: false}], userId: 'user_ordinaryMember', hold});
      await tickConsent(); await click(r, document.querySelector('[data-buy]'));
      r.release(); for (let i = 0; i < 6; i++) await tick();
      assert.deepEqual(rows(), ['card', 'paypal', 'bank'], `member hold=${hold}`); assert.deepEqual(r.went, []);
      await close(r);
    }

    // B: the owner (owner view): 「購入済みです」 and 「RESOLUTEホームへ」 with the purchase button's own class, laid out in the buy column.
    r = await run({entitlement: [200, {canUseTools: true, canReceiveNotifications: true, accessBasis: 'owner', operatorAccount: true}], userId: PRODUCTION_OWNER_ACCOUNT_ID});
    const owned = document.querySelector('[data-owned]');
    assert.equal(owned.style.display, 'contents');
    assert.equal(owned.querySelector('a').className, 'cta'); assert.equal(owned.querySelector('a').textContent, 'RESOLUTEホームへ');
    assert.match(owned.textContent, /購入済みです/);
    await close(r);

    // C: the owner viewing as FREE (either account): the normal purchase, the sheet; the proxy's refusal is never 「購入済み」.
    for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
      r = await run({entitlement: [200, {canUseTools: false, canReceiveNotifications: false, ownerFreeView: true}], userId: id, orderStatus: 409});
      assert.equal(document.querySelector('[data-owned]'), null);
      assert.equal(document.querySelector('[data-buy]').getAttribute('data-buy'), 'sheet');
      await tickConsent(); await click(r, document.querySelector('[data-buy]'));
      assert.deepEqual(rows(), ['card', 'paypal', 'bank']);
      await click(r, document.querySelector('[data-pay-sheet] [data-pay="paypal"]'));
      for (let i = 0; i < 4; i++) await tick();
      assert.equal(document.querySelector('[data-owned]'), null, id);
      assert.doesNotMatch(document.getElementById('root').textContent, /購入済み/);
      assert.equal(document.querySelector('[data-owner-free-view]').textContent, OWNER_FREE_VIEW_COPY.ja);
      assert.deepEqual(r.went, []);
      await close(r);
    }
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('C: the checkout screen words the FREE-view refusal; the account page keeps 購入済み/契約中 out of the owner preview', () => {
  assert.match(read('../app/resolute/checkout/live-screen.tsx'), /OWNER_FREE_VIEW:\[OWNER_FREE_VIEW_COPY\.ja,OWNER_FREE_VIEW_COPY\.en\]/);
  assert.match(read('../lib/resolute/live-checkout.ts'), /ownerFreeViewRefusal\(data\.error, ownerFreeViewNow\(\)\)/);
  const account = read('../app/research/account/account-view.tsx');
  assert.match(account, /\{resolute\.state === "bought" && !preview && <span/);
  assert.match(account, /const activeContract = effective === "pro" && !preview/);
});
