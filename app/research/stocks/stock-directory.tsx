"use client";

import Link from "next/link";
import SiteHeader from "../site-header";
import HomeSidebar from "../home-sidebar";
import shell from "../research-tools.module.css";
import NavigationIcon from "../navigation-icon";
import { useSearchParams } from "next/navigation";
import { useStockFavorites } from "../use-stock-favorites";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AnnualFilingBrief } from "@/lib/research/annual-filing-briefs";
import type { CompanyNetwork } from "@/lib/research/company-network";
import type { CompanyIntroduction } from "@/lib/research/company-introductions";
import type { StockDirectoryEntry, StockProfile } from "@/lib/research/stock-directory";
import { useResearchLanguage } from "../use-research-language";
import base from "../research.module.css";
import styles from "./stocks.module.css";
import polish from "./stock-polish.module.css";
import filingStyles from "./filings.module.css";
import { MarketWorkspace } from "./market-workspace";
import { SOURCES_NOTE } from "./source-list";
import SearchRows from "./search-rows";
import { WatchToast } from "../price/star-button";
import searchStyles from "./search-redesign.module.css";
import StockThemeDiscovery from "./stock-theme-discovery";
import StockSearchHistory from "./stock-search-history";
import { useStockHistory } from "./use-stock-history";
import { stockSearchReturnPosition, stockSearchUrl } from "@/lib/research/stock-search-navigation";
import { themeReturnHref } from "@/lib/research/theme-return";
import themeReturn from "./theme-return.module.css";
import { displayClock } from "@/lib/research/display-time";
import { asOfLabel } from "@/lib/research/search-result-card";
import type { SectorLabel } from "@/lib/research/watchlist-sector";
import type { FocusView } from "@/lib/research/search-focus-server";
import { prewarm, quotesUrl, shortName, type CardQuote } from "../price/use-market";

type SearchResponse = { ok: boolean; results?: StockDirectoryEntry[]; error?: string; source?: string; asOf?: string };
type IntroducedStockProfile = StockProfile & { introduction?: CompanyIntroduction | null; network?: CompanyNetwork | null };
type ProfileResponse = { ok: boolean; profile?: IntroducedStockProfile; error?: string; profileSource?: string; asOf?: string };
type BusinessResponse = { ok: boolean; brief?: AnnualFilingBrief | null; briefStatus?: "approved" | "pending"; error?: string };
type BriefStatus = "idle" | "loading" | "approved" | "pending" | "source-unavailable";

/** The profile read a result's touch already started (owner, Dec 8: slow to open): the click takes it instead of asking again. Kept 10 seconds. */
const profileReads = new Map<string, { at: number; answer: Promise<{ ok: boolean; data: ProfileResponse }> }>();
function readProfile(ticker: string) {
  const held = profileReads.get(ticker);
  if (held && Date.now() - held.at < 10_000) return held.answer;
  const answer = fetch(`/api/research/stocks?ticker=${encodeURIComponent(ticker)}`).then(async response => ({ ok: response.ok, data: await response.json() as ProfileResponse }));
  answer.catch(() => profileReads.delete(ticker));
  profileReads.set(ticker, { at: Date.now(), answer });
  return answer;
}
/** Search answers already read this visit (speed, owner Dec 14: 「検索結果が出るのが遅い」): typing a query again, or deleting back to it, shows its
 * results at once instead of waiting for the pause and the server again. Kept five minutes. `scope=search`: no warrants, units, rights or
 * second listings of a company, the larger companies first (owner, Dec 14: 「CR」 listed rights, warrants and units like spam). */
const searchAnswers = new Map<string, { at: number; answer: Promise<SearchResponse> }>();
const SEARCH_KEPT_MS = 5 * 60_000;
function readSearch(q: string) {
  const held = searchAnswers.get(q);
  if (held && Date.now() - held.at < SEARCH_KEPT_MS) return held.answer;
  const answer = fetch(`/api/research/stocks?scope=search&q=${encodeURIComponent(q)}&limit=24`).then(async response => {
    const data = await response.json() as SearchResponse;
    if (!response.ok || !data.ok) throw new Error(data.error || "search-failed");
    return data;
  });
  answer.catch(() => { if (searchAnswers.get(q)?.answer === answer) searchAnswers.delete(q); });
  searchAnswers.set(q, { at: Date.now(), answer });
  if (searchAnswers.size > 100) searchAnswers.delete(searchAnswers.keys().next().value!);
  return answer;
}
const searchKept = (q: string) => Date.now() - (searchAnswers.get(q)?.at ?? 0) < SEARCH_KEPT_MS;

