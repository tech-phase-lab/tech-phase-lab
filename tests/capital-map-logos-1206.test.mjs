import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Dec 6 (production): Garmin (GRMN) showed 「GR」 on the Capital Map. Its only logo in both sources is the GARMIN wordmark (6.6:1), wider than the
// 5:1 the pipeline kept; 18 other U.S. holdings had the same cause (Lumentum, LITE, keeps its letters: its faint thin wordmark is not readable). Each tile was checked by eye and is listed in WIDE_US (normalize_logos.py).
const WIDE = "AGMB BAX BLK COO EVRG FERG GLW GRMN HEI HON JBL KHC OMC TDG TER TXT UMC WSO XEL".split(" ");

test("Garmin and the other wide-wordmark U.S. holdings have their tile", () => {
  for (const ticker of WIDE) {
    assert.ok(STOCK_LOGOS.has(ticker), ticker);
    assert.ok(existsSync(new URL(`../public/logos/${ticker}.png`, import.meta.url)), `${ticker}.png`);
  }
  const script = read("scripts/logos/normalize_logos.py");
  assert.match(script, new RegExp(`WIDE_US = set\\("${WIDE.join(" ")}"\\.split\\(\\)\\)`));
  assert.match(script, /^WORDMARK, WIDE_PAD = 5\.0, 5/m, "every other U.S. ticker keeps the 5:1 limit");
});
