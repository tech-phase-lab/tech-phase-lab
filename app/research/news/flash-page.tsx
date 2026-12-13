"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "@/lib/research/data";
import { availableNewsPayload, type GeneralNewsFeed } from "@/lib/research/general-news";
import { companyWireDelay, parseCompanyWire, type CompanyWireItem } from "@/lib/research/company-wire";
import { flashRows, WATCH_TICKERS, type FlashRow } from "@/lib/research/flash-rows";
import { tickerLabel } from "@/lib/research/wire-stories";
import { freeFlashRows } from "@/lib/research/free-flash";
import { FULL_REREAD_LIMIT, needsFullReread, servedAccess, type AlertsAccess } from "@/lib/research/alerts-access";
import { renewIdentityWhenReady } from "@/lib/research/member-recovery";
import { browserSessionTokenFresh } from "@/lib/research/session-token-fresh";
import { useIdentityRefresh } from "../identity-provider";
import { useMemberDisplay, useMemberSettled, useOwnerAccount, useResearchOwner } from "../member-display-provider";
import { providers } from "@/lib/research/intake";
import { isFreshItem } from "@/lib/research/company-freshness";
import { lateDetection } from "@/lib/research/news-time";
/** A 速報 row published this recently keeps its mint dot (owner, Dec 8). */
const FRESH_DOT_MS = 30 * 60_000;
import { createNewsPoller, noteNewsAccess, NEWS_POLL_INTERVAL_MS } from "@/lib/research/news-poller";
import { createWatchTracker } from "@/lib/research/watch-new-items";
import { observePageActivity } from "@/lib/research/page-activity";
import { readVisitStart } from "../use-alerts-unread";
import { forgetLastView } from "@/lib/research/member-last-view";
import timeline from "../companies/company-activity.module.css";
import tabStyles from "./news-feed.module.css";
import styles from "./flash-page.module.css";
import FeedPagination, { turnPageInPlace } from "./feed-pagination";
import { displayClock, displayDayKey, zoneLabel } from "@/lib/research/display-time";
import NewsStory, { storyOpening } from "./news-story";
import LongHeadline from "./long-headline";
import EarningsFlash from "./earnings-flash";

const PAGE = 20;
/** Short company names keep each stock on one line in the coverage list. */
const shortName = (name: string) => name.split(" / ")[0].replace(/ (?:Technologies|Platforms|Networks)$/, "").replace("Applied Optoelectronics", "Applied Opto").replace("Constellation Energy", "Constellation");
/** One date heading per day (owner, Oct 14): rows then show only the time. Days and times are
 * Japan time in Japanese and U.S. Eastern in English (owner, Nov 17). */
export const flashDayKey = (row: Pick<FlashRow, "at" | "timeKind">, lang: Language) => row.timeKind === "date" ? row.at : displayDayKey(row.at, lang);
export function dayHeading(key: string, ja: boolean) {
  const weekday = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-US", { timeZone: "UTC", weekday: "short" }).format(new Date(`${key}T12:00:00Z`));
  const [, month, day] = key.split("-");
  return `${Number(month)}/${Number(day)}${ja ? `（${weekday}）` : ` ${weekday}`}`;
}
function timeCell(row: FlashRow, lang: Language) {
  // A source that states only the day sits under that day's heading with no clock (owner, Oct 15: "時刻なし" removed).
  if (row.timeKind === "date") return null;
  // A source that states no time shows when it was first seen, labelled 取得 / Found as on the company timeline: a found
  // time is never shown as if it were the publication time (owner, Oct 10; label added Nov 26).
  if (row.timeKind === "found") return <time dateTime={row.at}><span className={timeline.found}>{lang === "ja" ? "取得" : "Found"}</span>{displayClock(row.at, lang)}</time>;
  return <time dateTime={row.at}>{displayClock(row.at, lang)}</time>;
}

/** The alerts the server drew into the first HTML (lib/research/news-first-paint.ts): `full` is the server's own verdict on the session. */
export type FirstAlerts = { feed: GeneralNewsFeed; wire: Record<string, CompanyWireItem[]> | null; checkedAt: number };

/** 速報: the watched companies' live monitor and earnings results as one
 * newest-first timeline. New rows look like the live monitor's: a mint dot
 * (no NEW label, owner 11/26), and they stay marked until the page is left (owner, Oct 14). */
