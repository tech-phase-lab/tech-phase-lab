// Owner pack pro-thanks-1205: PRO's sign-up complete page, the カードの変更 sheet with copy buttons, copy buttons on the stop guidance.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";
import { cardCheckoutAllowed } from "../lib/membership/card-payment.ts";
import { proThanksUrl } from "../lib/membership/billing-client.ts";
import { paidLabel, nextLabel, proThanksDelay, proThanksReconcileDue } from "../app/research/pro/thanks/logic.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const ID = "12345678-1234-4234-8234-123456789abc";

async function bundle(entry, stubs) {
  const { build } = await import("esbuild");
  const { mkdtemp } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(process.cwd(), ".pro-thanks-")), outfile = join(dir, "out.cjs");
  await build({ entryPoints: [entry], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic", external: ["react", "react/jsx-runtime", "react-dom"],
    loader: { ".css": "empty" }, alias: { "@": "." }, logLevel: "silent",
    plugins: [{ name: "stubs", setup(b) { for (const [filter] of stubs) b.onResolve({ filter }, () => ({ path: filter.source, namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, a => ({ contents: stubs.find(([f]) => f.source === a.path)[1], loader: "tsx" })); } }] });
  return { mod: require(outfile), dir };
}
async function dom(run) {
  const { JSDOM } = await import("jsdom");
  const page = new JSDOM('<div id="root"></div>', { url: "https://techphase.app/research/pro/thanks" });
  const keys = ["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT", "fetch", "Event"], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const k of ["window", "document", "navigator", "Event"]) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: page.window[k] });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    await run(page);
  } finally { for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; page.window.close(); }
}

test("small parts: the return link, the polling pace, the amount and the next payment day", () => {
  assert.equal(proThanksUrl("ja", { card: ID, gid: "131016384" }), `/research/pro/thanks?lang=ja&card=${ID}&gid=131016384`);
  assert.equal(proThanksUrl("en", { paypal: ID, cancel: true }), `/research/pro/thanks?lang=en&paypal=${ID}&cancel=1`);
  assert.equal(proThanksDelay(0), 2000); assert.equal(proThanksDelay(61_000), 5000); assert.equal(proThanksDelay(901_000), null);
  // PayPal: reconcile on arrival, every 10 s for two minutes, then every minute.
  assert.equal(proThanksReconcileDue(0, null), true); assert.equal(proThanksReconcileDue(2_000, 0), false); assert.equal(proThanksReconcileDue(10_000, 0), true);
  assert.equal(proThanksReconcileDue(130_000, 120_500), false); assert.equal(proThanksReconcileDue(181_000, 120_500), true);
  assert.equal(paidLabel(2980, "JPY", true), "2,980円（税込）"); assert.equal(paidLabel(29800, "JPY", false), "¥29,800"); assert.equal(paidLabel(20, "USD", false), "$20");
  assert.equal(nextLabel("2027-01-05T03:00:00.000Z", true), "2027年1月5日"); assert.equal(nextLabel("2027-01-05T03:00:00.000Z", false), "Jan 5, 2027");
  // The billing page hands both returns to this page, and no longer shows the 30-second wait or the numbers box.
  const billing = read("../app/research/account/billing/screen.tsx");
  assert.match(billing, /proThanksUrl\(language, \{ card: pending\.id, gid: returned\?\.gid \}\)/);
  assert.match(billing, /proThanksUrl\(language, \{ paypal: paypal\.id, cancel: paypal\.cancelled \}\)/);
  assert.doesNotMatch(billing, /data-card-numbers|変更画面で次の2つの番号を入力してください|CARD_WAIT/);
  assert.match(billing, /data-card-change="" onClick=\{\(\) => setChangeSheet\(true\)\}/);
});

