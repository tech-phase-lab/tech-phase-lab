"use client";
import { useEffect, useMemo, useState } from "react";
import type { Language } from "@/lib/research/data";
import type { GeneralNewsFeed } from "@/lib/research/general-news";
import type { CompanyWireItem } from "@/lib/research/company-wire";
import { flashRows } from "@/lib/research/flash-rows";
import { calendarEvents } from "@/lib/research/calendar";
import type { PriceTarget } from "@/lib/research/price-targets";
import { notebookSources } from "./notebook-data";
import { buildNotebook, type Notebook, type NotebookNews } from "@/lib/research/stock-notebook";
import { displayClock, displayDayKey, formatDisplay } from "@/lib/research/display-time";
import { useIdentitySignedIn } from "../identity-provider";
import { servedFree, useFullAnswerReread } from "./use-full-answer-reread";
import NewsStory from "../news/news-story";
import styles from "./stock-notebook.module.css";

type Kind = "earnings" | "targets" | "news";
type Entry =
  | { id: string; kind: "earnings"; at: string; ticker: string; title: string; facts: string[] }
  | { id: string; kind: "targets"; at: string; ticker: string; firm: string; previous: number; latest: number }
  | { id: string; kind: "news"; at: string; ticker: string; title: string; detail?: string }
  | { id: string; kind: "institutional"; at: string; items: NotebookNews[] };

