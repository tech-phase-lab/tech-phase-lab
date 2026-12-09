// Owner, Dec 5: on English pages, choosing Card shows the yen amount that is charged, with one line on the rate. JA is unchanged.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { yenNote } from "../lib/membership/card-yen.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}

test("the line under the yen price, with the matching USD amount and no parentheses", () => {
  assert.equal(yenNote("$20"), "Charged in Japanese yen. About $20; your card company sets the exact rate.");
  for (const usd of ["$20", "$200", "$59"]) assert.doesNotMatch(yenNote(usd), /[()（）]/);
});

test("PRO payment-method sheet: the Card row shows ¥2,980 / month or ¥29,800 / year and the line in English; Japanese is unchanged", () => {
  const Sheet = load("../app/research/pay-sheet.tsx", { "@/lib/membership/card-yen": { yenNote }, "@/lib/membership/paypal-sdk": {} }).default;
  const render = (ja, cardYen) => renderToStaticMarkup(createElement(Sheet, { ja, onChoose() {}, onClose() {}, cardYen }));
  const month = render(false, { amount: "¥2,980 / month", usd: "$20" });
  assert.match(month, /data-pay="card"[^]*?<span class="yen" data-card-yen="">¥2,980 \/ month<\/span><span class="yenNote">Charged in Japanese yen\. About \$20; your card company sets the exact rate\.<\/span>[^]*?data-pay="paypal"/);
  assert.doesNotMatch(month.slice(month.indexOf('data-pay="paypal"')), /¥|Charged in/);
  assert.match(render(false, { amount: "¥29,800 / year", usd: "$200" }), /¥29,800 \/ year<\/span><span class="yenNote">Charged in Japanese yen\. About \$200;/);
  const ja = render(true, { amount: "¥2,980 / month", usd: "$20" });
  assert.doesNotMatch(ja, /data-card-yen|Charged in/);
  // The offer card hands the sheet the yen and USD amounts of the chosen period from its own price table.
  assert.match(read("../app/research/pro-offer-card.tsx"), /cardYen=\{\{ amount: `¥\$\{AMOUNT\.JPY\[period\]\.toLocaleString\("en-US"\)\} \/ \$\{period\}`, usd: `\$\$\{AMOUNT\.USD\[period\]\}` \}\}/);
});

test("RESOLUTE English LP: with Card selected the price shows ¥7,980 and the line with $59; otherwise the USD price as today", async () => {
  const dom = new JSDOM('<div id="root"></div>'), keys = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"];
  const before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const [k, v] of [["window", dom.window], ["document", dom.window.document]]) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const React = require("react"), { createRoot } = require("react-dom/client");
    const sw = load("../app/resolute/lp/price-switch.tsx");
    const root = createRoot(document.getElementById("root"));
    await React.act(async () => root.render(createElement(sw.default, { usd: createElement("b", null, "$59"), yen: createElement("b", null, "¥7,980") })));
    assert.equal(document.getElementById("root").textContent, "$59");
    await React.act(async () => sw.setCardYen(true));
    assert.equal(document.getElementById("root").textContent, "¥7,980");
    await React.act(async () => sw.setCardYen(false));
    assert.equal(document.getElementById("root").textContent, "$59");
    await React.act(async () => root.unmount());
  } finally { for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; dom.window.close(); }
  // Server render (and before the card answer): USD as today.
  assert.equal(renderToStaticMarkup(createElement(load("../app/resolute/lp/price-switch.tsx").default, { usd: "$59", yen: "¥7,980" })), "$59");
  const lp = read("../app/resolute/lp/landing-en.tsx");
  assert.equal(lp.split("<PriceSwitch usd={<Price price={price} />} yen={<YenPrice price={price} />} />").length - 1, 2);
  assert.match(lp, /yen\.launch && <del>¥9,800<\/del>\}<b>¥\{Number\(yen\.value\)\.toLocaleString\("en-US"\)\}<\/b>/);
  assert.match(lp, /usd = price\.launch \? "\$59" : "\$69"/);
  const buy = read("../app/resolute/lp/buy-button.tsx");
  // Owner pack resolute-paysheet-1209: no card / PayPal boxes on the page any more, so nothing is "selected" there. The yen amount and
  // the rate line move into the sheet's Card row (as on PRO's sheet); the page price stays in USD.
  assert.match(buy, /cardYen=\{en \? cardYenRow\(\) : undefined\}/);
  assert.doesNotMatch(buy, /setCardYen/);
  const rows = read("../app/resolute/pay-rows.ts");
  assert.match(rows, /return \{ amount: `¥\$\{Number\(yen\.value\)\.toLocaleString\("en-US"\)\}`, usd: `\$\$\{Number\(usd\.value\)\}` \};/);
  // Japanese LP untouched.
  assert.doesNotMatch(read("../app/resolute/lp/landing.tsx"), /PriceSwitch|yenNote/);
});
