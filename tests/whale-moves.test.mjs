import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ABOUT, asOfLine, buybackAmount, buybackLine, buybackTitle, wonMoney, awaitedQuarter, INSIDER_PAGE, insiderMore, filterInsiders, money, parseWhaleSnapshot, quarterLabel, roleLabel, signedPoints, sortBuybacks, sortInstitutions, sortShort,
  whaleMovesAccess, whaleMovesEnabled, monthDay, dateStack, SORTS, WHALE_TABS, DEFAULT_WHALE_TAB } from "../lib/research/whale-moves.ts";

const now = Date.UTC(2026, 10, 22);
const pro = { status: "signed-in", plan: "pro", accessExpiresAt: now + 60_000 };
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("operator access: the owner's accounts can always open クジラの足あと, even while the switch is off (AGENTS.md)", () => {
  assert.equal(whaleMovesAccess({ ...pro, ownerAccount: true }, false, now), 200);
  assert.equal(whaleMovesAccess({ status: "signed-in", plan: "free", ownerAccount: true }, false, now), 200);
  assert.equal(whaleMovesAccess({ status: "signed-in", plan: "free", ownerMode: true }, true, now), 200);
});

test("members: hidden until the owner turns it on, then PRO only", () => {
  assert.equal(whaleMovesEnabled({}), false);
  assert.equal(whaleMovesEnabled({ NEXT_PUBLIC_WHALE_MOVES_ENABLED: "true" }), true);
  assert.equal(whaleMovesAccess(pro, false, now), 404);
  assert.equal(whaleMovesAccess(pro, true, now), 200);
  assert.equal(whaleMovesAccess({ ...pro, accessExpiresAt: now }, true, now), 403);
  assert.equal(whaleMovesAccess({ status: "signed-in", plan: "free" }, true, now), 403);
  assert.equal(whaleMovesAccess({ status: "signed-out", plan: "free" }, true, now), 401);
  assert.equal(whaleMovesAccess({ status: "unavailable", plan: "free" }, true, now), 503);
});

const snapshot = {
  ok: true, institutionalAsOf: "2026-06-30", shortAsOf: "2026-11-14",
  institutional: [
    { ticker: "NVDA", ja: "エヌビディア", en: "NVIDIA", pct: 69.68, change: 3.14, holders: 5956, holdersChange: 186 },
    { ticker: "SWKS", ja: "スカイワークス", en: "Skyworks", pct: 121.94, change: -2.5, holders: 900, holdersChange: -3 },
    { ticker: "MU", ja: "マイクロン", en: "Micron", pct: 77.69, change: 3.04, holders: 3888, holdersChange: 918 },
  ],
  short: [{ ticker: "NVDA", ja: "エヌビディア", en: "NVIDIA", pct: 1.16, change: -0.09, days: 2.8 }, { ticker: "MU", ja: "マイクロン", en: "Micron", pct: 2.07, change: 0.08, days: null }],
  insiders: [
    { ticker: "NVDA", ja: "エヌビディア", en: "NVIDIA", date: "2026-09-18", role: "Director", side: "sell", planned: false, value: 297942896.4 },
    { ticker: "MU", ja: "マイクロン", en: "Micron", date: "2026-10-16", role: "Pres. & Chief Tech & Prod Offr", side: "buy", planned: true, value: 4200000 },
  ],
  buybacks: [
    { ticker: "NVDA", ja: "エヌビディア", en: "NVIDIA", kind: "quarter", date: "2026-08-26", start: "2026-04-27", end: "2026-07-26", amount: 19732000000 },
    { ticker: "NVDA", ja: "エヌビディア", en: "NVIDIA", kind: "authorization", date: "2026-11-17", amount: 150000000000 },
  ],
};

test("the payload is validated; a bad ticker or a missing list never reaches the screen", () => {
  const data = parseWhaleSnapshot(snapshot);
  assert.equal(data.institutional.length, 3);
  assert.throws(() => parseWhaleSnapshot({ ...snapshot, short: [{ ...snapshot.short[0], ticker: "<b>" }] }));
  assert.throws(() => parseWhaleSnapshot({ ...snapshot, insiders: null }));
  assert.throws(() => parseWhaleSnapshot({ ok: false }));
});

