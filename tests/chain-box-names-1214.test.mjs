import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chainBoxInitials, chainBoxNames, chainBoxWord } from "../lib/research/chain-box-names.ts";
import { chainDataFor, chainTickers, chainWithListing, chainNodeLabel } from "../lib/research/chain-map-data.ts";
import { isUsListedTicker } from "../lib/research/us-listed-tickers.ts";

// Owner, Dec 14 (iPhone: IREN, CRC, CRDO maps): 「Lenovo Group」「Gigabyte Technology」「エアラ・エナジー」「ベリー・コーポレーション」「京元電子(KYEC)」
// 「Sigurd Microelectronics」「BizLink Technology」 ran out of their boxes; the box keeps its size. Dec 15: text is never set smaller, so a long name is
// written short at the usual size (two lines of it do not fit the box). A browser check over every map (1,456 maps, JA and EN, 360/390/430px, 71,074
// boxes) found no box running out and every name at 10.5px.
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
  assert.deepEqual(chainBoxNames("1847 Holdings"), ["1847 Holdings", "EFSH"]);
  // A name with no form that fits has its ticker or a short name it is known by (owner, Dec 15: never set smaller).
  assert.equal(chainBoxNames("thyssenkrupp")[1], "TKA");
  assert.equal(chainBoxNames("フォルクスワーゲン")[1], "VW");
  assert.equal(chainBoxWord("EssilorLuxottica"), "Essilor");
  assert.equal(chainBoxInitials("Federal Home Loan Bank of Atlanta"), "FHLBA");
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

test("the boxes keep their size and a name is never set smaller or on two lines: it is written short (owner, Dec 15)", () => {
  assert.match(css, /\.chips \{ display: grid; grid-template-columns: repeat\(auto-fill, 74px\); gap: 8px; \}/);
  assert.match(css, /padding: 4px 11px; min-width: 74px;/);
  assert.match(css, /\.chips > \.chip:has\(> b\[data-name\]\) \{ padding-inline: 7px; \}/);
  assert.match(css, /\.chip small \{ font-size: 10\.5px; color: var\(--muted\); \}/);
  assert.match(css, /b\[data-name\] \{ margin-top: 5px; font-size: 10\.5px; line-height: 1\.4; white-space: nowrap; overflow-wrap: normal; \}/);
  assert.doesNotMatch(css, /text-overflow|line-clamp|data-two/);
  const fit = tsx.slice(tsx.indexOf("function fitChipNames"), tsx.indexOf("  // A ticker that runs into the tone dots"));
  // Measured against the box's own inside width; the name's size, line height and lines are never touched.
  assert.match(fit, /chip\.clientWidth - parseFloat\(box\.paddingLeft\) - parseFloat\(box\.paddingRight\)/);
  assert.match(fit, /<= room \+ 0\.25/);
  assert.doesNotMatch(fit, /fontSize|lineHeight|style\.height|dataset\.two/);
});

test("the tapped company's card uses its full width under the heading; only the heading leaves room for ×", () => {
  assert.doesNotMatch(css, /\.picked \.it \{ padding-right/);
  assert.match(css, /\.picked \.itHead \{ padding-right: 24px; \}/);
  assert.match(css, /\.close \{ position: absolute; top: 6px; right: 6px; z-index: 1; width: 28px; height: 28px;/);
});

test("a box never says the same thing on both lines (owner, Dec 15: 「2つ同じなら1つでよくね？」)", () => {
  assert.match(tsx, /function boxSub\(label: string, short: string \| undefined, full: string \| undefined\)/);
  assert.match(tsx, /\{sub \? <small title=\{ja \? company\.sub : company\.sub_en\}>\{sub\}<\/small> : <small aria-hidden="true">\{"\\u00a0"\}<\/small>\}/);
});