test("PRO complete page: card ① checking → ② welcome (header told at once); a refused card; PayPal left; PayPal reconciled once", async () => {
  const { rm } = await import("node:fs/promises");
  const { mod, dir } = await bundle("app/research/pro/thanks/screen.tsx", [
    [/research-tool-shell$/, "export default function Shell({ children }: any) { return <div data-shell=\"\">{children}</div>; }"],
    [/use-research-language$/, "export function useResearchLanguage() { return [(globalThis as any).__lang ?? 'ja', () => {}] as const; }"],
    [/identity-provider$/, "export function useIdentityRefresh() { return (globalThis as any).__refresh; }"],
  ]);
  try {
    const React = require("react"), { createRoot } = require("react-dom/client"), Screen = mod.default;
    const run = async (props, respond, lang = "ja") => {
      const calls = [], events = [], refreshed = [];
      globalThis.__lang = lang; globalThis.__refresh = async force => { refreshed.push(force); return true; };
      window.addEventListener("tech-phase:membership-changed", () => events.push(Date.now()));
      globalThis.fetch = async (url, options) => { calls.push([String(url), options?.body ? JSON.parse(options.body) : null]); return Response.json(respond(String(url), calls.length)); };
      const root = createRoot(document.getElementById("root"));
      await React.act(async () => root.render(React.createElement(Screen, { language: lang, card: null, paypal: null, gid: null, cancelled: false, ...props })));
      const settle = ms => React.act(async () => { await new Promise(r => setTimeout(r, ms)); });
      const view = () => ({ phase: document.querySelector("[data-pro-thanks]").getAttribute("data-pro-thanks"), text: document.getElementById("root").textContent });
      return { root, calls, events, refreshed, settle, view };
    };
    // Card: pending → ① with the plan, the amount and the method; then paid → ② with the next payment day and 「PROをはじめる」.
    await dom(async () => {
      let paid = false;
      const r = await run({ card: ID, gid: "131016384" }, () => ({ id: ID, outcome: paid ? "paid" : "pending", period: "month", amount: "2980", currency: "JPY",
        nextBillingAt: paid ? "2027-01-05T03:00:00.000Z" : null, environment: "live", plan: paid ? "pro" : "free", proExpiresAt: paid ? "2027-01-05T03:00:00.000Z" : null }));
      await r.settle(20);
      assert.equal(r.view().phase, "checking");
      assert.match(r.view().text, /TECH PHASE PROお支払いを確認しています数秒で終わりますこのままお待ちくださいプランPRO 月額お支払い2,980円（税込）方法カード/);
      assert.deepEqual(r.calls[0], ["/api/research/billing/live/card-status", { id: ID, gid: "131016384" }]);
      assert.equal(document.querySelector("[data-pro-thanks] a, [data-pro-thanks] button"), null, "no button while checking");
      paid = true; await r.settle(2100);
      assert.equal(r.view().phase, "paid");
      assert.match(r.view().text, /ようこそ、PROへ今日からすべての機能を使えます確認メールを送りましたプランPRO 月額お支払い2,980円（税込）次回のお支払い2027年1月5日PROをはじめる/);
      assert.equal(document.querySelector("[data-pro-thanks] a").getAttribute("href"), "/research");
      assert.deepEqual(r.refreshed, [true]); assert.equal(r.events.length, 1, "the header is told the moment PRO is confirmed");
      await React.act(async () => r.root.unmount());
    });
    await dom(async () => {
      const r = await run({ card: ID, gid: "1" }, () => ({ id: ID, outcome: "declined", period: "year", amount: "29800", currency: "JPY", nextBillingAt: null, environment: "live", plan: "free", proExpiresAt: null }));
      await r.settle(20);
      assert.equal(r.view().phase, "failed");
      assert.match(r.view().text, /お支払いは行われていませんこのカードは使えませんでした。PayPalでもお支払いできます。PROのページに戻る/);
      assert.equal(document.querySelector("[data-order-box]"), null);
      assert.equal(document.querySelector("[data-pro-thanks] a").getAttribute("href"), "/research/pro");
      assert.equal(r.events.length, 0);
      await React.act(async () => r.root.unmount());
    });
    // PayPal left before finishing: the failure at once, nothing asked.
    await dom(async () => {
      const r = await run({ paypal: ID, cancelled: true }, () => assert.fail("no request"), "en");
      await r.settle(20);
      assert.match(r.view().text, /No payment was madeYou left PayPal before finishing\.Back to PRO/);
      assert.equal(r.calls.length, 0);
      await React.act(async () => r.root.unmount());
    });
    // PayPal back: reconciled once with PayPal, then PRO; the next payment day comes from the contract. English copy.
    await dom(async () => {
      let reconciled = 0;
      const sub = state => ({ id: ID, currency: "USD", period: "year", state });
      const r = await run({ paypal: ID }, url => {
        if (url.endsWith("/reconcile")) { reconciled++; return { status: "active" }; }
        if (url.endsWith("/status")) return reconciled ? { environment: "live", plan: "pro", proExpiresAt: "2027-12-05T00:00:00.000Z", subscription: sub("active") }
          : { environment: "live", plan: "free", proExpiresAt: null, subscription: sub("approval_pending") };
        if (url.endsWith("/account/contract")) return { nextBillingAt: "2027-12-05T03:00:00.000Z" };
        return {};
      }, "en");
      await r.settle(50);
      assert.equal(reconciled, 1);
      assert.equal(r.view().phase, "paid");
      assert.match(r.view().text, /Welcome to PROYou now have every PRO feature\.We sent a confirmation email\.PlanYearly PROPaid\$200Next paymentDec 5, 2027Start PRO/);
      assert.equal(r.events.length, 1);
      await React.act(async () => r.root.unmount());
    });
    // PayPal back before PayPal has taken the first payment (Dec 8 launch audit): the first reconcile finds no payment, so the page
    // asks PayPal again 10 s later instead of waiting for the webhook, and becomes PRO then. Not on every 2-second poll.
    await dom(async () => {
      const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
      try {
        let reconciled = 0, paidNow = false;
        const sub = state => ({ id: ID, currency: "JPY", period: "month", state });
        const r = await run({ paypal: ID }, url => {
          if (url.endsWith("/reconcile")) { reconciled++; if (reconciled >= 2) paidNow = true;
            return paidNow ? { status: "verified", environment: "live", plan: "pro", proExpiresAt: "2027-01-08T03:00:00.000Z" } : { status: "payment-pending", environment: "live", plan: "free", proExpiresAt: null }; }
          if (url.endsWith("/status")) return paidNow ? { environment: "live", plan: "pro", proExpiresAt: "2027-01-08T03:00:00.000Z", subscription: sub("active") }
            : { environment: "live", plan: "free", proExpiresAt: null, subscription: sub("approval_pending") };
          if (url.endsWith("/account/contract")) return { nextBillingAt: "2027-01-08T03:00:00.000Z" };
          return {};
        });
        await r.settle(50);
        assert.equal(reconciled, 1); assert.equal(r.view().phase, "checking");
        await r.settle(2100);
        assert.equal(reconciled, 1, "the 2-second status poll does not ask PayPal each time");
        shift = 11_000; await r.settle(2100);
        assert.equal(reconciled, 2, "asked PayPal again after 10 s");
        assert.equal(r.view().phase, "paid");
        assert.equal(r.events.length, 1);
        await React.act(async () => r.root.unmount());
      } finally { Date.now = realNow; }
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("③ after a minute and the copy word for word; lines that must stay on one line do not wrap", () => {
  const copy = read("../app/research/pro/thanks/copy.ts");
  for (const line of ["お支払いを確認しています", "数秒で終わります", "このままお待ちください", "ようこそ、PROへ", "今日からすべての機能を使えます", "確認メールを送りました", "PROをはじめる",
    "確認に時間がかかっています", "確認が済んだらメールでお知らせします", "このページを閉じても申し込みは取り消されません", "もう一度確認する", "お支払いは行われていません", "PROのページに戻る",
    "プラン", "次回のお支払い", "Checking your payment", "Welcome to PRO", "You now have every PRO feature.", "We sent a confirmation email.", "Start PRO",
    "This is taking a little longer", "Check again", "Plan", "Paid", "Next payment", "Method"]) assert.ok(copy.includes(`"${line}"`), line);
  const screen = read("../app/research/pro/thanks/screen.tsx");
  assert.match(screen, /if \(elapsed >= 60_000\) setPhase\("slow"\);/);
  assert.match(screen, /phase === "slow" && <button type="button" className=\{styles\.ghost\} onClick=\{\(\) => void check\(\)\}>/);
  const css = read("../app/research/pro/thanks/styles.module.css");
  assert.match(css, /\.title\{[^}]*white-space:nowrap/); assert.match(css, /\.lines span\{display:block;white-space:nowrap\}/);
});

test("カードの変更 sheet: two numbers with copy buttons (「コピーしました」 for 2 s), the change page in a new tab (English: lang=en), Close", async () => {
  const { rm } = await import("node:fs/promises");
  const { mod, dir } = await bundle("app/research/account/billing/card-change-sheet.tsx", []);
  try {
    const React = require("react"), { createRoot } = require("react-dom/client"), Sheet = mod.default;
    for (const ja of [true, false]) await dom(async page => {
      const copied = [];
      Object.defineProperty(page.window.navigator, "clipboard", { configurable: true, value: { writeText: async v => { copied.push(v); } } });
      let closed = 0;
      const root = createRoot(document.getElementById("root"));
      await React.act(async () => root.render(React.createElement(Sheet, { ja, paymentNumber: "131016384", autoChargeNumber: "1003653031",
        changeUrl: "https://credit.j-payment.co.jp/link/creditcard/auto-charge/update?aid=135796", onClose: () => { closed++; } })));
      const text = document.getElementById("root").textContent;
      assert.equal(text, ja ? "カードの変更変更はカード決済会社の画面で行います次の2つの番号をコピーして入力してください決済番号131016384コピー自動課金番号1003653031コピー変更の画面を開く閉じる"
        : "Change cardCard changes are made on our card processor's page.Copy these two numbers into it.Payment number131016384CopyRecurring payment number1003653031CopyOpen the change pageClose");
      const open = document.querySelector("[data-card-change-sheet] a");
      assert.equal(open.getAttribute("href"), "https://credit.j-payment.co.jp/link/creditcard/auto-charge/update?aid=135796&tid=131016384" + (ja ? "" : "&lang=en"));
      assert.equal(open.getAttribute("target"), "_blank");
      const button = document.querySelector('[data-copy="1003653031"]');
      await React.act(async () => { button.click(); await new Promise(r => setTimeout(r, 10)); });
      assert.deepEqual(copied, ["1003653031"]); assert.equal(button.textContent, ja ? "コピーしました" : "Copied");
      await React.act(async () => { await new Promise(r => setTimeout(r, 2050)); });
      assert.equal(button.textContent, ja ? "コピー" : "Copy");
      await React.act(async () => { [...document.querySelectorAll("button")].at(-1).click(); });
      assert.equal(closed, 1);
      await React.act(async () => root.unmount());
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
  // The stop guidance has a copy button for the 自動課金番号 only (owner, Dec 14: the 決済番号 is filled in from tid), and its form opens
  // in English for English readers.
  const stop = read("../app/research/account/cancel/card-stop.tsx");
  assert.equal((stop.match(/<CopyButton ja=\{ja\}/g) ?? []).length, 1);
  assert.match(stop, /<CopyButton ja=\{ja\} value=\{card\.autoChargeNumber\}/);
  assert.match(stop, /href=\{rpFormUrl\(card\.stopUrl, card\.paymentNumber, ja\)\}/);
});

test("owner accounts keep full access: card checkout and its status for both owner IDs, and the complete page is behind the sign-in proxy", async () => {
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(isOwnerAccount(owner), true);
    assert.equal(cardCheckoutAllowed({ ROBOT_PAYMENT_ENABLED: "true", ROBOT_PAYMENT_STORE_ID: "135796" }, owner), true);
  }
  const source = read("../proxy.ts"), matcher = JSON.parse(source.match(/matcher:\s*(\[[^\]]+\])/)[1]);
  const { default: nextTesting } = await import("next/experimental/testing/server.js");
  assert.equal(nextTesting.unstable_doesMiddlewareMatch({ config: { matcher }, nextConfig: {}, url: "/research/pro/thanks" }), true);
});
