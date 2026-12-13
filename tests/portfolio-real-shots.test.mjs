import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractJson, normalizeParsed, reconcile, nameMismatch, PARSE_PROMPT, tilesPrompt } from "../lib/portfolio/parse.ts";
import { planTiles, isTall, MAX_TILES, TILE_MAX_HEIGHT, TILE_MAX_WIDTH } from "../lib/portfolio/tiles.ts";
import { SHOTS, SBI_ROWS } from "./fixtures/portfolio-real-shots.mjs";

// Dec 9 2026: real broker screenshots read on production (results: 円の取得単価が全部捨てられる、HPE→HPQ・SNDU→SNDK・SPCX→SPXC、
// 時価評価額を株価と読んで誤った不一致警告、社名の無い画面が「楽天証券」、縦長が 318×1600 に縮む). Each picture's expected outcome after the fix:
//   7.jpg     取り込み元 その他。円の取得単価は円のまま完全行に (NVDA 特定+NISA は 315株)。画面の為替(160.85)はいまの為替なので、ドルに直さない
//             (12/9 指示書 B)。PLTR は 149株・取得単価は空欄。SNDK(TRex…)と SPXC は要確認でティッカーの確認を求める。為替が読めなくても同じ。
//   7-top.jpg HPQ は「HPE のようです」と要確認。ほかは円の取得単価のまま完全行。
//   5.jpg     6行とも完全行。誤った不一致警告は出さない。取得平均が端で切れていることを知らせる。取り込み元 その他。
//   4.jpg     5行とも正しく、警告なし。取り込み元 その他。
//   6.jpg / 3.jpg  ティッカーだけ。株数・取得単価は空欄。「この画面には株数と取得単価が出ていません」の1文だけ。
//   取得日: 画面に日付が無いので、どの画像でも空欄 (今日の日付を入れない)。取得時の為替: 7.jpg の参考為替レート 160.85 も、4.jpg の換算レート 104.62 も、
//             いまの為替なので入れない。行に「取得時為替」のように書かれたレートだけを入れる。
const read = id => { const parsed = normalizeParsed(extractJson(SHOTS[id])); return { parsed, mismatch: reconcile(parsed) }; };
const close = (a, b, tolerance = 1e-3) => Math.abs(a - b) <= tolerance;
const byTicker = (rows, ticker) => rows.filter(row => row.ticker === ticker);

test("7.jpg: yen costs stay in yen; the screen's own rate (160.85) is today's rate and never makes a dollar cost (12/9 B)", () => {
  const { parsed, mismatch } = read("7");
  const aapl = byTicker(parsed.holdings, "AAPL")[0];
  assert.equal(aapl.avgCostUsd, undefined, "no dollar cost from today's rate");
  assert.equal(aapl.avgCostJpy, 54624);
  assert.equal(aapl.avgCostFx, undefined, "the 参考為替レート is today's rate, not the rate at purchase");
  assert.equal(aapl.boughtOn, undefined, "no purchase day on the screen");
  assert.equal(aapl.shares, 20);
  assert.ok(parsed.warnings.some(w => /^AAPL・CRWD・.*は、取得単価が円で表示されていたため、円の取得単価のまま登録します。損益は円で出します。$/.test(w)));
  assert.ok(!parsed.warnings.some(w => /ドルに直しました|いまの為替なので/.test(w)));
  assert.ok(!parsed.warnings.some(w => /平均取得価額\(ドル\)を読み取れませんでした/.test(w)), "no row asks for a cost that the screen showed in yen");
  assert.ok(!parsed.warnings.some(w => /円の値を読んだかもしれません/.test(w)));
  assert.equal(mismatch, null);
  // Every row of the screen is there: 16 complete (SNDK twice: サンディスク and the TRex fund) and PLTR waiting for its NISA cost.
  assert.deepEqual(parsed.holdings.map(h => h.ticker), ["AAPL", "CRWD", "GOOGL", "HPE", "JPM", "MSTR", "MU", "NBIS", "NVDA", "SKHY", "SNDK", "SNDK", "SOXL", "SPXC", "TSLA", "TSM"]);
  assert.deepEqual(parsed.incomplete.map(r => [r.ticker, r.shares, r.avgCostUsd]), [["PLTR", 149, null]]);
});

