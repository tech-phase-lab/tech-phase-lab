import test from "node:test";
import assert from "node:assert/strict";
import { buildTwelveFinancials, prepareTwelveDisplay } from "../lib/research/twelve-data-financials.ts";
import { comparisonScores, comparisonMetric, comparisonLeaders, radarPoint } from "../lib/research/comparison-scorecard.ts";
import { currentComparisonAnalysis } from "../lib/research/comparison-analysis.ts";
import { applyValueCheck } from "../lib/research/comparison-value.ts";
const figure=score=>({score,exact:score,pe:score,ps:score,peNow:20,psNow:4,basis:"pe-ps",period:null,asOf:"2026-10-02"});
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const now=Date.parse("2026-10-04T10:00:00Z"),at=new Date(now).toISOString();
function bundle(ticker="AAA",forwardPE=20) {
  const periods=["2026-08-31","2026-05-31","2026-02-28","2025-11-30","2025-08-31"];
  return {ticker,retrievedAt:at,accountingBasis:"us-gaap",
    income:{meta:{symbol:ticker,currency:"USD",period:"Quarterly"},income_statement:periods.map((fiscal_date,i)=>({fiscal_date,quarter:[4,3,2,1,4][i],year:i<4?2026:2025,sales:i===4?100:120,operating_income:i===4?20:24,eps_diluted:2}))},
    cashFlow:{meta:{symbol:ticker,currency:"USD",period:"Quarterly"},cash_flow:[{fiscal_date:periods[0],quarter:4,year:2026,operating_activities:{operating_cash_flow:30},investing_activities:{capital_expenditures:-12}}]},
    statistics:{retrievedAt:at,payload:{meta:{symbol:ticker,currency:"USD"},statistics:{valuations_metrics:{forward_pe:forwardPE,trailing_pe:24},financials:{most_recent_quarter:periods[0],income_statement:{diluted_eps_ttm:5},balance_sheet:{current_ratio_mrq:2,total_cash_mrq:100,total_debt_mrq:50}}}}},
    series:{retrievedAt:at,adjust:"splits",payload:{meta:{symbol:ticker,currency:"USD",interval:"1day"},values:[{datetime:"2026-10-02",close:"120"},{datetime:"2026-07-03",close:"100"}]}}};
}
test("provider responses reach the exact production radar/bar/JA/EN contract with seven scores",()=>{
  const {financials:c,scores}=prepareTwelveDisplay(bundle(),now);
  assert.equal(c.quarterRevenue.end,"2026-08-31"); assert.equal(c.quarterRevenue.filed,null);assert.equal(c.quarterRevenue.accession,null);
  assert.equal(c.quarterRevenue.start,null); assert.equal(c.revenue,null); // no annual substitution
  // Valuation is Treasure Hunt's figure, added per comparison (applyValueCheck); the provider's forward P/E no longer scores it (owner, Nov 26).
  assert.deepEqual(scores.map(s=>s.value),[10,4,null,10,7,7,8]);
  assert.equal(comparisonMetric(c,"valuation","ja",now),"未取得");
  assert.ok(!c.preparedAnalysis.items.some(i=>i.id==="valuation"));
  const [v]=applyValueCheck([{...c,ticker:"AAA"}],{values:{AAA:figure(20)}},now);
  assert.deepEqual(comparisonScores(v,now).map(s=>s.value),[10,4,7,10,7,7,8]);
  assert.ok(comparisonScores(v,now).every((s,i)=>radarPoint(s.value,i,7)!==null));
  assert.equal(comparisonMetric(v,"valuation","ja",now),"5年平均より20%安い");
  assert.equal(comparisonMetric(v,"valuation","en",now),"20% below its 5-year average");
  // A score and a snapshot line only: never a strength or weakness (owner, Nov 29).
  assert.ok(!v.preparedAnalysis.items.some(i=>i.id==="valuation"));
  assert.equal(c.preparedAnalysis.method,"deterministic");
  assert.ok(currentComparisonAnalysis(c,now));
});
test("a missing endpoint leaves the other factors usable; missing does not become zero",()=>{
  const b=bundle();delete b.statistics;delete b.series;
  const c=buildTwelveFinancials(b,now),s=comparisonScores(c,now);
  assert.equal(s.find(x=>x.id==="valuation").value,null);
  assert.equal(s.find(x=>x.id==="financial").value,null);
  assert.equal(s.find(x=>x.id==="momentum").value,null);
  assert.equal(s.find(x=>x.id==="growth").value,7);
  assert.equal(s.find(x=>x.id==="stability").value,10);
});
test("statistics stay in use for a week when a refresh is skipped, then disappear from both graph and highlights, while quarter survives",()=>{
  const c=buildTwelveFinancials(bundle(),now);
  // Owner, Nov 26: a skipped daily refresh no longer turns financial strength into "—" after 36 hours.
  assert.equal(comparisonScores(c,now+48*3600000).find(s=>s.id==="financial").value,10);
  const later=now+8*86400000;
  assert.equal(comparisonScores(c,later).find(s=>s.id==="financial").value,null);
  assert.equal(comparisonScores(c,later).find(s=>s.id==="growth").value,7);
  assert.ok(!currentComparisonAnalysis(c,later).items.some(i=>i.id==="financial"));
});
test("nonpositive forward P/E and missing debt never create a cheap-stock or debt-free score",()=>{
  for(const pe of [null,0,-8]) {
    const b=bundle("AAA",pe);delete b.statistics.payload.statistics.financials.balance_sheet.total_debt_mrq;
    const scores=comparisonScores(buildTwelveFinancials(b,now),now);
    assert.equal(scores.find(s=>s.id==="valuation").value,null);assert.equal(scores.find(s=>s.id==="financial").value,null);
  }
});
test("statistics from a different symbol or reporting period cannot fill the current quarter",()=>{
  for(const change of [b=>b.statistics.payload.meta.symbol="BBB",b=>b.statistics.payload.statistics.financials.most_recent_quarter="2026-05-31"]) {
    const b=bundle();change(b);
    assert.equal(buildTwelveFinancials(b,now).twelveData.statistics,null);
  }
});
test("stability needs four consecutive complete quarters, not selected profitable observations",()=>{
  const b=bundle();b.income.income_statement[1].operating_income=null;
  assert.equal(comparisonScores(buildTwelveFinancials(b,now),now).find(s=>s.id==="stability").value,null);
  const negative=bundle();negative.income.income_statement.forEach(r=>r.operating_income=-10);
  assert.equal(comparisonScores(buildTwelveFinancials(negative,now),now).find(s=>s.id==="stability").value,0);
});
test("unadjusted, stale or duplicated price history cannot create momentum",()=>{
  for(const change of [b=>b.series.adjust="none",b=>b.series.payload.values.push({...b.series.payload.values[0]}),b=>b.series.payload.values[0].datetime="2026-08-01"]) {
    const b=bundle();change(b);
    assert.equal(buildTwelveFinancials(b,now).twelveData.momentum,null);
  }
});
test("two/three-company leaders use the displayed score, and cannot win against missing data",()=>{
  const values={values:{AAA:figure(30),BBB:figure(10),CCC:figure(-10)}};
  const [a,b,c]=applyValueCheck(["AAA","BBB","CCC"].map(t=>({...buildTwelveFinancials(bundle(t),now),ticker:t})),values,now);
  assert.deepEqual(comparisonLeaders([a,b],"valuation",now),[true,false]);
  assert.deepEqual(comparisonLeaders([a,b,c],"valuation",now),[true,false,false]);
  c.valueCheck=null;assert.deepEqual(comparisonLeaders([a,b,c],"valuation",now),[false,false,false]);
});
test("the actual cards render seven-axis status, bars, provider metrics and compact bullets in JA/EN",async()=>{
  const require=createRequire(import.meta.url),{transform,loadBindings}=require("next/dist/build/swc");
  await loadBindings();
  const source=await readFile(new URL("../app/research/compare/comparison-visuals.tsx",import.meta.url),"utf8");
  const functions=source.slice(source.indexOf("function StatusChart("),source.indexOf("\nexport {"));
  const scoreURL=new URL("../lib/research/comparison-scorecard.ts",import.meta.url).href;
  const reactURL=pathToFileURL(require.resolve("react")).href;
  const input=`import React from ${JSON.stringify(reactURL)};
    import {comparisonScores,comparisonMetric,listedTraits,comparisonLeaders,comparisonAvailability,hasRecentBalance,hasRecentQuarter,radarPoint,compositeScore} from ${JSON.stringify(scoreURL)};
    import {VALUE_LABELS,valueAsOfLine,valueCheckItem} from ${JSON.stringify(new URL("../lib/research/comparison-value.ts",import.meta.url).href)};
    const styles=new Proxy({}, {get:(_,key)=>String(key)});const companyColors=["#ddc38a","#9ed8c3","#a5badf"];const colorOf=(index,offset=0)=>companyColors[(index+offset)%companyColors.length];const shownScore=value=>value===null?null:1+0.8*value;
    ${functions}\nexport {CompanyScoreCard,ScoreOverview,ScoreHeadline,StatusOverlay};`;
  const compiled=await transform(input,{filename:"comparison-render-check.tsx",jsc:{parser:{syntax:"typescript",tsx:true},transform:{react:{runtime:"classic"}},target:"es2022"},module:{type:"es6"}});
  const {CompanyScoreCard,ScoreOverview,ScoreHeadline,StatusOverlay}=await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString("base64")}`);
  const companies=applyValueCheck(["AAA","BBB","CCC"].map((ticker,i)=>({...buildTwelveFinancials(bundle(ticker,10+i*10),now),ticker,name:`Example ${ticker}`,peer:"example",caution:{ja:"",en:""}})),{values:{AAA:figure(36),BBB:figure(-12),CCC:figure(0)}},now);
  for(const lang of ["ja","en"]){
    const card=renderToStaticMarkup(React.createElement(CompanyScoreCard,{company:companies[0],lang,now}));
    assert.equal((card.match(/<circle /g)||[]).length,7);
    assert.match(card,/Example AAA<\/span><small>AAA/);assert.doesNotMatch(card,/null|undefined/);
    assert.ok((card.match(/<li /g)||[]).length<=8);
    const table=renderToStaticMarkup(React.createElement(ScoreOverview,{companies,lang,now}));
    assert.equal((table.match(/class="scoreTrack"/g)||[]).length,21);
    assert.match(table,lang==="ja"?/5年平均より36%安い/:/36% below its 5-year average/);
    assert.match(table,lang==="ja"?/5年平均より12%高い/:/12% above its 5-year average/);
    assert.match(table,lang==="ja"?/5年平均と同じ水準/:/In line with its 5-year average/);
    assert.match(table,/data-winner="true"/);
  }
});

test("sample and production summaries use complete seven-factor scores and grounded risks",async()=>{
  const {buildComparisonSample}=await import("../lib/research/comparison-sample.ts");
  const {overallComparison}=await import("../lib/research/comparison-scorecard.ts");
  const sample=buildComparisonSample(),companies=sample.companies;
  for(const c of companies)assert.ok(c.preparedAnalysis.items.some(i=>i.kind==="weakness"),c.ticker);
  assert.ok(companies[0].preparedAnalysis.items.some(i=>i.id==="margin-decline" && i.short.ja.includes("38.0→32.0")));
  assert.ok(companies[1].preparedAnalysis.items.some(i=>i.id==="cash-generation" && i.kind==="weakness"));
  assert.ok(companies[1].preparedAnalysis.items.some(i=>i.id==="debt-cash"));
  // A three-month price fall is scored, never listed as a weakness (owner, Nov 27).
  assert.ok(companies.every(c=>!c.preparedAnalysis.items.some(i=>i.id==="momentum")));
  for(const count of [2,3])for(const lang of ["ja","en"]){
    const result=overallComparison(companies.slice(0,count),lang,now);
    assert.match(result.title,/DEMO-A/);
    // Owner, Nov 15: the scores are shown above, so the sentence names the leader and why in plain words, with one caution, and repeats no score.
    assert.match(result.description,lang==="ja" ? /^DEMO-Aは.+で(大きく)?上回ります。DEMO-[BC]は.+が強みですが、.+。$/ : /^DEMO-A is (well )?ahead in .+\. DEMO-[BC] scores higher on .+, but .+\.$/);
    assert.doesNotMatch(result.description,/\/10|全社にそろう|every company has|総合点を押し上げ/);
  }
  // Owner, Nov 29: business factors only, each with its figure (before: 「…DEMO-Bは株価の勢いが強みですが…」).
  assert.equal(overallComparison(companies.slice(0,2),"ja",now).description,"DEMO-Aは流動比率 2.10倍の財務の余力と簡易FCF率 18.0%の資金を生む力で大きく上回ります。DEMO-Bは売上前年比 +65.0%の成長性が強みですが、簡易FCFがマイナス（売上比 -6.0%）です。");
  // When the runner-up has no strength of its own, the one caution is the leader's weakness (here its margin decline).
  const low={...companies[0],ticker:"LOW",quarterRevenueGrowth:companies[0].quarterRevenueGrowth-40,preparedAnalysis:{...companies[0].preparedAnalysis,items:[]}};
  assert.match(overallComparison([companies[0],low],"ja",now).description,/^DEMO-Aは.+の成長性で大きく上回ります。ただし、DEMO-Aは営業利益率が38\.0%から32\.0%に下がっています。$/);
  assert.match(overallComparison([companies[0],low],"en",now).description,/^DEMO-A is well ahead in growth \(.+\)\. However, DEMO-A's operating margin fell from 38\.0% to 32\.0%\.$/);
  const later=currentComparisonAnalysis(companies[1],now+8*86400000); // statistics older than a week (owner, Nov 26: kept a week)
  assert.ok(!later.items.some(i=>i.id==="debt-cash"));
  const missing=structuredClone(companies);missing[1].twelveData.statistics=null;
  // Owner, Nov 15: a missing factor no longer blocks the overall view; the factors every company has are averaged and the count is said.
  const partial=overallComparison(missing,"ja",now);
  assert.doesNotMatch(partial.title,/揃っていません/);
  // The yardstick moves to the caveats list; the sentence itself does not repeat it.
  assert.match(partial.note,/^総合点は、全社にそろう\d項目の平均です。$/);
  assert.doesNotMatch(partial.description,/全社にそろう/);
  const bare=structuredClone(companies);for(const c of bare){c.twelveData=undefined;c.quarterFcfMargin=null;c.balance=undefined;c.valueCheck=null;}
  assert.match(overallComparison(bare,"ja",now).title,/揃っていません/, "fewer than three common factors: still no ranking");
  const tied=[companies[0],{...companies[0],ticker:"TIE"}];
  assert.match(overallComparison(tied,"ja",now).title,/拮抗/);
});

test("comparison screen no longer offers the sample, saved-snapshot trial or the pre-connection note", async () => {
  const screen = await readFile(new URL("../app/research/compare/screen.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /compare\/sample|完成イメージを見る|保存データで試す|株価データ接続後/);
});

test("no year-ago quarter at the provider: growth is quarter-on-quarter, labelled so (On, SK hynix)",()=>{
  const b=bundle();
  const rows=b.income.income_statement;
  rows[1].sales=100;                         // the quarter before: 120 vs 100
  rows[4].sales=null;                        // the year-ago quarter is empty at the provider
  const c=buildTwelveFinancials(b,now);
  assert.equal(c.quarterRevenueGrowth,null);
  assert.ok(Math.abs(c.quarterRevenueQoq-20)<1e-9);
  const growth=comparisonScores(c,now).find(s=>s.id==="growth");
  assert.notEqual(growth.value,null);
});

test("cash flow one quarter behind the income statement: free cash flow on that quarter's own revenue, named on screen (ASML)",()=>{
  const b=bundle();
  b.cashFlow.cash_flow=[{fiscal_date:"2026-05-31",quarter:3,year:2026,operating_activities:{operating_cash_flow:36},investing_activities:{capital_expenditures:-12}}];
  b.income.income_statement[1].sales=80;
  const c=buildTwelveFinancials(b,now);
  assert.equal(c.quarterFcfMargin,30);                 // (36 - 12) / 80
  assert.equal(c.supplementedFromQuarter,"2026-05-31");
  assert.deepEqual(c.supplemented,["cash"]);
  b.cashFlow.cash_flow[0].fiscal_date="2026-02-28";     // two quarters behind: nothing
  assert.equal(buildTwelveFinancials(b,now).quarterFcfMargin,null);
});

test("a bank at the provider: pre-tax margin for profitability and stability, cash against debt for financial strength (HSBC)",()=>{
  const b=bundle();
  for(const r of b.income.income_statement){r.pretax_income=r.operating_income;r.operating_income=null;}
  b.statistics.payload.statistics.financials.balance_sheet.current_ratio_mrq=null;
  const c=buildTwelveFinancials(b,now);
  assert.equal(c.quarterOperatingIncome.tag,"TechPhasePretaxIncome");
  assert.equal(c.quarterOperatingMargin,20);
  const s=Object.fromEntries(comparisonScores(c,now).map(x=>[x.id,x.value]));
  assert.notEqual(s.profitability,null);
  assert.notEqual(s.stability,null);
  assert.equal(s.financial,10);                       // cash 100 against debt 50: capped at 1x
});
