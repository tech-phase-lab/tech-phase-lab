import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chainBoxNames, chainBoxWord, chainDataFor, chainTickers, chainWithListing, chainNodeLabel } from "../lib/research/chain-map-data.ts";
import { isUsListedTicker } from "../lib/research/us-listed-tickers.ts";

// Owner, Dec 14 (iPhone: IREN, CRC, CRDO maps): 「Lenovo Group」「Gigabyte Technology」「エアラ・エナジー」「ベリー・コーポレーション」「京元電子(KYEC)」
// 「Sigurd Microelectronics」「BizLink Technology」 ran out of their boxes. 「2行にするか略して書くべき」: a long name is written short, or on two lines,
// and the box keeps its size. A browser check over every map (1,456 maps, JA and EN) found 4,542 boxes in 1,107 maps running out at 390px
// before, and none of 71,074 boxes at 360/390/430px after; every box kept its width and height.
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/research/stocks/stock-chain-map.module.css"), tsx = read("app/research/stocks/stock-chain-map.tsx");

test("a long name has the short forms the owner named, longest first", () => {
  const first = name => chainBoxNames(name).slice(1);
  assert.deepEqual(first("Lenovo Group"), ["Lenovo"]);
  assert.deepEqual(first("Gigabyte Technology"), ["Gigabyte"]);
  assert.equal(first("京元電子(KYEC)")[0], "KYEC");
  assert.equal(first("King Yuan Electronics (KYEC)")[0], "KYEC");
  assert.deepEqual(first("Sigurd Microelectronics"), ["Sigurd"]);
  assert.deepEqual(first("BizLink Technology"), ["BizLink"]);
  assert.deepEqual(first("エアラ・エナジー"), ["エアラ"]);
  assert.deepEqual(first("ベリー・コーポレーション"), ["ベリー"]);
  assert.deepEqual(first("Berry Corporation"), ["Berry"]);
  // A word that says nothing alone is never the whole box: "Bank of America" stays whole (on two lines if it must).
  assert.deepEqual(chainBoxNames("Bank of America"), ["Bank of America"]);
  assert.equal(chainBoxWord("Bank of America"), null);
  assert.ok(!chainBoxNames("ユナイテッド・イメージング").includes("ユナイテッド"));
  assert.equal(chainBoxWord("ユナイテッド・イメージング"), null);
  // The first word alone is a last resort, kept apart from the forms.
  assert.equal(chainBoxWord("アクシス・コミュニケーションズ"), "アクシス");
  assert.equal(chainBoxWord("2-10 Home Buyers Warranty"), null);
  assert.deepEqual(chainBoxNames("1847 Holdings"), ["1847 Holdings"]);
});

test("every company shown by name in every map starts with its full name and has no empty form", () => {
  for (const ticker of chainTickers()) {
    const data = chainWithListing(chainDataFor(ticker), isUsListedTicker);
    for (const company of data.companies) for (const lang of ["ja", "en"]) {
      if (company.listed !== false) continue;
      const forms = chainBoxNames(chainNodeLabel(company, lang));
      assert.equal(forms[0], chainNodeLabel(company, lang), `${ticker} ${company.id}`);
      assert.ok(forms.every(form => form.trim().length > 0 && !/^[\s・,.&-]|[\s・,&-]$/.test(form)), `${ticker} ${company.id} ${forms}`);
    }
  }
});

test("the boxes keep their size; the name fits by its form, two lines or a smaller size, measured against the box itself", () => {
  assert.match(css, /\.chips \{ display: grid; grid-template-columns: repeat\(auto-fill, 74px\); gap: 8px; \}/);
  assert.match(css, /padding: 4px 11px; min-width: 74px;/);
  assert.match(css, /\.chips > \.chip:has\(> b\[data-name\]\) \{ padding-inline: 7px; \}/);
  assert.match(css, /\.chip small \{ font-size: 10\.5px; color: var\(--muted\); \}/);
  assert.doesNotMatch(css, /text-overflow|line-clamp/);
  const fit = tsx.slice(tsx.indexOf("function fitChipNames"), tsx.indexOf("/** `sample`:"));
  assert.match(fit, /chip\.clientWidth - parseFloat\(box\.paddingLeft\) - parseFloat\(box\.paddingRight\)/);
  assert.doesNotMatch(fit, /label\.scrollWidth > label\.clientWidth/);
  // Two lines take the height of the one line and the gap above it, so the row does not grow.
  assert.match(fit, /label\.style\.height = `\$\{height\}px`/);
  assert.match(css, /b\[data-two\] \{ margin-top: 0; line-height: 1\.1; white-space: normal;/);
  // One line ends before the tone dots, as a ticker does.
  assert.match(fit, /two \? room : room - dotsRoom/);
});

test("the tapped company's card uses its full width under the heading; only the heading leaves room for ×", () => {
  assert.doesNotMatch(css, /\.picked \.it \{ padding-right/);
  assert.match(css, /\.picked \.itHead \{ padding-right: 24px; \}/);
  assert.match(css, /\.close \{ position: absolute; top: 6px; right: 6px; z-index: 1; width: 28px; height: 28px;/);
});