test("7.jpg: 特定 and NISA rows of one ticker add up, also when one of them is missing its cost", () => {
  const { parsed } = read("7");
  const nvda = byTicker(parsed.holdings, "NVDA");
  assert.equal(nvda.length, 1);
  assert.equal(nvda[0].shares, 315);
  assert.equal(nvda[0].avgCostUsd, undefined);
  assert.ok(close(nvda[0].avgCostJpy, (55 * 33186 + 260 * 8252) / 315, 0.01), "weighted yen cost");
  assert.ok(parsed.warnings.some(w => /NVDA: 口座ごとの行\(特定・NISA\)を合計しました/.test(w)));
  // PLTR: 40 (特定, ¥29,951) + 109 (NISA, cost cut off) → 149 shares, cost left empty with a note, never a half-known average.
  const pltr = byTicker(parsed.incomplete, "PLTR");
  assert.equal(pltr.length, 1);
  assert.deepEqual([pltr[0].shares, pltr[0].avgCostUsd, pltr[0].avgCostJpy], [149, null, undefined]);
  assert.ok(parsed.warnings.some(w => /PLTR: 取得単価を読めない行があるため、平均取得価額は空けています/.test(w)));
  assert.deepEqual(parsed.order.filter(t => t === "NVDA" || t === "PLTR"), ["NVDA", "PLTR"], "one place in the screen order each");
});

test("7.jpg without the rate: the same yen rows as with it, one clear note, and 特定+NISA rows still add up", () => {
  const { parsed } = read("7-no-rate");
  assert.deepEqual(parsed.holdings.map(h => h.ticker), read("7").parsed.holdings.map(h => h.ticker));
  const aapl = byTicker(parsed.holdings, "AAPL")[0];
  assert.deepEqual([aapl.shares, aapl.avgCostUsd, aapl.avgCostJpy], [20, undefined, 54624]);
  const nvda = byTicker(parsed.holdings, "NVDA");
  assert.equal(nvda.length, 1);
  assert.equal(nvda[0].shares, 315);
  assert.ok(close(nvda[0].avgCostJpy, (55 * 33186 + 260 * 8252) / 315, 0.01));
  assert.equal(byTicker(parsed.incomplete, "PLTR")[0].shares, 149);
  assert.ok(parsed.warnings.some(w => /^AAPL・CRWD・.*は、取得単価が円で表示されていたため、円の取得単価のまま登録します。/.test(w)));
  assert.ok(!parsed.warnings.some(w => /AAPL の平均取得価額\(ドル\)を読み取れませんでした/.test(w)));
});

test("7.jpg / 7-top.jpg: a ticker that does not fit the company name on its row is flagged, never merged or silently kept", () => {
  const { parsed } = read("7");
  const sndk = byTicker(parsed.holdings, "SNDK");
  assert.deepEqual(sndk.map(h => [h.name, h.shares, h.check ?? false]), [["サンディスク", 56, false], ["TRex 2倍 ロング SNDK...", 5000, true]], "the fund is not added to SanDisk");
  assert.ok(parsed.warnings.some(w => /SNDK: 銘柄名「TRex 2倍 ロング SNDK\.\.\.」の中の SNDK を読んだかもしれません。レバレッジ型/.test(w)));
  assert.equal(byTicker(parsed.holdings, "SPXC")[0].check, true);
  assert.ok(parsed.warnings.some(w => /SPXC: 銘柄名「スペース エクスプロレー\.\.\.」からは SPCX のようです/.test(w)));
  assert.equal(byTicker(parsed.holdings, "HPE")[0].check, undefined, "HPE read right: no flag");
  const top = read("7-top").parsed;
  assert.equal(byTicker(top.holdings, "HPQ")[0].check, true);
  assert.ok(top.warnings.some(w => /HPQ: 銘柄名「ヒューレット パッカード\.\.\.」からは HPE のようです/.test(w)));
  assert.equal(top.holdings.length, 6);
  assert.equal(top.holdings.filter(h => h.check).length, 1, "only HPQ");
});

