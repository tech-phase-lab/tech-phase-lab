// Owner pack pro-page-flash-1204: the FREE card back under the PRO card on /research/pro, the card on top with no repeated heading,
// card payment decided on the server (no PayPal-only button for a moment), the price font preloaded on the plan-card pages only.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import config from "../next.config.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const react = require("react");
const link = { default: ({ children, prefetch: _prefetch, ...props }) => createElement("a", props, children) };
const displayTime = { "@/lib/research/display-time": require("../lib/research/display-time.ts") };
const data = load("../app/research/account/account-data.ts", displayTime);
const billingData = load("../app/research/account/billing/billing-data.ts", displayTime);
const avatars = load("../app/research/account/avatars.ts");
const sheets = load("../app/research/account/account-sheets.tsx", {
  "next/link": link, "./avatars": avatars, "./account-data": data, "./billing/billing-data": billingData,
  "@/lib/membership/paypal-sdk": {}, "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "" },
});
// The real card; the consent row is a marker (its gold, never underlined links are pinned in tests/pro-offer-card.test.mjs).
// The old agree button would render data-agree if anything ever imported it again.
const legalStubs = {
  "../legal/agree-button": { default: () => createElement("button", { "data-agree": "" }) },
  "../legal/consent-check": { ConsentCheck: () => createElement("label", { "data-consent": "gold" }), ConsentError: () => null, useConsent: () => ({ agreedAt: null, require: () => null, restore: () => {} }) },
};
const offer = load("../app/research/pro-offer-card.tsx", { "next/link": link, "./price-font": { priceFont: { variable: "price-font" } }, "./pay-sheet": { default: () => null, EMAIL_STEP_NOTE: { ja: "", en: "" } }, "@/lib/research/account-return": { rememberAccountReturn: () => {} }, "@/lib/membership/pro-guest-client": {}, "@/lib/membership/guest-signin": { keepGuestSignin: () => {}, takeGuestSignin: () => null, dropGuestSignin: () => {} }, ...legalStubs });
const cards = load("../app/research/plan-cards.tsx", { "./pro-offer-card": offer, "./price-font": { priceFont: { variable: "price-font" } } });

function proPage(member = {}, cardAvailable = false) {
  const view = load("../app/research/account/account-view.tsx", {
    react: { ...react, useEffect: () => {}, useCallback: fn => fn },
    "next/link": link, "next/navigation": { useRouter: () => ({ replace: () => {} }) }, "@clerk/nextjs": { useClerk: () => ({}) },
    "../identity-provider": { useIdentityRefresh: () => () => {} }, "../member-display-provider": { forgetMemberHint: () => {} },
    "./crown": { default: () => null }, "./copy-button": { default: () => null }, "../phrases": { default: ({ text }) => text }, "./avatars": avatars, "./account-sheets": sheets, "./account-data": data, "./billing/billing-data": billingData,
    "../pro-offer-card": offer, "../plan-cards": cards,
  });
  return renderToStaticMarkup(createElement(view.default, { ja: true, view: "pro", cardAvailable, member: { status: "signed-in", plan: "free", isAdmin: false, ownerMode: false, testing: false, canTest: false, ...member }, billingAvailable: true, upgradeFirst: false, onRecheck: () => {} }));
}
function signedOutPage() {
  const screen = load("../app/research/account/screen.tsx", {
    "@clerk/nextjs": { useAuth: () => ({ isLoaded: false, isSignedIn: undefined }), SignIn: () => createElement("div", { "data-sign-in": "" }), SignUp: () => null, AuthenticateWithRedirectCallback: () => null },
    "next/link": link, "../research-tool-shell": { default: ({ children }) => createElement("main", null, children) },
    "../use-research-language": { useResearchLanguage: () => ["ja", () => {}] }, "@/lib/research/member-recovery": { recoverMember: async () => ({}) },
    "../identity-provider": { useIdentityRefresh: () => () => {}, useIdentityWordingReady: () => true }, "@/lib/research/account-return": { readAccountReturn: () => "/research/account" },
    "./account-view": { default: () => null }, "./account-data": { prefetchAccountData: () => {} }, "../pro-offer-card": offer, "../plan-cards": cards,
  });
  return renderToStaticMarkup(createElement(screen.default, { status: "signed-out", plan: "free", view: "pro", billingAvailable: true, cardAvailable: false }));
}

