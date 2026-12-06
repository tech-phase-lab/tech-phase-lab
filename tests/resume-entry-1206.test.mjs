// Owner, Dec 6: every "subscribe" or "continue PRO" entry point leads to the PRO page's sign-up card (card / PayPal chooser, gold
// consent row, 「申し込む」); the old 「PROにアップグレード」 sheet is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { JOIN_HREF } from "../lib/research/pro-join.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function files(dir) { return readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : []; }); }

test("join links, the PRO introduction's card and 「PROを続ける」 all open /research/pro", () => {
  assert.equal(JOIN_HREF, "/research/pro");
  assert.match(read("../app/research/plan-cards.tsx"), /<ProOfferCard ja=\{ja\} href="\/research\/pro" cardCheck>/);
  assert.match(read("../app/research/account/account-view.tsx"), /href="\/research\/pro" prefetch=\{false\} data-keep-pro=""/);
  // Older ?upgrade=1 links are still redirected to the PRO page.
  assert.match(read("../app/research/account/page.tsx"), /redirect\(`\/research\/pro/);
});

test("nothing in the app opens the old sheet any more", () => {
  for (const file of files("app")) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /UpgradeSheet|PROにアップグレード|\/research\/account\?upgrade=1"/, file);
  }
});
