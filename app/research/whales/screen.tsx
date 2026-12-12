"use client";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import StockLogo from "../watchlist/stock-logo";
import StockRowLink from "../stock-row-link";
import { useMemberDisplay, useMemberSettled, useOwnerAccount } from "../member-display-provider";
import { useResearchLanguage } from "../use-research-language";
import {
  ABOUT, DEFAULT_WHALE_TAB, INSIDER_PAGE, SORTS, WHALE_TABS, asOfLine, dateStack, filterInsiders, insiderMore, money, monthDay, parseWhaleSnapshot, percent, quarterLabel, roleLabel, insiderLine, signedPoints,
  sortBuybacks, sortInstitutions, sortShort, stockHref, type WhaleSnapshot, type WhaleTab,
} from "@/lib/research/whale-moves";
import Phrases from "../phrases";
import styles from "./whales.module.css";
import { takeEarlyRead } from "@/lib/research/early-read";
import { WHALES_URL } from "@/lib/research/whale-moves";

/** クジラの足あと / Whale Tracks (owner, Nov 22: the English name was Whale Moves). Internal names (whales, WHALE_MOVES_ENABLED) stay. */
export const WHALE_TRACKS = { ja: "クジラの足あと", en: "Whale Tracks" } as const;
export { DEFAULT_WHALE_TAB };
export const FIRST_SORTS: Record<WhaleTab, string> = { institutions: "up", short: "high", insiders: "all", buybacks: "new" };

type State = "loading" | "ready" | "not-ready" | "error" | "sign-in" | "pro-required";

// The last snapshot this browser was shown (PRO only), so the page draws at once on the next open while the server's answer is fetched
// behind it (the same idea as the watchlist and market screens, #877). It is a convenience copy: the API still checks membership.
const STORE_KEY = "tech-phase:whale-tracks";
// Read once per page load: the server and the hydrating render see nothing (null), the browser's next render the copy.
let storedRaw: string | null | undefined;
const readRaw = () => {
  if (storedRaw === undefined) { try { storedRaw = localStorage.getItem(STORE_KEY); } catch { storedRaw = null; } }
  return storedRaw;
};
const noSubscribe = () => () => {};
function useStoredSnapshot() {
  const raw = useSyncExternalStore(noSubscribe, readRaw, () => null);
  return useMemo(() => { try { return raw ? parseWhaleSnapshot(JSON.parse(raw)) : null; } catch { return null; } }, [raw]);
}
function store(snapshot: WhaleSnapshot | null) {
  const next = snapshot ? JSON.stringify(snapshot) : null;
  storedRaw = next;
  try { if (next) localStorage.setItem(STORE_KEY, next); else localStorage.removeItem(STORE_KEY); } catch { /* full or blocked storage: the page waits for the server */ }
}

/** plan: null while membership is still being checked. The request starts then too (the API checks membership itself), so the
 * answer does not wait for the check; once the check answers PRO it is asked again only if that early answer was a refusal (a sign-in
 * still being restored). A FREE answer drops this browser's copy. */
function useWhaleMoves(plan: "free" | "pro" | null, initial: WhaleSnapshot | null = null) {
  // `initial`: the list the server drew into the first HTML for a member it confirmed (page.tsx). It is final: nothing is read again on
  // open, so the list never switches after the page appears (owner, Dec 10).
  const [state, setState] = useState<State>(initial ? "ready" : "loading");
  const [data, setData] = useState<WhaleSnapshot | null>(initial);
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState(false);
  const stored = useStoredSnapshot();
  const allowed = plan !== "free";
  const ask = plan === "pro" && refused ? 1 : 0;
  useEffect(() => { if (plan === "free") store(null); else if (initial) store(initial); }, [plan, initial]);
  useEffect(() => {
    if (!allowed || initial) return;
    const controller = new AbortController();
    // The first read may already be on its way from the page's first HTML (page.tsx, a reader with a session; lib/research/early-read.ts).
    const early = takeEarlyRead(WHALES_URL);
    (early ?? fetch(WHALES_URL, { cache: "no-store", signal: controller.signal }).then(async response => ({ ok: response.ok, body: await response.json().catch(() => null) as Record<string, unknown> | null })))
      .then(response => {
        if (controller.signal.aborted) return;
        const body = response.body as { ok?: boolean; error?: string } | null;
        if (response.ok && body?.ok) { const snapshot = parseWhaleSnapshot(body); setData(snapshot); setState("ready"); setRefused(false); store(snapshot); return; }
        const error = body?.error;
        if (error === "sign-in" || error === "pro-required") {
          if (!ask) { setRefused(true); return; }
          store(null); setData(null);
        } else if (readRaw()) return; // the copy on screen stays through a passing server or network failure
        setState(error === "sign-in" ? "sign-in" : error === "pro-required" ? "pro-required" : error === "not-ready" || error === "not-connected" ? "not-ready" : "error");
      })
      .catch(() => { if (!controller.signal.aborted && !readRaw()) setState("error"); });
    return () => controller.abort();
  }, [allowed, attempt, ask, initial]);
  const shown = plan === "free" ? null : data ?? (state === "loading" ? stored : null);
  return { state: shown && state === "loading" ? "ready" as const : state, data: shown, retry: () => { setState("loading"); setAttempt(n => n + 1); } };
}