test("/research/pro: the FREE card under the PRO card for FREE and signed-out readers, not for PRO", () => {
  const free = proPage();
  assert.match(free, /data-plan-cards=""><article class="proCard[^"]*"[\s\S]*<article class="freeCard price-font" data-free-card="">/);
  assert.match(free, /<span>FREE<\/span>[\s\S]*0円[\s\S]*米国株を調べる、深く知る。/);
  const out = signedOutPage();
  assert.match(out, /class="plans"><article class="proCard[\s\S]*data-free-card=""/);
  assert.doesNotMatch(out, /data-sign-in/);
  // Signed out: the same 「申し込む」 and gold consent row as card members, never the old PayPal-only form (it signs in first).
  assert.match(out, /data-consent="gold"[\s\S]*data-subscribe="">申し込む</);
  assert.doesNotMatch(out, /PayPalで申し込む|data-agree|underlined|data-card-pending/);
  // Dec 12: the same card and button; with PRO without logging in on, guest opens the sheet instead of signing in.
  assert.match(read("../app/research/account/screen.tsx"), /<ProOfferCard ja=\{ja\} signInHref="\/research\/account" guest=\{guestCheckout \?\? undefined\}>/);
  assert.doesNotMatch(proPage({ plan: "pro" }), /data-free-card/);
});

test("operator access: the owner accounts still get the owner's PRO view on /research/pro (no FREE card), and card checkout", async () => {
  const { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } = await import("../lib/membership/entitlements.ts");
  const { cardCheckoutAllowed } = await import("../lib/membership/card-payment.ts");
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(isOwnerAccount(id), true);
    assert.equal(cardCheckoutAllowed({ ROBOT_PAYMENT_ENABLED: "true", ROBOT_PAYMENT_STORE_ID: "123456" }, id), true);
  }
  const owner = proPage({ isAdmin: true, ownerMode: true, plan: "pro" }, true);
  assert.match(owner, /class="proCard/);
  assert.doesNotMatch(owner, /data-free-card/);
  // Previewing PRO shows the members' PRO card; previewing FREE shows what FREE readers see.
  assert.doesNotMatch(proPage({ isAdmin: true, testing: true, plan: "pro" }), /data-free-card|class="proCard/);
  assert.match(proPage({ isAdmin: true, testing: true, plan: "free" }), /data-free-card/);
  // Owner, Dec 7: previewing FREE (with or without card payment on the server) shows 「申し込む」 and the gold row, never the old button.
  for (const cardAvailable of [true, false]) {
    const preview = proPage({ isAdmin: true, testing: true, plan: "free" }, cardAvailable);
    assert.match(preview, /data-consent="gold"[\s\S]*data-subscribe="">申し込む</);
    assert.doesNotMatch(preview, /data-agree|利用規約に同意して申し込む|PayPalで申し込む/);
  }
  assert.match(read("../app/research/account/account-view.tsx"), /onCardSubscribe=\{!cardAvailable \? undefined : preview \? \(\) => undefined : /);
});

test("no PayPal-only button or underlined consent row, whether or not card payment is known (owner, Dec 7)", () => {
  const html = extra => renderToStaticMarkup(createElement(offer.default, { ja: true, ...extra }, "features"));
  // The purchase card with card payment (decided on the server): 「申し込む」 and the gold row from the first HTML, also while still checking.
  for (const disabled of [false, true]) {
    const card = html({ onSubscribe: () => {}, onCardSubscribe: () => {}, disabled });
    assert.doesNotMatch(card, /data-agree|underlined/);
    assert.match(card, /data-consent="gold"[\s\S]*data-subscribe="">申し込む</);
  }
  // A linking card the server did not decide for, and purchase cards without card payment: the same button at once (the answer
  // only decides whether the sheet's カード row can be pressed), so nothing is hidden or swapped.
  for (const extra of [{ href: "/research/account?upgrade=1", cardCheck: true }, { onSubscribe: () => {} }, { onSubscribe: () => {}, busy: true }]) {
    const card = html(extra);
    assert.doesNotMatch(card, /data-agree|underlined|PayPalで申し込む|data-card-pending/);
    assert.match(card, /data-consent="gold"[\s\S]*data-subscribe="">申し込む</);
  }
  // The PRO page's first paint, with and without card payment.
  for (const cardAvailable of [true, false]) {
    assert.match(proPage({}, cardAvailable), /data-subscribe="">申し込む</);
    assert.doesNotMatch(proPage({}, cardAvailable), /data-agree|underlined/);
  }
  // The remembered month/year and JPY/USD choice: hidden (place kept) until read in the browser.
  assert.doesNotMatch(html({ onSubscribe: () => {} }), /data-choice=/);
  assert.match(read("../app/research/plan-cards.module.css"), /\.proCard:not\(\[data-choice\]\) \.tabs, \.proCard:not\(\[data-choice\]\) \.priceRow \{ visibility:hidden; \}/);
  // render.tsx decides card payment for the signed-in reader before the page is sent; account-view no longer asks after mounting.
  assert.match(read("../app/research/account/render.tsx"), /cardCheckoutAllowed\(process\.env, member\.userId\)/);
  assert.doesNotMatch(read("../app/research/account/account-view.tsx"), /card-available/);
});

test("price font: display block; the same file preloaded only by the PRO and account pages", () => {
  const { createHash } = require("node:crypto");
  const url = /PRICE_FONT_URL = "([^"]+)"/.exec(read("../app/research/price-font.ts"))[1];
  const css = read("../app/research/price-font.module.css");
  assert.ok(css.includes(`font-display:block; src:url(${url})`));
  // The public copy is the RESOLUTE serif subset as of Dec 4, named by its own hash (/fonts is cached for a year). The RESOLUTE
  // subset itself was expanded on Dec 6 (missing glyphs such as 平); the prices need none of those, so this copy is kept as it was.
  const file = readFileSync(new URL("../public" + url, import.meta.url));
  assert.equal(file.subarray(0, 4).toString("latin1"), "wOF2");
  assert.ok(url.includes(createHash("sha256").update(file).digest("hex").slice(0, 12)));
  assert.match(read("../app/research/account/render.tsx"), /<link rel="preload" href=\{PRICE_FONT_URL\} as="font" type="font\/woff2" crossOrigin="anonymous" \/>/);
  assert.match(read("../app/research/pro/page.tsx"), /renderAccount\("pro"\)/);
  assert.match(read("../app/research/account/page.tsx"), /renderAccount\("account"\)/);
});

test("/research?tab=pro opens /research/pro, without the leftover tab=pro", async () => {
  const source = read("../proxy.ts");
  assert.match(source, /request\.nextUrl\.pathname === "\/research\/pro" && request\.nextUrl\.searchParams\.has\("tab"\)/);
  assert.match(source, /url\.searchParams\.delete\("tab"\);\n\s*return NextResponse\.redirect\(url, 307\);/);
  // It runs before the Clerk check, so it works with or without the sign-in keys.
  assert.ok(source.indexOf('searchParams.delete("tab")') < source.indexOf("CLERK_SECRET_KEY"));
  const redirects = await config.redirects();
  assert.ok(redirects.some(r => r.source === "/research" && r.destination === "/research/pro" && r.permanent === false && r.has?.[0]?.type === "query" && r.has[0].key === "tab" && r.has[0].value === "pro"));
});
