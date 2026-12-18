import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { comparisonCatalog } from "../lib/research/comparison-catalog.ts";

const providers = JSON.parse(fs.readFileSync(new URL("../lib/research/providers.json", import.meta.url)));
const byTicker = Object.fromEntries(comparisonCatalog.map(c => [c.ticker, c]));

test("Dec 8: comparison-only names are suggested without joining the monitor roster", () => {
  const added = ["SMCI", "CIEN", "WDC", "SNPS", "CDNS", "NET", "DDOG", "APP", "TXN", "ADI"];
  for (const ticker of added) {
    assert.ok(byTicker[ticker]?.name, ticker);
    // Dec 18: SMCI, CIEN, SNPS and CDNS joined providers.json for the Research Note only (scope "notes"), not the monitor roster.
    assert.ok(!providers.some(p => p.ticker === ticker && p.scope !== "notes"), `${ticker} stays out of the monitor roster`);
  }
  const roster = providers.filter(p => p.scope !== "notes");
  assert.equal(comparisonCatalog.length, roster.length + added.length);
  assert.equal(new Set(comparisonCatalog.map(c => c.ticker)).size, comparisonCatalog.length);
});

test("Dec 8: software, semiconductor equipment and large platforms share a peer group and its caution", () => {
  const groups = { software: ["CRWD", "PANW", "NOW", "SNOW", "CRM", "ADBE", "NET", "DDOG"], equipment: ["AMAT", "LRCX", "KLAC", "ASML"], platform: ["META", "AMZN", "AAPL"] };
  for (const [peer, tickers] of Object.entries(groups)) {
    const cautions = new Set(tickers.map(t => byTicker[t].caution.ja));
    assert.equal(cautions.size, 1, peer);
    for (const t of tickers) {
      assert.equal(byTicker[t].peer, peer, t);
      assert.ok(byTicker[t].caution.ja.length <= 60 && byTicker[t].caution.en.length <= 110, `${t}: same length as the existing copy`);
    }
    assert.notEqual(byTicker[tickers[0]].caution.ja, byTicker.DELL.caution.ja, `${peer} has its own caution, not the general one`);
  }
  assert.equal(byTicker.MU.caution.ja, byTicker.SKHY.caution.ja);
});
