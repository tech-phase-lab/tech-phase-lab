"use client";

import NavigationIcon from "./navigation-icon";
import CompanyDirectory from "./companies/company-directory";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import SiteHeader from "./site-header";
import { useMemberDisplay, useOwnerAccount } from "./member-display-provider";
import { companyHref } from "@/lib/research/company-href";
import type { Language, ResearchEvent } from "@/lib/research/data";
import { metricNames } from "@/lib/research/data";
import { valueLabel, dateLabel } from "@/lib/research/presentation";
import { researchViewFromHash, researchViewHashes, savedArticleFromHash, savedArticleHash, type ResearchView } from "@/lib/research/navigation";
import { effectiveHash, rememberHash } from "@/lib/research/view-hash";
import { useResearchLanguage } from "./use-research-language";
import styles from "./research.module.css";
import HomeTools, { HomeHelp } from "./home-tools";
import ResoluteBar from "./resolute-bar";
import Deferred from "./deferred";
import PlanCards from "./plan-cards";
import FreshnessNotice from "./freshness-notice";
import type { InitialNewsSnapshot } from "@/lib/research/general-news";
import NewsFeed from "./news/news-feed";
import { warmNews } from "./news/general-news-panel";
import ResearchPulse from "./research-pulse";
import HomeHero from "./home-hero";
import HomeSidebar from "./home-sidebar";
import ResearchNotebook from "./research-notebook";
import ResearchStamps from "./research-stamps";
import { dominantInkColor, matchesResearchSearch, orderSavedEvents } from "@/lib/research/saved-collection";
import { inkColors } from "@/lib/research/annotations";
import { stampLabels } from "./research-stamps";
import { noteCategory, noteCategoryLabel, selectResearchNotes } from "@/lib/research/research-note-selection";
import { researchNoteArticle, researchNoteHeadline } from "@/lib/research/research-note-article";
import { isMarketWideSource, marketWideSources, noteSourceLabel } from "@/lib/research/market-wide-sources";

import { useSavedResearch } from "./use-saved-research";
import { notebookKey } from "@/lib/research/saved-document";
import SavedSyncStatus from "./saved-sync-status";
import SavedEmpty from "./saved-empty";
import Disclaimer from "../resolute/disclaimer";
import { SnsLinks } from "./sns-links";
function subscribeView(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => { window.removeEventListener("hashchange", callback); window.removeEventListener("popstate", callback); };
}
function viewSnapshot() { return researchViewFromHash(effectiveHash()) ?? "home"; }


function Bookmark({ filled = false }: { filled?: boolean }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6"><path d="M6 3h12v18l-6-4-6 4V3Z" /></svg>;
}
type MonitoredCompany = {
  ticker: string;
  name: string;
  sector: { ja: string; en: string };
  verified: boolean;
};

/** Stock chips a wide screen shows before its "+N" chip (Dec 19). */
const PICK_TICKERS = 14;