test("the name check knows share classes, ADRs, cut-off names and unknown companies", () => {
  for (const [ticker, name] of [["HPE", "ヒューレット パッカード..."], ["SNDK", "サンディスク"], ["SPCX", "スペース エクスプロレー..."], ["SPCX", "スペースX(スペース…"], ["GOOG", "アルファベット C"],
    ["GOOGL", "アルファベット クラスA"], ["SKHY", "SK ハイニックス ADR"], ["TSM", "台湾セミコンダクター ADR"], ["MSTR", "ストラテジー Inc A"], ["NET", "クラウドフレア クラスA"],
    ["QNT", "クアンティスアム"], ["SOXL", "Direxion デイリー半導体..."], ["NIO", "NIO Inc"], ["TSLA", "TSLA"], ["AAOI", "アプライド・…"], ["NVDA", ""]])
    assert.equal(nameMismatch(ticker, name), null, `${ticker} ${name}`);
  assert.match(nameMismatch("HPQ", "ヒューレット パッカード..."), /HPE のようです/);
  assert.match(nameMismatch("SPXC", "スペース エクスプロレー..."), /SPCX のようです/);
  assert.match(nameMismatch("SNDK", "TRex 2倍 ロング SNDK..."), /レバレッジ型/);
  assert.match(nameMismatch("NVDA", "テスラ"), /TSLA のようです/);
});

test("5.jpg: 時価評価額 read as the price does not raise a false mismatch, and the cut-off costs are pointed out", () => {
  const { parsed, mismatch } = read("5");
  assert.deepEqual(parsed.holdings.map(h => [h.ticker, h.shares, h.avgCostUsd]), [["AVGO", 20, 345.5], ["GOOGL", 20, 293.5], ["NET", 20, 305], ["PANW", 20, 357.7], ["QNT", 200, 38.6], ["SPCX", 20, 130.6]]);
  assert.equal(mismatch, null, "production said 2,530,362ドル vs 4,677ドル");
  assert.deepEqual(parsed.screenPrices, {}, "a market value is never kept as a price per share");
  assert.ok(parsed.warnings.some(w => /^AVGO・GOOGL・NET・PANW・QNT・SPCX は、画面の端で数字が切れているかもしれません/.test(w)));
  assert.ok(!parsed.warnings.some(w => /のようです/.test(w)), "SPCX 「スペースX(スペース…」 fits");
  // Even without the cut flag, the market values are recognised and the check is not shown.
  const body = JSON.parse(SHOTS["5"]);
  const uncut = normalizeParsed({ ...body, holdings: body.holdings.map(({ cut, ...row }) => row) });
  assert.equal(reconcile(uncut), null);
  assert.equal(uncut.checkable, false);
});

test("5.jpg: with real prices per share the totals check still works (agrees, and catches a missing row)", () => {
  const prices = { AVGO: 339.72, GOOGL: 289.6, NET: 358, PANW: 442.57, QNT: 48.49, SPCX: 137.93 };
  const rows = JSON.parse(SHOTS["5"]).holdings.map(({ cut, ...row }) => ({ ...row, currentPriceUsd: prices[row.ticker] }));
  const all = normalizeParsed({ reportedGainUsd: 4677.4, holdings: rows });
  assert.equal(all.checkable, true);
  assert.equal(reconcile(all), null);
  assert.match(reconcile(normalizeParsed({ reportedGainUsd: 4677.4, holdings: rows.slice(0, 5) })), /合いません/);
});

test("4.jpg: every row right and quiet; the 換算レート is not used for dollar costs", () => {
  const { parsed, mismatch } = read("4");
  assert.deepEqual(parsed.holdings.map(h => [h.ticker, h.shares, h.avgCostUsd, h.avgCostFx]), [["NIO", 3911, 6.78, undefined], ["SNDL", 40177, 0.67, undefined], ["FCEL", 3851, 2.45, undefined], ["PLUG", 1386, 13.37, undefined], ["IDEX", 4358, 1.65, undefined]]);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(mismatch, null);
});

