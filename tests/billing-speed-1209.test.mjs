// Speed check of FREE pages, payment buttons and account pages (owner, Dec 9: 「特に決済周りは速度が命」).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
async function importTs(path, replace = []) {
  let source = read(path);
  for (const [from, to] of replace) { assert.ok(source.includes(from), `${path}: ${from}`); source = source.replace(from, to); }
  const { code } = await transform(source, { loader: "ts", format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
}

test("the first load's own pageshow is not a return; a back/forward restore and app switching still are", async () => {
  const { firstLoadPageshow, observePageActivity } = await importTs("../lib/research/page-activity.ts");
  const saved = { window: globalThis.window, document: globalThis.document };
  const pageshow = persisted => Object.assign(new Event("pageshow"), { persisted });
  try {
    globalThis.window = new EventTarget();
    globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });
    let resumed = 0, paused = 0;
    const stop = observePageActivity(() => resumed++, () => paused++);
    window.dispatchEvent(pageshow(false));
    assert.equal(resumed, 0, "the load's pageshow does not read everything again");
    window.dispatchEvent(pageshow(true));
    assert.equal(resumed, 1, "back/forward-cache restore");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    assert.equal(resumed, 4);
    window.dispatchEvent(new Event("pagehide"));
    assert.equal(paused, 1);
    stop();
    assert.equal(firstLoadPageshow(pageshow(false)), true);
    assert.equal(firstLoadPageshow(pageshow(true)), false);
    assert.equal(firstLoadPageshow(new Event("pageshow")), false, "an event without the flag still counts as a return");
    assert.equal(firstLoadPageshow(new Event("focus")), false);
    assert.equal(firstLoadPageshow(undefined), false);
  } finally { globalThis.window = saved.window; globalThis.document = saved.document; }
});

test("account, PRO and notification screens skip the load's pageshow (the contract, profile and RESOLUTE reads ran twice)", () => {
  for (const path of ["../app/research/account/account-view.tsx", "../app/research/account/screen.tsx", "../app/research/notification-settings.tsx", "../app/research/member-display-provider.tsx"]) {
    const source = read(path);
    // The same rule as lib/research/page-activity.ts, kept in the file (the screens' test harnesses load them without the app's paths).
    assert.ok(source.includes('const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;'), path);
    assert.match(source, /firstLoadPageshow\(event\)/, path);
    assert.match(source, /addEventListener\("pageshow", (resume|visible|focused)\)/, path);
  }
});