const usd = (value: number) => `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
// Days, headings and clocks: Japan time in Japanese, U.S. Eastern in English (owner, Nov 17).
const dayKey = (value: string, lang: Language) => displayDayKey(value, lang);
const dayHeading = (value: string, lang: Language) =>
  `${formatDisplay(value, lang, { month: "numeric", day: "numeric" }, "en-US")} ${formatDisplay(value, lang, { weekday: "short" })}`;
const clock = (value: string, lang: Language) => displayClock(value, lang);
/** On a computer each entry is one line with its date and time on the left (owner pack pc-3pages-1129, section 3). */
const monthDay = (value: string, lang: Language) => formatDisplay(value, lang, { month: "numeric", day: "numeric" }, "en-US");

/** The entries of the notebook, newest first. News from investment firms buying or selling shares are folded into one line per day. */
export function notebookEntries(notebook: Notebook, lang: Language): Entry[] {
  const entries: Entry[] = [
    ...notebook.earnings.map((item): Entry => ({ id: `e-${item.ticker}`, kind: "earnings", at: item.at, ticker: item.ticker, title: item.title, facts: item.facts })),
    ...notebook.targets.map((item, index): Entry => ({ id: `t-${item.ticker}-${index}`, kind: "targets", at: item.at, ticker: item.ticker, firm: item.firm, previous: item.previous, latest: item.latest })),
  ];
  const folded = new Map<string, NotebookNews[]>();
  notebook.news.forEach((item, index) => {
    if (!item.institutional) { entries.push({ id: `n-${item.ticker}-${index}`, kind: "news", at: item.at, ticker: item.ticker, title: item.title, ...(item.body ?? item.summary ? { detail: item.body ?? item.summary } : {}) }); return; }
    const key = dayKey(item.at, lang);
    folded.set(key, [...(folded.get(key) ?? []), item]);
  });
  for (const [key, items] of folded) entries.push({ id: `i-${key}`, kind: "institutional", at: items[0].at, items });
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** 銘柄手帳, the week's entries for the stocks on the chosen list. Every reader sees them all (owner, Dec 2: the notebook is FREE, decided Oct 26); the
 * ハイテク速報 lines among them are what /api/research/news and /api/research/company-wire send that reader (FREE: 30 minutes behind, the newest five).
 * Prices do not come from here: a price problem never hides the news and earnings below. */
export default function StockNotebook({ tickers, lang, weeksBack }: { tickers: string[]; lang: Language; weeksBack: number }) {
  const ja = lang === "ja";
  const t = (a: string, b: string) => ja ? a : b;
  const [feed, setFeed] = useState<GeneralNewsFeed | null>(null);
  const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>({});
  const [targets, setTargets] = useState<PriceTarget[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [now, setNow] = useState(0);
  const [filter, setFilter] = useState<"all" | Kind>("all");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const signedIn = useIdentitySignedIn();

  // Dec 14 (owner: CRDO and CRWV 「…更新はありません」 while ハイテク速報 listed their news): a FREE answer given to a PRO member or the owner
  // because the sign-in was not yet renewed is read again (use-full-answer-reread.ts). What is shown never depends on the plan.
  const [freeAnswers, setFreeAnswers] = useState(0);


  useEffect(() => {
    let active = true;
    // The page started this read already (notebook-data.ts), so a list change or a remount does not ask again.
    void notebookSources().then(result => {
      if (!active) return;
      setFeed(result.feed); setWire(result.wire); setTargets(result.targets);
      setNow(Date.now());
      setState(result.ok ? "ready" : "failed");
      if (servedFree(result)) setFreeAnswers(count => count + 1);
    });
    return () => { active = false; };
  }, []);
  useFullAnswerReread(freeAnswers, result => {
    // A failed re-read keeps what is on screen.
    if (!result.ok) return;
    setFeed(result.feed); setWire(result.wire); setTargets(result.targets); setNow(Date.now()); setState("ready");
    if (servedFree(result)) setFreeAnswers(count => count + 1);
  });

  const notebook = useMemo(() => state === "ready" && now ? buildNotebook({
    tickers, now: now - weeksBack * 7 * 86_400_000, clock: now, lang, rows: flashRows(feed, wire, lang), targets: targets ?? [], events: calendarEvents,
  }) : null, [state, now, weeksBack, tickers, lang, feed, wire, targets]);
  const entries = useMemo(() => notebook ? notebookEntries(notebook, lang) : [], [notebook, lang]);
  const counts = { earnings: notebook?.earnings.length ?? 0, targets: notebook?.targets.length ?? 0, news: notebook?.news.length ?? 0 };
  const chips: { key: "all" | Kind; label: string; count: number }[] = [
    { key: "all", label: t("すべて", "All"), count: counts.earnings + counts.targets + counts.news },
    { key: "earnings", label: t("決算", "Earnings"), count: counts.earnings },
    { key: "targets", label: t("目標株価", "Targets"), count: counts.targets },
    { key: "news", label: t("ニュース", "News"), count: counts.news },
  ];
  const shown = entries.filter(entry => filter === "all" || (filter === "news" ? entry.kind === "news" || entry.kind === "institutional" : entry.kind === filter));
  const days = [...new Set(shown.map(entry => dayKey(entry.at, lang)))];
  const label = (kind: Kind) => kind === "earnings" ? t("決算", "Earnings") : kind === "targets" ? t("目標株価", "Target") : t("ニュース", "News");

  return <section className={styles.notebook} aria-label={t("ニュース・決算・目標株価", "News, earnings and targets")}>
    {state === "loading" && <p role="status" className={styles.note}>{t("今週の動きを集計中…", "Loading this week's updates…")}</p>}
    {state === "failed" && <p role="alert" className={styles.note}>{t("ニュースと決算を取得できませんでした。しばらくしてからもう一度お試しください。", "News and earnings could not be loaded. Please try again shortly.")}</p>}
    {notebook && <>
      <div className={styles.chips} role="group" aria-label={t("種類で絞り込み", "Filter")}>
        {chips.map(chip => <button type="button" key={chip.key} aria-pressed={filter === chip.key} data-chip={chip.key} className={filter === chip.key ? styles.on : ""} onClick={() => setFilter(chip.key)}>{chip.label}<small>{chip.count}</small></button>)}
      </div>
      <div className={styles.details}>
        {days.map(day => <section key={day} className={styles.day}>
          <h3>{dayHeading(shown.find(entry => dayKey(entry.at, lang) === day)!.at, lang)}</h3>
          <ul>{shown.filter(entry => dayKey(entry.at, lang) === day).map(entry => {
            if (entry.kind === "institutional") {
              const names = [...new Set(entry.items.map(item => item.ticker))];
              const expanded = !!open[entry.id];
              return <li key={entry.id} className={styles.fold}>
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(current => ({ ...current, [entry.id]: !expanded }))}>
                  <span>{t(`機関投資家の売買 ${entry.items.length}件(${names.join("、")})`, `Institutional trades: ${entry.items.length} (${names.join(", ")})`)}</span><i aria-hidden="true">{expanded ? "⌃" : "⌄"}</i>
                </button>
                {expanded && <ul className={styles.foldList}>{entry.items.map((item, index) => <li key={index}><b>{item.ticker}</b><span>{item.title}</span><time dateTime={item.at}>{clock(item.at, lang)}</time></li>)}</ul>}
              </li>;
            }
            const kind: Kind = entry.kind;
            const change = entry.kind === "targets" && entry.previous > 0 ? (entry.latest / entry.previous - 1) * 100 : null;
            return <li key={entry.id} className={styles.entry} data-kind={kind}>
              <div className={styles.entryTop}><i className={styles.dot} aria-hidden="true" /><b>{entry.ticker}</b><span className={styles.tag}>{label(kind)}</span><time dateTime={entry.at}><span className={styles.deskDate}>{monthDay(entry.at, lang)} </span>{clock(entry.at, lang)}</time></div>
              {entry.kind === "targets" ? <>
                <p>{entry.firm}</p>
                <div className={styles.facts}><span>{usd(entry.previous)} → {usd(entry.latest)}</span>{change !== null && <span className={change >= 0 ? styles.rise : styles.fall}>{change > 0 ? "+" : change < 0 ? "−" : ""}{Math.abs(change).toFixed(1)}%</span>}</div>
              </> : <>
                {/* Owner, Dec 15: a headline cut with 「…」 opens its story text, as on ハイテク速報 (NewsStory); every other line is unchanged. */}
                {entry.kind === "news" && entry.detail ? <NewsStory lang={lang} label="" title={entry.title} body={entry.detail} publication="" capDetail /> : <p>{entry.title}</p>}
                {entry.kind === "earnings" && entry.facts.length > 0 && <div className={styles.facts}>{entry.facts.map(fact => <span key={fact}>{fact}</span>)}</div>}
              </>}
            </li>;
          })}</ul>
        </section>)}
        {/* The empty line follows the chip (Dec 1 review): with 決算 chosen, prices and news may still have moved that week. */}
        {/* audit-fixes-1208 B14: signed out, the empty line asks to sign in instead of saying nothing moved; 「動きなし」 only for a real empty week. */}
        {!shown.length && <p className={styles.note}>{signedIn === false ? t("ログインすると、ウォッチ銘柄の週ごとの動きを確認できます。", "Sign in to see your watchlist’s weekly moves.")
          : filter === "earnings" ? t("この週は、登録銘柄の決算はありませんでした。", "No earnings updates this week.")
          : filter === "targets" ? t("この週は、登録銘柄の目標株価の変更はありませんでした。", "No price target changes this week.")
          : filter === "news" ? t("この週は、登録銘柄のニュースはありませんでした。", "No news for your stocks this week.")
          : t("この条件に当てはまるニュース・決算・目標株価の更新はありません。", "No news, earnings or target updates for this selection.")}</p>}
      </div>
      <p className={styles.fine}>{t("ニュースは、取得対象の銘柄だけに表示されます。", "News covers the stocks Tech Phase monitors.")}</p>
    </>}
  </section>;
}
