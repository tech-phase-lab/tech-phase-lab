// Shock Gauge titles (owner, Dec 15: 「文章は前に言った通り、ただ繋げるだけ。途中で改行とかないから」): the plain title string with the browser's
// own wrapping on the RESOLUTE home (phone list and PC cards) and on the Shock Gauge page. No keep-all, no <wbr>, no kept spans, no tail.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Shock Gauge titles are rendered as plain text", () => {
  const home = read("app/resolute/home/shock-section.tsx");
  assert.ok(home.includes("<span className={s.headline}>{headline(a,locale,sample)}</span>"));
  assert.ok(home.includes("<h3 className={s.cardHead}>{headline(a,locale,sample)}</h3>"));
  assert.doesNotMatch(home, /Phrases|keepTitle|keep-tail|<wbr/);
  assert.ok(read("app/resolute/news/screen.tsx").includes("<h2 className={s.head}>{copy.title}</h2>"));
  assert.doesNotMatch(read("app/keep-tail.tsx"), /keepTitle/);
  for (const css of ["app/resolute/home/reference.module.css", "app/resolute/news/reference.module.css"]) {
    const rules = read(css).split("}").filter(r => /\.(headline|cardHead|head)\b/.test(r)).join("}");
    assert.doesNotMatch(rules, /keep-all|text-wrap|auto-phrase/, css);
  }
});
