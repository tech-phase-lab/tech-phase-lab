"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FirstQuote } from "@/lib/research/quote-first-paint";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { useStockFavorites } from "../use-stock-favorites";
import { upsertPriceAlert, formatAlertPrice, priceAlertDelivery, type PriceAlertDelivery } from "@/lib/research/price-alert-settings";
import { CompanyIntroductionPanel } from "../stocks/company-introduction";
import { CompanyNetworkMap } from "../stocks/chain-map";
import type { CompanyIntroduction } from "@/lib/research/company-introductions";
import type { CompanyNetwork } from "@/lib/research/company-network";
import { isEtf } from "@/lib/research/etf";
import { compact, nextEarningsText, plain, rangePosition, signedMoney, signedPercent } from "@/lib/research/market-quote";
import { bandBarMinutes, drawnSeries, isIntradayPeriod, periodInterval, sessionTickPeriod } from "@/lib/research/market-board-periods";
import { marketPhase } from "@/lib/research/us-market-session";
import { isChangePeriod, type ChangePeriod, type PeriodBase } from "@/lib/research/period-change";
import PeriodButtons, { DETAIL_DEFAULT_PERIOD, type DetailPeriod } from "./period-buttons";
import PeriodChangeLine from "./period-change-line";
import { Extended, Status, Tile, toneOf, type DetailOrigin } from "./quote-card";
import { shortName, useFacts } from "./use-market";
import { useLiveQuote } from "./use-live-quote";
import PriceChart from "./price-chart";
import { useMinute } from "./use-minute";
import { useChartStore } from "./use-chart-store";
import { takeEarlyRead } from "@/lib/research/early-read";
import { quoteChartUrl } from "@/lib/research/quote-chart-url";
import FlashValue from "./flash-value";
import styles from "./detail.module.css";
import chartStyles from "./chart.module.css";

const ORIGINS: Record<DetailOrigin, { ja: string; en: string; href: string }> = {
  watchlist: { ja: "ウォッチリスト", en: "Watchlist", href: "/research/watchlist" },
  watch: { ja: "監視22銘柄", en: "Watched 22", href: "/research/companies" },
  search: { ja: "銘柄検索", en: "Stock search", href: "/research/stocks" },
  market: { ja: "マーケット", en: "Markets", href: "/research/market" },
};
type AlertLists = ReturnType<typeof useStockFavorites>["alertLists"];
/** How long a press of 「設定する」 waits for the saved alerts and the delivery state before the sheet opens without them (a failed read). */
const ALERT_OPEN_WAIT_MS = 1500;
type Profile = { introduction?: CompanyIntroduction | null; network?: CompanyNetwork | null; name?: string };

/** `lists` and `delivery` are read with the page (QuoteDetail), and the sheet opens once both have come, so it is drawn complete in its first frame
 * (owner, Dec 14: 「2回起動する」 — it used to read the saved alert and the delivery state after opening, and grew by a line or two when they came). */