const Name = ({ ticker, name }: { ticker: string; name: string }) => <span className={styles.names}>
  <b className={styles.ticker}>{ticker}</b><span className={styles.company}>{name}</span>
</span>;
const tone = (value: number | null, digits = 1) => value === null || Number(Math.abs(value).toFixed(digits)) === 0 ? styles.flat : value > 0 ? styles.up : styles.down;

function Institutions({ data, sort, ja }: { data: WhaleSnapshot; sort: string; ja: boolean }) {
  return <ul className={styles.list}>{sortInstitutions(data.institutional, sort).map(row => <li key={row.ticker}>
    <StockRowLink href={stockHref(row.ticker)} className={styles.row}>
      <div className={styles.line}>
        <StockLogo ticker={row.ticker} className={styles.logo} full />
        <Name ticker={row.ticker} name={ja ? row.ja : row.en} />
        <span className={styles.figure}>
          <b className={styles.big}>{row.pct > 100 ? (ja ? "100%超" : ">100%") : percent(row.pct)}</b>
          <span className={`${styles.change} ${tone(row.change)}`}>{signedPoints(row.change, 1, ja)}</span>
        </span>
      </div>
      <span className={styles.bar} aria-hidden="true"><i style={{ width: `${Math.min(100, row.pct)}%` }} /></span>
    </StockRowLink>
  </li>)}</ul>;
}

function Short({ data, sort, ja }: { data: WhaleSnapshot; sort: string; ja: boolean }) {
  return <ul className={styles.list}>{sortShort(data.short, sort).map(row => <li key={row.ticker}>
    <StockRowLink href={stockHref(row.ticker)} className={`${styles.row} ${styles.line}`}>
      <StockLogo ticker={row.ticker} className={styles.logo} full />
      <Name ticker={row.ticker} name={ja ? row.ja : row.en} />
      <span className={styles.figure}>
        <span className={styles.label}>{ja ? "空売り比率" : "Short interest"}</span>
        <b className={styles.mid}>{percent(row.pct, row.pct < 10 ? 2 : 1)}</b>
        <span className={`${styles.change} ${tone(row.change, row.pct < 10 ? 2 : 1)}`}>{signedPoints(row.change, row.pct < 10 ? 2 : 1, ja)}</span>
      </span>
      <span className={styles.days}>
        <span className={styles.label}>{ja ? "買い戻し" : "Days to cover"}</span>
        <b>{row.days === null ? "—" : ja ? `${row.days.toFixed(1)}日` : row.days.toFixed(1)}</b>
      </span>
    </StockRowLink>
  </li>)}</ul>;
}

