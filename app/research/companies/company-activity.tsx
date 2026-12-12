"use client";

import { useEffect, useRef, useState, useId } from "react";
import type { Language } from "@/lib/research/data";
import { availableNewsPayload, type GeneralNewsFeed, type GeneralNewsItem } from "@/lib/research/general-news";
import { officialNewsDisplay, shownInLanguage } from "@/lib/research/news-presentation";
import { analystNewsDisplay } from "@/lib/research/analyst-news";
import { firstSeenOnDay, officialTime } from "@/lib/research/news-time";
import { isFreshItem, markSeen, readSeen } from "@/lib/research/company-freshness";
import { createNewsPoller, noteNewsAccess } from "@/lib/research/news-poller";
import { servedAccess } from "@/lib/research/alerts-access";
import { observePageActivity } from "@/lib/research/page-activity";
import { createWatchTracker } from "@/lib/research/watch-new-items";
import { parseCompanyWire, type CompanyWireItem } from "@/lib/research/company-wire";
import NewsStory from "../news/news-story";
import FreeAlertsLine from "../free-alerts-line";
import { freeWindow } from "@/lib/research/free-flash";
import { useMemberDisplay, useOwnerAccount, useResearchOwner } from "../member-display-provider";
import styles from "./company-activity.module.css";
import DeepAnalysisPanel from "../deep-analysis-panel";
import StockNewsBell from "./stock-news-bell";
import { dayLabel, displayClock, displayDayKey, zoneLabel } from "@/lib/research/display-time";

type Tag = "flash" | "analyst" | "news";
type Row = {
  id: string; at: string; kind: string; observedAt?: string; tag: Tag;
  label?: string; title: string; body?: string; wire?: CompanyWireItem;
};

/** Sort key: a date-only source sorts by when it was first seen that day (owner, Nov 26), else at the start of its day. */
const rowInstant = (row: Pick<Row, "at" | "kind" | "observedAt">) => Date.parse(row.kind === "date" ? firstSeenOnDay(row.at, row.observedAt) ?? `${row.at}T00:00:00Z` : row.at);
// Japan time in Japanese, U.S. Eastern in English (owner, Nov 17).
const clock = (at: string, lang: Language) => displayClock(at, lang);
/** Time column: today shows HH:mm, an earlier day shows its date over the time. A date-only source shows just the date.
 * `now`: "today" is measured from it — the real clock on the live page, the sample's own made-up moment in the PRO feature tour (owner, Nov 30). */
function timeCell(row: Row, lang: Language, now: number) {
  // A date-only source has no publication time; the time it was found is shown separately and labelled (owner, Oct 14).
  if (row.kind === "date") return <time dateTime={row.at}>{dayLabel(row.at, lang)}{row.observedAt && <span className={styles.found}>{lang === "ja" ? "取得" : "Found"} {clock(row.observedAt, lang)}</span>}</time>;
  const today = displayDayKey(row.at, lang) === displayDayKey(now, lang);
  // audit-fixes-1208 B3: "3/10" / "Mar 10" (the day-first 「10/03」 read as October 3).
  return <time dateTime={row.at}>{!today && <span>{dayLabel(row.at, lang)}</span>}{clock(row.at, lang)}</time>;
}

// Reads the existing public feed only; collection, translation and publication
// rules remain owned by the news pipeline. This is a recent window, not history.
/** `sample` (the PRO feature tour's 監視22銘柄): saved made-up items at a fixed time, shown as PRO sees them. Nothing is fetched, no
 * deep-analysis panel or bell is drawn, and the visitor's real "seen" marks for the stock are left alone. */
export type ActivitySample = { items: GeneralNewsItem[]; checkedAt: string };
/** `openOnComputer`: open at first on a screen 1024px or wider (the 監視22銘柄 sample's computer layout, owner pack pro-samples-pc2-1201);
 * phones start closed as before. */
/** The link's host without "www.", or "" when the link is not a URL. */
export function linkHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

