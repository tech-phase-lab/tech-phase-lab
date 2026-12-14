"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { calendarDateKey, dateOnlyShownEvents, selectDateOnlyEvents, calendarShownEvents, selectCalendarEvents, resultPosted, type CalendarEvent, type ReportedRow } from "@/lib/research/calendar";
import { useCalendarClock } from "../use-calendar-clock";
import { shortCalendarTitle } from "@/lib/research/calendar-title";
import coverage from "@/lib/research/calendar-coverage.json";
import { useResearchLanguage } from "../use-research-language";
import ResearchToolShell from "../research-tool-shell";
import styles from "../research-tools.module.css";
import calendarStyles from "./event-calendar.module.css";
import { prose } from "../../keep-tail";
import EconomicResultsPanel, { reportedRows, uniqueBriefs } from "./economic-results-panel";
import { zoneFor } from "@/lib/research/display-time";
import type { FirstCalendar } from "@/lib/research/calendar-first-paint";
import { checkedBriefs } from "@/lib/research/earnings-results-history";

const earningsFocus: Record<string, { ja: string; en: string }> = {
  MU: { ja: "注目点：DRAM・NANDの売上と価格動向／粗利益率／HBMと設備投資／次四半期の会社見通し", en: "Watch: DRAM/NAND revenue and pricing; gross margin; HBM and capex; next-quarter guidance." },
  TSM: { ja: "注目点：HPC・先端プロセスの売上構成／粗利益率／設備投資／次四半期の会社見通し", en: "Watch: HPC and advanced-node revenue mix; gross margin; capex; next-quarter guidance." },
  ASML: { ja: "注目点：受注額・受注残／EUVの売上／粗利益率／通期見通し", en: "Watch: net bookings and backlog; EUV sales; gross margin; full-year guidance." },
  GEV: { ja: "注目点：受注・受注残／部門別利益率／フリーキャッシュフロー／会社見通し", en: "Watch: orders and backlog; segment margins; free cash flow; guidance." },
  NFLX: { ja: "注目点：売上成長／営業利益率／広告事業の進捗／フリーキャッシュフローと見通し", en: "Watch: revenue growth; operating margin; advertising progress; free cash flow and guidance." },
  ADBE: { ja: "注目点：継続収益の成長／部門別売上／利益率／AI製品の収益化と会社見通し", en: "Watch: recurring-revenue growth; segment revenue; margins; AI monetization and guidance." },
};