test("no broker name or logo on the screen: その他, not a guess (7, 7-top, 5, 4, 6 and 3)", () => {
  for (const id of ["7", "7-top", "5", "4", "6", "3"]) assert.equal(read(id).parsed.broker, "その他", id);
  assert.equal(normalizeParsed({ broker: "楽天証券", holdings: [] }).broker, "その他", "a broker without what was seen is a guess");
  assert.equal(normalizeParsed({ broker: null, brokerSeen: "SBI証券", holdings: [] }).broker, "SBI証券");
  assert.equal(normalizeParsed({ broker: "楽天証券", brokerSeen: "Rakuten", holdings: [] }).broker, "楽天証券");
  assert.equal(normalizeParsed({ broker: "SBI証券", brokerSeen: "  ", holdings: [] }).broker, "その他");
});

test("6.jpg and 3.jpg: tickers only, no numbers made up, and one message that the screen has no share counts", () => {
  for (const [id, tickers] of [["6", ["NVDA", "NFLX", "GOOGL", "AAPL", "MSFT", "CRWV"]], ["3", ["TSLA", "SOFI", "PLTR", "IONQ", "CRSP", "CRWV", "ASTS", "SPCX", "OKLO"]]]) {
    const { parsed, mismatch } = read(id);
    assert.deepEqual(parsed.holdings, [], id);
    assert.deepEqual(parsed.incomplete.map(r => [r.ticker, r.shares, r.avgCostUsd, r.avgCostJpy]), tickers.map(t => [t, null, null, undefined]), id);
    assert.equal(parsed.noNumbers, true, id);
    assert.deepEqual(parsed.warnings, ["この画面には株数と取得単価が出ていません。構成比や評価額だけの画面なので、ティッカーだけを読み取りました。株数と平均取得価額を入力するか、株数と取得単価が出ている保有銘柄の画面を取り込んでください。"], id);
    assert.equal(mismatch, null, id);
  }
});

test("the prompt: column roles, the printed ticker copied as it is, the broker only when seen, the screen's exchange rate, nothing computed", () => {
  for (const text of ["時価評価額・評価額・時価(株数×株価の金額)や評価損益は入れない", "現在値・現在価格・株価の列", "取得平均・平均取得単価・取得単価の列", "1文字ずつそのまま写す", "HPE を HPQ に、SPCX を SPXC に、SNDU を SNDK にしない",
    "「TRex 2倍 ロング SNDK…」の SNDK のような、銘柄名の中の英字はティッカーではない", "画面に会社名かロゴがはっきり見えるときだけ", "アプリの配色・並び方・画面の名前(残高照会、口座管理など)から推測しない",
    "fxRate は、画面に出ているドル円の為替レート", "構成比(%)や評価額から、株数や取得単価を計算しない", "その行の cut を true にする", "旧NISA"]) assert.ok(PARSE_PROMPT.includes(text), text);
  assert.match(tilesPrompt(3), /上から順に3枚に分けたもの/);
  assert.match(tilesPrompt(3), /重なった部分に写っている行は1回だけ返してください/);
});

test("tall screenshots are cut into overlapping slices (7.jpg 397×2000 → 3 slices at full width), others stay one picture", () => {
  assert.equal(isTall(397, 2000), true);
  const plan = planTiles(397, 2000);
  assert.equal(plan.width, 397, "never narrower than the screenshot (production sent 318 px)");
  assert.deepEqual(plan.tiles, [{ top: 0, height: 800 }, { top: 600, height: 800 }, { top: 1200, height: 800 }]);
  for (let i = 1; i < plan.tiles.length; i++) assert.ok(plan.tiles[i - 1].top + plan.tiles[i - 1].height - plan.tiles[i].top >= 0.12 * 800, "overlap");
  // An ordinary phone screenshot is one picture, as before.
  assert.deepEqual(planTiles(1179, 2556), { width: 738, height: 1600, tiles: [{ top: 0, height: 1600 }] });
  assert.deepEqual(planTiles(800, 600), { width: 800, height: 600, tiles: [{ top: 0, height: 600 }] });
  // A very long capture stays bounded: at most 4 slices of at most 1000 × 1500.
  for (const [w, h] of [[397, 9000], [1290, 12000], [600, 4000], [2000, 7000]]) {
    const p = planTiles(w, h);
    assert.ok(p.tiles.length >= 2 && p.tiles.length <= MAX_TILES, `${w}x${h}`);
    assert.ok(p.width <= TILE_MAX_WIDTH && p.tiles.every(t => t.height <= TILE_MAX_HEIGHT && t.top >= 0 && t.top + t.height <= p.height), `${w}x${h}`);
    assert.equal(p.tiles.at(-1).top + p.tiles.at(-1).height, p.height, `${w}x${h}: the bottom is covered`);
  }
});