function AlertSheet({ ticker, currency, ja, onClose, lists, delivery }: { ticker: string; currency: string; ja: boolean; onClose: () => void; lists: AlertLists; delivery: PriceAlertDelivery | null }) {
  const { alerts, update, editable } = lists;
  const saved = alerts.filter(a => a.ticker === ticker);
  const [price, setPrice] = useState(saved[0] ? String(saved[0].price) : "");
  const [direction, setDirection] = useState<"above" | "below">(saved[0]?.direction ?? "above");
  const [unit, setUnit] = useState(saved[0]?.currency ?? currency);
  const [error, setError] = useState<"invalid" | "limit" | null>(null);
  const t = (a: string, b: string) => ja ? a : b;
  return <div className={styles.sheetBack} onClick={onClose}><div className={styles.sheet} role="dialog" aria-modal="true" aria-label={t("価格通知", "Price alert")} onClick={event => event.stopPropagation()}>
    <h2>{t("価格通知", "Price alert")}</h2>
    {/* audit-fixes-1208 B11: the sentence on its own line, the settings link under it. */}
    {/* alert-sheet-1214 §2: 「通知」 once in the heading only; the settings link reads as a gold link, not a heading. */}
    {delivery === "live" ? <><p className={styles.sheetLead}>{t("この価格に届いたら1回お知らせします", "One alert when the price reaches this level")}</p><p><Link className={styles.sheetLink} href="/research/notifications">{t("受け取りの設定 ›", "Notification settings")}</Link></p></>
      : delivery === "pro-required" ? <p>{t("スマホ通知はPRO限定ですが、設定は保存できます。", "Phone alerts require PRO, but you can still save your settings.")}</p>
      : delivery === "not-ready" ? <p>{t("設定のみ保存できます。通知配信は準備中です。", "You can save your settings, but alerts aren't being sent yet.")}</p> : null}
    <form onSubmit={event => {
      event.preventDefault();
      let failure: "invalid" | "limit" | null = null;
      const ok = update(current => { const next = upsertPriceAlert(current.alerts ?? [], { ticker, price: Number(price), direction, currency: unit }); if (!next.ok) { failure = next.error; return current; } return { ...current, alerts: next.alerts }; });
      setError(failure); if (ok && !failure) onClose();
    }}>
      <div className={styles.sheetRow}>
        <input inputMode="decimal" type="number" step="any" min="0.000001" placeholder="0.00" aria-label={t("指定価格", "Target price")} value={price} onChange={event => setPrice(event.target.value)} required />
        <select aria-label={t("通貨", "Currency")} value={unit} onChange={event => setUnit(event.target.value)}>{["USD", "KRW", "JPY", "CAD", "EUR", "GBP"].map(c => <option key={c}>{c}</option>)}</select>
      </div>
      {/* alert-sheet-1214 §1: two joined buttons instead of a pull-down; ← / → switch between them. */}
      <div className={styles.sheetSeg} role="radiogroup" aria-label={t("通知条件", "Alert condition")} onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const next = direction === "above" ? "below" : "above";
        setDirection(next);
        (event.currentTarget.querySelector(`[data-direction="${next}"]`) as HTMLButtonElement | null)?.focus();
      }}>
        {(["above", "below"] as const).map(d =>
          <button key={d} type="button" role="radio" aria-checked={direction === d} tabIndex={direction === d ? 0 : -1} data-direction={d} className={direction === d ? styles.segOn : undefined} onClick={() => setDirection(d)}>
            {d === "above" ? t("以上になったら", "At or above") : t("以下になったら", "At or below")}
          </button>)}
      </div>
      {error && <p role="alert">{error === "limit" ? t("設定は100件までです。", "Up to 100 settings.") : t("有効な価格を入力してください。", "Enter a valid price.")}</p>}
      <div className={styles.sheetActions}><button type="button" onClick={onClose}>{t("閉じる", "Close")}</button><button type="submit" disabled={!editable}>{t("保存", "Save")}</button></div>
    </form>
    {saved.map(a => <div className={styles.saved} key={a.direction}><span>{formatAlertPrice(a.price, ja ? "ja-JP" : "en-US")} {a.currency} {a.direction === "above" ? t("以上", "or higher") : t("以下", "or lower")}</span>
      <button type="button" disabled={!editable} onClick={() => update(current => ({ ...current, alerts: (current.alerts ?? []).filter(v => !(v.ticker === ticker && v.direction === a.direction)) }))}>{t("解除", "Remove")}</button></div>)}
  </div></div>;
}

/** `title` + `plain` make the same page serve an index (no company tabs, no star; the back link says where it came from). */
/** `embedded` (the stock search page on a PC, owner Nov 29): only the price board (left: price and chart; right: alert and figures), no page frame. */
/** `initial`: the quote and the default period's chart from the server's shared copies (lib/research/quote-first-paint.ts), shown at once. */
/** `mapInCompany` / `initialNow` (the stock page, page.tsx): whether the profile will carry the relationship map inside the company introduction, and
 * the server's time, so the first paint already has its final tabs and market state (the 「連関マップ」 tab had appeared and then gone once the profile
 * answered, and the market state line changed after hydration; owner, Dec 8). The profile's own answer still decides afterwards. */
