// Prod check, Dec 15 (launch day): the quote chart's legend row and pre-market band, 1–3 character last lines, the Theme Ranking sample's
// footer, and the economic calendar's history bars (FRED's graph CSV timed out from Vercel).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { preBand, liveBand } from "../lib/research/market-board-periods.ts";
import { fromObservations, readFredCsv, readFredTable } from "../lib/research/economic-history.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
function load(path) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(require, mod, mod.exports);
  return mod.exports;
}
const bar = at => ({ at, open: 1, high: 1, low: 1, close: 1, volume: 1 });

test("ローソク足 / ライン stays on the 短期 / 中期 / 長期 row: the figures take the rest of the row and wrap among themselves", () => {
  const chart = read("app/research/price/price-chart.tsx"), css = read("app/research/price/chart.module.css");
  assert.match(chart, /return legendEnd \? <span className=\{styles\.legendItems\}>\{items\}<\/span> : items;/);
  assert.match(css, /\.legendItems\{flex:1 1 0;min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px\}/);
  assert.match(css, /\.legend:has\(\.legendItems\)\{flex-wrap:nowrap;column-gap:8px\}/);
  // The type and the switch keep their sizes.
  assert.match(css, /\.legend\{display:flex;flex-wrap:wrap;align-items:center;gap:2px 14px;margin:0 0 8px;padding:0 18px;font:11\.5px "IBM Plex Mono",ui-monospace,monospace\}/);
  assert.match(read("app/research/price/detail.module.css"), /\.modeLegend button\{min-height:22px;padding:0 8px;font-size:10\.5px\}/);
});

test("today's pre-market keeps its band and 「プレ」 during the session and after-hours, like the after-hours band", () => {
  const friday = [bar("2026-12-11 15:45:00")];
  const today = ["04:30", "07:00", "09:30", "09:45", "15:45", "16:00", "16:15"].map(t => bar(`2026-12-14 ${t}:00`));
  const bars = [...friday, ...today];
  assert.deepEqual(preBand(bars, "post", true), { from: 1, to: 3, label: "プレ" });
  assert.deepEqual(preBand(bars, "regular", false), { from: 1, to: 3, label: "Pre" });
  assert.deepEqual(liveBand(bars, "post", true), { from: 6, label: "アフター" }, "the after-hours band is unchanged");
  assert.equal(preBand(bars, "pre", true), null, "pre-market itself is the live band");
  assert.equal(preBand(bars, "closed", true), null);
  assert.equal(preBand([...friday, bar("2026-12-14 09:30:00")], "regular", true), null, "no pre-market bar today: no band");
  const chart = read("app/research/price/price-chart.tsx");
  assert.match(chart, /const pre = props\.live \? preBand\(bars, props\.live\.phase, props\.ja\) : null;/);
  assert.match(chart, /data-testid="pre-band"/);
  assert.match(chart, /data-testid="pre-label"/);
});

test("no 1–3 character last line: weekly titles, the company introduction's cards, the deep dive's tile notes", () => {
  const { prose } = load("app/keep-tail.tsx");
  const marks = node => renderToStaticMarkup(createElement("p", null, node)).replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "[$1]");
  // Owner, Dec 15 (later): 「文章はただ繋げるだけ。途中で改行とかない」 — the helpers now return the text as it is.
  assert.equal(marks(prose("大量のデータを低い消費電力で安定して送る技術。機器間の接続不良を減らす仕組みも提供する。")), "<p>大量のデータを低い消費電力で安定して送る技術。機器間の接続不良を減らす仕組みも提供する。</p>");
  assert.equal(marks(prose("NVDAは売上で過去最高、ただし利益率は少し下がりました")), "<p>NVDAは売上で過去最高、ただし利益率は少し下がりました</p>");
  const issues = read("app/research/weekly/issues.tsx");
  assert.match(issues, /<h2>\{prose\(issue\.headline\)\}<\/h2>/);
  assert.match(issues, /<h3><span>\{label\}<\/span><span className=\{styles\.partTitle\}>\{prose\(part\.heading\)\}<\/span><\/h3>/);
  assert.match(read("app/research/weekly/issues.module.css"), /\.part h3>span:first-child\{flex:none;font:600 15px ui-monospace,monospace;color:#d8b36a\}/);
  assert.match(read("app/research/stocks/company-introduction.tsx"), /<dd>\{keepProse\(introduction\[lang\]\[field\], lang === "en"\)\}<\/dd>/);
  const dive = read("app/research/companies/earnings-dive.module.css");
  // Owner, Dec 15 (later): the notes left the columns for one full-width line under the tiles (tests/earnings-pages-1214.test.mjs).
  assert.match(dive, /\.tileNotes\{margin:10px 0 0;font-size:12\.5px;line-height:1\.6;color:#8c98ab\}\.tileNotes span\{display:block;white-space:nowrap\}/);
  assert.doesNotMatch(dive, /\.tiles em\{/);
});

test("the Theme Ranking sample ends like the real screen: the update line and 「提供：Twelve Data」, no 「強い順に、上から並びます。」", () => {
  const sample = read("app/research/pro-experience/samples/theme-ranking.tsx");
  assert.doesNotMatch(sample, /強い順に|Strongest first/);
  assert.match(sample, /<UpdateLine data=\{data\} ja=\{ja\} \/>\s*<p className=\{themeStyles\.provider\}>\{ja \? "提供：Twelve Data" : "Data: Twelve Data"\}<\/p>/);
});

test("FRED's table page gives the same observations as fredgraph.csv, including the rows past the first 1,000", () => {
  const html = `<table id="data-table-observations"><thead><tr><th scope="col">DATE</th><th scope="col">VALUE</th></tr></thead><tbody>
    <tr>\n<th scope="row" class="pe-5">2026-09-01</th>\n<td class="pe-5"> 334.131</td>\n</tr>
    <tr>\n<th scope="row" class="pe-5">2026-10-01</th>\n<td class="pe-5"> .</td>\n</tr>
    </tbody></table><div id="extra-rows">\n#2026-11-01| 336.298\n#2026-12-01| 337.476\n</div><script>$("#x").append('<tr><th scope="row" class="pe-5">'+ parts[0] +'</th>')</script>`;
  assert.deepEqual(readFredTable(html), [{ date: "2026-09-01", value: 334.131 }, { date: "2026-11-01", value: 336.298 }, { date: "2026-12-01", value: 337.476 }]);
  assert.deepEqual(readFredTable(html), readFredCsv("observation_date,CPIAUCSL\n2026-09-01,334.131\n2026-10-01,.\n2026-11-01,336.298\n2026-12-01,337.476"));
  assert.deepEqual(fromObservations("cpi", readFredTable(html)), [{ period: "2026-12", value: 0.4, decimals: 1 }]);
  assert.deepEqual(readFredTable("<html>Access denied</html>"), []);
  const server = read("lib/research/economic-history-server.ts");
  assert.match(server, /const rows = kept\.length \? kept : await direct\(spec\.id\);/, "the monitor's copy first, FRED's table page only for a series it lacks");
});
