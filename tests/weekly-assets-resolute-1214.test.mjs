// Owner, Dec 14: 週刊PRO line breaks and fiscal labels, no 出典; assets date field, no 「マイアカウントに戻る」, the lock note on one line;
// RESOLUTE LP wordmark that never changes size, the dark 「今日のお知らせ」 sample, the readable 「‹ Tech Phase」, and the buy button's words
// (「RESOLUTEを手に入れる」, the same from the first paint).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { fiscalLabel } from "../lib/research/weekly-format.ts";
const read = p => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("weekly: the takeaways, lead and schedule notes flow (no phrase-only wrapping); only the last four characters stay together", () => {
  const screen = read("app/research/weekly/issues.tsx");
  assert.ok(!screen.includes("<Phrases"), "no keep-all phrase wrapping on the weekly page");
  assert.match(screen, /function flowing\(text: string\): ReactNode \{/);
  assert.match(screen, /let cut = end - 4;/);
  assert.match(screen, /while \(cut > end - 8\)/, "the kept tail never starts inside a word (12/19: 「分けて見」⏎「る週です。」)");
  for (const use of ["flowing(item.text)", "flowing(issue.lead)", "flowing(item.comment)", "flowing(photo.caption.ja)"]) assert.ok(screen.includes(use), use);
});

test("weekly: no 出典 list under the issue", () => {
  const screen = read("app/research/weekly/issues.tsx"), css = read("app/research/weekly/issues.module.css");
  assert.ok(!screen.includes("styles.sources"));
  assert.ok(!/\.sources\{/.test(css));
});

test("weekly: a fiscal quarter is short in schedule names, saved issues included", () => {
  assert.equal(fiscalLabel("MU 決算説明会（2027年度Q1）"), "MU 決算説明会（2027 Q1）");
  assert.equal(fiscalLabel("Adobe 決算説明会（2026年度Q4・通期）"), "Adobe 決算説明会（2026 Q4・通期）");
  assert.equal(fiscalLabel("米PCE物価指数"), "米PCE物価指数");
  assert.ok(read("app/research/weekly/issues.tsx").includes("<h4>{fiscalLabel(item.name)}</h4>"));
});

test("assets: no 「マイアカウントに戻る」, a date field that keeps inside its box, the lock beside the first line only", () => {
  const screen = read("app/research/portfolio/screen.tsx"), css = read("app/research/portfolio/portfolio.module.css");
  assert.ok(!screen.includes("マイアカウントに戻る") && !screen.includes("Back to My Account"));
  assert.match(css, /\.page input\[type=date\]\{color-scheme:dark;-webkit-appearance:none;appearance:none;display:block;min-width:0;max-width:100%\}/);
  assert.match(css, /\.page \.lockNote\{display:flow-root;[^}]*padding:12px 8px;/);
  assert.match(css, /\.page \.lockNote svg\{float:left;/);
  assert.ok(screen.includes('keepTail("スクショは外部のAIで読み取るだけに使い、保存しません。", false)'), "the sentence's words are unchanged");
});

test("RESOLUTE LP: the wordmark has its own preloaded, block-display font, so it never changes size after the page opens", () => {
  const layout = read("app/resolute/layout.tsx"), css = read("app/resolute/lp/lp.module.css");
  assert.match(layout, /localFont\(\{src:"\.\/fonts\/resolute-wordmark\.woff2",weight:"200 900",display:"block",preload:true,adjustFontFallback:false,variable:"--font-resolute-wordmark"\}\)/);
  assert.match(layout, /\$\{wordmark\.variable\}/);
  assert.match(css, /\.wordmark \{ font-family:var\(--font-resolute-wordmark\),var\(--serif\);/);
  assert.ok(statSync(new URL("../app/resolute/fonts/resolute-wordmark.woff2", import.meta.url)).size < 10000, "a few kilobytes");
});

test("RESOLUTE LP: 「今日のお知らせ」 sample in the dark RESOLUTE colours; 「‹ Tech Phase」 readable", () => {
  const css = read("app/resolute/lp/lp.module.css");
  const mail = css.match(/\.mail \{([^}]*)\}/)[1];
  assert.ok(!/#f4efe2|#fff8e6|#222|#111/.test(css.match(/\.mail \{[\s\S]*?\.mailClose \{[^}]*\}/)[0]), "no light sheet colours");
  assert.match(mail, /background:linear-gradient\(180deg,var\(--panel\),var\(--bg2\)\); color:var\(--ink\);/);
  assert.doesNotMatch(css.match(/\.tpBack \{([^}]*)\}/)[1], /opacity/);
});

test("RESOLUTE buy button: 「RESOLUTEを手に入れる」 / 「Get RESOLUTE」 from the first paint, before the card answer arrives", async () => {
  const dir = await mkdtemp(join(process.cwd(), ".buy-first-paint-")), require = createRequire(import.meta.url);
  const React = require("react"), { createRoot } = require("react-dom/client");
  const keys = ["window", "document", "IS_REACT_ACT_ENVIRONMENT", "fetch", "sessionStorage"], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, "screen.cjs");
    await build({ entryPoints: ["app/resolute/checkout/live-screen.tsx"], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic", external: ["react", "react/jsx-runtime"], loader: { ".css": "empty" }, alias: { "@": "." }, logLevel: "silent" });
    const Screen = require(outfile).default;
    assert.deepEqual(require(outfile).BUY_LABEL, ["RESOLUTEを手に入れる", "Get RESOLUTE"]);
    for (const [language, words] of [["ja", "RESOLUTEを手に入れる"], ["en", "Get RESOLUTE"]]) {
      const dom = new JSDOM('<div id="root"></div>', { url: `https://site.test/resolute/checkout?lang=${language}` });
      for (const [k, v] of [["window", dom.window], ["document", dom.window.document], ["sessionStorage", dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      let answer; const pending = new Promise(resolve => { answer = resolve; });
      // The guest card answer is held back: the first paint must already carry the final words.
      globalThis.fetch = async url => String(url).endsWith("/card-available") ? pending : Response.json({});
      const root = createRoot(document.getElementById("root"));
      await React.act(async () => root.render(React.createElement(Screen, { orderId: null, language, cancelled: false, salesEnabled: true, guest: true, signIn: () => null, navigate: () => {} })));
      const seen = [document.querySelector("button[data-buy]").textContent];
      await React.act(async () => { answer(Response.json({ card: false, guestCard: true })); await new Promise(r => setTimeout(r, 0)); });
      for (let i = 0; i < 3; i++) await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
      seen.push(document.querySelector("button[data-buy]").textContent);
      assert.deepEqual(seen, [words, words], language);
      assert.ok(!/PayPalで支払う|Pay with PayPal|購入する|Buy now/.test(document.body.textContent), language);
      await React.act(async () => root.unmount()); dom.window.close();
    }
  } finally {
    for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    await rm(dir, { recursive: true, force: true });
  }
});
