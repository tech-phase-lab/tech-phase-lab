import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const view = readFileSync(new URL("../app/research/notification-page-view.tsx", import.meta.url), "utf8");

test("price-target alerts name what is covered (owner copy, Nov 29)", () => {
  // Covered: the large-cap list (S&P 100, Nasdaq-100 and the monitored stocks, scripts/research/price_target_universe.json) and the
  // roster companies; every one of the 22 monitored stocks is in it.
  assert.match(view, /t\("目標株価の変更", "Price target changes"\), t\("監視22銘柄を含む主要な大型株が対象", "Major large caps, including our 22 monitored stocks"\)/);
  assert.doesNotMatch(view, /主要AI株の多くが対象|Most major AI stocks are covered/);
});

test("the 22 monitored stocks are all in the price-target universe", () => {
  const universe = new Set(JSON.parse(readFileSync(new URL("../scripts/research/price_target_universe.json", import.meta.url), "utf8")).tickers);
  for (const ticker of "MU,SKHY,SNDK,NBIS,NVDA,AMD,AVGO,ARM,TSM,ASML,MRVL,ANET,CRDO,CRWV,VRT,GEV,PLTR,MSFT,BE,GOOGL,LITE,ALAB".split(",")) assert.ok(universe.has(ticker), ticker);
});
