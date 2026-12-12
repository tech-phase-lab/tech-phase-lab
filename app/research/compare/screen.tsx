"use client";
import { useMemberDisplay, useMemberSettled, useOwnerAccount } from "../member-display-provider";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { searchStocks } from "@/lib/research/stock-search";
import { comparisonCatalog } from "@/lib/research/comparison-catalog";
import type { ComparisonResult, Fact } from "@/lib/research/comparison";
import styles from "./styles.module.css";
import { CompanyScoreCard, ScoreHeadline, VerdictHeading, ScoreOverview, StatusOverlay } from "./comparison-visuals";
import ProTag from "../pro-experience/pro-tag";
import PageHeading from "../page-heading";
import TickerSearch from "./ticker-search";
import { comparisonScores, detailTraits, overallComparison } from "@/lib/research/comparison-scorecard";
import { periodName } from "@/lib/research/comparison-labels";
import { comparisonChoices, enterChoice, moveChoice } from "@/lib/research/comparison-selection";
import DetailPanels from "./detail-panels";
import { dayLabel, displayClock, zoneLabel } from "@/lib/research/display-time";
import { shortCompanyName } from "@/lib/research/company-short-name";
/** audit-fixes-1208 B3: a day as "2026年12月4日" / "Dec 4, 2026" (never "2026-12-04"); a time as "2026年12月8日 09:05 JST" (never "2026/12/8 9:05:00"). */
const shownDay = (iso: string | null | undefined, lang: "ja" | "en") => iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? dayLabel(iso, lang, true) : iso ?? "";
const shownTime = (at: string | number, lang: "ja" | "en") => `${dayLabel(at, lang, true)} ${displayClock(at, lang)} ${zoneLabel(lang)}`;
const percent = (n: number | null) => n === null ? "—" : `${n.toFixed(1)}%`;
/** External audit P08 (Dec 12): "Annual revenue changed 65.5%" read oddly; the sentence says rose / fell / was flat. */
const annualChangeEn = (n: number) => Number(n.toFixed(1)) === 0 ? "was flat (0.0%)" : `${n > 0 ? "rose" : "fell"} ${Math.abs(n).toFixed(1)}%`;
function money(f: Fact | null, lang: string) { return f ? `${new Intl.NumberFormat(lang === "ja" ? "ja-JP" : "en-US", { notation: "compact", maximumFractionDigits: 2 }).format(f.value)} ${f.unit}` : "—"; }
export default function ComparisonScreen() {
  const memberPlan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const settled = useMemberSettled();
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  const t = (a: string, b: string) => ja ? a : b;
  // A signed-out visitor reads as FREE once the check has answered (it stayed on 「会員情報を確認中…」 forever, site sweep Nov 29).
  const membership = ownerAccount ? "pro" : memberPlan ?? (settled ? "free" : "loading");
  const [queries, setQueries] = useState(["", "", ""]);
  const [suggestions, setSuggestions] = useState<{ ticker: string; name: string }[][]>([[], [], []]);
  const [activeTicker, setActiveTicker] = useState<string | null>(null);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  // The name of each chosen company, shown on its card (the ticker alone is what the comparison uses).
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [validUntil, setValidUntil] = useState(0);
  const request = useRef<AbortController | null>(null);
  const conclusion = useRef<HTMLDivElement | null>(null);
  const picker = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (membership !== "pro") { request.current?.abort(); setResult(null); setBusy(false); }
    return () => { request.current?.abort(); };
  }, [membership]);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => { setResult(null); }, Math.max(0, Math.min(validUntil - Date.now(), 2147483647)));
    conclusion.current?.scrollIntoView({ block: "start", behavior: "instant" });
    conclusion.current?.focus({ preventScroll: true });
    return () => clearTimeout(timer);
  }, [result, validUntil]);
  useEffect(() => {
    if (openSlot === null || !queries[openSlot].trim()) return;
    const slot = openSlot, query = queries[slot]; const controller = new AbortController();
    setSuggestions(current => current.map((v,index) => index === slot ? searchStocks(comparisonCatalog, query, 10) : v));
    const timer = setTimeout(async () => { try {
      const response = await fetch(`/api/research/stocks?scope=compare&q=${encodeURIComponent(query)}&limit=10`, { signal: controller.signal }); const data = await response.json();
      if (!controller.signal.aborted && data.ok && Array.isArray(data.results)) setSuggestions(current => current.map((v,index) => index === slot ? data.results : v));
    } catch {} }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [queries, openSlot]);
  function selectCompany(slot: number, company: { ticker: string; name: string }) {
    if (selection.some((ticker, index) => index !== slot && ticker === company.ticker)) return;
    setActiveTicker(null);
    request.current?.abort(); setBusy(false); setError(false); setResult(null);
    setNames(current => ({ ...current, [company.ticker]: company.name }));
    setSelection(current => { const next = [...current]; next[slot] = company.ticker; return next; });
    setQueries(current => current.map((q,index) => index === slot ? company.ticker : q)); setOpenSlot(null);
  }
  async function compare(trial=false) {
    const tickers = trial ? ["MU","SNDK"] : selection.filter(Boolean);
    if ((!trial && tickers.length < 2) || tickers.length > 3 || membership !== "pro") return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setResult(null); setError(false); setBusy(true);
    try {
      const response = await fetch(`/api/research/compare?tickers=${encodeURIComponent(tickers.join(","))}${trial ? "&trial=mu-sndk-20261004" : ""}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403) { setResult(null); window.dispatchEvent(new Event("tech-phase:membership-changed")); return; }
      if (!response.ok || !data.ok || !data.result || !Number.isFinite(data.validUntil) || data.validUntil <= Date.now()) throw Error();
      setValidUntil(data.validUntil); setResult(data.result);
    } catch { if (!controller.signal.aborted) setError(true); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  const rows: [string, (c: ComparisonResult["companies"][number]) => string][] = [
    [t("決算期末（年次）", "Fiscal year-end"), c => c.revenue?.end || "—"],
    [t("売上高", "Revenue"), c => money(c.revenue, lang)],
    [t("前年売上高", "Prior-year revenue"), c => money(c.previousRevenue, lang)],
    [t("売上増減率 · 前年比", "Revenue change · YoY"), c => percent(c.revenueGrowth)],
    [t("営業利益率", "Operating margin"), c => percent(c.operatingMargin)],
    [t("営業キャッシュフロー", "Operating cash flow"), c => money(c.operatingCash, lang)],
    [t("現金支出の設備投資", "Cash capital expenditure"), c => money(c.capex, lang)],
    [t("簡易FCFマージン", "Simple FCF margin"), c => percent(c.fcfMargin)],
    [t("現金・現金同等物", "Cash & equivalents"), c => money(c.cash, lang)],
    [t("株式報酬 · CF調整額", "Share-based compensation (cash flow adjustment)"), c => money(c.stockCompensation, lang)],
    [t("株式報酬／売上高", "Share-based compensation / revenue"), c => percent(c.stockCompensationRatio)],
    [t("希薄化後の平均株式数 · 前年比", "Change in diluted weighted-average shares (YoY)"), c => percent(c.dilutedSharesGrowth)],
    [t("会計基準", "Accounting basis"), c => c.revenue?.basis === "us-gaap" ? "US GAAP" : c.revenue?.basis === "ifrs-full" ? "IFRS" : "—"],
  ];
  const balanceRows: [string, (c: ComparisonResult["companies"][number]) => string][] = [
    [t("貸借対照表の日付", "Balance-sheet date"), c => c.balance?.end ?? "—"],
    [t("現金・現金同等物", "Cash & equivalents"), c => money(c.balance?.cash ?? null, lang)],
    [t("流動資産", "Current assets"), c => money(c.balance?.currentAssets ?? null, lang)],
    [t("流動負債", "Current liabilities"), c => money(c.balance?.currentLiabilities ?? null, lang)],
    [t("流動比率", "Current ratio"), c => c.balance?.currentRatio == null ? "—" : `${(c.balance.currentRatio * 100).toFixed(1)}%`],
    [t("短期借入金 · 開示項目", "Short-term borrowings · reported"), c => money(c.balance?.shortBorrowings ?? null, lang)],
    [t("長期債務の1年内返済分", "Current maturities of long-term debt"), c => money(c.balance?.debtCurrent ?? null, lang)],
    [t("長期債務 · 非流動分", "Long-term debt · noncurrent"), c => money(c.balance?.debtNoncurrent ?? null, lang)],
    [t("営業リース負債 · 流動分", "Operating lease liability · current"), c => money(c.balance?.leaseCurrent ?? null, lang)],
    [t("営業リース負債 · 非流動分", "Operating lease liability · noncurrent"), c => money(c.balance?.leaseNoncurrent ?? null, lang)],
  ];
  return <ResearchToolShell showTools={!result} showHeading={false} lang={lang} setLang={setLang} title={t("銘柄比較PRO", "Compare stocks PRO")} description="">
    <div className={styles.screenWrap}>
    {!result && (lang === "ja" ? <PageHeading eyebrow="COMPARE" title="銘柄比較" description="最大3社。数字の差から、投資判断の論点へ。" /> : <header className={styles.pageHead}><div className={styles.pageTitle}><h1>{t("銘柄比較", "Compare stocks")}</h1><ProTag /></div><p>{t("最大3社。数字の差から、投資判断の論点へ。", "Compare up to three companies and see what the numbers reveal.")}</p></header>)}
    {membership === "loading" && <p role="status">{t("会員情報を確認中…", "Checking membership…")}</p>}
    {membership === "free" && <section className={styles.lock}><span aria-hidden="true">🔒</span><h2>{t("比較・評価はPRO会員限定", "Comparison is exclusive to PRO")}</h2><p>{t("2〜3社を選び、結論・実績・成長性・注意点をまとめて確認できます。", "Choose two or three companies to explore the conclusion, performance, growth and caveats.")}</p><Link href="/research/account">{t("ログイン・会員情報", "Sign in or view plans")}</Link></section>}
    {membership === "pro" && <>
      {!result && <>
      <section ref={picker} tabIndex={-1} className={styles.pickCard} aria-label={t("比較する銘柄", "Select companies")}>
        <div className={styles.pickSlots}>{[0,1,2].map(i => {
          const choices = comparisonChoices(suggestions[i], selection, i);
          const expanded = openSlot === i && Boolean(queries[i].trim()) && choices.length > 0;
          return <div key={i} className={styles.pickSlot}>
            <label className={styles.pickLabel} htmlFor={selection[i] ? undefined : `stock-${i}`}>{i === 2 ? t("3社目（任意）", "Company 3 (optional)") : t(`${i+1}社目`, `Company ${i+1}`)}</label>
            {selection[i] ? <div className={styles.pickChosen} data-slot={i}>
              <i className={styles.pickBar} style={{ background: ["#ffc247", "#4cc9f0", "#ff7ac6"][i] }} aria-hidden="true" />
              <span className={styles.pickText}><b>{selection[i]}</b><span>{shortCompanyName(names[selection[i]] ?? comparisonCatalog.find(company => company.ticker === selection[i])?.name ?? "", selection[i])}</span></span>
              <button type="button" className={styles.pickRemove} aria-label={t(`${i+1}社目をクリア`, `Clear Company ${i+1}`)} onClick={() => {
                request.current?.abort(); setBusy(false); setError(false); setResult(null); setActiveTicker(null); setOpenSlot(null);
                setQueries(current => current.map((q,index) => index === i ? "" : q));
                setSelection(current => { const next = [...current]; next[i] = ""; return next; });
              }}>×</button>
            </div> :
            <div className={styles.pickInput}>
              <span className={styles.pickPlus} aria-hidden="true">＋</span><input id={`stock-${i}`} name={`comparison-ticker-${i}`} autoCorrect="off" autoCapitalize="characters" spellCheck={false} role="combobox" aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded ? `stock-options-${i}` : undefined} aria-activedescendant={expanded && choices.some(c => c.ticker === activeTicker) ? `stock-option-${i}-${activeTicker}` : undefined} autoComplete="off" value={queries[i]} placeholder={t("会社名・銘柄コードで追加", "Company name or ticker")}
                onFocus={() => { setOpenSlot(i); setActiveTicker(null); }}
                onBlur={() => setTimeout(() => setOpenSlot(current => current === i ? null : current), 150)}
                onChange={event => {
                  const value = event.target.value; setQueries(current => current.map((q,index) => index === i ? value : q)); setOpenSlot(i); setActiveTicker(null);
                  request.current?.abort(); setResult(null); setBusy(false); setSelection(current => { const next = [...current]; next[i] = ""; return next; });
                }}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Escape") { setOpenSlot(null); setActiveTicker(null); }
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault(); setOpenSlot(i); setActiveTicker(moveChoice(choices, activeTicker, event.key === "ArrowDown" ? 1 : -1));
                  }
                  if (event.key === "Enter" && openSlot === i && queries[i].trim()) {
                    event.preventDefault(); const match = enterChoice(choices, queries[i], activeTicker); if (match) selectCompany(i, match);
                  }
                }} />
              {queries[i] && <button type="button" className={styles.pickClear} aria-label={t(`${i+1}社目をクリア`, `Clear Company ${i+1}`)} onMouseDown={event => event.preventDefault()} onClick={() => {
                request.current?.abort(); setBusy(false); setError(false); setResult(null); setActiveTicker(null); setOpenSlot(null);
                setQueries(current => current.map((q,index) => index === i ? "" : q));
                setSelection(current => { const next = [...current]; next[i] = ""; return next; });
                document.getElementById(`stock-${i}`)?.focus();
              }}>×</button>}
            </div>}
            {expanded && <div id={`stock-options-${i}`} role="listbox" aria-label={t(`${i+1}社目の候補`, `Company ${i+1} suggestions`)} className={styles.pickOptions}>{choices.map(c => <button id={`stock-option-${i}-${c.ticker}`} type="button" role="option" aria-selected={activeTicker === c.ticker} key={c.ticker} ref={element => { if (activeTicker === c.ticker) element?.scrollIntoView({ block: "nearest" }); }} onMouseDown={event => event.preventDefault()} onClick={() => selectCompany(i,c)}><strong>{c.ticker}</strong><span>{shortCompanyName(c.name, c.ticker)}</span></button>)}</div>}
          </div>;
        })}</div>
        <div className={styles.pickSubmit}><small>{selection.filter(Boolean).length} / 3 {t("社を選択", "selected")}</small><button disabled={busy || selection.filter(Boolean).length < 2} onClick={() => void compare()}>{busy ? t("精査中…", "Analyzing…") : t("この銘柄を比較する", "Compare stocks")}</button></div>
      </section>
      <TickerSearch lang={lang} selection={selection} onSelect={selectCompany} />
      </>}
      {busy && <div className={styles.loading} role="status"><span className={styles.spinner} aria-hidden="true"/><strong>{t("開示資料と比較条件を精査中…", "Checking filings and whether the figures can be compared…")}</strong><p className={styles.loadingNote}>{t("精査に最大1分ほど時間を要することがあります。", "This can take up to about a minute.")}<br />{t("期間・通貨・会計基準を確認しています。", "We're checking reporting periods, currencies, and accounting standards.")}</p></div>}
      {error && <p role="alert">{t("比較結果を取得できませんでした。選択は残っています。もう一度お試しください。", "Could not retrieve the comparison. Your selection is saved; please try again.")}</p>}
      {result && <div ref={conclusion} tabIndex={-1} className={`${styles.results} ${styles.resultView}`}>
        <button type="button" className={styles.backToCompare} onClick={()=>{setResult(null);requestAnimationFrame(()=>{picker.current?.scrollIntoView({block:"start",behavior:"instant"});picker.current?.focus({preventScroll:true});});}}><span className={styles.backChevron} aria-hidden="true">‹</span>{t("銘柄比較へ戻る", "Back to comparison")}</button>
        {(() => { const now = Date.parse(result.generatedAt), assessment = overallComparison(result.companies, lang, now); return <>
        <VerdictHeading title={result.trial ? result.conclusion[lang] : assessment.title} leader={result.trial ? undefined : assessment.leader} companies={result.companies} lang={lang} now={now}/>
        <ScoreHeadline companies={result.companies} lang={lang} now={now}/>
        <StatusOverlay companies={result.companies} lang={lang} now={now}/>
        <section className={styles.explain}><p>{result.trial ? result.trial.description[lang] : assessment.description}</p>{(result.reasons.length > 0 || (!result.trial && assessment.note)) && <details><summary>{t("比較条件・注意点", "Comparison caveats")}</summary><ul>{!result.trial && assessment.note && <li>{assessment.note}</li>}{result.reasons.map(r => <li key={r.en}>{r[lang]}</li>)}</ul></details>}<small>{result.trial && <>{t("保存データ · 自動更新なし", "Saved comparison · not automatically updated")} · </>}{t("比較作成", "Compared at")}: {shownTime(result.generatedAt, lang)}</small></section>
        <ScoreOverview companies={result.companies} lang={lang} now={now}/>
        <h2 className={styles.companiesHeading}>{t("会社ごとの長所と短所", "Pros & cons by company")}</h2>
        <div className={styles.companyCards}>{result.companies.map((c,i)=><CompanyScoreCard colorIndex={i} key={c.ticker} company={c} lang={lang} now={now}/>)}</div>
        </>; })()}
        <DetailPanels lang={lang} enforcement={!!result.enforcementEvents} method={result.trial ? <div className={styles.scoreMethod}><p>{result.trial.notes[lang]}</p><p>{t("前受金や調整FCFの定義差は長所・短所の根拠に記載しています。", "The notes on strengths and weaknesses explain the impact of prepayments and differences in how adjusted free cash flow is defined.")}</p>{result.companies[0].referenceEvaluation?.factors.map(f=><p key={f.id}><strong>{comparisonScores(result.companies[0]).find(s=>s.id===f.id)?.label[lang]}</strong>：{f.method[lang]}</p>)}<div>{result.companies.map(c=><section key={c.ticker}><h3>{c.name}（{c.ticker}）</h3>{c.referenceEvaluation?.observations?.map(o=><p key={o.en}>{o[lang]}</p>)}</section>)}</div><ul>{result.companies[0].referenceEvaluation?.sources.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></li>)}</ul></div> : undefined}>
          {result.companies.filter(c=>c.preparedAnalysis?.items.length).map(c=><section key={c.ticker}>
            <h3>{c.name}（{c.ticker}）</h3>
            <small>{t("決算期末", "Period ended")} {c.preparedAnalysis!.periodEnd}</small>
            <ul>{detailTraits(c,Date.parse(result.generatedAt)).map(item=><li key={item.id}><strong data-kind={item.kind}>{item.short[lang]}</strong><p>{item.detail[lang]}</p></li>)}</ul>
            <a href={c.preparedAnalysis!.sourceUrl} target="_blank" rel="noreferrer">{c.quarterSourceUrl === "https://twelvedata.com/" ? "Twelve Data" : t("SEC提出書類", "SEC filing")}</a>
          </section>)}
        </DetailPanels>

        {!result.trial && <>
        <details className={styles.detailNumbers}><summary>{t("詳しい数値・出典を見る", "View detailed numbers and sources")}</summary><div className={styles.results}>
        <section className={styles.numbers}><h2>{t("直近の四半期を確認", "Recent quarterly performance")}</h2><p className={styles.note}>{t("取得した決算資料にある3か月実績です。各社の期間を明記します。未取得は — 。", "Results for each individual quarter, based on the filings retrieved. Reporting periods are shown below. — means data isn't available.")}</p><div className={styles.table} style={{ "--companies": result.companies.length } as React.CSSProperties} role="table" aria-label={t("四半期比較", "Quarterly comparison")}><div role="row" className={styles.tableHead}><span role="columnheader">{t("項目", "Metric")}</span>{result.companies.map(c => <strong role="columnheader" key={c.ticker}>{c.ticker}</strong>)}</div>{([
          [t("出所", "Source"), c => c.quarterSourceUrl === "https://twelvedata.com/" ? "Twelve Data" : c.quarterRevenue?.derived ? t("SEC（第4四半期＝年度−9か月累計）", "SEC (Q4 = fiscal year − nine months)") : c.quarterRevenue ? t("SEC提出書類", "SEC filing") : "—"],
          [t("対象期間", "Period"), c => c.release ? `${c.release.period}（${t("決算発表", "released")} ${shownDay(c.release.day, lang)}）` : c.quarterRevenue ? `${c.quarterRevenue.start ? `${shownDay(c.quarterRevenue.start, lang)} — ` : ""}${shownDay(c.quarterRevenue.end, lang)}` : "—"],
          [t("四半期売上高", "Quarterly revenue"), c => `${money(c.quarterRevenue, lang)}${c.quarterRevenue && c.periodMonths ? (c.periodMonths === 6 ? t("（半期）", " (half-year)") : t("（通期）", " (full year)")) : ""}`],
          [t("売上増減率 · 前年同期比", "Revenue change · YoY"), c => percent(c.quarterRevenueGrowth)],
          [t("四半期営業利益率", "Quarterly operating margin"), c => percent(c.quarterOperatingMargin)],
        ] as [string, (c: ComparisonResult["companies"][number]) => string][]).map(([label, format]) => <div role="row" className={styles.row} key={label}><span role="rowheader">{label}</span>{result.companies.map(c => <span role="cell" key={c.ticker}>{format(c)}</span>)}</div>)}</div></section>
        <section className={styles.numbers}><h2>{t("年次の数字で比較", "Reported annual results")}</h2><p className={styles.note}>{t("各社の年次実績。金額は各社の報告通貨です。", "Annual results in each company's reporting currency.")}</p><div className={styles.table} style={{ "--companies": result.companies.length } as React.CSSProperties} role="table" aria-label={t("年次財務比較", "Annual financial comparison")}><div role="row" className={styles.tableHead}><span role="columnheader">{t("項目", "Metric")}</span>{result.companies.map(c => <strong role="columnheader" key={c.ticker}>{c.ticker}</strong>)}</div>{rows.map(([label, format]) => <div role="row" className={styles.row} key={label}><span role="rowheader">{label}</span>{result.companies.map(c => <span role="cell" key={c.ticker}>{format(c)}</span>)}</div>)}</div></section>
        <section className={styles.numbers}><h2>{t("負債と資金余力", "Debt and liquidity")}</h2><p className={styles.note}>{t("貸借対照表の数値を取得できた四半期、または年次決算の同一時点で比較。流動比率＝流動資産÷流動負債。", "Each company's figures come from a single filing and balance-sheet date: a quarterly filing with balance-sheet data, or the annual filing. Current ratio = current assets ÷ current liabilities.")}</p><div className={styles.table} style={{ "--companies": result.companies.length } as React.CSSProperties} role="table" aria-label={t("負債と流動性の比較", "Debt and liquidity comparison")}><div role="row" className={styles.tableHead}><span role="columnheader">{t("項目", "Metric")}</span>{result.companies.map(c => <strong role="columnheader" key={c.ticker}>{c.ticker}</strong>)}</div>{balanceRows.map(([label, format]) => <div role="row" className={styles.row} key={label}><span role="rowheader">{label}</span>{result.companies.map(c => <span role="cell" key={c.ticker}>{format(c)}</span>)}</div>)}</div><p className={styles.note}>{t("長期債務・短期借入・営業リースはそれぞれの開示項目です。これらだけで有利子負債総額やネットキャッシュを断定しません。ファイナンスリース、金利、返済予定、設備投資の契約は追加確認が必要です。", "Debt, borrowings, and operating leases are reported separately here. They haven't been combined into a verified total-debt or net-cash figure. Finance leases, interest, repayment dates, and capital spending commitments need a separate review.")}</p></section>
        <section><h2>{t("成長性と注意点", "Growth and things to watch")}</h2><div className={styles.companyCards}>{result.companies.map(c => <article key={c.ticker}><p className={styles.eyebrow}>{c.ticker}</p><h3>{c.name}</h3><p>{c.status === "unavailable" ? t("取得先に接続できません。ほかの会社の結果だけで順位は付けていません。", "The data source was unavailable. No ranking based on the remaining companies.") : c.status === "unsupported" ? t("比較条件を満たす年次データを確認できません。別の公式資料の接続が必要です。", "No qualifying annual data. Another official source needs to be integrated.") : c.revenueGrowth === null ? t("前年比を同じ条件で計算できません。", "A like-for-like year-on-year change is unavailable.") : t(`年次売上の増減率は${percent(c.revenueGrowth)}。買収・為替・低い前年水準による押上げは別途検証が必要です。`, `Annual revenue ${annualChangeEn(c.revenueGrowth)}. Acquisitions, FX and low-base effects need separate review.`)}</p>{c.quarterRevenue && <p>{t(`${shownDay(c.quarterRevenue.end, "ja")}に終わる${periodName(c.periodMonths).ja}は、売上前年比${percent(c.quarterRevenueGrowth)}、営業利益率${percent(c.quarterOperatingMargin)}。年次と${periodName(c.periodMonths).ja}の違いも確認してください。`, `For the ${periodName(c.periodMonths).en} ended ${shownDay(c.quarterRevenue.end, "en")}: revenue change (YoY) ${percent(c.quarterRevenueGrowth)}, operating margin ${percent(c.quarterOperatingMargin)}. Review these results alongside the annual trend.`)}</p>}
          {c.stockCompensationRatio !== null && <p>{t(`CF調整の株式報酬は売上の${percent(c.stockCompensationRatio)}。`, `Stock-based compensation added back in the cash flow statement equals ${percent(c.stockCompensationRatio)} of revenue.`)}</p>}
          {c.dilutedSharesGrowth !== null && <p>{t(`希薄化後の平均株式数は前年比${percent(c.dilutedSharesGrowth)}。`, `Diluted weighted-average shares changed by ${percent(c.dilutedSharesGrowth)} year over year.`)}</p>}
          {c.balance?.currentRatio !== null && c.balance?.currentRatio !== undefined && c.balance.currentRatio < 1 && <p className={styles.warning}>{t("流動資産が流動負債を下回っています。入出金の時期や借換え余力を確認する必要があります。これだけで資金不足とは判断しません。", "Current liabilities exceed current assets. Review cash timing and refinancing capacity; this alone does not establish a funding shortfall.")}</p>}
          <p>{c.caution[lang]}</p>{c.operatingIncome && c.operatingIncome.value < 0 && <p className={styles.warning}>{t(`${shownDay(c.operatingIncome.end, "ja")}までの年度は営業赤字です。売上成長だけで利益の成長を判断できません。`, `Operating loss for the fiscal year ended ${shownDay(c.operatingIncome.end, "en")}: revenue growth alone does not establish earnings growth.`)}</p>}{c.fcfMargin !== null && c.fcfMargin < 0 && <p className={styles.warning}>{t("営業CFから設備投資を引いた金額はマイナスです。資金調達の必要性を確認します。", "Operating cash flow less capex is negative. Review funding needs.")}</p>}<details><summary>{t("出典と計算条件", "Sources and methodology")}</summary>{c.sourceUrl && <a href={c.sourceUrl} target="_blank" rel="noreferrer">{t("SEC提出書類", "SEC filing")} · {shownDay(c.revenue?.filed, lang)}</a>}{c.balance && <p><a href={c.balance.sourceUrl} target="_blank" rel="noreferrer">{t("貸借対照表のSEC提出書類", "Balance-sheet SEC filing")} · {shownDay(c.balance.filed, lang)}</a><br/>{t("基準日", "As of")}: {shownDay(c.balance.end, lang)}</p>}{c.quarterSourceUrl && <p><a href={c.quarterSourceUrl} target="_blank" rel="noreferrer">{c.quarterSourceUrl === "https://twelvedata.com/" ? "Twelve Data" : t("四半期のSEC提出書類", "Quarterly SEC filing")} · {shownDay(c.quarterRevenue?.filed, lang)}</a><br/>{c.quarterRevenue?.tag}</p>}{c.stockCompensation && <p>{c.stockCompensation.tag}</p>}{c.dilutedShares && <p>{c.dilutedShares.tag}<br/>{t("当年／前年の平均株式数", "Current / prior average shares")}: {c.dilutedShares.value.toLocaleString()} / {c.previousDilutedShares?.value.toLocaleString() ?? "—"}</p>}<p>{t("データ取得", "Retrieved")}: {shownTime(c.retrievedAt, lang)}</p>{c.revenue && <p>{shownDay(c.revenue.start, lang)} — {shownDay(c.revenue.end, lang)}<br/>{c.revenue.tag}</p>}<p>{t("簡易FCF＝営業CF−現金支出の設備投資。", "Simple free cash flow = operating cash flow minus cash capital expenditures. It doesn't capture all leases or acquisitions. Cash holdings alone don't tell you how financially strong a company is.")}</p></details></article>)}</div></section>
        </div></details>
        </>}
      </div>}
    </>}
    </div>
  </ResearchToolShell>;
}
