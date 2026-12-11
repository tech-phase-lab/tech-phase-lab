// RESOLUTE, owner Nov 30: someone who already owns RESOLUTE never buys it a second time. /resolute/checkout and the LP buy buttons show
// 「購入済みです」 with the way to the RESOLUTE home (JA and EN); the server refuses a second order; the annual renewal of an expired plan
// keeps working; the owner's and HQ's accounts get the 「購入済み」 view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { OWNED_COPY, purchaseStateFromAnswer } from '../lib/resolute/purchase-state.ts';
import { quote } from '../services/resolute-api/payments/policy.mjs';
import { HQ_AUDIT_ACCOUNT_ID, OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('purchase state: an active use right, or the owner / HQ account, is 「購入済み」; an ended alert period offers the renewal', () => {
  assert.deepEqual(purchaseStateFromAnswer(200, { canUseTools: true, canReceiveNotifications: true }), { state: 'owned', renew: false });
  assert.deepEqual(purchaseStateFromAnswer(200, { canUseTools: true, canReceiveNotifications: false }), { state: 'owned', renew: true });
  assert.deepEqual(purchaseStateFromAnswer(200, { canUseTools: false, canReceiveNotifications: false }), { state: 'available' });
  assert.deepEqual(purchaseStateFromAnswer(401, { error: 'AUTH_REQUIRED' }), { state: 'signed-out' });
  assert.deepEqual(purchaseStateFromAnswer(503, { error: 'ENTITLEMENT_UNAVAILABLE' }), { state: 'unknown' });
  // The owner (also while previewing FREE, or before MFA) and HQ: owned, never offered a renewal.
  assert.deepEqual(purchaseStateFromAnswer(200, { canUseTools: false, operatorAccount: true }), { state: 'owned', renew: false });
  assert.deepEqual(purchaseStateFromAnswer(403, { error: 'OWNER_MFA_REQUIRED', operatorAccount: true }), { state: 'owned', renew: false });
  assert.deepEqual(purchaseStateFromAnswer(200, { canUseTools: true, canReceiveNotifications: true, accessBasis: 'hq_audit', operatorAccount: true }), { state: 'owned', renew: false });
  assert.equal(OWNED_COPY.ja.title, '購入済みです');
  assert.equal(OWNED_COPY.en.title, 'Already purchased');
});

test('the payment service refuses a second first purchase from its own ledger; the renewal stays open', () => {
  const member = { pro: false, proUntil: null }, now = Date.parse('2026-12-01T00:00:00Z');
  assert.throws(() => quote('initial', 'ja', member, { use: true, until: 0 }, now), /ALREADY_PURCHASED/);
  assert.throws(() => quote('initial', 'en', member, { use: true, until: 0 }, now), /ALREADY_PURCHASED/);
  // An expired plan (use right kept, alerts ended) renews as designed.
  assert.equal(quote('renewal', 'ja', member, { use: true, until: now - 86400000 }, now).kind, 'renewal');
  assert.equal(quote('initial', 'ja', member, { use: false, until: 0 }, now).kind, 'initial');
  const store = read('services/resolute-api/payments/store.mjs');
  // The capture checks again (a paid second first purchase is held, never granted) and a guest claim is refused for an owner.
  assert.match(store, /order\.quote\.kind === 'initial' && r\.use\) \{/);
  assert.match(store, /if \(\(await rights\(db,user,now,true\)\)\.use\) reject\('ALREADY_PURCHASED'\);/);
});

async function routeWith(fixture) {
  const dir = await mkdtemp(join(tmpdir(), 'resolute-owned-route-'));
  globalThis.__ownedFixture = fixture;
  await build({ entryPoints: ['app/api/resolute/live-payments/[...action]/route.ts'], outfile: join(dir, 'route.mjs'), bundle: true, platform: 'node', format: 'esm', plugins: [{ name: 'fixture', setup(b) {
    b.onResolve({ filter: /^next\/headers$/ }, () => ({ path: 'cookies', namespace: 'fixture' }));
    b.onResolve({ filter: /^@clerk\/nextjs\/server$/ }, () => ({ path: 'clerk', namespace: 'fixture' }));
    b.onResolve({ filter: /^@\/lib\/membership\/entitlements$/ }, () => ({ path: new URL('../lib/membership/entitlements.ts', import.meta.url).pathname }));
    b.onResolve({ filter: /^@\/lib\/resolute\/transport$/ }, () => ({ path: new URL('../lib/resolute/transport.ts', import.meta.url).pathname }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: a.path === 'cookies'
      ? 'export async function cookies(){return {get:name=>name==="__Host-resolute-guest"?{value:"a".repeat(64)}:undefined,set(){}}}'
      : 'export async function auth(){return {userId:globalThis.__ownedFixture.userId,getToken:async()=>"signed-token"}}' }));
  } }] });
  return { route: await import(pathToFileURL(join(dir, 'route.mjs'))), done: () => rm(dir, { recursive: true, force: true }) };
}

