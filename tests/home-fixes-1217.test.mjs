// Owner, Dec 17 (iPhone, ~390px): three display fixes, nothing else moved and no squeezing (no smaller font, no tighter spacing).
// 1. 監視22銘柄リスト: ANET alone had a gold frame. The tap on 監視22銘柄 in the menu lands where ANET's tile appears once the list
//    opens, and a phone keeps :hover on the element under the last tap, so `.tiles a:hover` drew the frame. Hover is for a real pointer only.
// 2. Home title: the EN title wrapped to 2 lines; it is shortened to "Next for US stocks?" (JA already fits on one line, unchanged).
// 3. Theme Ranking basis line: the 1D unit is shortened so the line stays on one line ("1D change" / 前営業日比).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const text = html => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

async function bundle(entry, name) {
  const dir = await mkdtemp(new URL("../.home-fixes-", import.meta.url));
  try {
    const outfile = `${dir}/${name}.mjs`;
    await build({ entryPoints: [new URL(`../${entry}`, import.meta.url).pathname], bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic", outfile, plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /^react$/, namespace: "stub" }, () => ({ path: "react", external: true }));
      b.onResolve({ filter: /^next\/link$|\/identity-provider$/ }, args => ({ path: args.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ loader: "js", contents: args.path === "next/link" ? `import React from 'react';export default function Link(p){return React.createElement('a',{href:p.href},p.children)}` : `export const useIdentityRefresh=()=>async()=>{};` }));
      b.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default new Proxy({}, {get: (_, key) => key})", loader: "js" }));
    } }] });
    return await import(pathToFileURL(outfile).href);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test("監視22銘柄: the tile hover frame applies only on a device that can hover; the tiles' other looks are unchanged", () => {
  const css = read("app/research/companies/company-directory.module.css");
  // No bare hover rule is left outside the hover media query (a phone would keep it on the tile under the last tap).
  const outside = css.replace(/@media\(hover:hover\)\{\.tiles a:hover\{[^}]*\}\}/, "");
  assert.doesNotMatch(outside, /\.tiles a:hover/);
  assert.match(css, /@media\(hover:hover\)\{\.tiles a:hover\{border-color:#c3ac786e;background:#202623\}\}/);
  // The resting tile, the keyboard focus ring and the 新着 edge stay exactly as they were.
  assert.match(css, /\.tiles a\{box-sizing:border-box;min-width:0;min-height:48px;display:grid;gap:2px;padding:7px 10px;border:1px solid #81928a26;border-radius:7px;background:#0c131a;text-decoration:none\}/);
  assert.match(css, /\.tiles a:focus-visible\{outline:2px solid #d9bd7c;outline-offset:3px\}/);
  assert.match(css, /\.tiles a:has\(\.freshTag\)\{border-color:rgba\(255,255,255,\.10\);box-shadow:inset 3px 0 0 rgba\(93,255,180,\.75\)\}/);
  // Nothing in the data marks ANET: the tile markup has no per-ticker class or state.
  assert.doesNotMatch(read("app/research/companies/company-directory.tsx"), /ANET/);
});

test("home title: EN is one short line with the highlighted first word; JA and the font sizes are unchanged", () => {
  const hero = read("app/research/home-hero.tsx");
  assert.match(hero, /<><em>Next<\/em> for US stocks\?<\/>/);
  assert.doesNotMatch(hero, /What’s next<\/em> for US stocks/);
  assert.match(hero, /<>米国株の変化を、<em>先読み<\/em>する。<\/>/);
  const css = read("app/research/home-hero.module.css");
  // No squeezing (owner): the title sizes and spacing are what they were before the fix.
  assert.match(css, /\.ja\{font-size:min\(31px,calc\(\(100vw - 36px\) \/ 15\.6\)\);white-space:nowrap;letter-spacing:0\}/);
  assert.match(css, /\.en\{font-size:min\(30px,calc\(\(100vw - 36px\) \/ 11\)\);letter-spacing:0\}/);
  assert.match(css, /\.hero h1\{margin:4px 0 0;font-weight:800;line-height:1\.3;color:#eef2f8\}/);
});

test("Theme Ranking basis line: the 1D unit is short in EN and JA; the other periods and the date are unchanged", async () => {
  const { BasisLine } = await bundle("app/research/themes/parts.tsx", "parts");
  const line = (asOf, period, ja, fetchedAt = 0) => text(renderToStaticMarkup(React.createElement(BasisLine, { data: { stocks: [], asOf, fetchedAt, marketOpen: false, validUntil: 0 }, period, ja })));
  // The longest dates (owner: "Wed, Sep 30"; JA 12/30).
  assert.equal(line("2026-09-30", "1d", false), "As of the close on Wed, Sep 30 · 1D change");
  assert.equal(line("2026-12-16", "1d", false), "As of the close on Wed, Dec 16 · 1D change");
  assert.equal(line("2026-12-30", "1d", true), "12/30(水) の終値時点 ・ 前営業日比");
  for (const [period, en, ja] of [["1w", "1W", "1週間"], ["1m", "1M", "1ヵ月"], ["3m", "3M", "3ヵ月"], ["6m", "6M", "6ヵ月"], ["ytd", "YTD", "年初来"], ["1y", "1Y", "1年"]]) {
    assert.equal(line("2026-09-30", period, false), `As of the close on Wed, Sep 30 · ${en} change`);
    assert.equal(line("2026-12-30", period, true), `12/30(水) の終値時点 ・ ${ja}の騰落`);
  }
  // During the session the same short unit follows the read time (Mon Nov 30, 10:45 ET).
  const live = Date.parse("2026-11-30T15:45:00Z");
  assert.equal(line("2026-11-30", "1d", false, live), "As of 10:45 ET (market open) · 1D change");
  assert.equal(line("2026-11-30", "1d", true, live), "00:45 JST 時点（取引中） ・ 前営業日比");
  // No squeezing: the line's size is what it was.
  assert.match(read("app/research/themes/themes.module.css"), /\.basis \{ margin:12px 2px 0; color:#aab6c4; font-size:13px; line-height:1\.6; \}/);
});