test("sorting: over-100% stocks sort by their real value; insiders newest first; buybacks by date or amount", () => {
  const data = parseWhaleSnapshot(snapshot);
  assert.deepEqual(sortInstitutions(data.institutional, "up").map(r => r.ticker), ["NVDA", "MU", "SWKS"]);
  assert.deepEqual(sortInstitutions(data.institutional, "down").map(r => r.ticker), ["SWKS", "MU", "NVDA"]);
  assert.deepEqual(sortInstitutions(data.institutional, "high").map(r => r.ticker), ["SWKS", "MU", "NVDA"]);
  assert.deepEqual(sortShort(data.short, "high").map(r => r.ticker), ["MU", "NVDA"]);
  assert.deepEqual(sortShort(data.short, "days").map(r => r.ticker), ["NVDA", "MU"]);
  assert.deepEqual(filterInsiders(data.insiders, "all").map(r => r.ticker), ["MU", "NVDA"]);
  assert.deepEqual(filterInsiders(data.insiders, "sell").map(r => r.ticker), ["NVDA"]);
  assert.deepEqual(sortBuybacks(data.buybacks, "new").map(r => r.kind), ["authorization", "quarter"]);
});

test("amounts in Japanese units and short English units (owner's sheet)", () => {
  assert.equal(money(297942896.4, true), "2.98億ドル");
  assert.equal(money(4200000, true), "420万ドル");
  assert.equal(money(110000000000, true), "1,100億ドル");
  assert.equal(money(14200000000, true), "142億ドル");
  assert.equal(money(297942896.4, false), "$298M");
  assert.equal(money(4200000, false), "$4.2M");
  assert.equal(money(110000000000, false), "$110B");
  // audit-fixes-1208 B14: the same precision as the Japanese.
  assert.equal(money(12500000, false), "$12.5M");
  assert.equal(money(14200000000, false), "$14.2B");
  assert.equal(signedPoints(3.14), "+3.1pt");
  assert.equal(signedPoints(-0.09, 2), "−0.09pt");
  assert.equal(signedPoints(0.04), "±0.0pt");
  assert.equal(signedPoints(3.14, 1, false), "+3.1 pts");
  assert.equal(signedPoints(-0.09, 2, false), "−0.09 pts");
});

test("labels: quarter months, officer titles, the as-of line and the owner's i text", () => {
  assert.equal(quarterLabel("2026-09-30", true), "7〜9月");
  assert.equal(quarterLabel("2026-07-26", true), "5〜7月");
  assert.equal(quarterLabel("2026-01-04", true), "10〜12月");
  assert.equal(roleLabel("Director", true), "取締役");
  assert.equal(roleLabel("EVP & Chief Financial Officer", true), "CFO");
  assert.equal(roleLabel("President and Chief Executive Officer, Director", true), "CEO・取締役");
  const data = parseWhaleSnapshot(snapshot);
  assert.equal(asOfLine("institutions", data, true, false, new Date("2026-08-01")), "6月末時点・13F（四半期ごとに更新）");
  assert.equal(asOfLine("short", data, true), "11月14日時点・FINRA（月2回更新）");
  assert.match(ABOUT.institutions.ja, /100%を超える銘柄があります。$/);
  // English view (Nov 22 review): "Nov 14" dates, no Japanese text, no advice words in labels.
  assert.equal(quarterLabel("2026-09-30", false), "Jul–Sep");
  assert.equal(monthDay("2026-11-14", false), "Nov 14");
  assert.equal(asOfLine("institutions", data, false, false, new Date("2026-08-01")), "As of end-Jun · 13F (updated quarterly)");
  assert.equal(asOfLine("short", data, false), "As of Nov 14 · FINRA (updated twice a month)");
  assert.equal(roleLabel("President and Chief Executive Officer, Director", false), "CEO · Director");
  const screen = read("../app/research/whales/screen.tsx");
  const labels = [...WHALE_TABS, ...Object.values(SORTS).flat()].map(item => item.en);
  const english = [...labels, ...Object.values(ABOUT).map(item => item.en), ...[...screen.matchAll(/t\("[^"]*", "([^"]*)"\)/g)].map(match => match[1]),
    ...(["institutions", "short", "insiders", "buybacks"].map(tab => asOfLine(tab, data, false)))].join("\n");
  assert.doesNotMatch(english, /[　-ヿ一-鿿＀-￯]/);
  assert.doesNotMatch(labels.join("\n"), /\b(buys?|recommend\w*|opportunit\w*|bargain\w*)\b/i);
  assert.match(screen, /\(ja \? "買い" : "Bought"\) : \(ja \? "売り" : "Sold"\)/);
});

test("no advice words and no institution lists on the page (owner's rules)", () => {
  const screen = read("../app/research/whales/screen.tsx") + read("../lib/research/whale-moves.ts");
  for (const word of ["おすすめ", "チャンス", "狙い目", "NEW"]) assert.ok(!screen.includes(word), word);
  assert.ok(!/filer|holderName|institutionName/i.test(screen));
});

test("menu: PRO tiles in the owner's order, クジラの足あと behind its switch, 財務レーダー under Research", () => {
  const header = read("../app/research/site-header.tsx");
  const tiles = header.slice(header.indexOf('tile("/research/notes"'), header.indexOf('heading(ja ? "リサーチ"'));
  const order = ["/research/notes", "/research#monitored-companies", "/research/themes", "/research/treasure-hunt", "/research/compare", "/research/whales"].map(h => tiles.indexOf(`"${h}"`));
  assert.ok(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1])), String(order));
  assert.match(tiles, /\{whaleMoves && tile\("\/research\/whales", "whale"/);
  assert.match(header, /const whaleMoves = whaleMovesEnabled\(\) \|\| ownerAccount;/);
  assert.match(read("../proxy.ts"), /"\/api\/research\/whales"/);
});