test('server: the owner and HQ accounts, and a signed-in owner of RESOLUTE ordering as a guest, get ALREADY_PURCHASED; nothing is sent on', async () => {
  const keys = ['RESOLUTE_PAYPAL_LIVE_ENABLED', 'RESOLUTE_LIVE_SALES_ENABLED', 'RESOLUTE_GUEST_CHECKOUT_ENABLED', 'RESOLUTE_API_URL', 'RESOLUTE_API_SERVICE_TOKEN'];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]])), originalFetch = globalThis.fetch;
  const fixture = { userId: null };
  const { route, done } = await routeWith(fixture);
  Object.assign(process.env, { RESOLUTE_PAYPAL_LIVE_ENABLED: 'true', RESOLUTE_LIVE_SALES_ENABLED: 'true', RESOLUTE_GUEST_CHECKOUT_ENABLED: 'true', RESOLUTE_API_URL: 'https://fixed.up.railway.app', RESOLUTE_API_SERVICE_TOKEN: 'x'.repeat(43) });
  const sent = [];
  let owns = false;
  globalThis.fetch = async url => {
    const path = new URL(url).pathname; sent.push(path);
    if (path === '/internal/v1/entitlements') return Response.json({ productId: 'resolute_v1', asOf: new Date().toISOString(),
      use: owns ? { status: 'active', startsAt: '2026-11-01T00:00:00.000Z', expiresAt: null } : { status: 'missing', startsAt: null, expiresAt: null },
      alerts: { status: 'missing', startsAt: null, expiresAt: null }, canUseTools: owns, canReceiveNotifications: false });
    return Response.json({ sandbox: false });
  };
  const post = (path, body = { kind: 'initial' }) => route.POST(new Request(`https://site.test/api/resolute/live-payments/${path}`, { method: 'POST', headers: { origin: 'https://site.test', 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ action: path.split('/') }) });
  try {
    for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, HQ_AUDIT_ACCOUNT_ID]) {
      fixture.userId = id;
      const response = await post('orders');
      assert.equal(response.status, 409, id); assert.deepEqual(await response.json(), { error: 'ALREADY_PURCHASED' });
      assert.equal((await post('guest/orders')).status, 409, `${id} as a guest`);
    }
    assert.deepEqual(sent, [], 'refused before the payment service');
    // A member: the order goes to the payment service, which refuses a second first purchase from its ledger.
    fixture.userId = 'user_member1';
    assert.equal((await post('orders')).status, 200);
    assert.deepEqual(sent, ['/internal/v1/live-payments/orders']);
    // A signed-in member who owns RESOLUTE cannot buy it again as a guest; one who does not, can.
    sent.length = 0; owns = true;
    assert.equal((await post('guest/orders')).status, 409);
    assert.deepEqual(sent, ['/internal/v1/entitlements']);
    sent.length = 0; owns = false;
    assert.equal((await post('guest/orders')).status, 200);
    assert.deepEqual(sent, ['/internal/v1/entitlements', '/internal/v1/live-payments/guest/orders']);
    // Signed out: the guest order is not checked against any account (no read).
    sent.length = 0; fixture.userId = null;
    assert.equal((await post('guest/orders')).status, 200);
    assert.deepEqual(sent, ['/internal/v1/live-payments/guest/orders']);
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of keys) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
    delete globalThis.__ownedFixture;
    await done();
  }
});

