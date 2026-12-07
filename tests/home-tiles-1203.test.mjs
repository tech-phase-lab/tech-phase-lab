// Owner pack home-tiles-1203: FREE and PRO get different home tool grids.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const home = read("app/research/home-tools.tsx");
const css = read("app/research/home-tools.module.css");
const pro = home.split("<nav className={`${styles.grid} ${styles.proGrid}`}")[1].split("</nav>")[0];
const free = home.split("<nav className={styles.grid}")[1].split("</nav>")[0];
const hrefs = block => [...block.matchAll(/<Link href="([^"]+)"/g)].map(match => match[1]);

test("owner accounts always get the PRO grid, whatever plan the check reports", () => {
  assert.match(home, /const ownerAccount = useOwnerAccount\(\);/);
  assert.match(home, /const proTiles = ownerAccount \|\| plan === "pro" \|\|/);
  assert.match(home, /\{proTiles \? <nav className=\{`\$\{styles\.grid\} \$\{styles\.proGrid\}`\}/);
  const entitlements = read("lib/membership/entitlements.ts");
  assert.match(entitlements, /return userId === OWNER_ACCOUNT_ID \|\| userId === PRODUCTION_OWNER_ACCOUNT_ID;/);
});

test("FREE sees only FREE tools, in the pack's order, and no PRO-only tile", () => {
  assert.deepEqual(hrefs(free), ["/research/calendar", "/research/radar", "/research/capital-map", "/research/share-board"]);
  for (const name of ["決算", "経済指標", "財務", "レーダー", "資本", "マップ", "シェア", "ボード", "今週の予定を確認", "企業の体力をチェック", "運用会社・ETFの投資先", "SNSに貼れる株価ボード", "Market calendar", "Financial Radar", "Capital Map", "Share Board"]) assert.ok(free.includes(name), name);
  assert.doesNotMatch(free, /themes|monitored-companies|whales|treasure-hunt|テーマランキング|監視22銘柄|クジラ|トレジャー|proGrid/);
});

test("PRO gets six identical tiles in the pack's order, icon and two-line name only", () => {
  assert.deepEqual(hrefs(pro), ["/research/calendar", "/research#monitored-companies", "/research/themes", "/research/capital-map", "/research/whales", "/research/treasure-hunt"]);
  // Owner, Dec 7: the English names sit on two lines too, every tile alike.
  const names = [...pro.matchAll(/tileName\("([^"]+)", "([^"]+)", "([^"]+)", "([^"]+)"\)/g)].map(match => match.slice(1));
  assert.deepEqual(names, [["決算", "経済指標", "Market", "Calendar"], ["監視", "22銘柄", "22 Tracked", "Stocks"], ["テーマ", "ランキング", "Theme", "Ranking"], ["資本", "マップ", "Capital", "Map"], ["クジラの", "足あと", "Whale", "Tracks"], ["トレジャー", "ハント", "Treasure", "Hunt"]]);
  assert.doesNotMatch(pro.replace(/\{\/\*[^]*?\*\/\}/g, ""), /<small|className=\{styles\.(?!icon)|👑|PRO|badge/i);
  assert.match(css, /\.grid\.proGrid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);grid-auto-rows:1fr\}/);
  assert.match(css, /linear-gradient\(125deg,#15191c,#0d151c 65%,#11181f\);border:1px solid #7a694b80;border-radius:14px/);
  assert.match(css, /\.grid\.proGrid \.icon\{font-size:22px/);
  assert.match(css, /font-size:12px;line-height:1\.35;font-weight:700;letter-spacing:0;color:#f3e2b8/);
});