test("insider dates stay narrow: the month over the day, the year only across New Year (owner, Nov 24)", () => {
  assert.deepEqual(dateStack("2026-11-24", true, "2026"), { year: null, month: "11月", day: "24", label: "11月24日" });
  assert.deepEqual(dateStack("2026-11-04", false, "2026"), { year: null, month: "Nov", day: "4", label: "Nov 4" });
  assert.deepEqual(dateStack("2025-12-30", true, "2026"), { year: "2025", month: "12月", day: "30", label: "2025年12月30日" });
  assert.equal(dateStack("2025-12-30", false, "2026").label, "Dec 30, 2025");
  const css = readFileSync(new URL("../app/research/whales/whales.module.css", import.meta.url), "utf8");
  assert.match(css, /\.timeline li \{[^}]*grid-template-columns:26px minmax\(0,1fr\)/);
  const screen = readFileSync(new URL("../app/research/whales/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /dateStack\(row\.date, ja, newestYear\)/);
});

test("tab order: insider trades, buybacks, short interest, institutions; insider trades open first (owner, Nov 26)", () => {
  assert.deepEqual(WHALE_TABS.map(item => item.ja), ["役員売買", "自社株買い", "空売り", "機関"]);
  assert.deepEqual(WHALE_TABS.map(item => item.en), ["Insiders", "Buybacks", "Short interest", "Institutions"]);
  assert.equal(DEFAULT_WHALE_TAB, "insiders");
  for (const file of ["../app/research/whales/screen.tsx", "../app/research/pro-experience/samples/whale-tracks.tsx"]) {
    const source = read(file);
    assert.match(source, /useState<\w+>\(DEFAULT_WHALE_TAB\)/, file);
    assert.doesNotMatch(source, /useState<\w+>\("institutions"\)/, file);
  }
});

test("fast open (owner, Nov 26): one shared server copy behind the membership check, and this browser's last copy on screen at once", () => {
  const route = read("../app/api/research/whales/route.ts"), copy = read("../lib/research/whale-snapshot-server.ts");
  // Every request is still checked; the copy is sent only after the check passes.
  const body = route.slice(route.indexOf("export async function GET"));
  assert.ok(body.indexOf("whaleMovesAccess(") < body.indexOf("Response.json(loaded.snapshot"));
  assert.match(body, /if \(access !== 200\) return fail\(/);
  assert.match(copy, /^import "server-only";/);
  assert.match(copy, /FRESH_MS = 5 \* 60_000/);
  assert.match(copy, /loading \?\?= loadFromMonitor\(\)/, "one monitor request at a time");
  assert.match(route, /"Cache-Control": "private, no-store"/);
  const screen = read("../app/research/whales/screen.tsx");
  assert.match(screen, /useSyncExternalStore\(noSubscribe, readRaw, \(\) => null\)/, "hydration sees no copy; the next render does");
  assert.match(screen, /if \(plan === "free"\) store\(null\)/, "a FREE answer drops the copy");
  assert.match(screen, /const shown = plan === "free" \? null :/);
  assert.match(screen, /useWhaleMoves\(plan, initial\)/);
});

test("クジラの足あと opens in its final state (owner, Dec 10: 「役員の売買が開いたら切り替わった」)", () => {
  const page = read("../app/research/whales/page.tsx");
  // The list is drawn on the server only for a member the API's own check lets in (PRO, or the owner's accounts).
  assert.match(page, /if \(member && whaleMovesAccess\(member, whaleMovesEnabled\(\)\) === 200\) \{/);
  assert.match(page, /const INITIAL_WAIT_MS = 1500;/);
  assert.match(page, /if \(initial\) return <WhaleMovesScreen initial=\{initial\} \/>;/);
  const screen = read("../app/research/whales/screen.tsx");
  assert.match(screen, /useState<State>\(initial \? "ready" : "loading"\)/);
  assert.match(screen, /if \(!allowed \|\| initial\) return;/, "a list drawn by the server is not read again on open");
  assert.match(screen, /const plan = owner \|\| initial \? "pro" : memberPlan \?\? \(settled \? "free" : null\);/);
});

// Owner, Dec 6: the four tabs (役員売買・自社株買い・空売り・機関) on one row again on phones. #1068 (Dec 1) had made them two rows of two.
// Then: never cram (the English labels had run together at 360px). At least 16px between labels; English is one row at 14px, else one
// row at 13px, else two rows of two at 14px, by the width of the tab row. Japanese is one row at 14px everywhere.
test("whale tracks: the tabs never run together; English falls back to 13px, then to two rows of two", () => {
  const css = readFileSync(new URL("../app/research/whales/whales.module.css", import.meta.url), "utf8");
  // The layout follows the tab row's own width (.tabsBox), which the PRO trial sample widens to the PRO page's (owner: the sample matches).
  assert.match(css, /^\.tabsBox \{ container:whale-tabs \/ inline-size; margin:16px 0 0; \}$/m);
  assert.match(css, /^\.tabs \{ display:grid; grid-template-columns:repeat\(4, auto\); column-gap:16px;/m);
  const screen = readFileSync(new URL("../app/research/whales/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /<div className=\{styles\.tabsBox\} data-whale-tabs=""><div className=\{styles\.tabs\} role="tablist"/);
  // The sample frame takes 13px a side (12px padding, 1px border); the sample's tab row reaches that far into the card's 16px padding.
  const samples = readFileSync(new URL("../app/research/pro-experience/samples/samples.module.css", import.meta.url), "utf8");
  assert.match(samples, /^\.sampleBox\{[^}]*padding:12px;border:1px dashed/m);
  assert.match(samples, /^\.tool \[data-whale-tabs\]\{margin-inline:-13px\}$/m);
  const button = css.match(/^\.tabs button \{([^}]*)\}/m)?.[1] ?? "";
  assert.match(button, /font-size:14px;/);
  assert.match(button, /white-space:nowrap;/);
  assert.match(button, /padding:0;/);
  // 14px English labels take about 286px: with three 16px gaps, 334px. 13px: 266px, 314px.
  assert.match(css, /^@container whale-tabs \(max-width: 333\.98px\) \{ \.tabs:lang\(en\) button \{ font-size:13px; \} \}$/m);
  assert.match(css, /^@container whale-tabs \(max-width: 313\.98px\) \{ \.tabs:lang\(en\) \{ grid-template-columns:repeat\(2, 1fr\); column-gap:0; \} \.tabs:lang\(en\) button \{ font-size:14px; \} \}$/m);
  assert.doesNotMatch(css, /\.tabs[^{]*\{[^}]*font-size:(?!1[34]px)/);
  assert.doesNotMatch(css, /:lang\(ja\)/);
  assert.deepEqual(WHALE_TABS.map(tab => tab.ja), ["役員売買", "自社株買い", "空売り", "機関"]);
  assert.deepEqual(WHALE_TABS.map(tab => tab.en), ["Insiders", "Buybacks", "Short interest", "Institutions"]);
});

// Owner pack member-audit-1208 P20: on Dec 8 the end-June 13F figures were the newest SEC had published (its latest data set is the
// Jun–Aug filing window; the Sep–Nov one, with the end-September holdings, comes out after Nov 30). The page says so.
test("13F: the end-June figures say the end-September data set is not out yet (P20)", () => {
  const data = parseWhaleSnapshot(snapshot);
  const dec8 = new Date("2026-12-08T00:00:00Z");
  assert.equal(awaitedQuarter("2026-06-30", dec8), 9);
  assert.equal(asOfLine("institutions", data, true, false, dec8), "6月末時点・13F（9月末分はSECのデータ公開待ち）");
  assert.equal(asOfLine("institutions", data, false, false, dec8), "As of end-Jun · 13F (end-Sep data not yet released by the SEC)");
  assert.equal(awaitedQuarter("2026-06-30", new Date("2026-09-15")), null, "the next quarter has not ended");
  assert.equal(awaitedQuarter("2026-06-30", new Date("2027-03-15")), null, "too late to be timing: the plain line");
  assert.equal(awaitedQuarter("2026-09-30", new Date("2027-01-20")), 12);
  assert.equal(asOfLine("institutions", data, true, true, dec8), "2026年6月末時点・13F（四半期ごとに更新）", "the tour's sample keeps its line");
});

// P21: English amounts carry three significant figures, like the Japanese ones (NTNX 5,010万ドル read $50M).
test("English amounts: three significant figures, rolling over to the next unit (P21)", () => {
  assert.equal(money(50100000, false), "$50.1M");
  assert.equal(money(50100000, true), "5,010万ドル");
  assert.equal(money(12500000, false), "$12.5M");
  assert.equal(money(14200000000, false), "$14.2B");
  assert.equal(money(5010000, false), "$5.01M");
  assert.equal(money(999600000, false), "$1B");
  assert.equal(money(9996000, false), "$10M");
  assert.equal(money(50000000, false), "$50M");
});

// Owner pack audit-fixes-1208 §C4: 20 filings first, then 20 more each tap; 買いだけ・売りだけ start again from 20.
test("insiders: 20 at a time with 「もっと見る（20件）」 and 「残り ○件」 (§C4)", () => {
  assert.equal(INSIDER_PAGE, 20);
  assert.deepEqual(insiderMore(20, 336, true), { button: "もっと見る（20件）", left: "残り 316件" });
  assert.deepEqual(insiderMore(320, 336, true), { button: "もっと見る（16件）", left: "残り 16件" });
  assert.deepEqual(insiderMore(20, 336, false), { button: "Show 20 more", left: "316 remaining" });
  assert.equal(insiderMore(20, 20, true), null);
  assert.equal(insiderMore(12, 12, false), null);
  const screen = read("../app/research/whales/screen.tsx");
  assert.match(screen, /const \[count, setCount\] = useState\(INSIDER_PAGE\);/);
  assert.match(screen, /const items = all\.slice\(0, count\);/);
  assert.match(screen, /onClick=\{\(\) => setCount\(n => n \+ INSIDER_PAGE\)\}/);
  assert.match(screen, /<Insiders key=\{sort\} data=\{data\} sort=\{sort\} ja=\{ja\} \/>/, "a new filter starts again from 20");
});

test("DART buybacks (Dec 17): SK hynix and Samsung Electronics rows in won, linked to DART, no amount until OpenDART's figures", () => {
  const dart = (extra) => ({ ticker: "SKHY", ja: "SKハイニックス", en: "SK hynix", currency: "KRW", url: "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261028000014", ...extra });
  const data = parseWhaleSnapshot({ ...snapshot, buybacks: [...snapshot.buybacks,
    dart({ kind: "authorization", date: "2026-10-28", amount: 1.5e12, trust: false, start: "2026-10-29", end: "2027-01-28" }),
    dart({ kind: "completed", date: "2026-10-26", amount: 1.95e12, trust: false, plannedEnd: "2026-12-18", url: "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261026000259" }),
    dart({ ticker: "SSNLF", ja: "サムスン電子", en: "Samsung Electronics", kind: "authorization", date: "2026-08-21", amount: null, trust: true, url: "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260821000616" }),
    dart({ ticker: "SSNLF", kind: "completed", date: "2026-10-12", amount: null, url: "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261012000421" })] });
  const [decision, done, trust, plain] = data.buybacks.slice(2);
  assert.equal(decision.currency, "KRW");
  assert.equal(trust.amount, null);
  // A bad link or a missing amount on an SEC row is refused.
  assert.throws(() => parseWhaleSnapshot({ ...snapshot, buybacks: [dart({ kind: "completed", date: "2026-10-26", amount: 1, url: "https://evil.example/x" })] }));
  assert.throws(() => parseWhaleSnapshot({ ...snapshot, buybacks: [{ ...snapshot.buybacks[0], amount: null }] }));
  // Wording: never longer than 「新しい枠を発表」 / "New authorization", so a row keeps its single line.
  assert.equal(buybackLine(decision, true), "10/28・新しい枠を発表");
  assert.equal(buybackLine(decision, false), "Oct 28 · New authorization");
  assert.equal(buybackLine(trust, true), "8/21・信託で買い戻し");
  assert.equal(buybackLine(trust, false), "Aug 21 · New trust buyback");
  assert.equal(buybackLine(done, true), "10/26・期限前に完了");
  assert.equal(buybackLine(done, false), "Oct 26 · Completed early");
  assert.equal(buybackLine(plain, true), "10/12・買い戻しを完了");
  assert.equal(buybackLine(plain, false), "Oct 12 · Completed");
  for (const row of [decision, done, trust, plain]) {
    assert.ok(buybackLine(row, true).length <= buybackLine(data.buybacks[1], true).length, buybackLine(row, true));
    assert.ok(buybackLine(row, false).length <= "Nov 17 · New authorization".length, buybackLine(row, false));
  }
  assert.equal(buybackTitle(done, true), "韓国の電子公示DART・期限（2026-12-18）の53日前に報告");
  assert.equal(buybackTitle(done, false), "Korea's DART disclosure · Reported 53 days before the 2026-12-18 deadline");
  assert.equal(buybackTitle(data.buybacks[0], true), undefined);
  // Amounts in won, never converted (no exchange rate in the site); "—" until the figure is read.
  assert.equal(buybackAmount(decision, true), "1.5兆ウォン");
  assert.equal(buybackAmount(decision, false), "₩1.5T");
  assert.equal(buybackAmount(trust, true), "—");
  assert.equal(wonMoney(3e11, true), "3,000億ウォン");
  assert.equal(wonMoney(3e11, false), "₩300B");
  assert.equal(wonMoney(2e14, false), "₩200T");
  assert.equal(buybackAmount(data.buybacks[1], true), "1,500億ドル");
  // 「金額の大きい順」: dollars, then won, then rows without an amount; 「新しい順」: newest first.
  assert.deepEqual(sortBuybacks(data.buybacks, "amount").map(r => `${r.ticker}:${r.date}`),
    ["NVDA:2026-11-17", "NVDA:2026-08-26", "SKHY:2026-10-26", "SKHY:2026-10-28", "SSNLF:2026-08-21", "SSNLF:2026-10-12"]);
  assert.deepEqual(sortBuybacks(data.buybacks, "new").map(r => r.date), ["2026-11-17", "2026-10-28", "2026-10-26", "2026-10-12", "2026-08-26", "2026-08-21"]);
  const screen = read("../app/research/whales/screen.tsx");
  assert.match(screen, /external=\{row\.url !== undefined\}/);
  assert.match(read("../app/research/stock-row-link.tsx"), /target="_blank" rel="noopener noreferrer"/);
});
