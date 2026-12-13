"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFavoriteLists } from "./use-favorite-lists";
import { useWatchlistSelection } from "./use-watchlist-selection";
import { watchlistSlots, sortFavorites, addFavoriteToList, favoriteListLimit, type FavoriteQuote } from "@/lib/research/favorite-lists";
import { useResearchLanguage } from "../use-research-language";
import WatchlistFrame from "./watchlist-frame";
import ResearchToolShell from "../research-tool-shell";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQuotes } from "../price/use-market";
import { shortCompanyName } from "@/lib/research/company-short-name";
import { detailHref } from "../price/quote-card";
import { watchlistSessionChart } from "@/lib/research/watchlist-chart";
import { closeCountdown, closedRowView, msToRegularClose, readCloseView, saveCloseView, toolbarRight, type CloseView, type RowView } from "@/lib/research/watchlist-close-view";
import AreaChart from "./area-chart";
import SwipeRow from "./swipe-row";
import { quoteForSession, type WatchlistSession } from "@/lib/research/watchlist-session";
import { quoteFreshness, freshnessLabel } from "@/lib/research/watchlist-freshness";
import { useQuoteClock } from "./use-quote-clock";
import { saveWatchlistQuotes, useWatchlistSnapshot } from "./use-watchlist-snapshot";
import StockLogo from "./stock-logo";
import WatchMenu from "./watch-menu";
import FlashValue from "../price/flash-value";
import EmptyWatchlist from "./empty-watchlist";
import { useWatchlistSectors } from "./use-watchlist-sectors";
import { sectorChipText, watchlistSector } from "@/lib/research/watchlist-sector";
import styles from "./watchlist.module.css";
import { displayClock, zoneLabel } from "@/lib/research/display-time";
import { closeOfDayLabel, lastCloseDay, marketPhase } from "@/lib/research/us-market-session";
import { useMinute } from "../price/use-minute";
import { useIdentitySignedIn } from "../identity-provider";
import { shownExtended } from "@/lib/research/market-quote";
import { useDesktopTable, CapCell } from "./desktop-table";
import { heldLogoSrc, heldLogoTickers, ROW_HOLD_MS, rowsWaitForQuotes } from "@/lib/research/watchlist-first-paint";
import type { Language } from "@/lib/research/data";

type Company = { ticker: string; name: string; sector?: { ja: string; en: string }; exchange?: string };
type SearchEntry = { ticker: string; name: string; exchange: string };
const fromEntry = (entry: SearchEntry): Company => ({ ticker: entry.ticker, name: entry.name, exchange: entry.exchange });
/** List names are up to nine characters (owner, Nov 13). Names saved longer before are kept as they are (the parser allows 40). */
const LIST_NAME_LIMIT = 9;
/** The first nine characters (code points), with no ellipsis. */
export const shownListName = (name: string) => Array.from(name).slice(0, LIST_NAME_LIMIT).join("");
const noSubscribe = () => () => {};
/** This device's localStorage, or null where reading it throws (blocked site data). */
const deviceStorage = () => { try { return window.localStorage; } catch { return null; } };

/** The live clock beside the market state: Japan time in Japanese, U.S. Eastern in English (owner, Nov 17). */
function CurrentTime({ lang }: { lang: Language }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const updateClock = () => setNow(new Date());
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);
  return <time dateTime={now?.toISOString()}>{now ? displayClock(now, lang, true) : "—"}</time>;
}