export default function ResearchDashboard({ events, monitoredCompanies, initialNews }: { events: ResearchEvent[]; monitoredCompanies: MonitoredCompany[]; initialNews?: InitialNewsSnapshot | null }) {
  // The company pages are PRO only (owner, Nov 25): without PRO the ticker link opens the stock's FREE page.
  const ownerAccount = useOwnerAccount(), plan = useMemberDisplay();
  const proReader = ownerAccount || plan === "pro";
  const [lang, setLang] = useResearchLanguage();
  const restoredView = useSyncExternalStore(subscribeView, viewSnapshot, () => null);
  const tab = restoredView ?? "home";
  const [savedActiveId, setSavedActiveId] = useState("");
  const [researchArticleOpen, setResearchArticleOpen] = useState(false);
  const savedReturn = useRef<{ id: string; top: number; scroll: number } | null>(null);
  const cardButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFrame = useRef(0);
  const detailFrame = useRef(0);
  const [ticker, setTicker] = useState("all");
  const [category, setCategory] = useState("all");
  const [allTickers, setAllTickers] = useState(false);
  const [query, setQuery] = useState("");
  // The saved list's filters (owner, Dec 2): all, 👀 気になる, ⭐ 大事, 📝 with a sticky note.
  const [savedFilter, setSavedFilter] = useState<"all" | "curious" | "important" | "sticky">("all");
  const [activeId, setActiveId] = useState(events[0]?.id ?? "");
  const [storageError, setStorageError] = useState(false);
  // How many articles were saved in the last few seconds: the floating bar after saving says so.
  const [savedBurst, setSavedBurst] = useState(0);
  useEffect(() => {
    if (!savedBurst) return;
    const timer = setTimeout(() => setSavedBurst(0), 6000);
    return () => clearTimeout(timer);
  }, [savedBurst]);
  const detailRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const collection = useSavedResearch();
  const saved = collection.document.saved;
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;

  useEffect(() => { if (tab === "home") warmNews(); }, [tab]);
  useEffect(() => {
    const syncHash = () => {
      const next = researchViewFromHash(effectiveHash());
      if (next) {
        if (next === "saved") {
          const id = savedArticleFromHash(effectiveHash());
          setSavedActiveId(id);
          if (!id && savedReturn.current) {
            cancelAnimationFrame(returnFrame.current);
            returnFrame.current = requestAnimationFrame(() => {
              returnFrame.current = requestAnimationFrame(() => {
                const position = savedReturn.current;
                if (!position) return;
                const button = cardButtons.current.get(position.id);
                window.scrollTo({ top: button ? window.scrollY + button.getBoundingClientRect().top - position.top : position.scroll, behavior: "instant" });
                button?.focus({ preventScroll: true });
              });
            });
          }
        }
        const shownHash = effectiveHash();
        const noteId = shownHash.startsWith("#what-changed/") ? shownHash.slice("#what-changed/".length) : "";
        setResearchArticleOpen(Boolean(noteId));
        if (noteId) { setActiveId(noteId); setQuery(""); setTicker("all"); setCategory("all"); }
        if (next === "home") { setQuery(""); setTicker("all"); setCategory("all"); }
      }
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    window.addEventListener("popstate", syncHash);
    return () => {
      cancelAnimationFrame(returnFrame.current);
      cancelAnimationFrame(detailFrame.current);
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("popstate", syncHash);
    };
  }, []);

  const latestReview = events.map(event => event.reviewedOn).sort().at(-1);
  // The article list offers only investment-relevant official announcements, at most two per company a day (owner, Dec 2).
  // Saved articles stay in the saved list whatever this selection says: a reader's own notes are never dropped.
  const offered = selectResearchNotes(events);
  // Dec 19 (owner: official announcements of every collected company, not only the 22): the stock chips are ordered by how many
  // articles each company has. A phone scrolls them sideways; a wide screen wraps them and shows the first PICK_TICKERS with a
  // "+N" chip that opens the rest, so dozens of companies never crowd the list.
  const tickerCounts = new Map<string, number>();
  for (const event of offered) tickerCounts.set(event.ticker, (tickerCounts.get(event.ticker) ?? 0) + 1);
  const pickTickers = [...tickerCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([item]) => item);
  const hiddenTickers = allTickers ? 0 : pickTickers.slice(PICK_TICKERS).filter(item => item !== ticker).length;
  const matches = (tab === "changes" ? offered : events).filter((event) => {
    const fields = [event.ticker, event.company, event.title.ja, event.title.en, event.summary.ja, event.summary.en,
      ...(isMarketWideSource(event.ticker) ? [marketWideSources[event.ticker].name.ja, marketWideSources[event.ticker].short.ja] : [])];
    const marks = tab === "saved" ? collection.document.notebooks[notebookKey(event.id, lang)] ?? [] : [];
    return (tab === "saved" || ((ticker === "all" || event.ticker === ticker) && (category === "all" || event.category === category))) &&
      matchesResearchSearch(fields, query, marks) &&
      (tab !== "saved" || saved.includes(event.id));
  });
  const filtered = tab === "saved" ? orderSavedEvents(matches, saved, "saved") : matches;
  const savedShown = tab !== "saved" || savedFilter === "all" ? filtered : filtered.filter(event => savedFilter === "sticky"
    ? (collection.document.notebooks[notebookKey(event.id, lang)] ?? []).some(mark => mark.kind === "note" && mark.note)
    : (collection.document.stamps?.[event.id] ?? []).includes(savedFilter));
  const savedTotal = saved.filter(id => events.some(event => event.id === id)).length;
  const hasSavedArticles = saved.some(id => events.some(event => event.id === id));
  // The saved article page and the picked article both show the article alone, without the list above it.
  const showingResearchArticle = (tab === "changes" && researchArticleOpen) || (tab === "saved" && Boolean(savedActiveId));
  // An article opened by its link (#what-changed/<id>) is shown even when the list no longer offers it.
  const selected = tab === "saved" ? filtered.find(event => event.id === savedActiveId) : tab === "changes" ? events.find(event => event.id === activeId) ?? filtered[0] : filtered.find((event) => event.id === activeId) ?? filtered[0];
  const active = selected;
  const activeCompanyName = active ? monitoredCompanies.find(company => company.ticker === active.ticker)?.name ?? active.company : "";
  const activeNote = active ? active.note ?? researchNoteArticle(active) : null;
  const allMetrics = filtered.flatMap((event) => event.metrics.map((metric) => ({ metric, event })));
  function toggleSaved(id: string) {
    const removing = saved.includes(id);
    if (removing && !window.confirm(t("この記事を保存一覧から外しますか？", "Remove this article from your research notes?"))) return;
    const ok = collection.update(current => ({ ...current, saved: removing ? current.saved.filter(value => value !== id) : current.saved.includes(id) ? current.saved : [...current.saved, id] }));
    setStorageError(!ok);
    if (ok && !removing) setSavedBurst(count => count + 1);
    // Unsaving on the saved article's own page leads back to the saved list.
    if (ok && removing && tab === "saved" && id === savedActiveId) returnToSaved();
  }
  function selectEvent(id: string) {
    setActiveId(id);
    if (tab === "saved") {
      // Dec 19 (owner): the saved article is its own page (#saved/<id>), not a panel under the list. The list's place is kept for Back.
      const hash = savedArticleHash(id);
      if (!savedActiveId) {
        savedReturn.current = { id, top: cardButtons.current.get(id)?.getBoundingClientRect().top ?? 0, scroll: window.scrollY };
        window.history.pushState(null, "", hash);
      } else window.history.replaceState(null, "", hash);
      rememberHash(hash);
      setSavedActiveId(id);
    }
    if (tab === "changes") {
      setResearchArticleOpen(true);
      window.history.pushState(null, "", `#what-changed/${id}`); rememberHash(`#what-changed/${id}`);
    }
    if (tab === "saved" || tab === "changes" || window.matchMedia("(max-width: 1150px)").matches) {
      cancelAnimationFrame(detailFrame.current);
      // Wait for the selected article and collection layout to commit, then
      // place its top below the actual sticky header (including safe-area padding).
      detailFrame.current = requestAnimationFrame(() => {
        detailFrame.current = requestAnimationFrame(() => {
          const detail = detailRef.current;
          if (!detail) return;
          const headerHeight = document.querySelector<HTMLElement>("header[data-plan]")?.getBoundingClientRect().height ?? 0;
          window.scrollTo({ top: Math.max(0, window.scrollY + detail.getBoundingClientRect().top - headerHeight - 12), behavior: "instant" });
          detail.focus({ preventScroll: true });
        });
      });
    }
  }
  function returnToSaved() {
    // Opened from the list: go Back, so the browser's own Back and this button behave the same (list place and filter kept).
    if (savedReturn.current && savedArticleFromHash(window.location.hash)) window.history.back();
    else {
      // Opened directly (a reload or a shared address): replace the article page with the saved list.
      window.history.replaceState(null, "", "#saved"); rememberHash("#saved");
      window.dispatchEvent(new PopStateEvent("popstate"));
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }
  function clearFilters() { setQuery(""); setTicker("all"); setCategory("all"); }
  function openView(next: ResearchView) {
    const hash = researchViewHashes[next];
    if (next !== "saved") savedReturn.current = null;
    if (next === "saved" && tab === "saved" && savedActiveId) { returnToSaved(); return; }
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    else window.history.replaceState(null, "", hash);
    rememberHash(hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    if (next === "home") clearFilters();
    requestAnimationFrame(() => {
      (next === "home" || next === "companies" || next === "pro" || next === "changes" ? document.getElementById("research-main") : workspaceRef.current)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  if (restoredView === null) return <div className={styles.viewLoading} aria-busy="true" aria-label={t("読み込み中", "Loading")} />;

  return <div className={styles.app} lang={lang}>
    <a className={styles.skip} href="#research-main">{t("本文へ移動", "Skip to content")}</a>
    <SiteHeader lang={lang} setLang={setLang} nav={<nav className={`${styles.primaryNav} ${tab === "companies" ? styles.companyNav : ""}`} aria-label={t("メインメニュー", "Main navigation")}>
        <Link href="/research/capital-map"><NavigationIcon name="changes" /><span>{t("資本マップ", "CAPITAL MAP")}</span></Link>
        <Link href="/research/stocks"><NavigationIcon name="search" /><span>{t("米国株を探す", "Find stocks")}</span></Link>
        <button aria-current={tab === "companies" ? "page" : undefined} onClick={() => openView("companies")}><NavigationIcon name="companies" /><span>{t("監視22銘柄リスト", "22 tracked stocks")}</span></button>
        <button aria-current={tab === "metrics" ? "page" : undefined} onClick={() => openView("metrics")}><NavigationIcon name="metrics" /><span>{t("決算・指標", "Financials")}</span></button>
        <button aria-current={tab === "saved" ? "page" : undefined} onClick={() => openView("saved")}><NavigationIcon name="saved" /><span>{t("保存", "Saved")}</span><small>{saved.filter((id) => events.some((event) => event.id === id)).length}</small></button>

      </nav>} />

    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <HomeSidebar lang={lang} tab={tab} companyCount={monitoredCompanies.length} savedCount={saved.filter((id) => events.some((event) => event.id === id)).length} openView={openView} />
      </aside>

      <main id="research-main" className={styles.main}>

        {tab === "home" && <HomeHero lang={lang} />}

        {tab !== "companies" && tab !== "saved" && tab !== "home" && tab !== "changes" && <div className={styles.heading}><div><p className={styles.eyebrow}>THE RESEARCH DESK</p><h1 id="research-page-title">{tab === "pro" ? "Tech Phase PRO" : tab === "metrics" ? t("数字を、正しく比べる。", "Compare the right numbers.") : t("米国株の変化を、根拠付きで。", "U.S. stock change, backed by evidence.")}</h1>{<p>{tab === "pro" ? t("変化を読み、一歩先へ。", "Read the shifts. Think ahead.") : t("事実、解釈、次の確認点をひとつの画面に。", "The facts, the interpretation, and what to watch next.")}</p>}</div>{tab !== "pro" && <div className={styles.reviewDate}><span>{t("資料照合日", "REVIEWED ON")}</span><strong>{latestReview?.replaceAll("-", ".") ?? "—"}</strong></div>}</div>}

        {tab === "home" && <>
          <ResearchPulse lang={lang} />
          <FreshnessNotice lang={lang} />
          <HomeTools lang={lang} onPro={() => openView("pro")} onWatch={() => openView("companies")} />
          <ResoluteBar />
          <Deferred fallback={<div aria-busy="true" style={{ minHeight: 420 }} />}><NewsFeed lang={lang} initialNews={initialNews} /></Deferred>
          <HomeHelp lang={lang} />
        </>}

        {tab === "companies" && <CompanyDirectory companies={monitoredCompanies} lang={lang} />}

        {tab === "pro" && <section id="tech-phase-pro" className={`${styles.accessMatrix} ${styles.proPlans}`} aria-labelledby="research-page-title">
          <PlanCards lang={lang} />
        </section>}

        {(tab === "changes" || tab === "metrics" || tab === "saved") && <section id="what-changed" ref={workspaceRef} className={`${styles.workspace} ${tab === "saved" ? styles.savedWorkspace : ""}`}>
          <span id="metrics" className={styles.anchorTarget} aria-hidden="true" />
          <span id="saved" className={styles.anchorTarget} aria-hidden="true" />
          {tab === "saved" && !showingResearchArticle && <header className={styles.savedHeader}>
            <div><span className={styles.savedEyebrow}>RESEARCH NOTE</span><h1>{t("リサーチノート", "Research Note")}</h1></div>
            {/* Owner, fixes-1204: the mint ribbon and the saved count are back at the top right, as on 銘柄手帳; the count opens the saved list, even at 0. */}
            <span className={styles.ribbon} aria-hidden="true" />
            <button type="button" className={styles.savedCount} aria-label={t(`保存した記事 ${savedTotal}件`, `Saved articles: ${savedTotal}`)} onClick={() => openView("saved")}><Bookmark filled /><strong>{savedTotal}</strong></button>
          </header>}
          {/* Owner, note-back-1215: the saved page leads back to the article list, even with nothing saved. */}
          {tab === "saved" && !showingResearchArticle && <button type="button" className={styles.backToSaved} onClick={() => openView("changes")}><span aria-hidden="true">‹</span> {t("記事一覧に戻る", "Back to all articles")}</button>}
          {tab === "saved" && !showingResearchArticle && hasSavedArticles && <div className={`${styles.pickChips} ${styles.savedFilters}`} role="group" aria-label={t("保存した記事の絞り込み", "Filter saved articles")}>
            {([["all", t("すべて", "All")], ["curious", `👀 ${stampLabels.curious[lang]}`], ["important", `⭐ ${stampLabels.important[lang]}`], ["sticky", t("📝 付箋あり", "📝 With notes")]] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={savedFilter === id} onClick={() => setSavedFilter(id)}>{label}</button>)}
          </div>}
          {tab === "changes" && !showingResearchArticle && <header className={styles.pickHeader}>
            <div className={styles.pickBar}><button type="button" onClick={() => { clearFilters(); openView("saved"); }}>‹ {t("保存一覧へ", "Saved")}</button><span>{pickSourcesLabel(pickTickers, lang)}</span></div>
            <span className={styles.pickEyebrow}>PICK AN ARTICLE</span>
            <h1>{t("保存する記事を選ぶ", "Pick an article to save")}</h1>
            <p>{t("しおりを押すと、保存一覧に入ります。", "Tap the bookmark to add it to your saved list.")}</p>
          </header>}
          {tab === "metrics" && <div className={styles.toolbar}>
            <div className={styles.sectionTitle}><h2>{t("指標一覧", "Metrics")}</h2><span>{allMetrics.length}</span></div>
            <label className={styles.search}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input aria-label={t("銘柄・キーワードで検索", "Search ticker or keyword")} placeholder={t("銘柄・キーワードを検索", "Search ticker or keyword")} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          </div>}
          {tab === "changes" && !showingResearchArticle ? <div className={styles.pickChips} data-collapsed={hiddenTickers ? "" : undefined} role="group" aria-label={t("銘柄で絞り込み", "Filter by stock")}>
            {["all", ...pickTickers].map((item, index) => <button type="button" key={item} data-extra={index > PICK_TICKERS && item !== ticker ? "" : undefined} aria-pressed={ticker === item} onClick={() => { setTicker(item); setCategory("all"); }}>{item === "all" ? t("すべて", "All") : noteSourceLabel(item, lang)}</button>)}
            {hiddenTickers > 0 && <button type="button" className={styles.pickMore} aria-expanded="false" onClick={() => setAllTickers(true)} aria-label={t(`ほかの${hiddenTickers}社を表示`, `Show ${hiddenTickers} more companies`)}>+{hiddenTickers}</button>}
          </div> : tab !== "saved" && !showingResearchArticle && <div className={styles.filters}>
            {[{ id: "all", label: t("すべて", "All topics") }, { id: "cloud", label: t("AIクラウド", "AI cloud") }, { id: "memory", label: t("半導体", "Semiconductors") }].map((item) => <button key={item.id} aria-pressed={category === item.id} onClick={() => { setCategory(item.id); setTicker("all"); }}>{item.label}</button>)}
            {ticker !== "all" && <button className={styles.activeTicker} onClick={() => setTicker("all")} aria-label={t(`${ticker}の絞り込みを解除`, `Clear ${ticker} filter`)}>{ticker} ×</button>}
            <span className={styles.sortLabel}>{t("発表日の新しい順", "Newest announcement first")}</span>
          </div>}
          {storageError && <p role="alert" className={styles.notice}>{t("このブラウザーでは保存できません。ストレージの設定をご確認ください。", "Saving is unavailable in this browser. Check your storage settings.")}</p>}
          {((tab === "saved" && collection.status !== "synced" && collection.status !== "guest") || collection.status === "error" || collection.status === "conflict") && <SavedSyncStatus collection={collection} lang={lang} />}

          {tab === "metrics" ? <div className={styles.tableWrap}>
            {allMetrics.length ? <table><caption>{t("金額のMは100万ドル、Bは10億ドル。", "M = million dollars, B = billion dollars.")}</caption><thead><tr>{[t("銘柄 / 指標", "Ticker / metric"), t("値", "Value"), t("対象・基準", "Scope / basis"), t("期間", "Period"), t("根拠", "Source")].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{allMetrics.map(({ metric, event }) => <tr key={`${event.id}:${metric.name}`}><th scope="row"><span className={styles.tableTicker}>{event.ticker}</span>{metricNames[metric.name]?.[lang] ?? metric.name}</th><td className={styles.tableValue}>{valueLabel(metric)}</td><td>{metric.scope}<small>{metric.basis} · {metric.kind === "guidance" ? t("会社見通し", "Guidance") : metric.kind === "run-rate" ? t("年換算指標", "Run-rate") : t("実績", "Actual")}</small></td><td>{metric.period}</td><td><a href={event.sources.find((source) => source.id === metric.sourceId)?.url} target="_blank" rel="noreferrer">{t("原文", "Source")}</a></td></tr>)}</tbody></table> : <Empty lang={lang} onReset={clearFilters} />}
          </div> : <div className={`${styles.researchGrid} ${showingResearchArticle ? styles.articleOnly : ""}`}>
            {!showingResearchArticle && <div className={styles.eventList}>
              {tab === "changes" ? filtered.map((event) => {
                const category = noteCategory(event);
                const mine = saved.includes(event.id);
                return <article key={event.id} className={`${styles.pickCard} ${mine ? styles.pickSaved : ""}`}>
                  <button ref={node => { if (node) cardButtons.current.set(event.id, node); else cardButtons.current.delete(event.id); }} type="button" className={styles.pickOpen} aria-pressed={active?.id === event.id} onClick={() => selectEvent(event.id)}>
                    <span className={styles.pickTop}><b>{noteSourceLabel(event.ticker, lang)}</b>{category && <span className={styles.pickTag}>{noteCategoryLabel[category][lang]}</span>}</span>
                    <h3>{researchNoteHeadline(event)[lang]}</h3>
                    <small>{`${event.publishedOn.slice(5, 7)}/${event.publishedOn.slice(8, 10)}`}</small>
                  </button>
                  <button type="button" className={styles.pickSave} disabled={!collection.editable} aria-label={mine ? t("保存を解除", "Remove from saved") : t("リサーチを保存", "Save research")} aria-pressed={mine} onClick={() => toggleSaved(event.id)}><Bookmark filled={mine} /></button>
                </article>;
              }) : savedShown.map((event) => {
                // Saved card (owner, Dec 2): a thin bar in the reader's most used marker colour, the first sticky note, counts and stamps.
                const marks = collection.document.notebooks[notebookKey(event.id, lang)] ?? [];
                const ink = marks.filter(mark => mark.kind !== "note"), stickies = marks.filter(mark => mark.kind === "note" && mark.note);
                const bar = dominantInkColor(ink), stamps = collection.document.stamps?.[event.id] ?? [], category = noteCategory(event);
                return <article key={event.id} className={`${styles.savedCard} ${active?.id === event.id ? styles.selected : ""}`} data-bar={bar ? "" : undefined} style={bar ? { "--bar": inkColors[bar] } as CSSProperties : undefined}>
                  <button ref={node => { if (node) cardButtons.current.set(event.id, node); else cardButtons.current.delete(event.id); }} type="button" className={styles.savedOpen} aria-pressed={active?.id === event.id} onClick={() => selectEvent(event.id)}>
                    <span className={styles.pickTop}><b>{noteSourceLabel(event.ticker, lang)}</b>{category && <span className={styles.pickTag}>{noteCategoryLabel[category][lang]}</span>}</span>
                    <h3>{researchNoteHeadline(event)[lang]}</h3>
                    {stickies[0] && <span className={styles.savedSticky}><span>{stickies[0].note}</span></span>}
                    <span className={styles.savedFoot}>
                      {ink.length > 0 && <span aria-label={t(`書き込み${ink.length}件`, `${ink.length} ${ink.length === 1 ? "annotation" : "annotations"}`)}>🖍 {ink.length}</span>}
                      {stickies.length > 0 && <span aria-label={t(`付箋${stickies.length}枚`, `${stickies.length} notes`)}>📝 {stickies.length}</span>}
                      <time dateTime={event.publishedOn}>{`${event.publishedOn.slice(5, 7)}/${event.publishedOn.slice(8, 10)}`}</time>
                      {stamps.length > 0 && <span className={styles.savedStamps} aria-label={stamps.map(stamp => stampLabels[stamp][lang]).join("・")}>{stamps.map(stamp => <span key={stamp} aria-hidden="true">{stampLabels[stamp].emoji}</span>)}</span>}
                    </span>
                  </button>
                </article>;
              })}
              {tab === "saved" && filtered.length > 0 && !savedShown.length && <p className={styles.savedNone}>{t("この絞り込みに合う記事はありません。", "No saved articles match this filter.")}</p>}
              {!filtered.length && (tab === "saved" && !collection.ready ? <div className={styles.savedLoading} role="status" aria-label={t("読み込み中", "Loading saved research")}><span /><span /><span /></div> : tab === "saved" && !saved.some((id) => events.some((event) => event.id === id)) ? <SavedEmpty lang={lang} onFind={() => { clearFilters(); openView("changes"); }} />
               : <Empty lang={lang} onReset={clearFilters} pick={tab === "changes" ? (offered.length ? "filtered" : "none") : undefined} />)}
            </div>}

            {tab === "saved" && savedActiveId && !active && <div className={styles.detail}>
              <div className={styles.articleSaveBar}><button className={styles.backToSaved} onClick={returnToSaved}><span aria-hidden="true">‹</span> {t("保存一覧に戻る", "Back to saved")}</button></div>
              {collection.ready ? <p className={styles.savedNone}>{t("この記事は保存一覧にありません。", "This article is not in your saved list.")}</p> : <div className={styles.savedLoading} role="status" aria-label={t("読み込み中", "Loading saved research")}><span /><span /><span /></div>}
            </div>}
            {active && (tab !== "changes" || showingResearchArticle) && <article ref={detailRef} tabIndex={-1} className={styles.detail} aria-label={t("リサーチ詳細", "Research detail")}>
              {tab === "saved" && <div className={styles.articleSaveBar}>
                <button className={styles.backToSaved} onClick={returnToSaved}><span aria-hidden="true">‹</span> {t("保存一覧に戻る", "Back to saved")}</button>
                <button className={styles.savedMark} disabled={!collection.editable} aria-pressed="true" aria-label={t("この記事の保存を解除", "Unsave this article")} onClick={() => toggleSaved(active.id)}>{t("保存済み", "Saved")}</button>
              </div>}
              {tab !== "saved" && <div className={styles.articleSaveBar}>
                {showingResearchArticle && <button className={styles.backToSaved} onClick={() => openView("changes")}><span aria-hidden="true">‹</span> {t("記事一覧に戻る", "Back to articles")}</button>}
                {saved.includes(active.id)
                  ? <button className={styles.savedMark} disabled={!collection.editable} aria-pressed="true" aria-label={t("この記事の保存を解除", "Unsave this article")} onClick={() => toggleSaved(active.id)}>{t("保存済み", "Saved")}</button>
                  : <button className={styles.articleSaveButton} disabled={!collection.editable} aria-pressed="false" aria-label={t("この記事を保存する", "Save this article")} onClick={() => toggleSaved(active.id)}><Bookmark /><span>{t("保存する", "Save")}</span></button>}
                <span className={styles.articleSaveStatus} role="status">{storageError ? t("保存できませんでした。ブラウザーの設定をご確認ください。", "Could not save. Check your browser settings.") : ""}</span>
              </div>}
              <ResearchNotebook key={`${collection.scope}:${active.id}:${lang}`} raw={JSON.stringify(collection.document.notebooks[notebookKey(active.id, lang)] ?? [])} onCommit={(raw, marks) => collection.commitMarks(active.id, lang, raw, marks)} editable={collection.editable} lang={lang} title={researchNoteHeadline(active)[lang]} enabled={tab === "saved" || saved.includes(active.id)}>
              {/* The Research Note article (owner, Dec 2): FREE in full, three sections, then the original release. */}
              {/* Dec 19: a market-wide official release (FRB, Treasury, jobs report and CPI) names its agency, with no stock page link. */}
              <p className={styles.noteCompany} data-pdf="company">{isMarketWideSource(active.ticker)
                ? <span className={styles.detailTicker}>{marketWideSources[active.ticker].name[lang]}</span>
                : <Link className={styles.detailTicker} href={companyHref(active.ticker, proReader)} aria-label={t(`${active.ticker}の銘柄ページ`, `${active.ticker} company research`)}>{activeCompanyName}{activeCompanyName !== active.ticker && `（${active.ticker}）`}</Link>}{active.id.startsWith("x-result-") ? "" : t("・公式発表", " · Official release")}</p>
              <h2 data-pdf="title">{researchNoteHeadline(active)[lang]}</h2>
              <p className={styles.noteDate} data-pdf="date"><time dateTime={active.publishedOn}>{dateLabel(active.publishedOn, lang)}</time></p>
              {(tab === "saved" || saved.includes(active.id)) && <ResearchStamps chosen={collection.document.stamps?.[active.id] ?? []} lang={lang} editable={collection.editable} onToggle={stamp => setStorageError(!collection.toggleStamp(active.id, stamp))} />}
              <section className={styles.noteSection}><h3 data-pdf="section">{t("何が発表されたか", "What was announced")}</h3><p data-ink-para="">{activeNote!.announced[lang]}</p></section>
              {activeNote!.numbers.length > 0 && <section className={styles.noteSection}><h3 data-pdf="section">{t("数字", "Key numbers")}</h3><div className={styles.noteNumbers} data-pdf="numbers" data-ink-para="">{activeNote!.numbers.map((item, index) => <div key={index}><span>{item.label[lang]}</span><strong>{item.value[lang]}</strong></div>)}</div></section>}
              {activeNote!.why[lang].trim() && <section className={styles.noteSection}><h3 data-pdf="section">{t("投資家にとって大事な点", "Why it matters")}</h3><div className={styles.noteWhy} data-pdf="why" data-ink-para="">{activeNote!.why[lang].split("\n\n").map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div></section>}
              {active.sources[0]?.url && <a className={styles.noteOriginal} href={active.sources[0].url} target="_blank" rel="noreferrer" data-pdf="original">{t("元の発表を読む", "Read the original")} ›</a>}
              </ResearchNotebook>
            </article>}
          </div>}
          {tab === "saved" && collection.status === "synced" && <SavedSyncStatus collection={collection} lang={lang} />}
        </section>}
        {savedBurst > 0 && tab === "changes" && <div className={styles.savedToast} role="status">
          <Bookmark filled /><span>{t(`${savedBurst}件を保存しました`, `${savedBurst} saved`)}</span>
          <button type="button" onClick={() => { setSavedBurst(0); clearFilters(); openView("saved"); }}>{t("保存一覧へ", "View saved")} ›</button>
        </div>}
        <footer className={styles.footer}><span>TECH PHASE RESEARCH</span><p>{t("変化を読み、一歩先へ。", "Read the shifts. Think ahead.")}</p><SnsLinks lang={lang} className={styles.footerSns} /><nav className={styles.legalLinks} aria-label={t("規約", "Legal")}><Link href="/terms">{t("利用規約", "Terms of Service")}</Link><Link href="/privacy">{t("プライバシーポリシー", "Privacy Policy")}</Link><Link href="/commerce">{t("特定商取引法", "Legal Notice")}</Link></nav><Disclaimer en={lang === "en"} /></footer>
      </main>
    </div>
  </div>;
}

/** The pick bar's count (Dec 19): companies, and the government agencies (FRB, Treasury, Labor Department) apart from them. */
function pickSourcesLabel(tickers: string[], lang: Language) {
  const agencies = tickers.filter(isMarketWideSource).length, companies = tickers.length - agencies;
  if (lang === "ja") return `${[companies ? `${companies}社` : "", agencies ? `${agencies}機関` : ""].filter(Boolean).join("・") || "0社"}の公式発表`;
  const part = (n: number, one: string, many: string) => n ? `${n} ${n === 1 ? one : many}` : "";
  return [part(companies, "company", "companies"), part(agencies, "agency", "agencies")].filter(Boolean).join(" · ") || "0 companies";
}

/** `pick` (audit-fixes-1208 B14): the article picker has no keyword box, so its empty list says why it is empty: nothing to pick yet ("none",
 * no button), or the stock chip / an earlier search leaves nothing ("filtered", a button that clears them). */
function Empty({ lang, onReset, saved = false, pick }: { lang: Language; onReset: () => void; saved?: boolean; pick?: "none" | "filtered" }) {
  const ja = lang === "ja";
  if (pick === "none") return <div className={styles.empty}><Bookmark /><h3>{ja ? "選べる記事はまだありません" : "No articles to pick yet"}</h3><p>{ja ? "公式発表が入ると、ここに並びます。" : "Official announcements appear here as they come in."}</p></div>;
  if (pick === "filtered") return <div className={styles.empty}><Bookmark /><h3>{ja ? "この絞り込みに合う記事はありません" : "No articles match this filter"}</h3><p>{ja ? "「すべて」に戻すと、ほかの記事も選べます。" : "Go back to All to see the other articles."}</p><button onClick={onReset}>{ja ? "絞り込みを解除" : "Clear filter"}</button></div>;
  return <div className={styles.empty}><Bookmark /><h3>{lang === "ja" ? "該当するリサーチがありません" : "No matching research"}</h3><p>{saved ? lang === "ja" ? "記事の保存ボタンを押すと、ここに表示されます。" : "Save a research note to find it here." : lang === "ja" ? "キーワードや絞り込み条件を変更してください。" : "Try another keyword or filter."}</p><button onClick={onReset}>{lang === "ja" ? "検索・絞り込みを解除" : "Clear search and filters"}</button></div>;
}
