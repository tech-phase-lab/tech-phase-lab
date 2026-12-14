// Owner pack fix-1213 (Dec 13): the radar's FREE zone counts and tap bar, one frame for an opened result, the chain map's one-line names,
// the comparison's shown scores, its one-line weaknesses without brackets, the SEC / DOJ weaknesses (operator first) and the summary's
// figures without brackets. The calendar's compact result line (owner, Dec 12) is checked here too.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enforcementFindings, readRiskEvents, riskEventText, riskEventClause, visibleRiskEvents, enforcementEventsPublic, RISK_ORDER, ENFORCEMENT_KINDS } from "../lib/research/comparison-events.ts";
import { compactHeadline, headline } from "../lib/research/earnings-table.ts";
import { isOwnerAccount, OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-13T00:00:00Z");
const doc = text => `<html><body><p>${text}</p></body></html>`;

test("SEC / DOJ: facts the company states about itself are read, by kind", () => {
  const found = text => enforcementFindings(doc(text)).map(f => f.kind);
  assert.deepEqual(found("In March 2026, we received a subpoena from the SEC requesting documents related to our revenue recognition practices."), ["investigation"]);
  assert.deepEqual(found("The Company is cooperating with an investigation by the U.S. Department of Justice into its export sales."), ["investigation"]);
  assert.deepEqual(found("We have received a Wells notice from the staff of the Securities and Exchange Commission."), ["investigation"]);
  assert.deepEqual(found("In October 2026, the Company entered into a settlement with the SEC and agreed to pay a civil penalty of $15 million."), ["enforcement"]);
  assert.deepEqual(found("The SEC charged our former Chief Financial Officer with insider trading, and we agreed to the entry of a consent order."), ["insider"]);
  // 「U.S. Attorney」 does not end the sentence at its full stop
  assert.deepEqual(found("We received a grand jury subpoena from the U.S. Attorney's Office for the Southern District of New York."), ["investigation"]);
  // insider replaces enforcement in one document
  assert.deepEqual(found("We settled with the SEC and agreed to pay a civil penalty. The SEC charged our former officer with insider trading and we agreed to the entry of a consent order.").sort(), ["insider"]);
});

test("SEC / DOJ: a hypothesis, a closed matter, a third party's matter and the industry's are never read", () => {
  const none = text => assert.deepEqual(enforcementFindings(doc(text)), [], text);
  // hypothesis / general statement
  none("We may become subject to investigations by the SEC or the Department of Justice, and could receive subpoenas in the future.");
  // a matter that ended
  none("In 2025 we received a subpoena from the SEC; in June 2026 the SEC informed us that it had concluded its investigation and does not intend to recommend an enforcement action.");
  // a third party's matter
  none("One of our customers received a subpoena from the Department of Justice relating to its export practices.");
  // other companies / the industry
  none("The SEC has issued subpoenas to certain companies in our industry regarding AI disclosures, and the Company received a request.");
  // no agency, or no stated fact
  none("We received a subpoena from a state attorney general.");
  none("The SEC investigation of the matter is described in Note 12.");
});

test("SEC / DOJ: the newest document stating each kind, linked to it; a document that cannot be read is skipped", async () => {
  const submissions = { filings: { recent: {
    form: ["8-K", "8-K", "10-Q", "8-K"], filingDate: ["2026-11-20", "2026-10-02", "2026-11-05", "2026-09-01"], reportDate: ["", "", "2026-09-30", ""],
    items: ["8.01", "7.01", "", "2.02"], accessionNumber: ["0000000001-26-000004", "0000000001-26-000003", "0000000001-26-000002", "0000000001-26-000001"],
    primaryDocument: ["a.htm", "b.htm", "q.htm", "c.htm"],
  } } };
  const texts = {
    "https://www.sec.gov/Archives/edgar/data/1/000000000126000004/a.htm": null, // unreadable: skipped
    "https://www.sec.gov/Archives/edgar/data/1/000000000126000003/b.htm": doc("On September 30, 2026, we received a subpoena from the SEC."),
    "https://www.sec.gov/q.htm": doc("As previously disclosed, the Company is cooperating with an investigation by the Department of Justice."),
  };
  const fetchText = async url => { const t = texts[url]; if (t == null) throw Error("sec-unavailable"); return t; };
  const filings = [{ form: "10-Q", filed: "2026-11-05", end: "2026-09-30", url: "https://www.sec.gov/q.htm", inline: false }];
  const events = await readRiskEvents("1", submissions, filings, fetchText, NOW);
  const investigation = events.filter(e => e.kind === "investigation");
  assert.equal(investigation.length, 1);
  assert.equal(investigation[0].url, "https://www.sec.gov/q.htm", "the 10-Q of Nov 5 is newer than the 8-K of Oct 2");
  assert.match(investigation[0].quote, /Department of Justice/);
  assert.ok(!events.some(e => e.url.endsWith("/c.htm")), "an Item 2.02 report is not read");
});

test("the SEC / DOJ kinds follow the restatement; the operator accounts see them first, everyone once COMPARISON_ENFORCEMENT_EVENTS is on", () => {
  assert.deepEqual(RISK_ORDER.slice(1, 5), ["restatement", "investigation", "enforcement", "insider"]);
  const events = [{ kind: "controls" }, ...ENFORCEMENT_KINDS.map(kind => ({ kind }))];
  assert.deepEqual(visibleRiskEvents(events, false, false).map(e => e.kind), ["controls"]);
  assert.equal(visibleRiskEvents(events, true, false).length, 4, "the operator accounts (owner, Nov 13: every feature, in every environment)");
  assert.equal(visibleRiskEvents(events, false, true).length, 4);
  assert.equal(enforcementEventsPublic(undefined), false, "off by default");
  assert.equal(enforcementEventsPublic("on"), true);
  assert.ok(isOwnerAccount(OWNER_ACCOUNT_ID) && isOwnerAccount(PRODUCTION_OWNER_ACCOUNT_ID));
  const route = read("../app/api/research/compare/route.ts");
  assert.match(route, /const operator = member\.status === "signed-in" && member\.ownerAccount === true;/);
  assert.match(route, /riskEvents: visibleRiskEvents\(figures\.riskEvents, enforcementShown\)/);
  assert.match(read("../lib/research/pro-check-server.ts"), /visibleRiskEvents\(figures\.riskEvents, false\)/);
});

test("weakness lines: no form, date or brackets; the line itself links to the filing (fix-1213 §5-2)", () => {
  const e = (kind, more = {}) => ({ kind, form: "10-Q", filed: "2026-11-12", url: "https://www.sec.gov/x.htm", ...more });
  assert.deepEqual(riskEventText(e("controls")), { ja: "内部統制が有効でないと開示", en: "Controls reported not effective" });
  assert.deepEqual(riskEventText(e("officer", { form: "8-K", role: "CEO" })), { ja: "CEOが退任", en: "CEO departure" });
  assert.deepEqual(riskEventText(e("customer", { form: "10-K", pct: 31, customer: "Dell" })), { ja: "最大顧客のDellが売上の31%", en: "Dell: 31% of revenue" });
  // a long name: the shorter form, then without the name, so the line stays one line at 390px (§5-2.4)
  assert.deepEqual(riskEventText(e("customer", { form: "10-K", pct: 100, customer: "Microsoft" })), { ja: "顧客Microsoftが売上100%", en: "Microsoft: 100% of revenue" });
  assert.deepEqual(riskEventText(e("customer", { form: "10-K", pct: 45, customer: "Amazon Web Services" })), { ja: "最大顧客1社が売上の45%", en: "One customer: 45% of sales" });
  assert.deepEqual(riskEventText(e("customer", { form: "10-K", pct: 67, customer: null })).ja, "最大顧客1社が売上の67%");
  assert.equal(riskEventText(e("investigation")).ja, "SEC・司法省の調査を開示");
  assert.equal(riskEventText(e("enforcement")).en, "SEC/DOJ action disclosed");
  assert.equal(riskEventText(e("insider")).ja, "インサイダー取引の処分開示", "「インサイダー取引の処分を開示」 took two lines");
  assert.equal(riskEventText(e("investigation")).en, "SEC/DOJ investigation");
  for (const kind of RISK_ORDER) {
    const text = riskEventText(e(kind, { form: kind === "late-filing" ? "NT 10-Q" : "8-K", role: "CFO", pct: 40, customer: "Dell" }));
    assert.doesNotMatch(`${text.ja} ${text.en}`, /[（）()]|2026|10-Q,|8-K/, kind);
  }
  assert.equal(riskEventClause(e("investigation")).ja, "2026年11月12日の10-QでSEC・司法省の調査を受けていると開示しています");
});

test("the shown score is 1 + 0.8 × the calculated one; leaders and ties are judged on the calculated score (fix-1213 §5-1)", () => {
  const visuals = read("../app/research/compare/comparison-visuals.tsx");
  assert.match(visuals, /export const shownScore = \(value: number \| null\) => value === null \? null : 1 \+ 0\.8 \* value;/);
  assert.match(visuals, /radarPoint\(shownScore\(s\.value\),i,scores\.length\)/);
  assert.match(visuals, /shownScore\(totals\[i\]\)!\.toFixed\(1\)/);
  assert.match(visuals, /width:`\$\{shownScore\(score\.value\)!\*10\}%`/);
  assert.match(visuals, /comparisonLeaders\(companies,f\.id,now\)\[i\]/, "the leader on the calculated score");
  assert.match(visuals, /total===best && known\.some\(other=>other<best\)/, "the overall leader on the calculated totals");
  const method = read("../app/research/compare/score-method.tsx");
  assert.match(method, /7項目を評価し、画面には1〜9点で表示します。/);
  assert.match(method, /総合点の差が0\.3点未満なら拮抗/);
  assert.match(method, /長所・短所には、会社が提出書類に書いた SEC・司法省の調査と処分も含めます。役員の株の売買、国別の売上構成、民間の訴訟は含めません/);
});

test("the radar's FREE chart: zone counts and the legend above it, a tappable dot with a green bar, no figures and no gold (fix-1213 §1)", () => {
  const screen = read("../app/research/radar/screen.tsx"), chart = read("../app/research/radar/chart.tsx"), css = read("../app/research/radar/radar.module.css");
  const free = screen.slice(screen.indexOf('radar.tier === "free"'), screen.indexOf("<LockedRanking"));
  assert.ok(free.indexOf("<ZoneCounts") < free.indexOf("legendTop") && free.indexOf("legendTop") < free.indexOf("<RankChart"), "counts, legend, then the chart");
  assert.equal((free.match(/売上が増加/g) ?? []).length, 1, "the legend is not repeated under the chart");
  assert.match(free, /<PickedRankDot dots=\{radar\.dots\} selected=\{selected\}/);
  assert.match(chart, /const COUNT_ORDER: Zone\[\] = \["solid", "guard", "lever", "thin"\];/);
  assert.match(chart, /🔒 数字と順位はPRO/);
  assert.match(css, /\.pickedFree \{[^}]*border: 1px solid #2a6f5d;[^}]*background: #0d1c1a;/);
  const bar = chart.slice(chart.indexOf("export function PickedRankDot"), chart.indexOf("export function RankChart"));
  assert.doesNotMatch(bar, /GOLD|ocfMargin|cover|rank\b/, "no figure and no rank on the FREE bar");
});

test("an opened result is one frame; the card inside has none (fix-1213 §3)", () => {
  const css = read("../app/research/calendar/event-calendar.module.css");
  assert.match(css, /\.agenda \.earningsRow\[open\]\{margin:6px 0;border:1px solid #2b3a4c;border-radius:16px;background:#0e151f;overflow:hidden\}/);
  assert.match(css, /\.agenda \.earningsRow\[open\]>summary:active,[^{]*\{background:transparent;-webkit-tap-highlight-color:transparent\}/);
  assert.match(css, /border-bottom:1px solid #1e2b3a/);
  assert.match(css, /\.agenda \.earningsRow\[open\] \.card\{border:0;border-radius:0;background:transparent\}/);
});

test("the chain map: a long name stays on one line, set smaller when it must be, never cut (fix-1213 §4)", () => {
  const css = read("../app/research/stocks/stock-chain-map.module.css"), tsx = read("../app/research/stocks/stock-chain-map.tsx");
  assert.match(css, /b\[data-name\] \{ margin-top: 5px; font-size: 10\.5px; line-height: 1\.4; white-space: nowrap; overflow-wrap: normal; \}/);
  assert.match(css, /b\[data-long\] \{ margin-top: 5px; font-size: 10px; letter-spacing: 0; white-space: nowrap; overflow-wrap: normal; \}/);
  assert.match(css, /padding: 4px 11px; min-width: 74px;/);
  assert.doesNotMatch(css, /text-overflow: ellipsis/);
  // Owner, Dec 14: a name with no short form that fits may take two lines in the same box (tests/chain-box-names-1214.test.mjs).
  assert.match(tsx, /function fitChipNames\(board: HTMLElement, chips:/);
});

test("the calendar's collapsed result: the first two figures, each kept whole (owner, Dec 12: AVGO took three lines)", () => {
  const f = (key, ja, en, value, comparisons) => ({ key, ja, en, value, ...(comparisons ? { comparisons } : {}) });
  const avgo = [f("revenue", "売上高", "Revenue", "$35.442B", { yearAgo: "$18.015B" }), f("adjusted-eps", "調整後EPS", "Adjusted EPS", "$3.91", { yearAgo: "$1.95" }),
    f("net-income", "純利益", "Net income", "$15.719B", { yearAgo: "$8.5B" })];
  assert.equal(headline(avgo, "ja").split("・").length, 3, "the full line is unchanged");
  assert.deepEqual(compactHeadline(avgo, "ja"), ["売上高 354.42億ドル（+97%）", "調整後EPS 3.91ドル（+101%）"]);
  const panel = read("../app/research/calendar/economic-results-panel.tsx");
  assert.match(panel, /className=\{calendarStyles\.figure\}/);
  assert.match(read("../app/research/calendar/event-calendar.module.css"), /\.figure\{display:inline-block;white-space:nowrap\}/);
});

test("the summary sentence: 「流動比率 7.15倍・借入なしの財務の余力」, no brackets in Japanese (fix-1213 §5-4)", () => {
  assert.match(read("../lib/research/comparison-scorecard.ts"), /return ja\?\(m\.startsWith\(name\) \? m : `\$\{m\}の\$\{name\}`\):`\$\{name\} \(\$\{m\}\)`;/);
});

test("every strength and weakness line is said in its one-line form on the card (fix-1213 §5-2.4)", async () => {
  const { compactTrait } = await import("../app/research/compare/comparison-visuals.tsx").catch(() => ({}));
  const src = read("../app/research/compare/comparison-visuals.tsx");
  const body = src.slice(src.indexOf("export const compactTrait="), src.indexOf(";", src.indexOf('"R&D $1% of $2")')));
  const fn = compactTrait ?? eval(body.replace("export const compactTrait=(text:string)=>", "(text)=>"));
  const cases = [["営業利益率（年次） 12.3→-4.5%", "年次営業利益率 12.3→-4.5%"], ["税引前利益率 前四半期 12.3→-4.5%", "税前利益率 前期12.3→-4.5%"],
    ["直近4四半期の赤字が前年より123%拡大", "赤字が前年比123%拡大"], ["直近4四半期の損益が黒字に転換", "直近4四半期で黒字転換"], ["簡易FCF率（年次） -12.3%", "年次簡易FCF率 -12.3%"],
    ["Operating margin 12.3→-4.5% vs prior quarter", "Op. margin QoQ 12.3→-4.5%"], ["Share count vs a year earlier +12%", "Shares YoY +12%"],
    ["Cash runway: operating cash flow positive", "Operating cash flow positive"], ["Net income +123% YoY (4 qtrs)", "Net income +123% YoY"], ["営業利益率 45.6%", "営業利益率 45.6%"]];
  for (const [from, to] of cases) assert.equal(fn(from), to, from);
});

test("SEC / DOJ: a settlement under which the government pays the company is not an action against it (CEG's 10-K, Feb 2026)", () => {
  assert.deepEqual(enforcementFindings(doc("In August 2004, we and the DOJ, in close consultation with the DOE, reached a settlement under which the government agreed to reimburse us, subject to certain damage limitations based on the extent of the government's breach, for costs associated with storage of SNF at our nuclear stations pending the DOE's fulfillment of its obligations.")), []);
  // the real ones the scan of Dec 13 found stay found
  assert.deepEqual(enforcementFindings(doc('We also received a related subpoena from the U.S. Department of Justice ("DOJ") that also requested information regarding our business with Huawei.')).map(f => f.kind), ["investigation"]);
  assert.deepEqual(enforcementFindings(doc('For example, as disclosed in Note 18 "Commitments and Contingencies" in the notes to our consolidated financial statements, the Company informed certain U.S. government agencies of an internal investigation and preliminary findings and is cooperating with, among others, the Department of Justice, which commenced its own investigation into the matters.')).map(f => f.kind), ["investigation"]);
});