export default function Watchlist({ companies, quotes = {}, initialNow = null }: { companies: Company[]; quotes?: Record<string, FavoriteQuote>; initialNow?: number | null }) {
  const [lang, setLang] = useResearchLanguage();
  const quoteNow = useQuoteClock();
  // Hydrating the first HTML: the server's time (the first paint agrees with it). Drawn in the browser after a menu touch (the route may have
  // been prefetched minutes earlier, watchlist-speed-1213): this device's time instead of the prefetch's.
  const clientRender = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [firstNow] = useState(() => clientRender ? Date.now() : initialNow);
  const minute = useMinute(firstNow);
  const signedIn = useIdentitySignedIn();
  const desktop = useDesktopTable();
  const closedNow = minute !== null && marketPhase(new Date(minute)) === "closed" ? minute : null;
  // Phones (owner, watchlist-header-1209): the toolbar's right side is the time to the regular close while it trades, else the switch
  // 「終値｜アフター」 / 「終値｜プレ」. The choice is kept on this device (「終値」 when it cannot be read).
  const phase = minute === null ? null : marketPhase(new Date(minute));
  const right = toolbarRight(phase);
  const toCloseMs = right?.kind === "countdown" && minute !== null ? msToRegularClose(minute) : null;
  const [closeView, setCloseView] = useState<CloseView>("close");
  useEffect(() => { setCloseView(readCloseView(deviceStorage())); }, []);
  function chooseCloseView(view: CloseView) { setCloseView(view); saveCloseView(deviceStorage(), view); }
  const { lists, names, update, error, status, retry, discardPending, canImport, importLocal, editable, ready } = useFavoriteLists({ early: true });
  const lastScreen = useWatchlistSnapshot();
  const [listId, setListId] = useWatchlistSelection();
  const slots = watchlistSlots(lists);
  const list = slots.find(item => item.id === listId) ?? slots[0];
  const favorites = list.tickers;
  const fetchedSectors = useWatchlistSectors(favorites.filter(ticker => !watchlistSector(ticker, companies.find(item => item.ticker === ticker)?.sector)));
  const [listAction, setListAction] = useState<"rename" | null>(null);
  const [listName, setListName] = useState("");
  const listFull = favorites.length >= favoriteListLimit;
  function add(ticker: string, name?: string) {
    if (listFull || favorites.includes(ticker)) return false;
    let added = false;
    const saved = update(current => {
      const next = addFavoriteToList(current, list.id, ticker, name);
      added = next !== current;
      return next;
    });
    return saved && added;
  }
  // Every 15 seconds; the server reads the provider again only while the plan's minute leaves room (lib/research/quote-refresh-gate.ts).
  // `keep` (owner, Nov 25): adding a stock changes the request, and the rows already shown keep their prices and charts while it is answered.
  const { data: fetchedQuotes, loaded: quotesLoaded } = useQuotes(favorites.slice(0, 100), true, true, true);
  const liveQuotes: Record<string, FavoriteQuote> = fetchedQuotes ?? {};
  // Each answer is kept on this device (use-watchlist-snapshot.ts). Owner, Dec 6 (「前回の株価が一瞬表示される」): that copy is never drawn as the
  // row's price. Until the server's answer for a row arrives, the row shows its empty price 「—」 (as for any row without a quote yet); the
  // copy only lends a live answer the day's earlier path when the answer carries none. No extra request: the same polls as before.
  useEffect(() => { if (fetchedQuotes) saveWatchlistQuotes(fetchedQuotes); }, [fetchedQuotes]);
  const router = useRouter();
  const [sessionView, setSessionView] = useState<WatchlistSession>("auto");
  const [revealed, setRevealed] = useState("");
  function remove(ticker: string) {
    if (!editable || !window.confirm(lang === "ja" ? `${ticker}をこのリストから削除しますか？` : `Remove ${ticker} from this list?`)) return false;
    return update(current => ({ ...current, lists: current.lists.map(item => item.id === list.id ? { ...item, tickers: item.tickers.filter(value => value !== ticker) } : item) }));
  }
  const [sort, setSort] = useState("saved");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Company[]>([]);
  const [known, setKnown] = useState<Record<string, Company>>({});
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const q = query.trim();
    setMatches([]);
    setSearchError(false);
    setSearching(Boolean(q));
    if (!q) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/research/stocks?q=${encodeURIComponent(q)}&limit=24`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error("search-failed");
        if (!controller.signal.aborted) setMatches((data.results ?? []).map(fromEntry));
      } catch {
        if (!controller.signal.aborted) setSearchError(true);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const displayedQuotes: Record<string, FavoriteQuote> = {}, baseQuotes: Record<string, FavoriteQuote> = {};
  for (const ticker of favorites) {
    const live = liveQuotes[ticker], last = lastScreen.quotes[ticker];
    const shown = live ? (!live.history?.length && last?.history?.length ? { ...live, history: last.history } : live) : quotes[ticker];
    const quote = quoteForSession(shown, ticker, sessionView);
    if (quote && quoteFreshness(quote, quoteNow) !== "invalid") displayedQuotes[ticker] = quote;
    const own = quoteForSession(shown, ticker, "regular") ?? quoteForSession(shown, ticker, "closed");
    if (own && quoteFreshness(own, quoteNow) !== "invalid") baseQuotes[ticker] = own;
  }
  const quoteSessions = [...new Set(Object.values(displayedQuotes).map(quote => quote.session))];
  const sharedSession = sessionView !== "auto" ? sessionView : quoteSessions.length === 1 ? quoteSessions[0] : null;
  const stateLabels = { regular: t("取引中", "Market open"), pre: t("プレ", "Pre-market"), post: t("アフター", "After-hours"), closed: t("前日比", "Daily change") };
  const ordered = sortFavorites(favorites, displayedQuotes, sort);
  const fullName = (index: number) => slots[index]?.name || t(`マイリスト${index + 1}`, `My list ${index + 1}`);
  // Owner, Nov 13: names are nine characters at most and never end in "…". A name saved longer before is shown by its first nine
  // characters (the saved name is not rewritten; the next save keeps it within nine).
  const listLabel = (index: number) => shownListName(fullName(index));
  const currentName = listLabel(slots.indexOf(list));
  const nameLength = Array.from(listName).length;
  const sortOptions = [{ value: "saved", label: t("追加した順", "Date added") }, { value: "ticker", label: t("ティッカー順", "Ticker A–Z") }, { value: "gainers", label: t("上昇率順", "Top gainers") }, { value: "losers", label: t("下落率順", "Top losers") }];
  const viewOptions = [{ value: "auto", label: t("自動", "Auto") }, { value: "regular", label: t("取引中", "Market open") }, { value: "pre", label: t("プレ", "Pre-market") }, { value: "closed", label: t("前日比", "Daily change") }];
  const number = (value: number) => value.toLocaleString(lang === "ja" ? "ja-JP" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const percent = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}%`;
  // The page opens in its own frame (owner, Nov 18: pages that open in several visible steps). While the saved lists are being read, the
  // heading, search and rows keep their final places: rows are drawn as 68px outlines instead of a separate full-screen loading screen.
  // A visitor known from the first HTML is a guest before this device's lists are read (use-favorite-lists.ts): the same loading rows.
  const listsRead = !(!ready && (status === "loading" || status === "guest"));
  // Startup-followup, Dec 9: the rows wait (as outlines) for the first price answer, up to ROW_HOLD_MS, so names, prices and day charts come
  // in as one change instead of names with 「—」 first. Only the page's first showing: a stock added later keeps the rows as they are.
  const [holdOver, setHoldOver] = useState(false);
  useEffect(() => { if (!listsRead) return; const timer = setTimeout(() => setHoldOver(true), ROW_HOLD_MS); return () => clearTimeout(timer); }, [listsRead]);
  const [rowsShown, setRowsShown] = useState(false);
  // Speed-1209: the first rows' logo tiles are loaded before the rows appear (they had filled in about 0.1 s after the prices).
  const logoKey = listsRead && !rowsShown ? heldLogoTickers(favorites).join(",") : "";
  const [logosDone, setLogosDone] = useState("");
  useEffect(() => {
    if (!logoKey) return;
    let alive = true, left = logoKey.split(",").length;
    const settle = () => { if (--left === 0 && alive) setLogosDone(logoKey); };
    for (const ticker of logoKey.split(",")) { const image = new Image(); image.onload = image.onerror = settle; image.src = heldLogoSrc(ticker); }
    return () => { alive = false; };
  }, [logoKey]);
  const holdRows = !rowsShown && rowsWaitForQuotes({ listsRead, count: favorites.length, quotesLoaded, holdOver, logosReady: logoKey === "" || logosDone === logoKey });
  if (listsRead && !holdRows && !rowsShown) setRowsShown(true);
  const listsLoading = !listsRead || holdRows;
  // The toolbar is the same in the loading state and with the rows (startup-followup, Dec 9: it was an empty bar that filled in afterwards).
  const toolbar = <div className={styles.toolbar}>
          {/* PCs only (owner, watchlist-header-1209): phones sort from the 「⇅」 beside the search, and the switch replaces the view menu. */}
          <span className={styles.pcTools}>
          <WatchMenu buttonClass={styles.textButton} label={t("並び順", "Sort order")} value={sort} options={sortOptions} onChange={setSort}>{/* Review, Dec 1 (340px): the closed button reads "Added"; the menu keeps "Date added". */}{sort === "saved" ? t("追加した順", "Added") : sortOptions.find(option => option.value === sort)?.label}</WatchMenu>
          <WatchMenu buttonClass={styles.textButton} menuClass={styles.viewMenu} label={t("取引時間帯の表示", "Market session view")} value={sessionView} options={viewOptions} onChange={value => { setSessionView(value as WatchlistSession); setRevealed(""); }}>{lang === "ja" ? `表示 ${viewOptions.find(option => option.value === sessionView)?.label}` : viewOptions.find(option => option.value === sessionView)?.label}</WatchMenu>
          </span>
          {/* Owner, Nov 29: while nothing trades (weekends, holidays, after the evening session) the clock stops and the line names the close shown. */}
          {closedNow !== null ? <span className={styles.marketState} data-closed="true"><i aria-hidden="true" />{closeOfDayLabel(lastCloseDay(new Date(closedNow)), lang === "ja")}</span>
            : <span className={styles.marketState}><i aria-hidden="true" />{sharedSession ? stateLabels[sharedSession] : t("現在", "Now")}{t(" ・ ", " · ")}<CurrentTime lang={lang} /> {zoneLabel(lang)}</span>}
          {right?.kind === "countdown" ? toCloseMs !== null && <span className={styles.closeIn}>{t("終了まで", "Closes in")} <b>{closeCountdown(toCloseMs)}</b></span>
            : right?.kind === "toggle" && <span className={styles.closeSwitch} role="group" aria-label={t("終値と時間外の切り替え", "Close or extended-hours prices")}>
              <button type="button" aria-pressed={closeView === "close"} onClick={() => chooseCloseView("close")}>{t("終値", "Close")}</button>
              <button type="button" aria-pressed={closeView === "extended"} onClick={() => chooseCloseView("extended")}>{right.session === "pre" ? t("プレ", "Pre") : t("アフター", "After")}</button>
            </span>}
        </div>;
  return <WatchlistFrame lang={lang}><ResearchToolShell lang={lang} setLang={setLang} title={t("ウォッチリスト", "Watchlist")} description="" showHeading={false}>
    <div className={styles.page}>
      <header className={styles.heading}>
        <div className={styles.titles}><p className={styles.eyebrow}>WATCHLIST</p><h1>{t("ウォッチリスト", "Watchlist")}</h1></div>
        <div className={styles.listPicker}>
          <WatchMenu buttonClass={styles.listButton} menuClass={styles.listMenu} label={t(`リストを選ぶ（${currentName}）`, `Choose a list (${currentName})`)} value={list.id}
            options={slots.map((item, index) => ({ value: item.id, label: listLabel(index) }))}
            onChange={id => { setListId(id); setQuery(""); setListAction(null); setRevealed(""); }}><span className={styles.listName} style={listsLoading ? { visibility: "hidden" } : undefined}>{currentName}</span></WatchMenu>
          <button type="button" disabled={!editable} className={styles.renameButton} onClick={() => { setListAction(listAction ? null : "rename"); setListName(fullName(slots.indexOf(list))); }} aria-label={t("リスト名を編集", "Edit list name")} aria-expanded={!!listAction}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></svg>
          </button>
        </div>
      </header>
      {/* Signed out (owner, Nov 29): where the list is kept, and that 「ログイン」 at the top right keeps it. No button here (the header has it). */}
      {/* Signed out (owner, Dec 9): one yellow line — warning mark, 「この端末にだけ保存中です」 and 「ログインする ›」 to the account page. */}
      {signedIn === false && <p className={styles.deviceNote}><svg className={styles.noteMark} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.5 15 14H1z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M8 6v3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/><circle cx="8" cy="11.7" r="0.95" fill="currentColor"/></svg><span className={styles.noteText}>{t("この端末にだけ保存中です", "Saved on this device only")}</span><Link href="/research/account" className={styles.noteSignIn}>{t("ログインする ›", "Sign in ›")}</Link></p>}
      {listAction && <form className={styles.listForm} onSubmit={event => {
        event.preventDefault();
        const name = listName.trim(); if (!name || Array.from(name).length > LIST_NAME_LIMIT) return;
        if (update(current => ({ ...current, lists: watchlistSlots(current.lists).map(item => item.id === list.id ? { ...item, name } : item) }))) setListAction(null);
      }}>
        <label className={styles.nameField} data-over={nameLength > LIST_NAME_LIMIT}>
          <input autoFocus aria-label={t("リスト名", "List name")} value={listName} onChange={event => setListName(event.target.value)} maxLength={LIST_NAME_LIMIT} required />
          <span aria-live="polite">{nameLength}/{LIST_NAME_LIMIT}</span>
        </label>
        <button type="submit" className={styles.saveButton} disabled={!listName.trim() || nameLength > LIST_NAME_LIMIT}>{t("保存", "Save")}</button>
        <button type="button" className={styles.cancelButton} onClick={() => setListAction(null)}>{t("取消", "Cancel")}</button>
      </form>}
      <section className={`${styles.searchPanel} ${favorites.length === 0 && !listsLoading ? styles.searchEmpty : ""}`} aria-label={t("銘柄を追加", "Add stock")}>
        <div className={styles.searchLine}><div className={styles.searchRow}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg><input ref={searchInput} type="search" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-label={t("銘柄を追加：会社名・ティッカーで検索", "Add a stock: search by company name or ticker")} value={query} onChange={event => setQuery(event.target.value)} placeholder={favorites.length === 0 && !listsLoading ? t("銘柄名・ティッカーで追加", "Add by name or ticker") : t("銘柄を追加・検索", "Find a stock to add")} onKeyDown={event => { if (event.key === "Escape") setQuery(""); }} />{query && <button className={styles.iconButton} onClick={() => { setQuery(""); searchInput.current?.focus(); }} aria-label={t("検索をクリア", "Clear search")}>×</button>}{favorites.length === 0 && !listsLoading && !query && <button type="button" className={styles.searchPlus} aria-label={t("入力欄で銘柄を探す", "Search for a stock")} onClick={() => searchInput.current?.focus()}>＋</button>}</div>
          {/* Phones (owner, watchlist-header-1209): the sort order opens from a square 「⇅」 beside the search; PCs keep it in the toolbar. */}
          {(listsLoading || (ready && favorites.length > 0)) && <span className={styles.sortSquare}><WatchMenu caret={false} buttonClass={styles.squareButton} menuClass={styles.sortMenu} label={t("並び順", "Sort order")} value={sort} options={sortOptions} onChange={setSort}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M8 20V4M4 8l4-4 4 4" /><path d="M16 4v16M12 16l4 4 4-4" /></svg>
          </WatchMenu></span>}
        </div>
        {query.trim() && <div className={styles.results}><div role="status" className={styles.searchStatus}>{searching ? t("検索中…", "Searching…") : searchError ? t("検索できませんでした。もう一度お試しください。", "Search unavailable. Please try again.") : !matches.length ? t("一致する銘柄がありません", "No matching stocks") : null}</div>
          <ul className={styles.choices}>{matches.map(item => <li key={item.ticker}><button disabled={!editable || listFull || favorites.includes(item.ticker)} onClick={() => { setKnown(previous => ({ ...previous, [item.ticker]: item })); if (add(item.ticker, item.name)) { setQuery(""); searchInput.current?.blur(); } }}><span><strong>{item.ticker}</strong><small>{shortCompanyName(item.name, item.ticker)}</small></span><span className={styles.choiceAction}>{favorites.includes(item.ticker) ? t("追加済み", "Added") : listFull ? t("上限", "List full") : t("＋追加", "+ Add")}</span></button></li>)}</ul>
        </div>}
        {listFull && <p className={styles.searchStatus} role="status">{t("このリストは100銘柄までです。削除するか、別のリストに追加してください。", "This list is full (100 stocks). Remove a stock or add it to another list.")}</p>}
      </section>
      <span className={styles.srOnly} role="status">{status === "saving" ? t("保存中…", "Saving…") : status === "loading" ? t("保存先を確認中…", "Checking sync…") : status === "synced" ? t("保存しました", "Saved") : ""}</span>
      {(status === "error" || status === "conflict") && <div className={styles.syncNotice} role="alert">
        <span>{status === "conflict" ? t("保存先の内容が変わったため、未保存の変更を保留しています。", "Your saved list changed. Unsaved edits are on hold.") : t("同期できていません", "Not synced")}</span>
        {status === "error" && <button onClick={retry}>{t("再試行", "Retry")}</button>}
        {status === "conflict" && <button onClick={() => { if (window.confirm(t("この端末の未保存の変更を取り消し、保存済みの内容に戻しますか？", "Discard this tab’s unsaved edits and load the saved list?"))) discardPending(); }}>{t("保存済みの内容に戻す", "Use saved list")}</button>}
      </div>}
      {canImport && <div className={styles.syncNotice}><button onClick={importLocal}>{t("この端末のウォッチリストを取り込む", "Import this device’s watchlist")}</button></div>}
      {error && <p role="alert" className={styles.error}>{t("保存できませんでした。ブラウザーの保存設定をご確認ください。", "Could not save. Check your browser storage settings.")}</p>}
      {listsLoading ? <div role="status" aria-busy="true" aria-label={t("読み込み中…", "Loading…")}>
        {toolbar}
        <ul className={styles.quoteRows} aria-hidden="true">{[0, 1, 2, 3, 4].map(index => <li key={index} className={styles.quoteRow}><span className={`${styles.rowMain} ${styles.rowOutline}`}><i /><b /><u /></span></li>)}</ul>
      </div>
      : !ready ? <div className={styles.loading} role="status">{t("保存済みのリストを確認できません", "Your saved watchlist is unavailable")}</div> : favorites.length > 0 ? <>
        {toolbar}
        {/* PC (1024px+, owner Nov 29): the list is a table across the width. */}
        <div className={styles.tableHead} aria-hidden="true"><span>{t("銘柄", "Stock")}</span><span>{t("1日の動き", "1-day move")}</span><span>{t("株価", "Price")}</span><span>{t("前日比", "Change")}</span><span>{t("時間外", "Extended hours")}</span><span>{t("時価総額", "Market cap")}</span></div>
        <ul className={styles.quoteRows} data-watchlist-rows>{ordered.map(ticker => {
          const item = companies.find(entry => entry.ticker === ticker) ?? known[ticker];
          const sectorLabel = watchlistSector(ticker, item?.sector) ?? fetchedSectors[ticker];
          const sector = sectorLabel && sectorChipText(sectorLabel, lang);
          const sectorSource = !watchlistSector(ticker, item?.sector) && fetchedSectors[ticker] ? `SEC SIC ${fetchedSectors[ticker].sic}: ${fetchedSectors[ticker].description}` : sectorLabel && sector !== sectorLabel[lang] ? sectorLabel[lang] : undefined;
          const quote = displayedQuotes[ticker] ?? null;
          const freshness = quote ? quoteFreshness(quote, quoteNow) : "unknown";
          const oldLabel = freshness === "stale" || freshness === "delayed" ? freshnessLabel(freshness, lang) : "";
          // The chart (owner, watchlist-header-1209 §3, phones and PCs): the stock's own regular / closing quote, whatever the view: the previous
          // close as the dotted line, the regular session only, and the dot on the latest price while it trades or on the close outside it.
          const base = baseQuotes[ticker] ?? null;
          const chart = base ? watchlistSessionChart(base, phase === "regular") : null;
          const values = chart?.values;
          // The phone row: while the regular session trades, the latest price and change as before; outside it, the 「終値」 view (the close and
          // the day's change) or the switch's pre-market / after-hours price, with 「終値」 for a stock that has none (closedRowView).
          const closedRow = phase !== "regular" && base !== null;
          const row: RowView | null = closedRow ? (right?.kind === "toggle" && minute !== null ? closedRowView(base, right.session, closeView, minute) : { price: base.price, percentChange: base.percentChange, tag: null })
            : quote ? { price: quote.price, percentChange: quote.percentChange, tag: quote.session === "pre" ? "pre" : quote.session === "post" ? "post" : null } : null;
          const rowFreshness = closedRow ? quoteFreshness(base, quoteNow) : freshness;
          const rowOld = rowFreshness === "stale" || rowFreshness === "delayed" ? freshnessLabel(rowFreshness, lang) : "";
          const rowTag = row?.tag === "pre" ? t("プレ", "Pre") : row?.tag === "post" ? t("アフター", "After") : row?.tag === "close" ? t("終値", "Close") : "";
          const direction = row?.percentChange == null ? "flat" : row.percentChange > 0 ? "up" : row.percentChange < 0 ? "down" : "flat";
          // PC columns: in the automatic view, the regular price and change, with the pre-market / after-hours price in its own column.
          const pc = sessionView === "auto" ? baseQuotes[ticker] ?? quote : quote;
          const pcDirection = pc?.percentChange == null ? "flat" : pc.percentChange > 0 ? "up" : pc.percentChange < 0 ? "down" : "flat";
          const ext = sessionView === "auto" && pc ? shownExtended(pc.extended, pc.asOf) : null;
          return <li key={ticker} className={styles.quoteRow}>
            <SwipeRow key={`${list.id}:${ticker}`} open={revealed === ticker} onOpenChange={open => setRevealed(open ? ticker : "")} onRemove={() => remove(ticker)} disabled={!editable} removeLabel={t(`${ticker}をこのリストから削除`, `Remove ${ticker} from this list`)}>
            <button className={styles.rowMain} onClick={() => router.push(detailHref(ticker, "watchlist"))}>
              <StockLogo ticker={ticker} className={styles.rowLogo} />
              <span className={styles.company}><strong>{shortCompanyName(item?.name ?? names[ticker] ?? ticker, ticker)}</strong><span className={styles.tickerLine}>{ticker}{sector && <span className={styles.sector} title={sectorSource}>{sector}</span>}</span></span>
              {chart && values ? <AreaChart className={styles.chart} values={values} reference={chart.reference} label={t(`${ticker}の当日の値動き`, `${ticker} intraday trend`)} width={desktop ? 170 : undefined} /> : <span className={styles.noChart} aria-label={t("当日チャート未取得", "Intraday chart unavailable")}>—</span>}
              <span className={styles.price}>
                <FlashValue scope={`${list.id}:${ticker}:${sessionView}:${closedRow ? closeView : "live"}:${liveQuotes[ticker] ? "live" : "last"}`} value={row?.price ?? null} className={styles.priceValue}>{row ? number(row.price) : "—"}</FlashValue>
                <span className={styles.rate} data-direction={direction}>
                  {rowOld ? <small className={styles.oldLabel}>{rowOld}</small> : rowTag && <small className={styles.sessionTag} data-tag={row?.tag}>{rowTag}</small>}
                  {row?.percentChange == null ? "—" : percent(row.percentChange)}
                </span>
              </span>
              {desktop && <>
                <span className={styles.pcPrice}>{pc ? number(pc.price) : "—"}</span>
                <span className={styles.pcRate} data-direction={pcDirection}>{oldLabel && <small className={styles.oldLabel}>{oldLabel}</small>}{pc?.percentChange == null ? "—" : percent(pc.percentChange)}</span>
                <span className={styles.pcExt}>{ext ? <><b>{number(ext.price)}</b><small>{percent(ext.percentChange)}</small></> : null}</span>
                <CapCell ticker={ticker} className={styles.pcCap} />
              </>}
            </button>
            </SwipeRow>
          </li>;
        })}</ul>
        <div className={styles.attribution}>{Object.keys(displayedQuotes).length > 0 ? <>{t("提供：", "Data: ")}<a href="https://twelvedata.com" target="_blank" rel="noopener">Twelve Data</a></> : <span>{t("提供予定：Twelve Data", "Planned data provider: Twelve Data")}</span>}</div>
      </> : <EmptyWatchlist lang={lang} disabled={!editable || listFull} listName={currentName} onAdd={ticker => { add(ticker); }} />}
    </div>
  </ResearchToolShell></WatchlistFrame>;
}