/** `initial`: the posted results and the minute the server drew the page (lib/research/calendar-first-paint.ts). */
/** `drawnAt`: the minute the server drew the page, given even when the results could not be read in time (the rows' places are then kept). */
export default function EventCalendar({ initial = null, drawnAt = null }: { initial?: FirstCalendar | null; drawnAt?: number | null }) {
  const [lang, setLang] = useResearchLanguage();
  const [kind, setKind] = useState<"all" | CalendarEvent["kind"]>("all");
  const [zoneOverride, setZoneOverride] = useState<string | null>(null);
  const zone = zoneOverride ?? zoneFor(lang);
  const otherZone = zone === "Asia/Tokyo" ? "America/New_York" : "Asia/Tokyo";
  const zoneLabel = (value: string) => value === "Asia/Tokyo" ? "JST" : "ET";
  const [view, setView] = useState<"upcoming" | "results">("upcoming");
  const [period, setPeriod] = useState("all");
  // Known from the first HTML when the server drew the results (so no posted call is ever listed, owner Oct 28).
  const [reported, setReported] = useState<ReportedRow[]>(() => initial ? reportedRows(initial.news.officialUpdates ?? [], uniqueBriefs(initial.news.resultBriefs ?? [], initial.history ? [checkedBriefs(initial.history.resultBriefs)] : []), initial.news.eventResults ?? [], lang === "ja") : []);
  const onReported = useCallback((rows: ReportedRow[]) => setReported(rows), []);
  // Months that have stored earnings results, older than the live feed included (owner, Nov 18: October came up empty).
  const [historyMonths, setHistoryMonths] = useState<string[]>(() => initial?.history?.months ?? []);
  const onMonths = useCallback((months: string[]) => setHistoryMonths(current => [...new Set([...current, ...months])]), []);
  // A company whose result is already in the results view no longer keeps its call row (owner, Oct 15).
  // The same goes for an economic release (jobs, CPI, PPI, PCE) once its result is posted, and for a row whose company already has
  // a stored result for the same quarter, on whatever day it came out (Nov 29: CrowdStrike's Dec 1 call moved to Nov 23).
  const posted = (event: Parameters<typeof resultPosted>[0]) => resultPosted(event, reported);
  const clock = useCalendarClock(initial?.now ?? drawnAt);
  // Upcoming rows are listed once it is known which results are already posted (or after a short grace period), so a call row
  // does not show first and then move to the results (owner, Oct 28).
  const [resultsKnown, setResultsKnown] = useState(initial !== null);
  const onSettled = useCallback(() => setResultsKnown(true), []);
  useEffect(() => { const timer = setTimeout(() => setResultsKnown(true), 3_500); return () => clearTimeout(timer); }, []);
  const now = resultsKnown ? clock : null;
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const visible = now === null ? [] : selectCalendarEvents(calendarShownEvents, kind, "today-upcoming", now, zone).filter(event => period === "all" || calendarDateKey(event.startsAt, zone).startsWith(period)).filter(event => !posted(event));
  // Until the posted results are known, each upcoming row's place is kept (CLS, Nov 26: a 240px box was replaced by the rows, 0.39).
  const pendingRows = now === null && clock !== null ? selectCalendarEvents(calendarShownEvents, kind, "today-upcoming", clock, zone).filter(event => period === "all" || calendarDateKey(event.startsAt, zone).startsWith(period)).length : 0;
  const visibleDateOnly = now === null ? [] : selectDateOnlyEvents(dateOnlyShownEvents, kind, "today-upcoming", now).filter(event => period === "all" || event.date.startsWith(period)).filter(event => !posted(event));
  const months = [...new Set(view === "results"
    ? [...reported.map(row => calendarDateKey(new Date(row.at).toISOString(), zone).slice(0, 7)), ...(kind === "economic" ? [] : historyMonths)]
    : now === null ? [] : [...selectCalendarEvents(calendarShownEvents, kind, "today-upcoming", now, zone).map(event => calendarDateKey(event.startsAt, zone).slice(0, 7)), ...selectDateOnlyEvents(dateOnlyShownEvents, kind, "today-upcoming", now).map(event => event.date.slice(0, 7))])].sort();
  // audit-fixes-1208 B2/B3: a date-only row reads like the timed rows ("1/27(水)" / "Wed, Jan 27"), never "01/27" or "2026-01-27".
  const dayLabel = (date: string, year = false) => new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-US", { timeZone: "UTC", ...(year ? { year: "numeric" } : {}), month: lang === "ja" ? (year ? "long" : "numeric") : "short", day: "numeric", weekday: "short" }).format(new Date(`${date}T12:00:00Z`));
  const stamp = (value: string, zone: string) => new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-US", { timeZone: zone, month: "short", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
  return <ResearchToolShell lang={lang} setLang={(value) => { setLang(value); setZoneOverride(null); setPeriod("all"); }} eyebrow="CALENDAR" title={t("決算・経済指標カレンダー", "Market Calendar")} description={t("相場の転機を、見逃さない。", "Don’t miss the moments that move markets.")} freshness>
    <div className={calendarStyles.filters}>
      <div role="group" aria-label={t("予定の種類", "Event category")}>{(["all", "earnings", "economic"] as const).map((value) => <button key={value} aria-pressed={kind === value} onClick={() => { setKind(value); setPeriod("all"); }}>{value === "all" ? t("すべて", "All") : value === "earnings" ? t("決算", "Earnings") : t("経済指標・FOMC", "Data & Fed meetings")}</button>)}</div>
    </div>
    <div className={calendarStyles.viewSwitch} role="group" aria-label={t("表示内容", "Calendar view")}>
      <button aria-pressed={view === "upcoming"} onClick={() => { setView("upcoming"); setPeriod("all"); }}>{t("今後の予定", "Upcoming")}</button>
      <button aria-pressed={view === "results"} onClick={() => { setView("results"); setPeriod("all"); }}>{t("発表済みの結果", "Results")}</button>
    </div>
    <div className={calendarStyles.displayOptions}>
      <select aria-label={t("表示月", "Month")} value={period} onChange={event => setPeriod(event.target.value)}><option value="all">{t("すべての月", "All months")}</option>{months.map(month => <option key={month} value={month}>{month}</option>)}</select>
      <select aria-label={t("時間帯", "Time zone")} value={zone} onChange={event => { setZoneOverride(event.target.value); setPeriod("all"); }}><option value="Asia/Tokyo">JST</option><option value="America/New_York">ET</option></select>
    </div>
    <EconomicResultsPanel initial={initial} lang={lang} zone={zone} period={period} kind={kind} onReported={onReported} onMonths={onMonths} onSettled={onSettled} active={view === "results"} />
    {view === "upcoming" && now === null && clock === null && <div className={calendarStyles.waiting} aria-busy="true" aria-label={t("予定を読み込み中", "Loading the schedule")} />}
    {view === "upcoming" && <div className={calendarStyles.upcomingContent}>
    {pendingRows > 0 && <ol className={calendarStyles.agenda} aria-busy="true" aria-label={t("予定を読み込み中", "Loading the schedule")}>{Array.from({ length: pendingRows }, (_, index) => <li key={index} className={calendarStyles.pendingRow} aria-hidden="true" />)}</ol>}
    <ol className={calendarStyles.agenda} hidden={pendingRows > 0}>{visible.map((event) => <li key={event.id}>
      <details>
        <summary>
          <time dateTime={event.startsAt}>{new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-US", { timeZone: zone, month: lang === "ja" ? "numeric" : "short", day: "numeric", weekday: "short" }).format(new Date(event.startsAt))}<small>{new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(event.startsAt))} {zoneLabel(zone)}</small></time>
          <span className={calendarStyles.eventName}>{prose(shortCalendarTitle(event, calendarShownEvents, lang))}{now !== null && Date.parse(event.startsAt) < now && <small>{t("予定時刻を経過", "Scheduled time passed")}</small>}</span>
          <span className={calendarStyles.expand} aria-hidden="true">＋</span>
        </summary>
        <div className={calendarStyles.eventDetails}>
          {event.note && <p>{prose(event.note[lang])}</p>}
          {event.ticker && earningsFocus[event.ticker] && <p>{prose(earningsFocus[event.ticker][lang])}</p>}
          <details className={calendarStyles.sourceDetails}><summary>{t("日時・出典", "Time & source")}</summary><small>{stamp(event.startsAt, zone)} · {zoneLabel(zone)} · {calendarDateKey(event.startsAt, zone).slice(0, 4)}<br />{stamp(event.startsAt, otherZone)} · {zoneLabel(otherZone)}</small>
          <a href={event.sourceUrl} target="_blank" rel="noreferrer">{event.sourceName}</a></details>
        </div>
      </details>
    </li>)}</ol>
    {now !== null && visible.length === 0 && visibleDateOnly.length === 0 && <div className={styles.empty}><strong>{t("この条件で登録済みの予定はありません。", "No registered events match this filter.")}</strong><p>{t("期間を変更するか、公式日程をご確認ください。", "Change the date range or check the official schedules.")}</p></div>}
    <section className={styles.section}>
      {visibleDateOnly.length > 0 && <><h2>{t("時刻未公表の予定", "Time not announced")}</h2>
      <ol className={calendarStyles.agenda}>{visibleDateOnly.map((event) => <li key={event.id}><details>
        <summary><time dateTime={event.date}>{dayLabel(event.date)}<small>{t("時刻未定", "Time TBD")}</small></time><span className={calendarStyles.eventName}>{prose(event.title[lang])}</span><span className={calendarStyles.expand} aria-hidden="true">＋</span></summary>
        <div className={calendarStyles.eventDetails}>
          {event.ticker && earningsFocus[event.ticker] && <p>{prose(earningsFocus[event.ticker][lang])}</p>}{event.note?.[lang] ? <p>{prose(event.note[lang])}</p> : null}<details className={calendarStyles.sourceDetails}><summary>{t("日付・出典", "Date & source")}</summary><small>{dayLabel(event.date, true)}</small><a href={event.sourceUrl} target="_blank" rel="noreferrer">{event.sourceName}</a></details></div>
      </details></li>)}</ol></>}

    </section>
    </div>}
    <section className={styles.section}>
      <CoverageFold label={`${t("決算の追跡対象", "Earnings coverage")} · ${coverage.length}${t("社", " companies")}`} listLabel={t("決算の追跡対象一覧", "Companies covered")} />
    </section>
  </ResearchToolShell>;
}

/** 決算の追跡対象: the list opens upward, above its toggle, and the toggle keeps its place on the screen, so the opened list is in view
 * without scrolling (owner, Dec 14: it opened downward at the foot of the page). */
function CoverageFold({ label, listLabel }: { label: string; listLabel: string }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<number | null>(null);
  const id = useId();
  useLayoutEffect(() => {
    const top = before.current;
    before.current = null;
    if (top === null || !toggle.current) return;
    window.scrollBy(0, toggle.current.getBoundingClientRect().top - top);
    // Near the top of the screen there is no room above: the list's top is brought just under the page header.
    const listTop = list.current?.getBoundingClientRect().top;
    if (open && listTop !== undefined && listTop < 72) window.scrollBy(0, listTop - 72);
  }, [open]);
  return <div className={`${calendarStyles.coverage} ${open ? calendarStyles.coverageOpen : ""}`}>
    {open && <div ref={list} id={id} className={calendarStyles.coverageList} tabIndex={0} role="region" aria-label={listLabel}><ul>{coverage.map((company) => <li key={company.ticker}><a href={company.sourceUrl} target="_blank" rel="noreferrer">{company.name}</a></li>)}</ul></div>}
    <button ref={toggle} type="button" className={calendarStyles.coverageToggle} aria-expanded={open} aria-controls={id} onClick={() => { before.current = toggle.current?.getBoundingClientRect().top ?? null; setOpen(!open); }}><span>{label}</span></button>
  </div>;
}