/** 20 filings first; each tap on 「もっと見る」 adds 20. The panel keys this by the filter, so 「買いだけ」「売りだけ」 start again from 20 (§C4). */
function Insiders({ data, sort, ja }: { data: WhaleSnapshot; sort: string; ja: boolean }) {
  const [count, setCount] = useState(INSIDER_PAGE);
  const all = filterInsiders(data.insiders, sort);
  if (!all.length) return <p className={styles.note}>{ja ? "該当する届け出はありません。" : "No filings to show."}</p>;
  const newestYear = all.reduce((year, row) => row.date.slice(0, 4) > year ? row.date.slice(0, 4) : year, "");
  const items = all.slice(0, count);
  const more = insiderMore(items.length, all.length, ja);
  return <><ul className={styles.timeline}>{items.map((row, index) => {
    const date = index === 0 || items[index - 1].date !== row.date ? dateStack(row.date, ja, newestYear) : null;
    return <li key={`${row.ticker}-${row.date}-${index}`}>
    <span className={styles.date}>{date && <time dateTime={row.date} aria-label={date.label}>
      {date.year && <small className={styles.dateYear}>{date.year}</small>}<small>{date.month}</small><b>{date.day}</b>
    </time>}</span>
    <StockRowLink href={stockHref(row.ticker)} className={`${styles.card} ${row.side === "buy" ? styles.buyCard : styles.sellCard}`}>
      <StockLogo ticker={row.ticker} className={styles.logo} full />
      <span className={styles.names}>
        <b className={styles.ticker}>{row.ticker}</b>
        <span className={styles.company} title={[roleLabel(row.role, ja), row.planned ? (ja ? "計画売買" : "Planned trade") : ""].filter(Boolean).join(ja ? "・" : " · ")}>{insiderLine(row.role, row.planned, ja)}</span>
      </span>
      <span className={styles.figure}>
        <i className={row.side === "buy" ? styles.buyTag : styles.sellTag}>{row.side === "buy" ? (ja ? "買い" : "Bought") : (ja ? "売り" : "Sold")}</i>
        <b className={styles.amount}>{money(row.value, ja)}</b>
      </span>
    </StockRowLink>
  </li>;
  })}</ul>
  {more && <button type="button" className={styles.more} onClick={() => setCount(n => n + INSIDER_PAGE)}>
    <b>{more.button}</b><span>{more.left}</span>
  </button>}</>;
}

function Buybacks({ data, sort, ja }: { data: WhaleSnapshot; sort: string; ja: boolean }) {
  return <ul className={styles.stack}>{sortBuybacks(data.buybacks, sort).map((row, index) => <li key={`${row.ticker}-${row.kind}-${row.date}-${index}`}>
    <StockRowLink href={stockHref(row.ticker)} className={styles.card}>
      <StockLogo ticker={row.ticker} className={styles.logo} full />
      <span className={styles.names}>
        <b className={styles.ticker}>{row.ticker}</b>
        <span className={styles.company}>{row.kind === "authorization"
          ? (ja ? `${monthDay(row.date)}・新しい枠を発表` : `${monthDay(row.date, false)} · New authorization`)
          : (ja ? `${quarterLabel(row.end ?? row.date, true)}・買い戻した金額` : `${quarterLabel(row.end ?? row.date, false)} · Repurchased`)}</span>
      </span>
      <b className={styles.amount}>{money(row.amount, ja)}</b>
    </StockRowLink>
  </li>)}</ul>;
}

/** The sheet: WHALE TRACKS over the heading and the 「i」 text for the four tabs. The page and the PRO feature tour's sample share it. */
export function WhaleTracksSheet({ ja, top, children }: { ja: boolean; top?: ReactNode; children: ReactNode }) {
  const [about, setAbout] = useState(false);
  return <section className={styles.sheet} aria-labelledby="whale-tracks-title">
    {top}
    <header className={styles.head}>
      <div>
        <p className={styles.eyebrow}><span aria-hidden="true" />WHALE TRACKS</p>
        <h1 id="whale-tracks-title">{ja ? WHALE_TRACKS.ja : WHALE_TRACKS.en}</h1>
      </div>
      <button type="button" className={styles.info} aria-expanded={about} aria-controls="whale-tracks-about" aria-label={ja ? "このページについて" : "About this page"} onClick={() => setAbout(open => !open)}>i</button>
    </header>
    {about && <dl id="whale-tracks-about" className={styles.about}>
      {WHALE_TABS.map(item => <div key={item.id}><dt>{ja ? item.ja : item.en}</dt><dd>{ja ? ABOUT[item.id].ja : ABOUT[item.id].en}</dd></div>)}
    </dl>}
    {children}
  </section>;
}

export function WhaleTabBar({ tab, onChange, ja }: { tab: WhaleTab; onChange: (tab: WhaleTab) => void; ja: boolean }) {
  // The box is what the tab layout measures (the PRO trial sample widens it into its frame's padding, so both pages match).
  return <div className={styles.tabsBox} data-whale-tabs=""><div className={styles.tabs} role="tablist" aria-label={ja ? "データの種類" : "Data type"}>
    {WHALE_TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => onChange(item.id)}>{ja ? item.ja : item.en}</button>)}
  </div></div>;
}