export default function QuoteDetail({ ticker, from, title: fixedTitle, plain: bare = false, initial = null, embedded = false, mapInCompany: expectedMapInCompany = false, initialNow = null }: { ticker: string; from: DetailOrigin; title?: string; plain?: boolean; initial?: FirstQuote | null; embedded?: boolean; mapInCompany?: boolean; initialNow?: number | null }) {
  const [lang, setLang] = useResearchLanguage();
  const router = useRouter();
  const ja = lang === "ja", t = (a: string, b: string) => ja ? a : b;
  const origin = ORIGINS[from];
  // Live while U.S. stocks trade: every 15 seconds from the shared copy, paused while the tab is hidden; once outside those hours (owner, Nov 27).
  const { quote, loaded, failed, at: receivedAt } = useLiveQuote(ticker, initial);
  const facts = useFacts(ticker).data;
  const [range, setRange] = useState<DetailPeriod>(DETAIL_DEFAULT_PERIOD);
  const [bases, setBases] = useState<{ ticker: string; today: string; bases: Partial<Record<ChangePeriod, PeriodBase>> } | null>(null);
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [profile, setProfile] = useState<Profile | null>(null);
  // "asked": 「設定する」 was pressed and the sheet opens once the saved alerts and the delivery state have come; "open": the sheet is on the screen.
  const [alertState, setAlertState] = useState<"closed" | "asked" | "open">("closed");
  // Whether the monitor delivers price alerts to this member (Nov 21): until it says so, the sheet keeps saying delivery is not ready. Read with the
  // page, so the sheet is complete when it opens (owner, Dec 14).
  const [delivery, setDelivery] = useState<PriceAlertDelivery | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/research/notifications", { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(response => response.json().catch(() => null)).then(body => { if (!controller.signal.aborted) setDelivery(priceAlertDelivery(body)); })
      .catch(() => { if (!controller.signal.aborted) setDelivery("not-ready"); });
    return () => controller.abort();
  }, []);
  const [tab, setTab] = useState<"price" | "company" | "map">("price");
  const favorites = useStockFavorites();
  const registered = favorites.lists.some(list => list.tickers.includes(ticker));
  const alertReady = favorites.alertLists.ready && delivery !== null;
  // A press before both have come opens the sheet the moment they do (at most ALERT_OPEN_WAIT_MS later, without them).
  if (alertState === "asked" && alertReady) setAlertState("open");
  useEffect(() => {
    if (alertState !== "asked") return;
    const timer = setTimeout(() => setAlertState(state => state === "asked" ? "open" : state), ALERT_OPEN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [alertState]);
  const key = `${ticker}:${range}`;
  // Each period's series is kept while the page is open (owner, Nov 15): a period read once comes back at once, and while a new one is on its way the chart
  // on the screen stays, with a small spinner at its top right. A read is not cut off by another switch, so it is kept for when that period is picked again.
  const store = useChartStore(key, initial?.chart ? { [`${ticker}:${initial.chart.period}`]: { bars: initial.chart.bars, before: initial.chart.before } } : null);
  const { put, fresh } = store;
  const reads = useRef(new Map<string, AbortController>());
  useEffect(() => {
    if (fresh(key) || reads.current.has(key)) return;
    const controller = new AbortController();
    reads.current.set(key, controller);
    // The first period's read may already be on its way from the page's first HTML (page.tsx, when the server had no shared copy of the chart).
    const url = quoteChartUrl(ticker, range), early = takeEarlyRead(url);
    (early ? early.then(answer => answer.ok ? answer.body : null) : fetch(url, { signal: controller.signal }).then(response => response.ok ? response.json() : null))
      .then(body => { if (!controller.signal.aborted) put(key, body?.ok ? { bars: body.bars, before: body.before ?? [] } : { bars: [], before: [], failed: true }); })
      .catch(() => { if (!controller.signal.aborted) put(key, { bars: [], before: [], failed: true }); })
      .finally(() => { reads.current.delete(key); });
  }, [ticker, range, key, put, fresh]);
  useEffect(() => { const running = reads.current; return () => { running.forEach(controller => controller.abort()); running.clear(); }; }, []);
  // The closes the period's change is measured from; the live price is applied to them on every update.
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/research/market/period-bases?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal }).then(r => r.ok ? r.json() : null)
      .then(body => { if (!controller.signal.aborted && body?.ok) setBases({ ticker, today: body.today, bases: body.bases ?? {} }); }).catch(() => { /* no line without a base */ });
    return () => controller.abort();
  }, [ticker]);
  useEffect(() => {
    if (bare || embedded) return;
    const controller = new AbortController();
    fetch(`/api/research/stocks?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal }).then(r => r.ok ? r.json() : null)
      .then(body => { if (!controller.signal.aborted) setProfile(body?.ok ? body.profile : {}); }).catch(() => { if (!controller.signal.aborted) setProfile({}); });
    return () => controller.abort();
  }, [ticker, bare, embedded]);
  useEffect(() => {
    if (bare || embedded) return;
    const ids = ["price", "company", "map"] as const;
    const observer = new IntersectionObserver(entries => { const hit = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (hit) setTab(hit.target.id as typeof tab); }, { rootMargin: "-20% 0px -65% 0px" });
    ids.forEach(id => { const el = document.getElementById(id); if (el) observer.observe(el); });
    return () => observer.disconnect();
  }, [profile, bare, embedded]);
  // The same chart rules as the market board (owner, Nov 15): the 15-minute chart is the latest trading day only, bad prints are cut back on the intraday
  // charts, the mint band and its one word only while it is pre-market / after-hours now, and the price tag on the right is the big price above.
  // Until a new period's series comes, the one on the screen is drawn with its own period's rules.
  const shownRange = (store.shownKey ? store.shownKey.slice(store.shownKey.lastIndexOf(":") + 1) : range) as DetailPeriod;
  const drawn = useMemo(() => store.shown === null ? null : drawnSeries(shownRange, store.shown), [store.shown, shownRange]);
  const now = useMinute(initialNow);
  const phase = marketPhase(new Date(now ?? 0));
  const title = fixedTitle ?? shortName(profile?.name ?? quote?.name ?? ticker, ticker);
  const toggleStar = () => {
    if (registered) { for (const list of favorites.lists) if (list.tickers.includes(ticker)) favorites.setMembership(list.id, ticker, false); }
    else favorites.toggle(ticker, quote?.name ?? ticker);
  };
  const tone = toneOf(quote?.percentChange ?? null);
  const interval = shownRange === "ytd" ? "daily" : periodInterval(shownRange);
  const intraday = shownRange !== "ytd" && isIntradayPeriod(shownRange);
  // Owner, Nov 27: when the map is part of the company introduction, no separate 「連関マップ」 heading or pointer sentence.
  const mapInCompany = profile === null ? expectedMapInCompany : !!(profile.network && profile.introduction);
  // An ETF (owner, Nov 30): no company profile, relationship map, EPS or 次回決算 — they can never have content for a fund (lib/research/etf.ts).
  const etf = isEtf(ticker, profile?.name, quote?.name, fixedTitle);
  const periodBases = bases?.ticker === ticker ? bases : null;
  const tag = quote ? { price: quote.price, text: plain(quote.price), tone } : undefined;
  // Phone (owner, Dec 14: 「長期の横にしなかったっけな。今よりも小さく」): ローソク足 / ライン at the right end of the 短期 / 中期 / 長期 row, smaller.
  const legendMode = <span className={`${styles.mode} ${styles.modeLegend}`} role="group" aria-label={t("チャートの種類", "Chart type")}><button type="button" aria-pressed={mode === "candles"} onClick={() => setMode("candles")}>{t("ローソク足", "Candles")}</button><button type="button" aria-pressed={mode === "line"} onClick={() => setMode("line")}>{t("ライン", "Line")}</button></span>;
  const page = <div className={`${styles.page} ${embedded ? styles.embedded : ""}`}>
      {!embedded && <button type="button" className={styles.back} onClick={() => window.history.length > 1 ? router.back() : router.push(origin.href)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>{origin[lang]}</button>}
      {!bare && !embedded && !etf && <nav className={styles.tabs} aria-label={t("ページ内の移動", "On this page")}>
        {([["price", "株価", "Price"], ["company", "企業情報", "Company"], ["map", "連関マップ", "Relationship map"]] as const).filter(([id]) => id !== "map" || !mapInCompany).map(([id, a, b]) =>
          <a key={id} href={`#${id}`} aria-current={tab === id} onClick={() => setTab(id)}>{t(a, b)}</a>)}
      </nav>}
      {/* The price board. Phone: one column, as before (the wrappers do not draw). PC (1024px+, owner's sample 2, Nov 29): two framed cards of the same
          height, about 3:2 — left: name, state and ★, price, extended hours, periods and chart; right: price alert, the two ranges, the figures, the credit. */}
      <section id="price" className={styles.board}>
      <div className={styles.boardLeft}>
      <div className={styles.head}>{!bare && <Tile ticker={ticker} size="detail" eager />}<div className={styles.who}><h1 className={longWord(title) ? styles.longName : undefined}>{title}</h1>{quote && <span className={`${styles.stateRow} ${styles.whoState}`}><span><Status quote={quote} ja={ja} update updatedAt={receivedAt} initialNow={initialNow} /></span></span>}</div>
        {!bare && <button type="button" className={styles.star} aria-pressed={registered} disabled={!favorites.editable} onClick={toggleStar}>
          <svg viewBox="0 0 24 24" fill={registered ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z" /></svg>{registered ? t("登録済み", "Saved") : t("登録", "Save")}</button>}</div>
        {quote ? <div className={styles.priceBlock}>
          <div className={styles.priceLine}><FlashValue scope={ticker} value={quote.price} className={styles.price} quick>{plain(quote.price)}</FlashValue><span className={styles.usd}>{quote.currency}</span></div>
          <FlashValue scope={ticker} value={quote.change} className={`${styles.changeLine} ${styles[tone]}`} quick><span className={`${styles.chip} ${styles[tone]}`}>{quote.percentChange === null ? "—" : signedPercent(quote.percentChange)}</span><span className={styles.amount}>{quote.change === null ? "" : signedMoney(quote.change, quote.currency)}</span></FlashValue>
          {!bare && <div className={styles.pcOnly}><Extended quote={quote} ja={ja} /></div>}
          <div className={styles.stateRow}><span><Status quote={quote} ja={ja} update updatedAt={receivedAt} initialNow={initialNow} /></span></div>
        </div> : <div className={styles.priceHold}><p className={styles.error} role="status">{!loaded ? t("株価を読み込み中…", "Loading the price…") : failed ? t("株価を取得できませんでした。しばらくしてからもう一度お試しください。", "Could not load the price. Please try again shortly.") : ""}</p></div>}
        <div className={styles.chartBlock}>
          {drawn === null ? <div><div className={chartStyles.legend} data-end-only={mode === "candles" ? undefined : ""}><span aria-hidden="true">&nbsp;</span><span className={chartStyles.legendEnd}>{legendMode}</span></div><div className={`${chartStyles.frame} ${chartStyles.detail}`} role="status"><span className={chartStyles.empty}>{t("チャートを読み込み中…", "Loading the chart…")}</span></div></div> : <PriceChart bars={drawn.bars} before={drawn.before} mode={mode} interval={interval} jst={intraday} tag={tag} live={intraday && now !== null ? { phase, at: now, barMinutes: bandBarMinutes(shownRange) } : undefined} sessionTicks={sessionTickPeriod(shownRange)} busy={store.busy} ja={ja} legendEnd={legendMode} />}
          <div className={styles.periodRow}><PeriodButtons period={range} onChange={setRange} ja={ja} />
            <span className={`${styles.mode} ${styles.modePc}`} role="group" aria-label={t("チャートの種類", "Chart type")}><button type="button" aria-pressed={mode === "candles"} onClick={() => setMode("candles")}>{t("ローソク足", "Candles")}</button><button type="button" aria-pressed={mode === "line"} onClick={() => setMode("line")}>{t("ライン", "Line")}</button></span></div>
          {isChangePeriod(range) && periodBases && <PeriodChangeLine period={range} base={periodBases.bases[range]} price={quote?.price ?? null} today={periodBases.today} ja={ja} />}
        </div>
      </div>
      <div className={styles.boardRight}>
        <div className={styles.alert}><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 17h12l-1.5-2V10a4.5 4.5 0 0 0-9 0v5zM10 20a2 2 0 0 0 4 0" /></svg>{t("価格通知", "Price alert")}</span><button type="button" onClick={() => setAlertState(alertReady ? "open" : "asked")}>{t("設定する", "Set up")}</button></div>
        {quote && <dl className={styles.info}>
          <div className={styles.row}><dt>{t("前日終値", "Previous close")}</dt><dd>{quote.previousClose ? plain(quote.previousClose) : "—"}</dd></div>
          <div className={styles.rowGauge}><div className={styles.line}><span>{t("1日の値幅", "Day's range")}</span><span>{quote.low && quote.high ? `${plain(quote.low)} — ${plain(quote.high)}` : "—"}</span></div><GaugeBar low={quote.low ?? null} high={quote.high ?? null} price={quote.price} /></div>
          <div className={styles.rowGauge}><div className={styles.line}><span>{t("52週の値幅", "52-week range")}</span><span>{quote.week52Low && quote.week52High ? `${plain(quote.week52Low)} — ${plain(quote.week52High)}` : "—"}</span></div><GaugeBar low={quote.week52Low ?? null} high={quote.week52High ?? null} price={quote.price} /></div>
          {!bare && <>
            <div className={styles.row} style={{ borderTop: "1px solid rgba(217,180,106,.14)" }}><dt>{t("出来高", "Volume")}</dt><dd>{quote.volume ? compact(quote.volume) : "—"}</dd></div>
            <div className={styles.row}><dt>{t("時価総額", "Market cap")}</dt><dd>{facts?.marketCap ? compact(facts.marketCap) : "—"}</dd></div>
            {!etf && <div className={styles.row}><dt>EPS</dt><dd>{facts?.eps == null ? "—" : facts.eps < 0 ? `−${plain(Math.abs(facts.eps))}` : plain(facts.eps)}</dd></div>}
            <div className={`${styles.row} ${styles.pcOnly}`}><dt>{t("配当利回り", "Div. yield")}</dt><dd>{facts?.dividendYield == null ? "—" : `${facts.dividendYield.toFixed(2)}%`}</dd></div>
            {!etf && <div className={styles.row}><dt>{t("次回決算", "Next earnings")}</dt><dd>{nextEarningsText(facts, ja ? "ja" : "en")}</dd></div>}</>}
        </dl>}
        <p className={`${styles.credit} ${styles.pcOnly}`}>{t("提供：Twelve Data", "Data: Twelve Data")}</p>
      </div>
      </section>
      {!bare && !embedded && !etf && <>
        <section id="company" className={styles.section}>
          <h2>{t("企業情報", "Company")}</h2>
          {profile === null ? <p className={styles.error} style={{ padding: 0 }} role="status">{t("読み込み中…", "Loading…")}</p> : profile.introduction ? <CompanyIntroductionPanel introduction={profile.introduction} network={profile.network} lang={lang} /> : <p className={styles.error} style={{ padding: 0 }}>{t("この銘柄の企業情報は準備中です。", "Company information is not available yet.")}</p>}
        </section>
        {!mapInCompany && <section id="map" className={styles.section}>
          <h2>{t("連関マップ", "Relationship map")}</h2>
          {profile === null ? <p className={styles.error} style={{ padding: 0 }} role="status">{t("読み込み中…", "Loading…")}</p> : profile.network && !profile.introduction ? <CompanyNetworkMap key={profile.network.root} graph={profile.network} lang={lang} /> : <p className={styles.error} style={{ padding: 0 }}>{t("この銘柄の連関マップは準備中です。", "A relationship map is not available yet.")}</p>}
        </section>}</>}
      {!embedded && <p className={`${styles.credit} ${styles.phoneOnly}`}>{t("提供：Twelve Data", "Data: Twelve Data")}</p>}
      {alertState === "open" && <AlertSheet ticker={ticker} currency={quote?.currency ?? "USD"} ja={ja} onClose={() => setAlertState("closed")} lists={favorites.alertLists} delivery={delivery} />}
    </div>;
  if (embedded) return page;
  return <ResearchToolShell lang={lang} setLang={setLang} title={`${title}${bare ? "" : ` ${ticker}`}`} description="" showHeading={false}>{page}</ResearchToolShell>;
}
/** A name with a word too long for the narrow phone column (「TAIWAN SEMICONDUCTOR MANUFACTURING」) is set one size smaller, so the word is not
 * cut in the middle across two lines (site audit, Nov 30). */
function longWord(name: string) { return name.split(/\s+/).some(word => word.length >= 13); }
function GaugeBar({ low, high, price }: { low: number | null; high: number | null; price: number }) {
  const position = rangePosition(price, low, high);
  return <div className={styles.gaugeBar}>{position !== null && <span className={styles.gaugeMark} style={{ left: `${position}%` }} />}</div>;
}