/** A result pressed (pointer down, before the click): its profile (cached by the CDN) and, on a phone, its card's price
 * (a light read the result rows already made) start before the click. The PC board (1024px+) reads its own live quote. The figures are not
 * started: a touch that only scrolls the list would spend the provider's heavier reads (app/api/research/market/facts/route.ts). */
function prefetchStock(entry: StockDirectoryEntry) {
  void readProfile(entry.ticker).catch(() => undefined);
  if (!window.matchMedia("(min-width:1024px)").matches) prewarm(quotesUrl([entry.ticker], false, true));
}

function exchangeLabel(exchange: string) {
  return exchange === "Nasdaq" ? "NASDAQ" : exchange.toUpperCase();
}

function BriefEvidence({ brief, evidenceIds, lang, label, documentUrl }: { brief: AnnualFilingBrief; evidenceIds: string[]; lang: "ja" | "en"; label: string; documentUrl: string }) {
  const evidence = evidenceIds.map((id) => brief.evidence.find((item) => item.id === id)).filter((item) => item !== undefined);
  return <details className={filingStyles.pointEvidence}>
    <summary>{lang === "ja" ? "根拠の原文を見る" : "View source"}<span className={filingStyles.srOnly}> — {label}</span><small>{evidence.length}{lang === "ja" ? "件" : " quotes"}</small></summary>
    {evidence.map((item) => <blockquote key={item.id} lang="en">{item.quote}</blockquote>)}
    <a href={documentUrl} target="_blank" rel="noreferrer">{lang === "ja" ? "年次報告書を開く" : "Open annual filing"}</a>
  </details>;
}

function filingLabel(form: string, lang: "ja" | "en") {
  const base = form.replace("/A", "");
  const labels: Record<string, [string, string]> = {
    "10-K": ["年次報告書", "Annual report"],
    "10-Q": ["四半期報告書", "Quarterly report"],
    "8-K": ["重要事項報告", "Current report"],
    "6-K": ["外国企業の重要報告", "Foreign issuer report"],
    "20-F": ["外国企業の年次報告", "Foreign issuer annual report"],
    "40-F": ["カナダ企業の年次報告", "Canadian issuer annual report"],
  };
  const label = labels[base]?.[lang === "ja" ? 0 : 1] ?? (lang === "ja" ? "SEC提出書類" : "SEC filing");
  return form.endsWith("/A") ? `${label}${lang === "ja" ? "（訂正）" : " (amended)"}` : label;
}

/** `sectors`: the research roster's sector per ticker, the same registered tag the watchlist shows (page.tsx). `focus`: 「今日の注目」 and the
 * theme rows' day change from the shared snapshot, read by the page on the server (lib/research/search-focus-server.ts). */