/** One tab: the as-of line, the sort buttons and the list. withYear: the tour's sample shows the made-up year (owner, Nov 22). */
export function WhalePanel({ data, tab, sort, onSort, ja, withYear = false }: { data: WhaleSnapshot; tab: WhaleTab; sort: string; onSort: (sort: string) => void; ja: boolean; withYear?: boolean }) {
  const body = useMemo(() => {
    if (tab === "institutions") return <Institutions data={data} sort={sort} ja={ja} />;
    if (tab === "short") return <Short data={data} sort={sort} ja={ja} />;
    if (tab === "insiders") return <Insiders key={sort} data={data} sort={sort} ja={ja} />;
    return <Buybacks data={data} sort={sort} ja={ja} />;
  }, [data, tab, sort, ja]);
  return <div role="tabpanel">
    <p className={styles.asOf}>{ja ? <Phrases text={asOfLine(tab, data, ja, withYear)} /> : asOfLine(tab, data, ja, withYear)}</p>
    <div className={styles.sorts} role="group" aria-label={tab === "insiders" ? (ja ? "絞り込み" : "Filter") : ja ? "並び替え" : "Sort"}>
      {SORTS[tab].map(option => <button key={option.id} type="button" aria-pressed={sort === option.id} onClick={() => onSort(option.id)}>{ja ? option.ja : option.en}</button>)}
    </div>
    {body}
  </div>;
}

export const whaleCredit = (tab: WhaleTab, ja: boolean) => ja ? `提供：SEC・FINRA${tab === "short" ? "・Twelve Data" : ""}` : `Data: SEC, FINRA${tab === "short" ? ", Twelve Data" : ""}`;

export default function WhaleMovesScreen({ initial = null }: { initial?: WhaleSnapshot | null }) {
  const memberPlan = useMemberDisplay();
  const settled = useMemberSettled();
  const owner = useOwnerAccount();
  // The server confirmed PRO (or an owner account) when it drew the list (`initial`): that answer stands while the browser's check catches up.
  const plan = owner || initial ? "pro" : memberPlan ?? (settled ? "free" : null);
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  const t = (a: string, b: string) => ja ? a : b;
  const [tab, setTab] = useState<WhaleTab>(DEFAULT_WHALE_TAB);
  const [sorts, setSorts] = useState<Record<WhaleTab, string>>(FIRST_SORTS);
  const { state, data, retry } = useWhaleMoves(plan, initial);

  return <ResearchToolShell lang={lang} setLang={setLang} title={t(WHALE_TRACKS.ja, WHALE_TRACKS.en)} showHeading={false} description="">
    <WhaleTracksSheet ja={ja}>
      {/* While the membership check runs (a signed-in reader this device does not remember yet), the page stands in its PRO loading form —
          the tabs and 「データを読み込み中…」 — instead of a 「会員情報を確認中…」 line that the tabs then replace (startup-followup, Dec 9).
          The data itself still comes only from the API, which checks membership; a FREE answer shows the PRO notice as before. */}
      {plan === null && <><WhaleTabBar tab={tab} onChange={setTab} ja={ja} /><p role="status" className={styles.note}>{t("データを読み込み中…", "Loading data…")}</p></>}
      {plan === "free" && <div className={styles.lock}>
        <p>{t("クジラの足あとはPRO会員限定です", "Whale Tracks is available to PRO members")}</p>
        <Link href="/research#tech-phase-pro">{t("Tech Phase PROを見る", "Learn about Tech Phase PRO")}</Link>
      </div>}

      {plan === "pro" && <>
        <WhaleTabBar tab={tab} onChange={setTab} ja={ja} />
        {state === "loading" && <p role="status" className={styles.note}>{t("データを読み込み中…", "Loading data…")}</p>}
        {state === "not-ready" && <p role="status" className={styles.note}>{t("データを準備中です。準備ができ次第、ここに表示されます。", "The data isn’t ready yet. Check back soon.")}</p>}
        {(state === "error" || state === "sign-in" || state === "pro-required") && <p role="alert" className={styles.note}>
          {state === "sign-in" ? t("ログインしてください。", "Please sign in.") : state === "pro-required" ? t("PRO会員の期間を確認できませんでした。", "We couldn't confirm your PRO membership.") : t("データを読み込めませんでした。", "Couldn't load the data.")}
          {state === "error" && <button type="button" className={styles.retry} onClick={retry}>{t("再読み込み", "Retry")}</button>}
        </p>}
        {state === "ready" && data && <WhalePanel data={data} tab={tab} sort={sorts[tab]} onSort={sort => setSorts(current => ({ ...current, [tab]: sort }))} ja={ja} />}
      </>}
    </WhaleTracksSheet>
    {plan === "pro" && state === "ready" && <p className={styles.credit}>{whaleCredit(tab, ja)}</p>}
  </ResearchToolShell>;
}