export default function CompanyActivity({ ticker, lang, sample, openOnComputer = false }: { ticker: string; lang: Language; sample?: ActivitySample; openOnComputer?: boolean }) {
  const [data, setData] = useState<GeneralNewsFeed | null>(sample ? { ok: true, enabled: true, items: sample.items } : null);
  // Until PRO (or the owner) is confirmed this panel is the FREE version: 30 minutes behind, the latest five, headlines only.
  const memberPlan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const ownerRole = useResearchOwner();
  const full = !!sample || memberPlan === "pro" || ownerAccount || ownerRole;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [checkedAt, setCheckedAt] = useState<string | null>(sample?.checkedAt ?? null);
  const ja = lang === "ja";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openOnComputer && typeof window.matchMedia === "function" && window.matchMedia("(min-width:1024px)").matches) setOpen(true);
  }, [openOnComputer]);
  // New-row dots (no NEW label, owner 11/26) and the blinking dot/badge follow two rules: an item that appeared
  // after the page opened, or one published within the hour and found promptly
  // (owner, Oct 14: MU showed many fresh items but nothing blinked). Opening
  // clears the blink and badge; closing clears the new-row dots.
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(new Set());
  const [paused, setPaused] = useState(false);
  const tracker = useRef(createWatchTracker());
  const wireTracker = useRef(createWatchTracker());
  const bodyId = useId();
  const markFresh = (ids: string[]) => { if (ids.length) setUnread(previous => new Set([...previous, ...ids])); };
  const live = !sample;
  useEffect(() => {
    if (!live) return;
    const poller = createNewsPoller({
      push: true,
      load: async signal => {
        const response = await fetch("/api/research/news", { cache: "no-store", signal });
        if (!response.ok) throw new Error("unavailable");
        noteNewsAccess(servedAccess(response.headers));
        return availableNewsPayload(await response.json());
      },
      onSuccess: feed => {
        const entries = [
          ...(feed.officialUpdates ?? []).filter(item => item.tickers.includes(ticker)).map(item => ({id:`official-${item.id}`, at:officialTime(item).at})),
          ...(feed.analystUpdates ?? []).filter(item => item.ticker === ticker).map(item => ({id:`analyst-${item.id}`, at:item.publishedAt})),
          ...feed.items.filter(item => item.tickers.includes(ticker)).map(item => ({id:`news-${item.id}`, at:item.publishedAt})),
        ];
        markFresh(tracker.current(entries).map(entry => entry.id));
        setData(feed); setFailed(false); setCheckedAt(new Date().toISOString());
      },
      onFailure: () => { setFailed(true); },
    });
    poller.start(0);
    const stop = observePageActivity(() => { setPaused(false); poller.resume(); }, () => { setPaused(true); poller.pause(); });
    return () => { stop(); poller.stop(); };
  }, [attempt, ticker, live]);
  const [wire, setWire] = useState<CompanyWireItem[]>([]);
  useEffect(() => {
    // Wire headlines are a separate, lower-trust lane: a failure here never
    // affects the verified list.
    if (!live) return;
    let alive = true, timer: ReturnType<typeof setInterval> | undefined;
    const load = async () => {
      try {
        const response = await fetch("/api/research/company-wire", { cache: "no-store" });
        if (!response.ok) return;
        const items = parseCompanyWire(await response.json()).items[ticker] ?? [];
        if (!alive) return;
        markFresh(wireTracker.current(items.map(item => ({ id: `wire-${item.id}`, at: item.publishedAt }))).map(entry => entry.id));
        setWire(items);
      } catch { /* keep the previous list */ }
    };
    const stop = observePageActivity(() => { void load(); timer ??= setInterval(load, 60_000); }, () => { clearInterval(timer); timer = undefined; });
    void load(); timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); stop(); };
  }, [ticker, live]);
  const clockNow = checkedAt ? Date.parse(checkedAt) : Date.now();
  // External audit P30 (Dec 12): an unknown origin with a link names the site it was found on (publisher, or the link's host) instead of
  // 「発信元不明」; the site is where it was published, not a claim about who first wrote it.
  const wireLabel = (item: CompanyWireItem) => {
    const site = item.publisher || linkHost(item.url);
    if (item.origin === "unknown" && site) return `${ja ? "掲載サイト" : "Site"} · ${site}`;
    return `${item.origin === "wire" ? (ja ? "企業・配信会社" : "Company / wire") : item.origin === "third-party" ? (ja ? "第三者" : "Third party") : (ja ? "発信元不明" : "Source unknown")}${item.publisher ? ` · ${item.publisher}` : ""}`;
  };
  const wireRows = wire.filter(item => !ja || item.titleJa);
  const allRows: Row[] = [
    ...(data?.officialUpdates ?? []).filter(item => item.tickers.includes(ticker) && shownInLanguage(item, lang)).map(item => {
      const display = officialNewsDisplay(item, lang, data?.resultBriefs);
      return { id: `official-${item.id}`, observedAt: item.observedAt, tag: (item.brief || /^X\b/.test(item.publisher) ? "flash" : "news") as Tag, ...display, ...officialTime(item) };
    }),
    ...(data?.analystUpdates ?? []).filter(item => item.ticker === ticker).map(item => ({ id: `analyst-${item.id}`, observedAt: item.observedAt, tag: "analyst" as Tag, ...analystNewsDisplay(item, lang), at: item.publishedAt, kind: "published" })),
    ...(data?.items ?? []).filter(item => item.tickers.includes(ticker)).map(item => ({ id: `news-${item.id}`, observedAt: item.observedAt, tag: "news" as Tag, label: ja ? "企業ニュース" : "Company news", title: (ja ? item.summaryJa : item.summaryEn) ?? "", body: ja ? item.impactJa : item.impactEn, at: item.publishedAt, kind: "published" })),
    ...wireRows.map(item => ({ id: `wire-${item.id}`, tag: "news" as Tag, title: (ja ? item.titleJa : item.titleEn) ?? "", at: item.publishedAt, kind: "published", wire: item })),
  ].sort((a, b) => rowInstant(b) - rowInstant(a));
  const rows = full ? allRows : freeWindow(allRows, rowInstant, clockNow).map(row => ({ ...row, body: undefined }));
  const tagText: Record<Tag, string> = ja ? { flash: "速報", analyst: "アナリスト", news: "ニュース" } : { flash: "Flash", analyst: "Analyst", news: "News" };
  const newest = rows[0];
  const [seenAtLoad] = useState(() => readSeen()[ticker] ?? 0);
  const clockMs = checkedAt ? Date.parse(checkedAt) : 0;
  const timeFresh = rows.filter(row => clockMs > 0 && isFreshItem(row.at, row.kind, row.observedAt, seenAtLoad, clockMs)).map(row => row.id);
  const marked = new Set([...unread, ...timeFresh].filter(id => !dismissed.has(id)));
  const freshCount = [...marked].filter(id => !acknowledged.has(id)).length;
  const hasFresh = freshCount > 0 && !open;
  const status = hasFresh ? (ja ? "新着あり" : "New") : failed ? (ja ? "再接続中" : "Reconnecting") : paused ? (ja ? "一時停止" : "Paused") : data ? (sample ? (ja ? "サンプル表示" : "Sample updates") : ja ? "自動更新" : "Auto-updating") : (ja ? "接続中" : "Connecting");
  const toggle = () => {
    if (!open) { setAcknowledged(new Set(marked)); if (live) markSeen(ticker); }                          // opening: blink and badge go
    else { setDismissed(previous => new Set([...previous, ...marked])); setUnread(new Set()); } // closing: the new-row dots go
    setOpen(!open);
  };
  // A time the source never stated is never shown as a publication time.
  const detected = (row: Row, locale: boolean) => row.kind === "observed" ? (locale ? "発表時刻は不明（取得時刻を表示）" : "Publication time unknown (showing when found)")
    : row.observedAt ? `${locale ? "取得" : "Detected"} ${clock(row.observedAt, lang)}` : "";
  const item = (row: Row) => <article key={row.id} className={`${styles.item} ${marked.has(row.id) ? styles.unread : ""}`}>
    <span className={styles.when}>{timeCell(row, lang, sample ? Date.parse(sample.checkedAt) : Date.now())}</span><span className={styles.node} aria-hidden="true"/>
    <div className={styles.entry}>
      <div className={styles.meta}><span className={`${styles.tag} ${styles[row.tag]}`}>{tagText[row.tag]}</span></div>
      {row.wire
        ? <><p className={styles.headline} lang={lang}>{full ? <a href={row.wire.url} target="_blank" rel="noopener noreferrer nofollow">{row.title}</a> : row.title}</p><p className={styles.src}>{wireLabel(row.wire)}</p></>
        : <NewsStory lang={lang} label={row.label ?? ""} title={row.title} body={row.body} publication={detected(row, ja)}/>}
    </div>
  </article>;
  return <>{live && <DeepAnalysisPanel lang={lang} ticker={ticker} kind="earnings" />}
  <section className={`${styles.rt} ${open ? styles.open : ""} ${hasFresh ? styles.fresh : ""}`} aria-label={ja?'銘柄監視':'Company monitor'}>
    <h2 className={styles.rtTitle}><button type="button" className={styles.head} aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
      <span className={styles.ttl}><svg className={styles.chev} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4l6 6-6 6"/></svg>{full ? (sample ? (ja ? 'サンプルニュース' : 'Demo news') : ja ? 'リアルタイム監視' : 'Live news') : (ja ? 'ニュース監視' : 'News monitor')}{!full && <small className={styles.delayTag}>{ja ? '30分遅れ' : '30-minute delay'}</small>}</span>
      <span className={styles.state} data-failed={failed}>{hasFresh ? <span className={styles.badge}>{ja ? "新着" : "New"} {freshCount > 9 ? "9+" : freshCount}</span> : <span>{status}</span>}<i className={styles.dot} data-live={!!data && !failed && !paused} aria-hidden="true"/></span>
      {!open && <span className={styles.peek}>{newest ? <>{newest.kind === "date" ? <time>{dayLabel(newest.at, lang)}</time> : <time>{clock(newest.at, lang)}</time>}<span>{newest.title}</span></> : <span>{data ? (ja ? "現在の配信データ内に該当銘柄の記事はありません。" : "No matching articles in the current feed window.") : (ja ? "配信済み記事を読み込んでいます…" : "Loading updates…")}</span>}</span>}
    </button></h2>
    <div id={bodyId} hidden={!open}>
      {/* FREE only (never the PRO tour's sample, which counts as full): one grey line at the top of the opened panel (owner pack free-note-1202). */}
      {!full && <FreeAlertsLine lang={lang} className={styles.freeLine} />}
      {failed && <p className={styles.problem} role="status">{ja ? "最新の配信状況を確認できません。" : "Unable to check the latest feed."}{data && (ja ? " 前回の内容です" : " Showing the last update.")} <button onClick={() => setAttempt(value => value + 1)}>{ja ? "再試行" : "Retry"}</button></p>}
      {!data && !failed && <p className={styles.problem} role="status">{ja ? "配信済み記事を読み込んでいます…" : "Loading updates…"}</p>}
      {data && !rows.length && <p className={styles.problem}>{ja ? "現在の配信データ内に該当銘柄の記事はありません。" : "No matching articles in the current feed window."}</p>}
      {!!rows.length && <div className={styles.rule}/>}
      {!!rows.length && <div className={styles.timeline}>{rows.slice(0, 8).map(item)}</div>}
      {rows.length > 8 && <details className={styles.more}><summary>{ja ? `ほか${rows.length - 8}件を見る` : `Show ${rows.length - 8} more`}</summary><div className={styles.timeline}>{rows.slice(8).map(item)}</div></details>}
      <div className={styles.rule}/>
      <div className={styles.foot}>
        {live ? <StockNewsBell ticker={ticker} ja={ja} full={full} /> : <span />}
        <span>{checkedAt ? `${ja ? "更新" : "Updated"} ${clock(checkedAt, lang)} ${zoneLabel(lang)}` : ""}</span>
      </div>
      {data && <p className={styles.fine}>{ja ? "配信済み情報を自動確認。未取得の情報・全期間の履歴は含みません。" : "Auto-checking published updates; excludes uncollected information and older history."}</p>}
    </div>
  </section></>;
}
