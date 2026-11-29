// Desktop pass (owner, Nov 29): on a PC every research page has the site sidebar and uses the width; phones are unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("pages that hid the sidebar show it on desktop, RIZEL'S DESK pages included", () => {
  for (const file of ["app/research/portfolio/screen.tsx", "app/research/account/screen.tsx", "app/research/account/cancel/screen.tsx",
    "app/research/account/owner-gate.tsx", "app/research/account/security/screen.tsx", "app/research/compare/sample/screen.tsx",
    "app/research/loading.tsx", "app/legal/legal-screen.tsx",
    "app/research/companies/company-watch.tsx", "app/research/companies/mu-watch.tsx", "app/research/companies/directory-page.tsx"])
    assert.doesNotMatch(read(file), /showTools=\{false\}/, file);
  const shell = read("app/research/research-tool-shell.tsx");
  assert.match(shell, /<div className=\{showTools \? styles\.withSidebar : undefined\}>/);
  assert.match(shell, /\{showTools && <aside className=\{styles\.toolSidebar\}>/);
  // The sidebar itself is still desktop-only.
  assert.match(read("app/research/research-tools.module.css"), /\.toolSidebar\{display:none\}\n@media\(min-width:1100px\)\{\.withSidebar\{display:grid;/);
});

test("phone-width settings pages widen to a readable column on desktop only", () => {
  const desktop = (path, marker) => { const css = read(path); const at = css.lastIndexOf(marker); assert.ok(at > 0, path); return css.slice(at); };
  assert.match(desktop("app/research/portfolio/portfolio.module.css", "@media (min-width:1100px)"), /\.page\{max-width:880px\}/);
  assert.match(desktop("app/research/account/account.module.css", "@media (min-width:1100px)"), /\.page\{max-width:760px\}/);
  assert.match(desktop("app/research/notification-page.module.css", "@media (min-width:1100px)"), /\.page \{ max-width:760px; \}/);
  assert.match(read("app/research/portfolio/portfolio.module.css"), /max-width:560px;margin:0 auto;/);
});

test("RESOLUTE settings uses the RESOLUTE PC frame on a PC, like the other RESOLUTE PC pages", () => {
  const settings = read("app/resolute/settings/screen.tsx");
  assert.match(settings, /if \(desktop\) return <ResolutePcFrame locale=\{viewLocale\} setLocale=\{setViewLocale\} current=\{pathname\}>\{content\}<\/ResolutePcFrame>;/);
  const shell = read("app/resolute/tool-shell.tsx");
  assert.match(shell, /export function ResolutePcFrame\(/);
  assert.match(shell, /if\(pc && desktop\) return <ResolutePcFrame locale=\{locale\} setLocale=\{setLocale\} current=\{current\}>\{body\}\{reviewNote\}<\/ResolutePcFrame>;/);
});
