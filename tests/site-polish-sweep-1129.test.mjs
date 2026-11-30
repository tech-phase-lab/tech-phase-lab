// Site sweep on production (Nov 29): pages that looked unfinished or broken.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarEvents } from "../lib/research/calendar.ts";
import { SITE_TICKERS, tickerAllowed } from "../lib/research/market-guard.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("old index pages open the tracking ETF instead of asking for index symbols that return other securities", () => {
  const page = read("../app/research/market/index/[id]/page.tsx");
  assert.match(page, /redirect\(`\/research\/quote\/\$\{index\.symbol\}`\)/);
  assert.doesNotMatch(page, /QuoteDetail|"(DJI|NDX|SPX)"/);
  for (const symbol of ["DIA", "QQQ", "SPY"]) { assert.ok(SITE_TICKERS.has(symbol), symbol); assert.equal(tickerAllowed(symbol, "anonymous", "light", null), true, symbol); }
});

test("RESOLUTE settings opens in the language a link names (?lang=en), like the other RESOLUTE screens", () => {
  const screen = read("../app/resolute/settings/screen.tsx");
  assert.match(screen, /new URLSearchParams\(window\.location\.search\)\.get\("lang"\)/);
  assert.match(screen, /if \(value\.locale && !asked\.current && recall\("locale"\) === undefined\) setViewLocale\(value\.locale\);/);
});

test("calendar: English indicator titles name the month, never a raw 2026-11", () => {
  const economic = calendarEvents.filter(event => event.kind === "economic");
  assert.ok(economic.length > 10);
  for (const event of economic) assert.doesNotMatch(event.title.en, /\(20\d\d-\d\d\)/, event.id);
  assert.equal(calendarEvents.find(event => event.id === "pce-2026-11")?.title.en, "U.S. PCE price index (November)");
});

test("home tiles (English) and the US stock basics menu", () => {
  assert.match(read("../app/research/home-tools.module.css"), /\.grid strong:lang\(en\)\{white-space:normal\}/);
  assert.equal(read("../app/research/learn/styles.module.css").match(/\.localNav\{[^}]*\}\.localNav a\{[^}]*\}/)?.[0],
    read("../app/research/faq/styles.module.css").match(/\.localNav\{[^}]*\}\.localNav a\{[^}]*\}/)?.[0]);
  assert.match(read("../app/research/capital-map/capital-map.module.css"), /\.changeHead input \{[^}]*color-scheme:dark;/);
});

test("headings that broke a word over two lines keep phrases together", () => {
  assert.match(read("../app/research/themes/themes.module.css"), /\.lock h2 \{[^}]*word-break:auto-phrase; text-wrap:balance;/);
  assert.match(read("../app/research/account/account.module.css"), /\.page \.nudgeText b\{[^}]*word-break:auto-phrase;text-wrap:balance\}/);
  assert.match(read("../app/research/account/account.module.css"), /\.page \.resSub:lang\(en\)\{white-space:normal;/);
});
