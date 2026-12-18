// Owner, Dec 13: under the calendar's 「発表済みの結果」, the PRO 経済指標の深掘り分析 is locked for FREE and signed-out visitors with the
// RIZEL'S DESK cover (「TECH PHASE PRO」 + 「🔒 PRO会員限定」), and the analyses never reach their browsers (the route answers 401/403 with
// no items). Both owner accounts (OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID) always read them (AGENTS.md, operator access).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as proAccess from "../lib/membership/pro-access.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";
import { deepAnalysisQuery } from "../lib/research/deep-analysis.ts";
import * as displayTime from "../lib/research/display-time.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://techphase.app/research/calendar" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "Event", "MouseEvent"]) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const h = React.createElement;
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : require(id), mod, mod.exports);
  return mod.exports;
}
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const SECRET = "利下げ観測の後退がハイテク株の評価に与える影響";
const ANALYSIS = {
  id: "0123456789abcdef", kind: "indicator", subject: "CPI", sourceUrl: "https://www.bls.gov/cpi/", sourceTitle: "CPI", publishedAt: "2026-12-10T14:00:00Z", releasedAt: "2026-12-10T13:30:00Z",
  headline: { ja: SECRET, en: "What the CPI print means for tech" }, summary: { ja: "コアが鈍化", en: "Core slowed" }, sections: [{ ja: "本文", en: "Body", heading: { ja: "論点", en: "Point" } }],
  scenarios: [], unknowns: [], next: [], points: [], watch: null,
};
const NOW = Date.parse("2026-12-13T00:00:00Z");
const FREE = { status: "signed-in", plan: "free", userId: "user_free" };
const PRO = { status: "signed-in", plan: "pro", accessExpiresAt: NOW + 86_400_000, userId: "user_pro" };
const SIGNED_OUT = { status: "signed-out", plan: "free", userId: null };
const owner = id => ({ status: "signed-in", plan: "free", userId: id });

function route(member) {
  return load("../app/api/research/deep-analysis/route.ts", {
    "@/lib/membership/server": { getMembership: async () => member },
    "@/lib/membership/pro-access": { proPageAllowed: m => proAccess.proPageAllowed(m, NOW) },
    "@/lib/research/deep-analysis": { deepAnalysisQuery, parseDeepAnalyses: value => value.items },
    "@/lib/research/market-reaction-server": { loadMarketReaction: async () => null },
    "@/lib/research/twelve-gateway": { sharedReader: { read: async () => ({ value: [ANALYSIS] }) } },
  });
}

test("the route: FREE gets 403 and signed out 401, with no analysis text; PRO and both owner accounts (on a FREE plan) get the analyses", async () => {
  const ask = async member => { const response = await route(member).GET(new Request("https://techphase.app/api/research/deep-analysis?kind=indicator&limit=3")); return [response.status, await response.text()]; };
  for (const [member, status] of [[FREE, 403], [SIGNED_OUT, 401], [{ status: "signed-in", plan: "pro", accessExpiresAt: NOW - 1, userId: "user_lapsed" }, 403]]) {
    const [got, body] = await ask(member);
    assert.equal(got, status);
    assert.doesNotMatch(body, new RegExp(`${SECRET}|What the CPI print|"items"`), "no PRO content in the answer");
  }
  for (const member of [PRO, owner(OWNER_ACCOUNT_ID), owner(PRODUCTION_OWNER_ACCOUNT_ID)]) {
    const [got, body] = await ask(member);
    assert.equal(got, 200, member.userId);
    assert.match(body, new RegExp(SECRET));
  }
});

function panel(signedIn) {
  const { default: ProOverlay } = load("../app/research/pro-overlay.tsx", { "next/link": { default: ({ href, children, ...rest }) => h("a", { href, ...rest }, children) } });
  return load("../app/research/deep-analysis-panel.tsx", {
    "./identity-provider": { useIdentitySignedIn: () => signedIn },
    "./member-display-provider": { useOwnerAccount: () => false },
    "./pro-overlay": { default: ProOverlay },
    "./market-reaction-view": { default: () => null },
    "@/lib/research/display-time": displayTime,
  }).default;
}
/** Mounts the calendar's indicator panel with the route's answer for this member. */
async function calendarPanel(member, lang = "ja") {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push(String(url)); return route(member).GET(new Request(new URL(String(url), "https://techphase.app"), { signal: init?.signal })); };
  try {
    const Panel = panel(member.status === "signed-in");
    const view = await mount(h(Panel, { lang, kind: "indicator" }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    return { ...view, calls };
  } finally { globalThis.fetch = realFetch; }
}

test("calendar 経済指標の深掘り分析: FREE and signed out see the RIZEL'S DESK cover and no analysis text", async () => {
  for (const member of [FREE, SIGNED_OUT]) for (const [lang, label, title] of [["ja", "🔒PRO会員限定", "経済指標の深掘り分析"], ["en", "🔒Exclusive to PRO", "Indicator deep dive"]]) {
    const view = await calendarPanel(member, lang);
    try {
      const lock = view.container.querySelector("[data-pro-lock]");
      assert.ok(lock, `${member.status} ${lang}: locked`);
      assert.equal(lock.querySelector("h3").textContent, title);
      const cover = lock.querySelector("a.deskOverlay");
      assert.equal(cover.getAttribute("href"), "/research/pro");
      assert.equal(cover.textContent, `TECH PHASE PRO${label}`);
      assert.equal(lock.querySelector(".lockedShape").getAttribute("aria-hidden"), "true");
      assert.doesNotMatch(view.container.textContent, new RegExp(`${SECRET}|What the CPI print|コアが鈍化|Core slowed`));
      assert.equal(view.container.querySelector("article"), null);
      if (member === SIGNED_OUT) assert.deepEqual(view.calls, [], "signed out: the server is not asked");
    } finally { await view.done(); }
  }
});

test("calendar 経済指標の深掘り分析: PRO and both owner accounts read the analysis, with no cover", async () => {
  for (const member of [PRO, owner(OWNER_ACCOUNT_ID), owner(PRODUCTION_OWNER_ACCOUNT_ID)]) {
    const view = await calendarPanel(member);
    try {
      assert.equal(view.container.querySelector("[data-pro-lock]"), null, member.userId);
      assert.equal(view.container.querySelector(".deskOverlay"), null);
      assert.match(view.container.querySelector("article").textContent, new RegExp(SECRET));
    } finally { await view.done(); }
  }
});

test("the cover is the RIZEL'S DESK one, reused (no new copy); the company page's earnings panel still shows nothing to FREE", () => {
  const overlay = read("../app/research/pro-overlay.tsx");
  assert.match(overlay, /import styles from "\.\/home-tools\.module\.css"/);
  assert.match(read("../app/research/home-tools.tsx"), /covered && <ProOverlay lang=\{lang\} \/>/);
  const source = read("../app/research/deep-analysis-panel.tsx");
  assert.match(source, /state\.status === "locked" && kind === "indicator"/);
  assert.match(read("../app/research/calendar/economic-results-panel.tsx"), /<DeepAnalysisPanel lang=\{lang\} kind="indicator" \/>/);
});