export default function StockDirectory({ sectors, focus }: { sectors?: Record<string, SectorLabel>; focus?: FocusView | null } = {}) {
  const [lang, setLang] = useResearchLanguage();
  const searchParams = useSearchParams();
  const routeQuery = searchParams.get("q") ?? "";
  const routeSelection = searchParams.get("stock");
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  // 「‹ 検索結果」 (owner, Dec 18: 「検索結果に戻ったら、調べた銘柄名も消してほしい」): the search field is shown empty on the way back, while the
  // search itself (its results, the address and the scroll position) stays as it was. Typing or opening a stock shows the field's own text again.
  const [fieldCleared, setFieldCleared] = useState<string | null>(null);
  // Opened from Theme Ranking (from=themes, owner Dec 6): a way back to the ranking with the genre picked there. Kept for this visit,
  // since the search rewrites the address as the visitor moves between the results and a stock.
  const [themeBack] = useState(() => themeReturnHref(searchParams.toString()));
  const favorites = useStockFavorites();
  const { history, remember, clear: clearHistory, error: historyError } = useStockHistory();
  const [results, setResults] = useState<StockDirectoryEntry[]>([]);
  const [selectedResultKey, setSelectedResultKey] = useState<string | null>(null);
  const [directQuote, setDirectQuote] = useState<{ticker:string; exchange:string; name:string} | null>(null);
  // The chosen result itself (owner, Dec 8: too many screen changes, too slow): its card is drawn at once from the result while the profile
  // is read, so the price is read alongside the profile instead of after it and no separate loading box comes and goes.
  const [chosen, setChosen] = useState<StockDirectoryEntry | null>(null);
  // The chosen result's price as its row showed it (speed, Dec 10, owner: 「銘柄検索で選んだ後の株価ボードが遅い」): the card draws it at once
  // and its own read replaces it, instead of the card standing empty until that read (and the figures) came.
  const [chosenQuote, setChosenQuote] = useState<{ ticker: string; quote: CardQuote; at: number } | null>(null);
  const [profile, setProfile] = useState<IntroducedStockProfile | null>(null);
  const [brief, setBrief] = useState<AnnualFilingBrief | null>(null);
  const [briefStatus, setBriefStatus] = useState<BriefStatus>("idle");
  const [loading, setLoading] = useState(Boolean(query.trim()));
  const [profileLoading, setProfileLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const themeSelection = useRef<string | null>(null);
  // The slim field over a chosen stock (owner, Dec 14: tapping it went back to the results, so the name could not be changed there): its own
  // text while it is edited, and the matching stocks under it; choosing one opens it in place. `adopted`: the list it was chosen from becomes
  // the results of that search, so 「‹ 検索結果」 and Back show them without the screen going back to the list first.
  const [slimDraft, setSlimDraft] = useState<{ for: string; value: string } | null>(null);
  const [slimOpen, setSlimOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<{ q: string; results: StockDirectoryEntry[]; failed?: boolean } | null>(null);
  const adopted = useRef<{ q: string; results: StockDirectoryEntry[] } | null>(null);
  const slimInput = useRef<HTMLInputElement>(null);
  const slimBlur = useRef<number | undefined>(undefined);
  const searchRequest = useRef(0);
  const profileRequest = useRef(0);
  const businessRequest = useRef(0);
  const marketTarget = useRef<HTMLDivElement>(null);
  const resultsTarget = useRef<HTMLElement>(null);
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;

  // Owner, Nov 25: choosing a stock folds the search away and the stock's page starts at the top of the screen.
  useEffect(() => {
    if (!selectedResultKey) return;
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
    return () => window.cancelAnimationFrame(frame);
  }, [selectedResultKey]);

  const openThemeResult = useEffectEvent((entry: StockDirectoryEntry) => { void selectStock(entry); });

  function changeQuery(value: string) {
    setFieldCleared(null);
    setQuery(value);
    window.history.replaceState(null, "", stockSearchUrl(value));
  }

  function closeDetail() {
    profileRequest.current += 1;
    businessRequest.current += 1;
    setSelectedResultKey(null);
    setProfile(null);
    setChosen(null);
    setDirectQuote(null);
    setProfileLoading(false);
    setBrief(null);
    setBriefStatus("idle");
    setError(null);
  }

  const restoreRoute = useEffectEvent(() => {
    if (routeQuery !== query) { setQuery(routeQuery); return; }
    if (routeSelection) {
      const entry = results.find(item => `${item.ticker}:${item.cik}:${item.exchange}` === routeSelection);
      if (entry && routeSelection !== selectedResultKey) void selectStock(entry, false);
      return;
    }
    if (!selectedResultKey) return;
    closeDetail();
    requestAnimationFrame(() => {
      const y = stockSearchReturnPosition(window.history.state, routeQuery);
      if (y !== null) window.scrollTo({ top: y, behavior: "instant" });
      else resultsTarget.current?.scrollIntoView({ block: "start" });
    });
  });

  useEffect(() => { restoreRoute(); }, [routeQuery, routeSelection, results]);

  /** 「‹ 検索結果」: the results as they were (query, list, scroll position), the same as the browser's Back. */
  function showSearchResults() {
    setFieldCleared(query);
    if (stockSearchReturnPosition(window.history.state, query) !== null && routeSelection) { window.history.back(); return; }
    window.history.replaceState(null, "", stockSearchUrl(query));
    closeDetail();
  }

  useEffect(() => {
    const q = query.trim();
    const requestId = ++searchRequest.current;
    // A stock chosen in place from the slim field: its list is this search's results, and the chosen stock stays open.
    const taken = adopted.current;
    if (taken && taken.q === q) { adopted.current = null; setResults(taken.results); setError(null); setLoading(false); return; }
    profileRequest.current += 1;
    businessRequest.current += 1;
    setProfile(null);
    setChosen(null);
    setDirectQuote(null);
    setProfileLoading(false);
    setResults([]);
    setSelectedResultKey(null);

    setBrief(null);
    setBriefStatus("idle");

    setError(null);
    if (!q) { setResults([]); setLoading(false); return; }
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await readSearch(q);
        if (controller.signal.aborted || requestId !== searchRequest.current) return;
        const nextResults = data.results ?? [];
        setResults(nextResults);
        if (themeSelection.current === q) {
          themeSelection.current = null;
          const exact = nextResults.find(entry => entry.ticker === q);
          if (exact) openThemeResult(exact);
          else if (q === "DRAM" || q === "GLDM") {
            const quote = q === "DRAM"
              ? {ticker:q,exchange:"CBOE",name:"Roundhill Memory ETF"}
              : {ticker:q,exchange:"AMEX",name:"SPDR Gold MiniShares ETF"};
            setDirectQuote(quote);
            setSelectedResultKey(`${quote.exchange}:${q}`);
          }
        }
        setAsOf(data.asOf ?? null);
      } catch (reason) {
        if (controller.signal.aborted || requestId !== searchRequest.current) return;
        setResults([]);
        setError(reason instanceof Error ? reason.message : "search-failed");
      } finally {
        if (requestId === searchRequest.current) setLoading(false);
      }
    }, searchKept(q) ? 0 : 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  /** `searchQuery`: the search the stock was found by (the slim field's own, when it is chosen there). */
  async function selectStock(entry: StockDirectoryEntry, navigate: boolean | CardQuote = true, searchQuery = query) {
    // From a result row the second argument is that row's quote (search-rows.tsx); from the route or a theme it is the navigate flag.
    const rowQuote = typeof navigate === "object" ? navigate : undefined;
    setFieldCleared(null);
    if (typeof navigate === "object") navigate = true;
    setChosenQuote(rowQuote && rowQuote.price ? { ticker: entry.ticker, quote: rowQuote, at: Date.now() } : null);
    const key = `${entry.ticker}:${entry.cik}:${entry.exchange}`;
    if (navigate && key !== selectedResultKey) {
      const state = { stockSearch: { query: searchQuery, y: searchQuery === query && !selectedResultKey ? window.scrollY : 0 } };
      window.history.replaceState(state, "", stockSearchUrl(searchQuery));
      // Next.js decorates replaceState's argument; do not reuse it for pushState.
      window.history.pushState({ stockSearch: state.stockSearch }, "", stockSearchUrl(searchQuery, key));
    }
    setSelectedResultKey(key);
    setProfile(current => current?.ticker === entry.ticker ? current : null);
    setChosen(entry);
    setDirectQuote(null);
    const requestId = ++profileRequest.current;
    businessRequest.current += 1;
    setProfileLoading(true);

    setBrief(null);
    setBriefStatus("idle");

    setError(null);
    try {
      const { ok, data } = await readProfile(entry.ticker);
      profileReads.delete(entry.ticker);
      if (requestId !== profileRequest.current) return;
      if (!ok || !data.ok || !data.profile) throw new Error(data.error || "profile-failed");
      setProfile(data.profile);
      remember(data.profile.ticker);
      setAsOf(data.asOf ?? asOf);
      if (data.profile.latestAnnualFiling && !data.profile.introduction) void loadBusiness(entry.ticker);
    } catch (reason) {
      if (requestId !== profileRequest.current) return;
      setError(reason instanceof Error ? reason.message : "profile-failed");
    } finally {
      if (requestId === profileRequest.current) setProfileLoading(false);
    }
  }

  async function loadBusiness(ticker: string) {
    const requestId = ++businessRequest.current;

    setBriefStatus("loading");

    try {
      const response = await fetch(`/api/research/stocks?ticker=${encodeURIComponent(ticker)}&view=business`);
      const data = await response.json() as BusinessResponse;
      if (requestId !== businessRequest.current) return;
      if (!response.ok || !data.ok) {
        if (response.status === 404 || response.status === 422) { setBriefStatus("source-unavailable"); return; }
        throw new Error(data.error || "business-section-failed");
      }

      setBrief(data.brief ?? null);
      setBriefStatus(data.briefStatus === "approved" && data.brief ? "approved" : "pending");
    } catch {
      if (requestId === businessRequest.current) {

        setBriefStatus("source-unavailable");
      }
    }
  }

  const errorMessage = error ? t("銘柄情報を取得できませんでした。少し待って再検索してください。", "Company data is unavailable. Please try again shortly.") : null;
  // A chosen stock folds the search screen away (owner, Nov 25): the heading, history, results and their time are hidden, not removed, so
  // 「‹ 検索結果」 and Back find the same list (and its prices) at the same scroll position.
  const detail = Boolean(selectedResultKey);
  // The slim field names the chosen stock (sheet: 「⌕ NVDA ×」); the search itself (e.g. 「NV」) is kept for 「‹ 検索結果」 and Back.
  const selectedTicker = directQuote?.ticker ?? profile?.ticker ?? selectedResultKey?.split(":")[0] ?? "";
  // The card under the search: the profile once read, the chosen result until then — the same card (one key), so it is never drawn twice.
  const stock = profile ?? chosen;
  const asOfNote = asOf ? <time dateTime={asOf}>{asOfLabel(displayClock(asOf, lang), lang)}</time> : null;
  // The first screen (owner, Nov 26): nothing typed and no stock chosen. It fits one phone screen, so the page's footer is left out there.
  const start = !query.trim() && !detail && !profile && !errorMessage;
  const fieldValue = fieldCleared !== null && fieldCleared === query ? "" : query;
  const openTicker = (ticker: string) => { themeSelection.current = ticker; changeQuery(ticker); };
  const slimValue = slimDraft && slimDraft.for === selectedTicker ? slimDraft.value : selectedTicker;
  const slimQuery = detail && slimOpen && slimValue.trim() && slimValue.trim().toUpperCase() !== selectedTicker ? slimValue.trim() : "";
  const slimList = slimQuery && suggestions?.q === slimQuery ? suggestions : null;
  function chooseInPlace(entry: StockDirectoryEntry, list: StockDirectoryEntry[], q: string) {
    window.clearTimeout(slimBlur.current);
    adopted.current = { q, results: list };
    setSlimOpen(false);
    setSlimDraft(null);
    slimInput.current?.blur();
    themeSelection.current = null;
    setQuery(q);
    void selectStock(entry, true, q);
  }
  // The slim field's matches, read the same way as the search's own results (the same answers, kept the same five minutes).
  useEffect(() => {
    if (!slimQuery) return;
    let current = true;
    const timer = window.setTimeout(() => {
      readSearch(slimQuery).then(data => { if (current) setSuggestions({ q: slimQuery, results: data.results ?? [] }); },
        () => { if (current) setSuggestions({ q: slimQuery, results: [], failed: true }); });
    }, searchKept(slimQuery) ? 0 : 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [slimQuery]);
  function submitSlim() {
    if (!slimQuery) return;
    const exact = slimList?.results.find(entry => entry.ticker === slimQuery.toUpperCase());
    if (exact && slimList) { chooseInPlace(exact, slimList.results, slimQuery); return; }
    // No stock of exactly that ticker: the results of the search, as the search field does.
    setSlimOpen(false);
    setSlimDraft(null);
    themeSelection.current = null;
    changeQuery(slimQuery);
  }

  return <div className={start ? `${base.app} ${searchStyles.fit}` : base.app} lang={lang}>
    <a className={base.skip} href="#stock-search-main">{t("本文へ移動", "Skip to content")}</a>
    <SiteHeader lang={lang} setLang={setLang} nav={<nav className={base.primaryNav} aria-label={t("メインメニュー", "Main navigation")}><Link href="/research/capital-map"><NavigationIcon name="changes" />{t("資本マップ", "CAPITAL MAP")}</Link><Link href="/research/stocks" aria-current="page"><NavigationIcon name="search" />{t("米国株を探す", "Find stocks")}</Link><Link href="/research#metrics"><NavigationIcon name="metrics" />{t("決算・指標", "Financials")}</Link></nav>} />
    <div className={shell.withSidebar}>
    <aside className={shell.toolSidebar}><HomeSidebar lang={lang} tab="home" standalone pathname="/research/stocks" /></aside>
    <WatchToast />
    <main id="stock-search-main" className={`${styles.main} ${styles.sidebarMain}`}>
      {themeBack && <Link href={themeBack} className={themeReturn.back}>← {t("テーマランキング", "Theme Ranking")}</Link>}
      {detail && <div className={searchStyles.detailBar}>
        <button type="button" className={searchStyles.backButton} onClick={showSearchResults}><span aria-hidden="true">‹</span>{t("検索結果", "Results")}</button>
        <div className={searchStyles.slimWrap}>
        <div className={searchStyles.slimField}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></svg>
          <input ref={slimInput} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="search" enterKeyHint="search" value={slimValue}
            onFocus={() => { window.clearTimeout(slimBlur.current); setSlimOpen(true); }}
            onBlur={() => { slimBlur.current = window.setTimeout(() => { setSlimOpen(false); setSlimDraft(null); }, 200); }}
            onChange={(event) => { setSlimOpen(true); setSlimDraft({ for: selectedTicker, value: event.target.value }); }}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); submitSlim(); } else if (event.key === "Escape") { setSlimDraft(null); slimInput.current?.blur(); } }}
            aria-label={t("米国株を検索", "Search U.S. stocks")} aria-expanded={Boolean(slimQuery)} aria-controls="slim-matches" aria-autocomplete="list" role="combobox" />
          <button type="button" aria-label={t("入力を消す", "Clear")} onPointerDown={(event) => event.preventDefault()} onClick={() => { setSlimDraft({ for: selectedTicker, value: "" }); setSlimOpen(true); slimInput.current?.focus(); }}><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>
        </div>
        {slimQuery && <ul id="slim-matches" className={searchStyles.slimMatches} role="listbox" aria-label={t("検索結果", "Search results")} aria-busy={!slimList} onPointerDown={(event) => event.preventDefault()}>
          {!slimList ? <li className={searchStyles.slimNote} role="status">{t("検索中…", "Searching…")}</li>
            : slimList.failed ? <li className={searchStyles.slimNote} role="status">{t("銘柄情報を取得できませんでした。少し待って再検索してください。", "Company data is unavailable. Please try again shortly.")}</li>
            : slimList.results.length === 0 ? <li className={searchStyles.slimNote} role="status">{t("該当銘柄が見つかりません", "No matching ticker")}</li>
            : slimList.results.slice(0, 6).map(entry => <li key={`${entry.ticker}:${entry.cik}:${entry.exchange}`} role="option" aria-selected={false}>
              <button type="button" onClick={() => chooseInPlace(entry, slimList.results, slimQuery)}><b>{entry.ticker}</b><span>{shortName(entry.name, entry.ticker)}</span></button>
            </li>)}
        </ul>}
        </div>
      </div>}
      <div hidden={detail}>
      <section className={searchStyles.hero}>
        <p className={searchStyles.eyebrow}>STOCK DISCOVERY</p>
        <h1 className={searchStyles.title}>{t("銘柄検索", "Stock search")}</h1>
        <div className={searchStyles.bar}>
          <span className={searchStyles.glass} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></svg></span>
          <input className={searchStyles.input} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="search" value={fieldValue} onChange={(event) => { themeSelection.current = null; changeQuery(event.target.value); }} aria-label={t("米国株を検索", "Search U.S. stocks")} />
          {/* The placeholder (owner, Nov 26), drawn over the empty field so a slowly blinking caret can follow it; the field's own caret takes over on focus. */}
          {!fieldValue && <span className={searchStyles.hint} aria-hidden="true">{t("会社名・ティッカー", "Company or ticker")}<i /></span>}
          {fieldValue && <button type="button" className={searchStyles.clear} aria-label={t("入力を消す", "Clear")} onClick={() => { themeSelection.current = null; changeQuery(""); }}><svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>}
        </div>
      </section>

      <StockSearchHistory lang={lang} history={history} onSelect={openTicker} onClear={clearHistory} />

      {!query.trim() && !profile && <StockThemeDiscovery lang={lang} focus={focus} onSelect={openTicker} />}

      {historyError && <p className={polish.resultHint} role="status">{t("このブラウザーで履歴を保存・消去できませんでした。", "Couldn’t update your search history.")}</p>}
      </div>

      {(query.trim() || errorMessage) && !directQuote && <div className={`${styles.layout} ${polish.resultLayout}`} hidden={detail}>
        <section ref={resultsTarget} className={`${styles.results} ${polish.searchResults}`} aria-labelledby="results-title" aria-busy={loading}>
          <div className={searchStyles.listHead}><h2 id="results-title" style={{ margin: 0, fontSize: 13, fontWeight: 400, color: "#8c98ab" }}>{t("検索結果", "Search results")}</h2><span aria-live="polite">{loading ? t("検索中…", "Searching…") : `${results.length}${t("件", results.length === 1 ? " result" : " results")}`}</span></div>
          {errorMessage && <div className={styles.error} role="alert"><strong>{t("取得経路を確認中", "Source unavailable")}</strong><p>{errorMessage}</p></div>}
          {!error && query.trim() && !loading && results.length === 0 && <div className={styles.empty}><strong>{t("該当銘柄が見つかりません", "No matching ticker")}</strong><p>{t("英語の企業名またはティッカーで検索してください。", "Try an English company name or ticker.")}</p></div>}
          <SearchRows results={results} lang={lang} onSelect={selectStock} onPrefetch={prefetchStock} sectors={sectors} />
          {asOf && <p className={styles.asOf}><time dateTime={asOf}>{asOfLabel(displayClock(asOf, lang), lang)}</time></p>}
        </section>

      </div>}

      {(selectedResultKey || profileLoading || profile || directQuote) && <div ref={marketTarget} className={polish.marketTarget} aria-busy={profileLoading}>
        {profileLoading && !stock && !directQuote && <div className={polish.profileLoading} role="status"><span className={styles.loader} /><strong>{t("銘柄情報を読み込み中…", "Loading company…")}</strong></div>}
        {directQuote && !profile && <MarketWorkspace key={`${directQuote.ticker}:${lang}`} {...directQuote} lang={lang} asOf={asOfNote} />}
        {stock && !directQuote && <MarketWorkspace key={`stock:${stock.ticker}`} ticker={stock.ticker} exchange={stock.exchange} name={stock.name} lang={lang} introduction={profile?.introduction} network={profile?.network} asOf={asOfNote} seed={chosenQuote?.ticker === stock.ticker ? chosenQuote : null} />}
      </div>}

      {profile && !profile.introduction && briefStatus === "approved" && brief && <section className={filingStyles.brief} aria-labelledby="annual-brief-title">
        <h2 id="annual-brief-title">{t("どんな会社？", "Company overview (Japanese)")}</h2>
        <p lang="ja">{brief.summaryJa}</p><small>{profile.latestAnnualFiling?.filingDate} · {t("年次報告書に基づく概要", "Based on the annual report")}</small>
        <h3>{t("何で稼ぐ？", "Business model")}</h3><p lang="ja">{brief.businessModelJa}</p>{profile.latestAnnualFiling && <BriefEvidence brief={brief} evidenceIds={brief.businessModelEvidenceIds} lang={lang} label={t("事業モデル", "Business model")} documentUrl={profile.latestAnnualFiling.documentUrl} />}
        <h3>{t("主なリスク", "Key risks")}</h3><ul>{brief.riskPointsJa.map((point, index) => <li key={index} lang="ja">{point.text}{profile.latestAnnualFiling && <BriefEvidence brief={brief} evidenceIds={point.evidenceIds} lang={lang} label={t("リスク", "Risk")} documentUrl={profile.latestAnnualFiling.documentUrl} />}</li>)}</ul>
        {profile.latestAnnualFiling && <BriefEvidence brief={brief} evidenceIds={brief.summaryEvidenceIds} lang={lang} label={t("企業概要", "Company overview")} documentUrl={profile.latestAnnualFiling.documentUrl} />}
      </section>}
      {profile && <details className={polish.sourceDrawer} key={profile.ticker}>
        <summary>{t("企業情報・公式資料", "Company details & filings")}<span>＋</span></summary>
        <div><p>{profile.name} · {exchangeLabel(profile.exchange)}</p>
          {profile.sicDescription && <p>{t("業種", "Industry")}: {profile.sicDescription}</p>}
          <ul>{profile.recentFilings.map((filing) => <li key={filing.accessionNumber}><time dateTime={filing.filingDate}>{filing.filingDate}</time><a href={filing.documentUrl} target="_blank" rel="noreferrer">{filingLabel(filing.form, lang)}</a></li>)}</ul>
          <a href={profile.secProfileUrl} target="_blank" rel="noreferrer">{t("公式資料をすべて見る（SEC）", "All official filings (SEC)")}</a>
        </div>
      </details>}
      {/* External audit F01 (Dec 12): the note is about the selected stock's relationship map, so a bare result list does not carry it. */}
      {!start && <footer className={styles.footer}><span>TECH PHASE RESEARCH</span>{profile && <p>{t(SOURCES_NOTE.ja, SOURCES_NOTE.en)}</p>}</footer>}
    </main>
    </div>
  </div>;
}
