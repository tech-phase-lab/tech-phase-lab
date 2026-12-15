// Owner pack free-note-1202 (Dec 2): the gold FREE box (`.freeNote`: a gold FREE pill, 「版　30分遅延・新着5件」 and an underlined
// 「PRO版は、リアルタイム・全件」 link) on ハイテク速報 and in the company page's news monitor becomes one grey 12px line with no link:
// 「FREE版・30分遅れ・新着5件」 / "FREE · 30-min delay · latest 5". PRO and the owner see nothing, nor does the PRO tour's watch-22 sample.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as displayTime from "../lib/research/display-time.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://techphase.app/research/news" });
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
  new Function("require", "module", "exports", out)(id => id === "../phrases" ? { default: ({ text }) => text } : id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : require(id), mod, mod.exports);
  return mod.exports;
}
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const JA = "FREE版・30分遅れ・新着5件", EN = "FREE · 30-min delay · latest 5";
const OLD = /30分遅延|PRO版は、リアルタイム・全件|PRO: real-time access to all updates|freeNote/;
const { default: FreeAlertsLine } = load("../app/research/free-alerts-line.tsx");
const { default: PageHeading } = load("../app/research/page-heading.tsx");

/** The member hooks as the provider would answer them. */
const FREE = { plan: "free", ownerAccount: false, ownerRole: false };
const PRO = { plan: "pro", ownerAccount: false, ownerRole: false };
const OWNER_ACCOUNT = { plan: "free", ownerAccount: true, ownerRole: false };
const OWNER_ROLE = { plan: "free", ownerAccount: false, ownerRole: true };
const provider = member => ({ useMemberDisplay: () => member.plan, useOwnerAccount: () => member.ownerAccount, useResearchOwner: () => member.ownerRole, useMemberSettled: () => true });

function newsScreen(member, lang) {
  const { useFullAlerts } = load("../app/research/news/use-full-alerts.ts", { "../member-display-provider": provider(member) });
  return load("../app/research/news/screen.tsx", {
    "../loading": { default: () => null },
    // The shell's heading as the real one draws it (research-tool-shell.tsx passes headingNote to PageHeading's note).
    "../research-tool-shell": { default: ({ eyebrow, title, description, headingNote, children }) => h("main", null, h(PageHeading, { eyebrow, title, description, note: headingNote }), children) },
    "../use-research-language": { useResearchLanguage: () => [lang, () => {}] },
    "../free-alerts-line": { default: FreeAlertsLine },
    "./flash-page": { default: () => h("section", { "data-flash": "" }, h("div", { "data-tabs": "" })) },
    "./use-full-alerts": { useFullAlerts },
  }).default;
}

