// Owner, Dec 16 (「EN表示が全然押せない時があった。何回押しても反応しない」): a JA / EN tap before the page hydrates still switches.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { langTapBoot } from "../lib/research/lang-tap-boot.ts";

function run(ready = false) {
  let listener = null;
  const attrs = { "data-research-lang-ready": ready ? "1" : null };
  const buttons = ["ja", "en"].map(v => ({ v, pressed: v === "ja" ? "true" : "false", getAttribute(n) { return n === "data-research-lang" ? v : null; }, setAttribute(n, x) { if (n === "aria-pressed") this.pressed = x; }, closest() { return this; } }));
  const store = {}, cookies = [];
  const document = { documentElement: { lang: "ja", getAttribute: n => attrs[n] ?? null }, addEventListener: (_t, f) => { listener = f; }, querySelectorAll: () => buttons, set cookie(c) { cookies.push(c); } };
  new Function("document", "localStorage", "location", langTapBoot)(document, { setItem: (k, v) => { store[k] = v; } }, { protocol: "https:" });
  listener({ target: buttons[1] });
  return { store, cookies, buttons, lang: document.documentElement.lang };
}

test("before hydration a tap on EN saves the choice like setLang and marks the buttons", () => {
  const r = run();
  assert.equal(r.store["tech-phase:research-language:v1"], "en");
  assert.match(r.cookies[0], /^tp-research-lang=en; Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/);
  assert.deepEqual(r.buttons.map(b => b.pressed), ["false", "true"]);
  assert.equal(r.lang, "en");
});

test("after hydration React handles the tap (the boot handler does nothing)", () => {
  const r = run(true);
  assert.deepEqual(r.store, {});
  assert.equal(r.cookies.length, 0);
});

test("wired: the buttons carry data-research-lang, the layout runs the script, the language hook marks the header live", () => {
  const header = readFileSync(new URL("../app/research/site-header.tsx", import.meta.url), "utf8");
  assert.match(header, /data-research-lang="ja" aria-pressed=\{ja\} onClick=\{\(\) => setLang\("ja"\)\}/);
  assert.match(header, /data-research-lang="en" aria-pressed=\{!ja\} onClick=\{\(\) => setLang\("en"\)\}/);
  assert.match(readFileSync(new URL("../app/research/layout.tsx", import.meta.url), "utf8"), /memberHintBoot \+ navModeBoot \+ langTapBoot/);
  assert.match(readFileSync(new URL("../app/research/use-research-language.ts", import.meta.url), "utf8"), /setAttribute\("data-research-lang-ready", "1"\)/);
  const cookie = readFileSync(new URL("../lib/research/research-language-cookie.ts", import.meta.url), "utf8");
  assert.match(cookie, /RESEARCH_LANGUAGE_COOKIE = "tp-research-lang"/);
  assert.match(readFileSync(new URL("../app/research/use-research-language.ts", import.meta.url), "utf8"), /const key = "tech-phase:research-language:v1"/);
});
