import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRateLimiter, PER_MINUTE, BURST, PER_USER_ACTIVE, MAX_ACTIVE } from '../services/resolute-api/rate-limit.mjs';
import { createHandler } from '../services/resolute-api/handler.mjs';
import { entitlementRetryDelay, transientEntitlementStatus, ENTITLEMENT_RETRY_LIMIT, ENTITLEMENT_RETRY_MAX_MS } from '../lib/resolute/entitlement-retry.ts';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('limits: about 300 a minute per member with a burst of 60, 16 in flight per member, 64 in flight in all', () => {
  assert.equal(PER_MINUTE, 300); assert.equal(BURST, 60); assert.equal(PER_USER_ACTIVE, 16); assert.equal(MAX_ACTIVE, 64);
});

test('normal browsing never hits the limit: 20 pages a minute, 15 answers each', () => {
  let t = 0; const limiter = createRateLimiter({ now: () => t });
  for (let page = 0; page < 20; page++) {
    const slots = [];
    for (let i = 0; i < 15; i++) { const s = limiter.enter('user_buyer'); assert.equal(s.ok, true, `page ${page} answer ${i}`); slots.push(s); }
    slots.forEach(s => s.leave());
    t += 3000;
  }
});

test('a burst is allowed, a loop is not, and the wait is short', () => {
  let t = 0; const limiter = createRateLimiter({ now: () => t });
  for (let i = 0; i < BURST; i++) limiter.enter('user_loop').leave();
  const refused = limiter.enter('user_loop');
  assert.equal(refused.ok, false); assert.equal(refused.retryAfter, 1);
  assert.equal(limiter.enter('user_other').ok, true); // one member's loop does not refuse another
  t += 200; // 300 a minute = one every 200 ms
  assert.equal(limiter.enter('user_loop').ok, true);
});

test('one member cannot hold the shared slots; the shared cap still bounds everyone', () => {
  const limiter = createRateLimiter({ now: () => 0 });
  const mine = Array.from({ length: PER_USER_ACTIVE }, () => limiter.enter('user_a'));
  assert.ok(mine.every(s => s.ok));
  assert.equal(limiter.enter('user_a').ok, false);
  mine[0].leave(); assert.equal(limiter.enter('user_a').ok, true);
  const others = [];
  for (let i = 0; limiter.active < MAX_ACTIVE; i++) others.push(limiter.enter(`user_${i}`));
  assert.equal(limiter.enter('user_new').ok, false);
  assert.equal(limiter.enterShared().ok, false);
  others[0].leave(); assert.equal(limiter.enter('user_new').ok, true);
});

test('members whose bucket is full again are forgotten, so new members are not refused at the identity cap', () => {
  let t = 0; const limiter = createRateLimiter({ now: () => t, maxIdentities: 3 });
  for (const id of ['a', 'b', 'c']) limiter.enter(id).leave();
  t += 1000;
  assert.equal(limiter.enter('d').ok, true); // a, b, c had a full bucket again: forgotten
  assert.equal(limiter.identities, 1);
  const held = ['e', 'f'].map(id => limiter.enter(id));
  t += 1; // d spent a token: not full yet, kept; e and f are in flight
  assert.equal(limiter.identities, 3);
  assert.equal(limiter.enter('g').ok, false); // d, e and f are still counted
  held.forEach(s => s.leave()); t += 60000;
  assert.equal(limiter.enter('g').ok, true);
});

test('the API answers 429 with a short Retry-After only past the burst', async () => {
  let t = 0;
  const handler = createHandler({}, async () => ({ canUseTools: true }), async () => 'user_buyer', undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, createRateLimiter({ now: () => t }));
  const get = () => handler(new Request('https://service.test/internal/v1/entitlements'));
  for (let i = 0; i < BURST; i++) assert.equal((await get()).status, 200);
  const busy = await get();
  assert.equal(busy.status, 429); assert.equal(busy.headers.get('Retry-After'), '1');
  t += 1000;
  assert.equal((await get()).status, 200);
  const source = read('services/resolute-api/handler.mjs');
  assert.doesNotMatch(source, /active>=8|w\.count>=60|windows\.size>=1000/);
});

test('a busy access check is asked again with a short backoff before anything is said', () => {
  assert.ok(transientEntitlementStatus(429)); assert.ok(transientEntitlementStatus(503)); assert.ok(!transientEntitlementStatus(403)); assert.ok(!transientEntitlementStatus(401));
  const delays = Array.from({ length: ENTITLEMENT_RETRY_LIMIT }, (_, i) => entitlementRetryDelay(i));
  assert.deepEqual(delays, [800, 1600, 3200, 5000, 5000, 5000]);
  assert.equal(entitlementRetryDelay(ENTITLEMENT_RETRY_LIMIT), null);
  assert.equal(entitlementRetryDelay(0, '60'), ENTITLEMENT_RETRY_MAX_MS); // the proxy's Retry-After 60 is capped
  assert.equal(entitlementRetryDelay(0, '2'), 2000);
  assert.equal(entitlementRetryDelay(0, 'soon'), 800);
});

test('the RESOLUTE pages keep the confirmed access and retry on a busy answer instead of showing 「利用権を確認できませんでした」', () => {
  const shell = read('app/resolute/tool-shell.tsx');
  assert.match(shell, /if\(transientEntitlementStatus\(r\.status\)\) \{retryBusy\(r\.headers\.get\("Retry-After"\)\);return;\}/);
  // Only a page with nothing confirmed in this tab says it could not check, after the retries.
  assert.match(shell, /busy=0;\n   if\(!recall\("entitlement"\)\) setAccess\("unavailable"\);/);
  // A network error is busy too.
  assert.match(shell, /if\(error instanceof TypeError\) \{retryBusy\(\);return;\}/);
});