test("the slices go in one request (one read of the day), bounded in number and size, and the screen sends them", async () => {
  const vision = await readFile(new URL("../lib/portfolio/vision.ts", import.meta.url), "utf8");
  assert.match(vision, /list\.length > MAX_TILES\) return null/);
  assert.match(vision, /> MAX_IMAGE_BYTES \* 1\.4\) return null/);
  assert.match(vision, /images\.length > 1 \? tilesPrompt\(images\.length\) : PARSE_PROMPT/);
  const route = await readFile(new URL("../app/api/research/portfolio/parse/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("takeRead(userId)") < route.indexOf("readHoldings(images)"), "one read for all slices");
  assert.match(route, /noNumbers: parsed\.noNumbers/);
  const screen = await readFile(new URL("../app/research/portfolio/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /const plan = planTiles\(bitmap\.width, bitmap\.height\)/);
  assert.match(screen, /JSON\.stringify\(images\.length > 1 \? \{ images \} : \{ image: images\[0\] \}\)/);
});

test("a row repeated in the overlap of two slices is kept once", () => {
  const row = { ticker: "MSTR", name: "ストラテジー Inc A", account: "特定", shares: 60, avgCostUsd: null, avgCostJpy: 22727 };
  const parsed = normalizeParsed({ fxRate: 160.85, brokerSeen: null, holdings: [row, row] });
  assert.deepEqual(parsed.holdings.map(h => [h.ticker, h.shares]), [["MSTR", 60]]);
  assert.ok(parsed.warnings.some(w => /MSTR: 同じ行が2回ありました/.test(w)));
});

test("the check screen shows the yen cost on its row, one message for a screen without numbers, and lets a doubtful ticker be corrected", async () => {
  const screen = await readFile(new URL("../app/research/portfolio/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /\{t\("平均取得価額\(円\)", "Average cost \(JPY\)"\)\}<\/span><input inputMode="decimal"[^>]*value=\{row\.yen\}/);
  assert.match(screen, /const missing = review\.noNumbers \? \[\] :/);
  assert.match(screen, /\{row\.added \|\| row\.check \? <input className=\{s\.tickerInput\}/);
  assert.match(screen, /\(!!row\.check && row\.ticker === row\.read\)/);
  // A yen-cost row is saved in yen only (no dollar cost, rate or purchase day), owner pack 12/9 B.
  assert.match(screen, /return row\.yen !== undefined \? \{ \.\.\.head, avgCostJpy: num\(row\.yen\) \?\? 0 \}/);
  assert.doesNotMatch(screen, /row\.jpy/);
  assert.match(screen, /: !fxOf\(row\) && <label/);
});

test("the fixture rows are the 19 rows of 7.jpg", () => {
  assert.equal(SBI_ROWS.length, 19);
  assert.equal(SBI_ROWS.reduce((n, row) => n + row[3], 0), 20 + 30 + 25 + 100 + 30 + 60 + 10 + 50 + 55 + 40 + 40 + 56 + 5000 + 400 + 50 + 20 + 260 + 109 + 70);
});

test("取得日: filled only when the row shows one; none of the real screenshots does, so it stays empty (never today)", () => {
  for (const id of Object.keys(SHOTS)) {
    const { parsed } = read(id);
    assert.ok([...parsed.holdings, ...parsed.incomplete].every(row => row.boughtOn === undefined), id);
  }
  const rows = normalizeParsed({ holdings: [
    { ticker: "NVDA", shares: 10, avgCostUsd: 120, boughtOn: "2024-03-15" }, { ticker: "MU", shares: 5, avgCostUsd: 90, boughtOn: "2024/03/15" },
    { ticker: "AMD", shares: 5, avgCostUsd: 150, boughtOn: "15日" }, { ticker: "AVGO", shares: 1, avgCostUsd: 300, boughtOn: "2024-13-01" } ] });
  assert.deepEqual(rows.holdings.map(h => h.boughtOn), ["2024-03-15", "2024-03-15", undefined, undefined]);
  // Two accounts with different days: no single day is made up.
  const merged = normalizeParsed({ holdings: [{ ticker: "NVDA", account: "特定", shares: 10, avgCostUsd: 120, boughtOn: "2024-03-15" }, { ticker: "NVDA", account: "NISA", shares: 5, avgCostUsd: 100, boughtOn: "2025-01-06" }] });
  assert.equal(merged.holdings[0].boughtOn, undefined);
  assert.match(PARSE_PROMPT, /boughtOn は、その行に取得日・約定日・買付日が出ているときだけ、YYYY-MM-DD で返す。出ていなければ null。今日の日付や画面の日付を入れない。/);
});

test("取得時の為替: only a rate the row labels as the one at purchase; 換算レート (4.jpg) and 参考為替レート (7.jpg) are today's rates", () => {
  // 4.jpg: 104.62 is the same on every card and turns today's value into yen (3,911 × 61.25 × 104.62 ≈ 25,065,682円 on the card).
  assert.ok(Math.abs(3911 * 61.25 * 104.62 - 25065682) / 25065682 < 0.001);
  const four = read("4").parsed;
  assert.ok(four.holdings.every(h => h.avgCostFx === undefined));
  // Even if the reader wrongly put it on every row as the rate at purchase, it is kept only as that (the prompt rules it out).
  assert.match(PARSE_PROMPT, /「換算レート」「参考為替レート」のような、いまの評価額を円にするためのレートは fxAtPurchase に入れない/);
  // A row that shows its own rate at purchase: kept as 取得時の為替, and used to turn a yen-only cost into dollars.
  const labelled = normalizeParsed({ fxRate: 160.85, holdings: [
    { ticker: "NVDA", shares: 10, avgCostUsd: 120, fxAtPurchase: 148.3 },
    { ticker: "MU", shares: 5, avgCostUsd: null, avgCostJpy: 15000, fxAtPurchase: 150 },
    { ticker: "AMD", shares: 5, avgCostUsd: 150, fxAtPurchase: 9 } ] });
  assert.deepEqual(labelled.holdings.map(h => [h.ticker, h.avgCostUsd, h.avgCostFx]), [["NVDA", 120, 148.3], ["MU", 100, 150], ["AMD", 150, undefined]]);
  assert.ok(!labelled.warnings.some(w => /いまの為替なので/.test(w)), "a rate at purchase is not today's rate");
});

test("the check screen: 取得日 empty unless known, one note asking for it, and an editable 取得時の為替 when the screen gave one", async () => {
  const screen = await readFile(new URL("../app/research/portfolio/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /return picked && ISO_DAY\.test\(picked\) && picked <= day \? picked : "";/);
  assert.match(screen, /value=\{boughtOf\(row\)\}/);
  assert.doesNotMatch(screen, /value=\{row\.bought \?\? boughtOf\(row\)\}/);
  assert.doesNotMatch(screen, /取得日は画面に出ていないため/, "owner order Dec 13: the self-added note is gone");
  assert.match(screen, /\{t\("取得時の為替\(USD\/JPY\)", "FX rate at purchase \(USD\/JPY\)"\)\}<\/span><input inputMode="decimal"[^>]*value=\{row\.rate\}/);
  assert.match(screen, /\.\.\.\(h\.boughtOn \? \{ bought: h\.boughtOn \} : \{\}\)/);
});