test("the account and PRO pages read the sign-in user once per server render", async () => {
  const memo = "const cache=fn=>{const seen=new Map();return (...a)=>{const k=JSON.stringify(a);if(!seen.has(k))seen.set(k,fn(...a));return seen.get(k);};};";
  const { getClerkUser } = await importTs("../lib/membership/server.ts", [
    ['import "server-only";', ""],
    ['import {liveMembership} from "@/services/tech-phase-billing/live-membership.mjs";', "const liveMembership=async()=>null;"],
    ['import { cache } from "react";', memo],
    ['import { auth, clerkClient } from "@clerk/nextjs/server";', "const auth=async()=>({});const clerkClient=async()=>({users:{getUser:async id=>{globalThis.__reads=(globalThis.__reads??0)+1;return {id};}}});"],
    ['import { adminMfaAllowed } from "./admin-mfa";', "const adminMfaAllowed=()=>true;"],
    ['import { isHqAuditAccount, isOwnerAccount, ownerPreviewMode, previewPlan, productionOwnerMode, resolveAdmin, resolvePlan } from "./entitlements";', "const isHqAuditAccount=()=>false,isOwnerAccount=()=>false,ownerPreviewMode=()=>false,previewPlan=()=>null,productionOwnerMode=()=>false,resolveAdmin=()=>false,resolvePlan=()=>'free';"],
  ]);
  globalThis.__reads = 0;
  assert.deepEqual(await getClerkUser("user_a"), { id: "user_a" });
  await getClerkUser("user_a");
  assert.equal(globalThis.__reads, 1);
  await getClerkUser("user_b");
  assert.equal(globalThis.__reads, 2, "another user is read on its own");
  delete globalThis.__reads;
  const membership = read("../lib/membership/server.ts"), profile = read("../lib/account/server.ts");
  assert.match(membership, /export const getClerkUser = cache\(/);
  assert.match(membership, /const user = await getClerkUser\(userId\);/);
  assert.match(profile, /const user=await getClerkUser\(userId\);/);
  assert.doesNotMatch(profile, /users\.getUser\(/);
});

test("PayPal: connections open with the first HTML, and the script download starts from this device's last id", () => {
  const render = read("../app/research/account/render.tsx");
  assert.match(render, /billingAvailable && \(member\.status === "signed-in" \|\| guestCheckout\) \? PAYPAL_SDK_HOSTS : \[\]/);
  assert.match(render, /<link key=\{host\} rel="preconnect" href=\{host\} \/>/);
  const view = read("../app/research/account/account-view.tsx");
  assert.match(view, /const known = rememberedPaypalClient\(mode\);\s*if \(known\) hintPaypalSdk\(known\);\s*readPaypalClient\(mode, controller\.signal\)/);
  // The button and the checkout still use the fresh id only.
  assert.match(view, /if \(result\.clientId !== paypalClientId\) throw Error\("billing-unavailable"\);/);
  assert.match(view, /const paypalClientId = paypalClient && paypalClient !== "none" \? paypalClient : undefined;/);
});

test("the PayPal id kept on the device: same mode only, any bad value ignored; the hint is a preload that runs nothing", async () => {
  const source = read("../app/research/account/account-sheets.tsx");
  const start = source.indexOf("const PAYPAL_CLIENT_KEY"), end = source.indexOf("// The old resume sheet");
  const helpers = source.slice(source.indexOf("export async function readPaypalClient"), source.indexOf("/** Load PayPal's script before")) + source.slice(start, end).replace(/\/\*\* The same checkout for PayPal's own button[\s\S]*$/, "");
  const { paypalSdkUrl } = await importTs("../lib/membership/paypal-sdk.ts");
  const store = new Map();
  const saved = { localStorage: globalThis.localStorage, CSS: globalThis.CSS };
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  globalThis.CSS = { escape: value => value.replace(/["\\]/g, "\\$&") };
  try {
    const { code } = await transform(`let __calls=[];const billingRequest=async(...a)=>{__calls.push(a);return {clientId:globalThis.__clientId};};const paypalSdkUrl=${paypalSdkUrl.toString()};const PRO_DISABLED_FUNDING=["card","credit","paylater"];const PAYPAL_SDK_ORIGIN="https://www.paypal.com";${helpers}`, { loader: "ts", format: "esm" });
    const h = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
    const id = "AbCdEfGhIjKlMnOpQrStUv_1234";
    assert.equal(h.rememberedPaypalClient("live"), null);
    globalThis.__clientId = id;
    assert.equal(await h.readPaypalClient("live", AbortSignal.timeout(1000)), id);
    assert.equal(h.rememberedPaypalClient("live"), id);
    assert.equal(h.rememberedPaypalClient("sandbox"), null, "a sandbox page never starts the live script, and the other way round");
    store.set("tech-phase:paypal-client:v1", "{broken");
    assert.equal(h.rememberedPaypalClient("live"), null);
    const links = [];
    const doc = { querySelector: selector => links.find(l => selector.includes(l.href)) ?? null, createElement: () => ({}), head: { appendChild: l => links.push(l) } };
    h.hintPaypalSdk(id, doc); h.hintPaypalSdk(id, doc);
    assert.equal(links.length, 1, "one hint per address");
    assert.deepEqual({ rel: links[0].rel, as: links[0].as }, { rel: "preload", as: "script" });
    assert.equal(links[0].href, paypalSdkUrl(id), "the same address loadPaypalSdk adds, so the download is reused");
    h.hintPaypalSdk("bad id with spaces", doc);
    assert.equal(links.length, 1, "an id PayPal would refuse is never used");
    delete globalThis.__clientId;
  } finally { globalThis.localStorage = saved.localStorage; globalThis.CSS = saved.CSS; }
});

test("RESOLUTE checkout and LP: the card answer is read with the purchase check, once per page", () => {
  const owned = read("../app/resolute/checkout/owned.tsx");
  assert.match(owned, /page\.__resoluteCardAvailable \?\?= fetch\("\/api\/research\/billing\/live\/card-available"/);
  const identity = read("../app/resolute/checkout/live-identity.tsx");
  assert.match(identity, /const cardWanted=Boolean\(isLoaded && isSignedIn && props\.guestEnabled && !props\.renewal && !props\.guestOrder\);/);
  assert.match(identity, /if\(checkOwned && \(purchase===null \|\| \(cardWanted && card===null\)\)\) return/);
  assert.match(identity, /initialCard=\{cardWanted && card!==null \? card : undefined\}/);
  const screen = read("../app/resolute/checkout/live-screen.tsx");
  assert.match(screen, /useState\(initialCard===true\)/);
  assert.match(screen, /if\(guest \|\| !signedIn \|\| initialCard!==undefined\)return;/);
  assert.doesNotMatch(screen, /fetch\("\/api\/research\/billing\/live\/card-available"/);
  const lp = read("../app/resolute/lp/buy-button.tsx");
  // Member card: only for a signed-in buyer who does not own RESOLUTE; a signed-out device asks only the guest-card question
  // (owner pack resolute-paysheet-1209 §3), from the same one read per page.
  assert.match(lp, /resoluteSheetRows\(\{ en, member: signedInBuyer, memberCard: cardAnswer, guestCard: guestLike && guestCardAnswer,/);
  // Dec 11: a visitor whose purchase check failed is asked the guest-card question too (the server answers it only without a session).
  assert.match(lp, /const guestLike = signedOut \|\| purchase\?\.state === "unknown";/);
  assert.match(lp, /if \(!signedInBuyer && !maybeSignedIn\(\)\) return;/, "member card and bank reads only for a signed-in device");
  assert.match(lp, /if \(!guestLike\) return;\n\s+let active = true;\n\s+void readGuestCardAvailable\(\)/);
  assert.match(owned, /return readCardAvailable\(\)\.then\(\(\) => page\.__resoluteGuestCard === true, \(\) => false\);/);
});

test("account and PRO pages: the contract and RESOLUTE reads start with the HTML and are taken once, while fresh", async () => {
  const boot = await importTs("../lib/research/account-early-boot.ts", [['import { paypalSdkUrl } from "@/lib/membership/paypal-sdk";', `import { paypalSdkUrl } from "${new URL("../lib/membership/paypal-sdk.ts", import.meta.url)}";`]]);
  assert.deepEqual([...boot.ACCOUNT_EARLY_READS], ["/api/research/account/contract", "/api/resolute/entitlements"]);
  const data = read("../app/research/account/account-data.ts");
  assert.ok(data.includes(`const ACCOUNT_EARLY_READS = ${JSON.stringify(boot.ACCOUNT_EARLY_READS).replace(",", ", ")};`), "the screen takes the same addresses");
  assert.ok(data.includes(`const ACCOUNT_EARLY_KEY = "${boot.ACCOUNT_EARLY_KEY}";`), "and the same key");
  const body = data.slice(data.indexOf("function takeEarlyRead"), data.indexOf("const early = new Map"));
  const { code } = await transform(`const ACCOUNT_EARLY_KEY = "${boot.ACCOUNT_EARLY_KEY}";export ${body}`, { loader: "ts", format: "esm" });
  const calls = [];
  const fakeFetch = (url, options) => { calls.push([url, options.cache, options.credentials]); return Promise.resolve(Response.json({ url }, { status: url.includes("contract") ? 200 : 503 })); };
  const saved = globalThis.window;
  try {
    globalThis.window = {};
    const { takeEarlyRead } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
    assert.equal(takeEarlyRead("/api/research/account/contract"), null, "no inline script (signed out, or a page opened inside the app)");
    new Function("window", "fetch", boot.accountEarlyBoot(null))(globalThis.window, fakeFetch);
    assert.deepEqual(calls, [["/api/research/account/contract", "no-store", "same-origin"], ["/api/resolute/entitlements", "no-store", "same-origin"]]);
    assert.deepEqual(await takeEarlyRead("/api/research/account/contract"), { url: "/api/research/account/contract" });
    assert.equal(takeEarlyRead("/api/research/account/contract"), null, "taken once");
    assert.equal(takeEarlyRead("/api/research/news"), null);
    await assert.rejects(takeEarlyRead("/api/resolute/entitlements"), error => error.status === 503, "a refused read fails as before");
    new Function("window", "fetch", boot.accountEarlyBoot(null))(globalThis.window, fakeFetch);
    globalThis.window[boot.ACCOUNT_EARLY_KEY].at -= 10_000;
    assert.equal(takeEarlyRead("/api/research/account/contract"), null, "an old answer is not used");
  } finally { globalThis.window = saved; }
  // PayPal's script: a preload for the id this device last saw in the same mode, at exactly the address loadPaypalSdk will add.
  const { paypalSdkUrl } = await importTs("../lib/membership/paypal-sdk.ts");
  const id = "AbCdEfGhIjKlMnOpQrStUv_1234";
  const run = (mode, stored) => {
    const links = [], store = new Map(stored === undefined ? [] : [["tech-phase:paypal-client:v1", stored]]);
    const doc = { createElement: () => ({}), head: { appendChild: l => links.push(l) } };
    new Function("window", "fetch", "localStorage", "document", boot.accountEarlyBoot(mode))({}, () => Promise.resolve(Response.json({})), { getItem: k => store.get(k) ?? null }, doc);
    return links;
  };
  assert.deepEqual(run("live", JSON.stringify({ mode: "live", clientId: id })).map(l => [l.rel, l.as, l.href]), [["preload", "script", paypalSdkUrl(id)]]);
  assert.deepEqual(run("live", JSON.stringify({ mode: "sandbox", clientId: id })), [], "another mode's id is never used");
  assert.deepEqual(run("live", JSON.stringify({ mode: "live", clientId: "bad id" })), []);
  assert.deepEqual(run("live", "{broken"), []);
  assert.deepEqual(run("live", undefined), []);
  assert.deepEqual(run(null, JSON.stringify({ mode: "live", clientId: id })), [], "purchases closed: no PayPal");
  assert.equal(boot.PAYPAL_CLIENT_KEY, "tech-phase:paypal-client:v1");
  assert.ok(read("../app/research/account/account-sheets.tsx").includes(`const PAYPAL_CLIENT_KEY = "${boot.PAYPAL_CLIENT_KEY}";`), "the same key the screen writes");
  const render = read("../app/research/account/render.tsx");
  assert.match(render, /const paypalMode = billingAvailable \? "live" : "canTest" in member && member\.canTest \? "sandbox" : null;/);
  assert.match(render, /const early = member\.status === "signed-in" \? <script dangerouslySetInnerHTML=\{\{ __html: accountEarlyBoot\(paypalMode\) \}\} \/> : null;/, "signed-out readers never send these reads");
  assert.match(data, /takeEarlyRead\(url\) \?\? fetchJson\(url\)/);
});
