// Launch QA addendum (Dec 12) item 1: on the RESOLUTE sales page the header's 「RESOLUTEを手に入れる」 / "Get RESOLUTE" (href="#buy")
// stopped with the price above the screen and the consent box under the 64px fixed bar. The #buy stop keeps room for both.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("#buy stops below the fixed bar with the price in view, on phones and computers", () => {
  const css = read("../app/resolute/lp/lp.module.css");
  assert.match(css, /\n\.buy\[id\] \{ scroll-margin-top:120px; \}/);
  const pc = css.slice(css.indexOf("@media (min-width:1024px)"));
  assert.match(pc, /\.pcBar \{ position:fixed;[^}]*height:64px;/);
  const margin = Number(pc.match(/\.buy\[id\] \{ scroll-margin-top:(\d+)px; \}/)[1]);
  assert.ok(margin >= 64 + 100, "the 64px bar plus the price block");
  for (const page of ["../app/resolute/lp/landing.tsx", "../app/resolute/lp/landing-en.tsx"]) assert.match(read(page), /<Buy price=\{price\} id="buy" \/>/);
  assert.match(read("../app/resolute/lp/pc-buy.tsx"), /href="#buy"/);
});