test("the FREE line reads exactly 「FREE版・30分遅れ・新着5件」 / \"FREE · 30-min delay · latest 5\", one line with no link", async () => {
  for (const [lang, text] of [["ja", JA], ["en", EN]]) {
    const view = await mount(h(FreeAlertsLine, { lang }));
    try {
      const line = view.container.firstElementChild;
      assert.equal(view.container.children.length, 1);
      assert.equal(line.tagName, "P");
      assert.equal(line.textContent, text);
      assert.equal(line.children.length, 0, "plain text: no pill, no line break, no link");
      assert.equal(view.container.querySelector("a"), null);
    } finally { await view.done(); }
  }
  // Grey 12px, no frame, background, gold or link.
  const css = read("../app/research/free-alerts-line.module.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.line \{[^}]*font-size:12px;[^}]*color:#7f8ca0;/);
  assert.doesNotMatch(css, /border|background|#b8923f|#ecd08e|#cdbd93|text-decoration/);
});

test("ハイテク速報: FREE shows the one line right under the title; PRO and the owner see nothing", async () => {
  for (const [lang, text, title] of [["ja", JA, "ハイテク速報"], ["en", EN, "Tech Alerts"]]) {
    const view = await mount(h(newsScreen(FREE, lang)));
    try {
      const heading = view.container.querySelector("header");
      const h1 = heading.querySelector("h1");
      assert.equal(h1.textContent, title);
      // The line is the element right after the title, inside the heading, so it sits 2px under it (the heading's gap).
      assert.equal(h1.nextElementSibling?.textContent, text);
      assert.equal(h1.nextElementSibling.getAttribute("class"), "line");
      assert.match(heading.getAttribute("class"), /\bwithNote\b/);
      assert.equal(view.container.textContent.split(text).length - 1, 1, "exactly once");
      assert.equal(view.container.querySelector("a"), null, "no PRO link anywhere");
      assert.doesNotMatch(view.container.innerHTML, OLD);
    } finally { await view.done(); }
  }
  for (const member of [PRO, OWNER_ACCOUNT, OWNER_ROLE]) for (const lang of ["ja", "en"]) {
    const view = await mount(h(newsScreen(member, lang)));
    try {
      assert.doesNotMatch(view.container.textContent, /FREE/, JSON.stringify(member));
      assert.equal(view.container.querySelector("header").getAttribute("class"), "head");
    } finally { await view.done(); }
  }
});

test("ハイテク速報: 2px under the title and 14px above the tabs for FREE; PRO keeps its spacing", () => {
  const heading = read("../app/research/page-heading.module.css");
  assert.match(heading, /\.head \{[^}]*gap:2px;/);
  assert.match(heading, /\.withNote \{ margin-bottom:14px; \}/);
  const flashCss = read("../app/research/news/flash-page.module.css");
  assert.match(flashCss, /\.free\{margin-top:14px\}/);
  assert.match(flashCss, /\.flash\{margin:18px 0 28px\}/);
  const page = read("../app/research/news/flash-page.tsx");
  assert.match(page, /className=\{full \? styles\.flash : `\$\{styles\.flash\} \$\{styles\.free\}`\}/);
  assert.doesNotMatch(page, OLD);
  assert.doesNotMatch(page, /next\/link|<Link\b|tech-phase-pro/);
  assert.doesNotMatch(flashCss, /freeNote|#b8923f/);
});

function companyActivity(member) {
  const noop = () => {};
  return load("../app/research/companies/company-activity.tsx", {
    "@/lib/research/general-news": { availableNewsPayload: value => value },
    "@/lib/research/news-presentation": { officialNewsDisplay: () => ({}), shownInLanguage: () => true },
    "@/lib/research/analyst-news": { analystNewsDisplay: () => ({}) },
    "@/lib/research/news-time": { firstSeenOnDay: () => null, officialTime: item => ({ at: item.publishedAt, kind: "published" }) },
    "@/lib/research/company-freshness": { isFreshItem: () => false, markSeen: noop, readSeen: () => ({}) },
    "@/lib/research/news-poller": { createNewsPoller: () => ({ start: noop, stop: noop, pause: noop, resume: noop }), noteNewsAccess: noop },
    "@/lib/research/alerts-access": { servedAccess: () => "free" },
    "@/lib/research/page-activity": { observePageActivity: () => noop },
    "@/lib/research/watch-new-items": { createWatchTracker: () => () => [] },
    "@/lib/research/company-wire": { parseCompanyWire: () => ({ items: {} }) },
    "../news/news-story": { default: () => null },
    "../free-alerts-line": { default: FreeAlertsLine },
    "@/lib/research/free-flash": { freeWindow: rows => rows },
    "../member-display-provider": provider(member),
    "../deep-analysis-panel": { default: () => null },
    "./stock-news-bell": { default: () => null },
    "@/lib/research/display-time": displayTime,
  }).default;
}
const SAMPLE = { items: [], checkedAt: "2035-03-12T00:00:00.000Z" };

test("company page リアルタイム監視: FREE shows the one line at the top of the opened panel; PRO, the owner and the watch-22 sample see nothing", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  try {
    for (const [lang, text] of [["ja", JA], ["en", EN]]) {
      const CompanyActivity = companyActivity(FREE);
      const view = await mount(h(CompanyActivity, { ticker: "NVDA", lang }));
      try {
        await act(async () => { view.container.querySelector("button[aria-expanded]").dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
        const body = view.container.querySelector("[id]:not(button)");
        assert.equal(body.hidden, false, "opened");
        assert.equal(body.firstElementChild.textContent, text, "first thing in the opened panel");
        assert.equal(body.firstElementChild.getAttribute("class"), "line freeLine");
        assert.equal(view.container.textContent.split(text).length - 1, 1);
        assert.equal(view.container.querySelector("a"), null, "no PRO link");
        assert.doesNotMatch(view.container.innerHTML, /freeNote|PRO版は、リアルタイム・全件|PRO: real-time access to all updates|版　30分遅延/);
      } finally { await view.done(); }
    }
    for (const [member, sample] of [[PRO], [OWNER_ACCOUNT], [OWNER_ROLE], [FREE, SAMPLE]]) for (const lang of ["ja", "en"]) {
      const CompanyActivity = companyActivity(member);
      const view = await mount(h(CompanyActivity, { ticker: "NVDA", lang, sample }));
      try {
        await act(async () => { view.container.querySelector("button[aria-expanded]").dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
        assert.doesNotMatch(view.container.textContent, /FREE/, `${JSON.stringify(member)} sample=${!!sample}`);
      } finally { await view.done(); }
    }
  } finally { globalThis.fetch = realFetch; }
  const source = read("../app/research/companies/company-activity.tsx");
  assert.doesNotMatch(source, /next\/link|<Link\b|tech-phase-pro|freeNote/);
  const css = read("../app/research/companies/company-activity.module.css");
  assert.doesNotMatch(css, /freeNote/);
});

test("the watch-22 sample renders the company monitor as a sample, which never shows the FREE line", () => {
  const sample = read("../app/research/pro-experience/samples/watch-22.tsx");
  assert.match(sample, /sample=\{\{ items: dive\.top\.news, checkedAt: CHECKED_AT \}\}/);
  assert.match(read("../app/research/companies/company-activity.tsx"), /const full = !!sample \|\| memberPlan === "pro" \|\| ownerAccount \|\| ownerRole;[\s\S]*\{!full && <FreeAlertsLine /);
});

test("the policy records the owner's 12/2 change instead of the 「PROでは30分早く、全件読めます」 notice", () => {
  const policy = read("../docs/TECH-PHASE-FREE-PRO-POLICY-2026-10-25.md");
  assert.doesNotMatch(policy, /画面に「PROでは30分早く、全件読めます」と案内を添える/);
  assert.match(policy, /2026-12-02 オーナー指示/);
  assert.match(policy, /FREE版・30分遅れ・新着5件/);
});

test("the line's PRO/owner check is the page's own: the same three answers in use-full-alerts.ts and flash-page.tsx", () => {
  const rule = /const full = memberPlan === "pro" \|\| ownerAccount \|\| ownerRole;/;
  assert.match(read("../app/research/news/use-full-alerts.ts"), rule);
  assert.match(read("../app/research/news/flash-page.tsx"), rule);
});