export default function FlashPage({ lang, onReady, initial = null }: { lang: Language; onReady?: () => void; initial?: FirstAlerts | null }) {
  const ja = lang === "ja";
  const [feed, setFeed] = useState<GeneralNewsFeed | null>(initial?.feed ?? null);
  const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>(initial?.wire ?? {});
  const [failed, setFailed] = useState(false);
  // The server's read time, so the first paint and the hydrated page cut the FREE window at the same instant.
  const [checkedAt, setCheckedAt] = useState(initial?.checkedAt ?? 0);
  // The page is shown once the company headlines have answered (or a short grace period passed), so they do not slide in on top afterwards.
  const [wireSettled, setWireSettled] = useState(initial?.wire != null);
  const [wireLoaded, setWireLoaded] = useState(initial?.wire != null);
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useState<"all" | "earnings">("all");
  const [earningsViewed, setEarningsViewed] = useState<ReadonlySet<string>>(new Set());
  const [page, setPage] = useState(1);
  const [seenAtLoad] = useState(() => readVisitStart());
  // Until PRO (or the owner) is confirmed, the page shows the FREE version: 30 minutes behind, the latest five, headlines only.
  // The FREE line under the title (screen.tsx, use-full-alerts.ts) asks the same question, so it shows exactly when this list is cut.
  const memberPlan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const ownerRole = useResearchOwner();
  const memberSettled = useMemberSettled();
  const full = memberPlan === "pro" || ownerAccount || ownerRole;
  // The server draws the FREE view for a signed-out visitor only (lib/research/news-first-paint.ts). A browser that turns out PRO with it
  // on screen (a remembered PRO hint without a live session) reads both feeds at once instead of after one interval.
  const drawnFree = initial !== null && !full;
  // Speed-1209 (owner: 「開いた後に新しいニュースに切り替わる」): a full viewer's list is drawn only from a full answer. The device's last view
  // (lib/research/member-last-view.ts) is no longer shown first, and a FREE answer that raced the sign-in renewal is held back (below); the
  // page keeps its loader until the full answer is in, so the first list drawn is the newest. Copies kept before this change are removed.
  useEffect(() => { forgetLastView("alerts"); }, []);
  const fullNow = useRef(full);
  useEffect(() => { fullNow.current = full; }, [full]);
  const refreshIdentity = useIdentityRefresh();
  const identity = useRef(refreshIdentity);
  useEffect(() => { identity.current = refreshIdentity; }, [refreshIdentity]);
  /** A full viewer whose sign-in token has lapsed renews it before asking, so the answer is the full list instead of the FREE one. */
  const renewFirst = useCallback(async () => {
    if (!fullNow.current || browserSessionTokenFresh()) return;
    try { await renewIdentityWhenReady(() => identity.current, AbortSignal.timeout(8_000)); } catch { /* the server decides */ }
  }, []);
  // FREE answers held back while the viewer reads as full: shown only if the check ends not full, or the re-reads still answer FREE.
  const held = useRef<{ news: GeneralNewsFeed | null; wire: Record<string, CompanyWireItem[]> | null }>({ news: null, wire: null });
  const tracker = useRef(createWatchTracker());
  const wireTracker = useRef(createWatchTracker());
  const list = useRef<HTMLDivElement>(null);
  const sources = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    // A tap anywhere (inside the list too) or Escape closes it; only the button itself toggles it.
    // The tap is swallowed on the way in, so it never lands on whatever sits behind the list (owner, Oct 15: the TSM row opened).
    const close = (event: Event) => {
      const panel = sources.current;
      if (!panel?.open) return;
      if (event instanceof KeyboardEvent) { if (event.key === "Escape") panel.open = false; return; }
      const target = event.target as Element | null;
      if (target?.closest?.("summary") && panel.contains(target)) return;
      event.preventDefault(); event.stopPropagation(); panel.open = false;
    };
    document.addEventListener("click", close, true); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("click", close, true); document.removeEventListener("keydown", close); };
  }, []);
  const markFresh = (ids: string[]) => { if (ids.length) setUnread(previous => new Set([...previous, ...ids])); };
  // Which view each last answer carried (the routes say so in a header). A PRO viewer whose first reads raced the sign-in renewal got
  // FREE answers; once PRO is confirmed they are read again at once instead of after the next interval (PRO audit, Nov 29).
  const [served, setServed] = useState<{ news: AlertsAccess | null; wire: AlertsAccess | null; seq: number }>({ news: null, wire: null, seq: 0 });
  const rereads = useRef({ news: 0, wire: 0 });
  const wakeNews = useRef<(() => void) | null>(null);
  const wakeWire = useRef<(() => void) | null>(null);
  const noteServed = (kind: "news" | "wire", access: AlertsAccess | null) => {
    if (access === "full") rereads.current[kind] = 0;
    setServed(previous => ({ ...previous, [kind]: access, seq: previous.seq + 1 }));
  };
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const kind of ["news", "wire"] as const) {
      // The held FREE answer is shown once the check ends not full, or when the re-reads still answer FREE.
      if (memberSettled && (!full || (served[kind] === "free" && rereads.current[kind] >= FULL_REREAD_LIMIT))) {
        const kept = held.current;
        if (kind === "news" && kept.news) { const news = kept.news; kept.news = null; timers.push(setTimeout(() => { setFeed(news); setCheckedAt(Date.now()); }, 0)); }
        if (kind === "wire" && kept.wire) { const items = kept.wire; kept.wire = null; timers.push(setTimeout(() => { setWire(items); setWireLoaded(true); setWireSettled(true); setCheckedAt(Date.now()); }, 0)); }
        continue;
      }
      if (!needsFullReread(full, memberSettled, served[kind], rereads.current[kind])) continue;
      rereads.current[kind] += 1;
      const wake = kind === "news" ? wakeNews : wakeWire;
      // The sign-in is renewed first (renewFirst), so the re-read is answered in full.
      timers.push(setTimeout(() => { void renewFirst().then(() => wake.current?.()); }, (rereads.current[kind] - 1) * 1_000));
    }
    return () => timers.forEach(clearTimeout);
  }, [full, memberSettled, served, renewFirst]);

  useEffect(() => {
    const poller = createNewsPoller({
      push: true,
      load: async signal => {
        await renewFirst();
        const response = await fetch("/api/research/news?history=earnings", { cache: "no-store", signal });
        if (!response.ok) throw new Error("unavailable");
        return { payload: availableNewsPayload(await response.json()), access: servedAccess(response.headers) };
      },
      onSuccess: ({ payload, access }) => {
        // A FREE answer while this viewer reads as full: held back (and read again once the sign-in is renewed), never drawn first.
        if (access === "free" && fullNow.current && !drawnFree) { held.current.news = payload; setFailed(false); noteServed("news", access); return; }
        held.current.news = null;
        const fresh = tracker.current(flashRows(payload, {}, lang).filter(row => !row.id.startsWith("wire:")).map(row => ({ id: row.id, at: row.timeKind === "date" ? `${row.at}T00:00:00Z` : row.at }))).map(row => row.id);
        // The full feed replacing a FREE one is not a batch of new stories: it only sets the baseline.
        if (!(access === "full" && newsAccess === "free")) markFresh(fresh);
        newsAccess = access;
        setFeed(payload); setFailed(false); setCheckedAt(Date.now()); noteServed("news", access); noteNewsAccess(access);
      },
      onFailure: () => setFailed(true),
    });
    let newsAccess: AlertsAccess | null = drawnFree ? "free" : null;
    wakeNews.current = () => poller.wake();
    // With the server's alerts on screen they are the baseline for "new", and the next read is the regular one.
    if (initial) tracker.current(flashRows(initial.feed, {}, lang).filter(row => !row.id.startsWith("wire:")).map(row => ({ id: row.id, at: row.timeKind === "date" ? `${row.at}T00:00:00Z` : row.at })));
    poller.start(drawnFree ? NEWS_POLL_INTERVAL_MS : 0);
    const stop = observePageActivity(() => poller.resume(), () => poller.pause());
    return () => { stop(); poller.stop(); wakeNews.current = null; };
  }, [lang, initial, drawnFree, renewFirst]);
  useEffect(() => {
    // Wire headlines are a lower-trust lane: a failure here never affects the rest.
    // Until the first list arrives, a failed try is repeated within seconds, not a minute later (owner, Nov 15).
    let alive = true, active = true, busy = false, loaded = false, failures = 0, heldBack = false;
    let wireAccess: AlertsAccess | null = drawnFree ? "free" : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      heldBack = false;
      try {
        await renewFirst();
        const response = await fetch("/api/research/company-wire", { cache: "no-store" });
        if (!response.ok) return false;
        const items = parseCompanyWire(await response.json()).items;
        if (!alive) return false;
        const access = servedAccess(response.headers);
        if (access === "free" && fullNow.current && !drawnFree) { held.current.wire = items; heldBack = true; noteServed("wire", access); return true; }
        held.current.wire = null;
        const fresh = wireTracker.current(Object.values(items).flat().map(item => ({ id: `wire:${item.id}`, at: item.publishedAt }))).map(row => row.id);
        // The full list replacing a FREE one is not a batch of new stories: it only sets the baseline.
        if (!(access === "full" && wireAccess === "free")) markFresh(fresh);
        wireAccess = access;
        setWire(items); setWireLoaded(true); setCheckedAt(Date.now()); noteServed("wire", access);
        return true;
      } catch { return false; /* keep the previous list */ }
      finally { if (alive && !heldBack) setWireSettled(true); }
    };
    const run = async () => {
      if (busy) return;
      busy = true; clearTimeout(timer); timer = undefined;
      const ok = await load();
      busy = false;
      if (!alive) return;
      if (ok) { loaded = true; failures = 0; } else if (!loaded) failures += 1;
      if (active) timer = setTimeout(run, companyWireDelay(loaded, failures));
    };
    // The grace period counts from the sign-in renewal a full viewer waits for (speed-1209), so the headlines do not join after the list.
    let grace: ReturnType<typeof setTimeout> | undefined;
    void renewFirst().then(() => { if (alive) grace = setTimeout(() => setWireSettled(true), 2_500); });
    const first = drawnFree ? initial?.wire : null;
    if (first) { wireTracker.current(Object.values(first).flat().map(item => ({ id: `wire:${item.id}`, at: item.publishedAt }))); loaded = true; }
    const stop = observePageActivity(() => { active = true; void run(); }, () => { active = false; clearTimeout(timer); timer = undefined; });
    if (first) timer = setTimeout(run, companyWireDelay(true, 0)); else void run();
    wakeWire.current = () => { if (active) void run(); };
    return () => { alive = false; wakeWire.current = null; clearTimeout(grace); clearTimeout(timer); stop(); };
  }, [initial, drawnFree, renewFirst]);

  // The page shell shows the shared branded loader until the first feed (or its failure) is known (owner, Oct 20).
  useEffect(() => { if ((feed || failed) && wireSettled) onReady?.(); }, [feed, failed, wireSettled, onReady]);

  const listed = flashRows(feed, wire, lang).filter(row => row.kind !== "news" || row.tickers.some(ticker => WATCH_TICKERS.has(ticker)));
  // Owner, Dec 10: 「決算は決算」 — earnings cards only under 「決算」; 「すべて」 is news and the monthly sales card (TSM 月次売上).
  const picked = (key: "all" | "earnings") => listed.filter(row => key === "earnings" ? row.kind === "earnings" : row.kind !== "earnings");
  const allRows = picked(view);
  const rows = full ? allRows : freeFlashRows(allRows, checkedAt || Date.now());
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * PAGE, current * PAGE);
  // Owner, Dec 8: 「30分以内のニュースは光る」 — a row published within the last 30 minutes is marked even when the page was opened after it.
  const withinHalfHour = (row: FlashRow) => { const age = checkedAt - Date.parse(row.at); return Number.isFinite(age) && age >= 0 && age < FRESH_DOT_MS && !lateDetection(row.at, row.observedAt); };
  const marked = (row: FlashRow) => unread.has(row.id) || (checkedAt > 0 && row.timeKind === "published" && (withinHalfHour(row) || (seenAtLoad !== null && isFreshItem(row.at, "published", row.observedAt, seenAtLoad, checkedAt))));
  // Owner, Dec 10: a new earnings result (NEW, as its row is marked) also puts a dot on the 「決算」 tab, so the viewer sees where it is;
  // the dot goes once the 決算 tab has been viewed with that row in it.
  const earningsRows = full ? picked("earnings") : freeFlashRows(picked("earnings"), checkedAt || Date.now());
  const newEarnings = earningsRows.filter(marked).map(row => row.id);
  const earningsDot = view !== "earnings" && newEarnings.some(id => !earningsViewed.has(id));
  const viewedKey = view === "earnings" ? newEarnings.join(" ") : "";
  useEffect(() => {
    if (!viewedKey) return;
    const ids = viewedKey.split(" ");
    setEarningsViewed(previous => ids.every(id => previous.has(id)) ? previous : new Set([...previous, ...ids]));
  }, [viewedKey]);
  const today = displayDayKey(checkedAt || Date.now(), lang);
  // A monthly sales report is not 決算 (owner, Dec 10): its own tag, shown under 「すべて」 only.
  const kindLabel = { news: ja ? "ニュース" : "News", earnings: ja ? "決算" : "Earnings", monthly: ja ? "月次売上" : "Monthly sales" };
  const kindClass = { news: timeline.news, earnings: styles.earnings, monthly: styles.monthly };
  const item = (row: FlashRow) => <article key={row.id} className={`${timeline.item} ${marked(row) ? timeline.unread : ""}`}>
    <span className={timeline.when}>{timeCell(row, lang)}</span><span className={timeline.node} aria-hidden="true" />
    <div className={timeline.entry}>
      <div className={timeline.meta}><span className={styles.ticker}>{row.tickers.map(ticker => tickerLabel(ticker, lang === "ja")).join(" · ")}</span><span className={`${timeline.tag} ${kindClass[row.kind]}`}>{kindLabel[row.kind]}</span></div>
      {/* A long headline shows two lines and the ＋ opens the whole text, never a cut-off "…" (owner, Oct 18). The left column carries the
          time, so no 「発表 …」 line under each item (owner, Nov 25). */}
      {/* An earnings result with figures: the quarter and two figures, and the table when opened (earnings-flash-1208). */}
      {row.flash ? <EarningsFlash flash={row.flash} lang={lang} open={full} />
        // A headline of five lines or more is folded behind 「＋」 (owner, Dec 13), a row with story text too: its one ＋ then opens the
        // full headline and the story text. Four lines or fewer, a row with story text keeps its NewsStory and its ＋.
        : full && row.body ? <LongHeadline lang={lang} id={row.id} title={row.title} short={row.short} summary={row.summary}
            detail={storyOpening({ label: "", title: row.title, body: row.body, publication: "", capDetail: true })}
            fallback={<NewsStory lang={lang} label="" title={row.title} body={row.body} publication="" capDetail />} />
        : <LongHeadline lang={lang} id={row.id} title={row.title} short={row.short} summary={full ? row.summary : undefined} />}
    </div>
  </article>;
  // FREE: the line under the title (screen.tsx) sits 14px above the tabs (owner pack free-note-1202).
  return <section className={full ? styles.flash : `${styles.flash} ${styles.free}`} aria-label={ja ? "速報" : "Alerts"}>
    <div className={styles.controls}>
      <div className={tabStyles.tabs} role="group" aria-label={ja ? "表示する速報" : "Alert filter"}>
        {(["all", "earnings"] as const).map(key => <button key={key} type="button" aria-pressed={key === view} onClick={() => { if (list.current) list.current.style.minHeight = ""; setView(key); setPage(1); }}>{key === "all" ? (ja ? "すべて" : "All") : (ja ? "決算" : "Earnings")}
          {key === "earnings" && earningsDot && <><i className={tabStyles.tabDot} aria-hidden="true" /><span className={tabStyles.srOnly}>{ja ? "（新しい決算あり）" : " (new results)"}</span></>}</button>)}
      </div>
      <details className={styles.sources} ref={sources}>
        <summary>{ja ? "対象銘柄" : "Stocks covered"}<span aria-hidden="true">▾</span></summary>
        <div className={styles.sourcesPanel}>
          <h4>{ja ? `監視${providers.length}銘柄（ニュース・決算）` : `${providers.length} watched stocks (news & earnings)`}</h4>
          <ul>{providers.map(p => <li key={p.ticker}><b>{p.ticker}</b><span>{shortName(p.name)}</span></li>)}</ul>
        </div>
      </details>
    </div>
    <div ref={list} className={styles.panel}>
      {failed && <p className={timeline.problem} role="status">{ja ? "最新の配信状況を確認できません。" : "Unable to check the latest feed."}{feed && (ja ? " 前回の内容です" : " Showing the previous update")}</p>}
      {/* Company headlines still on the way: one quiet line, so the page never looks like earnings only (owner, Nov 15). */}
      {wireSettled && !wireLoaded && view === "all" && <p className={timeline.fine} role="status">{ja ? "ニュースを読み込んでいます" : "Loading news…"}</p>}
      {feed && !rows.length && <p className={timeline.problem}>{ja ? "現在、該当する速報はありません。" : "No matching alerts right now."}</p>}
      {!!shown.length && <div className={timeline.timeline}>{shown.flatMap((row, index) => {
        const key = flashDayKey(row, lang);
        const heading: ReactNode[] = key !== flashDayKey(shown[index - 1] ?? row, lang) || index === 0
          ? [<h3 key={`day-${key}`} className={styles.day}>{dayHeading(key, ja)}{key === today && <span>{ja ? "今日" : "Today"}</span>}<small>{zoneLabel(lang)}</small></h3>] : [];
        return [...heading, item(row)];
      })}</div>}
    </div>
    <FeedPagination page={current} pages={pages} ja={ja} onChange={next => { turnPageInPlace(list.current); setPage(next); }} />
  </section>;
}