test('entitlements: the owner and HQ accounts are marked operatorAccount (also when the owner still needs MFA); members are not', async () => {
  const source = read('app/api/resolute/entitlements/route.ts')
    .replace('import { auth } from "@clerk/nextjs/server";', 'const auth = () => globalThis.__ownedAuth();')
    .replace('import { membershipConfigured } from "@/lib/membership/server";', 'const membershipConfigured = () => true;')
    .replace('import { ResoluteRateLimited, ResoluteOwnerMfaRequired } from "@/lib/resolute/transport";', `import {ResoluteRateLimited,ResoluteOwnerMfaRequired} from ${JSON.stringify(new URL('../lib/resolute/transport.ts', import.meta.url).href)};`)
    .replace('import { getResoluteEntitlementsForSession, ownerFreeViewFor } from "@/lib/resolute/server";', 'const getResoluteEntitlementsForSession = () => globalThis.__ownedRead(); const ownerFreeViewFor = async id => globalThis.__ownedFreeView?.(id) ?? false;')
    .replace('import { isHqAuditAccount, isOwnerAccount } from "@/lib/membership/entitlements";', `import {isHqAuditAccount,isOwnerAccount} from ${JSON.stringify(new URL('../lib/membership/entitlements.ts', import.meta.url).href)};`);
  const { GET } = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
  const { ResoluteOwnerMfaRequired } = await import('../lib/resolute/transport.ts');
  try {
    globalThis.__ownedRead = async () => ({ canUseTools: false, canReceiveNotifications: false });
    for (const [id, flag] of [[OWNER_ACCOUNT_ID, true], [PRODUCTION_OWNER_ACCOUNT_ID, true], [HQ_AUDIT_ACCOUNT_ID, true], ['user_member1', undefined]]) {
      globalThis.__ownedAuth = async () => ({ userId: id, getToken: async () => 'token' });
      assert.equal((await (await GET()).json()).operatorAccount, flag, id);
    }
    globalThis.__ownedRead = async () => { throw new ResoluteOwnerMfaRequired(); };
    globalThis.__ownedAuth = async () => ({ userId: PRODUCTION_OWNER_ACCOUNT_ID, getToken: async () => 'token' });
    const response = await GET();
    assert.equal(response.status, 403); assert.deepEqual(await response.json(), { error: 'OWNER_MFA_REQUIRED', operatorAccount: true });
  } finally { delete globalThis.__ownedAuth; delete globalThis.__ownedRead; }
});

test('checkout page: a signed-in first purchase is checked first; an existing order and the renewal open as before', () => {
  const identity = read('app/resolute/checkout/live-identity.tsx');
  assert.match(identity, /const checkOwned=Boolean\(isLoaded && isSignedIn && !props\.renewal && !props\.orderId && !props\.guestOrder\);/);
  assert.match(identity, /if\(checkOwned && purchase\?\.state==="owned"\) return [^\n]*\n\s*<OwnedNotice language=\{props\.language\} renew=\{purchase\.renew\}\/>/);
  // While the answer is on its way, no buy button flashes.
  assert.match(identity, /if\(checkOwned && \(purchase===null \|\| \(cardWanted && card===null\)\)\) return/);
  const screen = read('app/resolute/checkout/live-screen.tsx');
  assert.match(screen, /if\(error==="ALREADY_PURCHASED" && !order\) return [^\n]*<OwnedNotice language=\{language\}\/>/);
});

test('the 「購入済みです」 view: JA and EN, the RESOLUTE home, and the renewal only for an ended alert period', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.owned-notice-')), require = createRequire(import.meta.url);
  const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
  try {
    const outfile = join(dir, 'owned.cjs');
    await build({ entryPoints: ['app/resolute/checkout/owned.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], loader: { '.css': 'empty' } });
    const { OwnedNotice } = require(outfile);
    const ja = renderToStaticMarkup(React.createElement(OwnedNotice, { language: 'ja' }));
    assert.match(ja, /<h1>購入済みです<\/h1>/); assert.match(ja, /href="\/resolute\?lang=ja"[^>]*>RESOLUTEホームへ</);
    assert.doesNotMatch(ja, /kind=renewal/);
    const en = renderToStaticMarkup(React.createElement(OwnedNotice, { language: 'en', renew: true }));
    assert.match(en, /<h1>Already purchased<\/h1>/); assert.match(en, /href="\/resolute\?lang=en"[^>]*>Go to RESOLUTE home</);
    assert.match(en, /href="\/resolute\/checkout\?lang=en&amp;kind=renewal"[^>]*>Renew alerts</);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('LP: the 「ログインなしでも購入できます」 / "No account needed to buy" line is part of the button, so a purchaser never sees it', () => {
  for (const [file, line] of [['app/resolute/lp/landing.tsx', 'ログインなしでも購入できます'], ['app/resolute/lp/landing-en.tsx', 'No account needed to buy']]) {
    const source = read(file);
    assert.match(source, new RegExp(`<BuyButton [^\\n]*note=\\{<p className=\\{s\\.guest\\}>${line}</p>\\}>`), file);
    assert.equal(source.split(line).length - 1, 1, `${file}: the line only inside the button`);
  }
  const button = read('app/resolute/lp/buy-button.tsx');
  assert.match(button, /if \(refused \|\| purchase\?\.state === "owned"\) \{/);
  assert.match(button, /<ConsentError en=\{en\} consent=\{consent\} \/>\n  \{note\}\n <\/>;/);
});
