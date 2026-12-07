// Pre-launch QA, Dec 5 (FREE and signed-out view): the English first screen drawn in English,
// no session word before the board has its clock, the PRO map's source list hidden from FREE readers (owner and PRO keep it), and the
// capital map's holdings under their usual names.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { serverResearchLanguage, RESEARCH_LANGUAGE_COOKIE } from "../lib/research/research-language-cookie.ts";
import { capitalHoldingName, capitalIssuerName } from "../lib/research/capital-holding-names.ts";
import { plainSourceLabel } from "../lib/research/source-label.ts";
import introductions from "../lib/research/company-introductions.data.json" with { type: "json" };

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the research pages are drawn in the reader's language from the first screen", () => {
  assert.equal(RESEARCH_LANGUAGE_COOKIE, "tp-research-lang");
  assert.equal(serverResearchLanguage("en", "ja-JP,ja;q=0.9"), "en");
  assert.equal(serverResearchLanguage("ja", "en-US"), "ja");
  assert.equal(serverResearchLanguage(undefined, "en-US,en;q=0.9"), "en");
  assert.equal(serverResearchLanguage(undefined, "ja-JP,en;q=0.8"), "ja");
  assert.equal(serverResearchLanguage(undefined, null), "ja");
  assert.equal(serverResearchLanguage("fr", ""), "ja");
  const layout = read("app/research/layout.tsx");
  assert.match(layout, /serverResearchLanguage\(cookieStore\.get\(RESEARCH_LANGUAGE_COOKIE\)\?\.value, headerList\.get\("accept-language"\)\)/);
  assert.match(layout, /<ResearchLanguageProvider initial=\{lang\}>/);
  const hook = read("app/research/use-research-language.ts");
  assert.match(hook, /useSyncExternalStore\(subscribe, snapshot, \(\) => serverLang\)/);
  assert.match(hook, /writeResearchLanguageCookie\(value\);/);
});

test("the market board shows no session word before it has its clock", () => {
  const board = read("app/research/price/market-board.tsx");
  assert.match(board, /if \(now === null\) return <span className=\{styles\.clock\} aria-hidden="true">/);
  assert.match(board, /const phase = now === null \? null : marketPhase\(new Date\(now\)\)/);
  // Owner, market-board-1207 §1: the line under the cards only during the pre-market / after-hours session (none before the clock).
  assert.match(board, /if \(now === null \|\| \(phase !== "pre" && phase !== "post"\)\) return null;/);
  assert.ok(!board.includes("marketPhase(new Date(now ?? 0))"));
});

test("the PRO map's source list is hidden from FREE readers; NVDA, PRO members and the owner keep it", () => {
  const list = read("app/research/stocks/source-list.tsx");
  assert.match(list, /const hidden = !!gatedRoot && gatedRoot !== FREE_SAMPLE_TICKER && !\(plan === "pro" \|\| ownerAccount \|\| ownerRole\);/);
  assert.match(list, /\{!hidden && <SourceList /);
  assert.match(read("app/research/stocks/company-introduction.tsx"), /gatedRoot=\{network\?\.chained \? network\.root : undefined\}/);
  assert.match(read("app/research/stocks/market-workspace.tsx"), /gatedRoot=\{network\.chained \? network\.root : undefined\}/);
});

test("capital map holdings show their usual names, not SEC capitals", () => {
  assert.equal(capitalHoldingName("OCCIDENTAL PETE CORP", "OXY"), "Occidental Petroleum");
  assert.equal(capitalHoldingName("AMERICAN EXPRESS CO", "AXP"), "American Express");
  assert.equal(capitalHoldingName("NEW YORK TIMES CO MTN BE", "NYT"), "New York Times");
  assert.equal(capitalHoldingName("ALLY FINL INC", "ALLY"), "Ally Financial");
  assert.equal(capitalIssuerName("STATE STR SPDR S&P 500 ETF T"), "State Street SPDR S&P 500 ETF Trust");
  assert.equal(capitalIssuerName("ISHARES TR"), "iShares Trust");
  assert.equal(capitalIssuerName("BARRICK MNG CORP"), "Barrick Mining");
  assert.equal(capitalHoldingName("Bank of America", "BAC"), "Bank of America");
  assert.match(read("lib/research/capital-map-data.ts"), /name: capitalHoldingName\(row\.name, listedOutsideUs\(row\.securityId\) \? null : row\.ticker\)/);
});

test("no member sees the reviewers' English check memos in a source name", () => {
  const url = "https://www.garmin.com/en-US/";
  assert.equal(plainSourceLabel("Garmin official product / disclosure / listing scope; checked October17,2026", url), "Garmin");
  assert.equal(plainSourceLabel("NVIDIA / LITE · official disclosure reviewed October 18, 2026", url), "NVIDIA");
  assert.equal(plainSourceLabel("Spotify official product / listing; checked October 17, 2026", url), "Spotify");
  assert.equal(plainSourceLabel("CHKP / Microsoft — primary relationship source; checked October 17, 2026", url), "CHKP / Microsoft");
  assert.equal(plainSourceLabel("AMD FY2025 annual disclosure; manufacturing scope independently read October17,2026", url), "AMD FY2025 annual disclosure");
  assert.equal(plainSourceLabel("Official commercial disclosure; checked October 17, 2026", url), "garmin.com");
  assert.equal(plainSourceLabel("FY2025 Form 10-K · Business / Risk factors", url), "FY2025 Form 10-K · Business / Risk factors");
  // Every label in the company profiles comes out without a check date or memo words.
  for (const company of introductions) for (const source of company.sources) {
    const shown = plainSourceLabel(source.label, source.url);
    assert.ok(!/(?:checked|reviewed|read) (?:January|February|March|April|May|June|July|August|September|October|November|December)/i.test(shown), shown);
    assert.ok(!/listed identity|listing scope|official product scope/i.test(shown), shown);
  }
  assert.match(read("app/research/stocks/source-list.tsx"), /\{plainSourceLabel\(block\.label, block\.url\)\}/);
  assert.match(read("app/research/stocks/company-network.tsx"), /\{plainSourceLabel\(source\.label, source\.url\)\}/);
});

test("the 404 page is mint for FREE and signed-out readers; PRO and the owner keep the yellow", () => {
  assert.match(read("app/not-found.tsx"), /<script dangerouslySetInnerHTML=\{\{ __html: memberHintBoot \}\} \/><NotFoundView \/>/);
  const css = read("app/not-found.module.css");
  assert.match(css, /:global\(html:not\(\[data-member-hint\]\)\) \.home \{ background: #5de0b0; color: #05281d; \}/);
  assert.match(css, /\.home \{\n[^}]*background: #fbbf24;/);
});
