import type { Language } from "./data";
import type { GeneralNewsFeed } from "./general-news.ts";
import type { CompanyWireItem } from "./company-wire.ts";
import { earningsOnlyProviders, providers } from "./intake.ts";
import { earningsResults, isEarningsRelated } from "./earnings-results.ts";
import { analystNewsDisplay } from "./analyst-news.ts";
import { blogWithoutAnnouncement, isNotNews, officialNewsDisplay, shownInLanguage, socialChatter } from "./news-presentation.ts";
import { NEWS_MAX_AGE_MS, firstSeenOnDay, officialTime } from "./news-time.ts";
import { wireStories } from "./wire-stories.ts";
import { fitSummary } from "./topics.ts";
import { earningsFlashTable, earningsHeadline, type EarningsFlashRow } from "./result-news.ts";
import type { ResultBrief } from "./market-results";
import { withResultHistory } from "./earnings-results-history.ts";
import { isMonthlySales, monthlySalesFlash } from "./monthly-sales.ts";

/** The 速報 page: one newest-first timeline of what each watched company's
 * live monitor shows (the 22 stocks) and every announced earnings result. SEC filings are not listed here yet (owner, Oct 14). */
export const WATCH_TICKERS: ReadonlySet<string> = new Set(providers.map(p => p.ticker));
export const FLASH_TICKERS: readonly string[] = [...WATCH_TICKERS, ...earningsOnlyProviders.map(p => p.ticker)].sort();

/** "monthly": a monthly sales report (TSMC; owner, Dec 10): its own tag 「月次売上」, never under the 「決算」 filter. */
export type FlashKind = "news" | "earnings" | "monthly";
export type FlashRow = {
  id: string; kind: FlashKind; tickers: string[]; title: string; body?: string; url?: string; source?: string;
  /** Company headlines (wire-long-1213): the monitor's one-line headline in the shown language, shown in place of a headline longer than
   * three lines, and the article's own summary, opened under the full headline by 「＋」. Absent when none was made. */
  short?: string; summary?: string;
  /** Publication instant; for a source that states only the day, the instant the monitor first saw it on that day
   * ("found"), or just the date when it was found later than that. */
  at: string; timeKind: "published" | "found" | "date"; observedAt?: string;
  /** Earnings rows: the figures of the release (e.g. "売上 $10.2B"), one per entry. */
  facts?: string[];
  /** Earnings rows with figures (earnings-flash-1208): the two headline lines (the quarter; the first two figures, each kept whole) and
   * the opened table. `prose`: a company release's own text beyond those figures, shown after the table as before. */
  flash?: { period: string; figures: string[]; table: EarningsFlashRow[]; prose?: string;
    /** The grey line under the table when it differs from the earnings rows' (a monthly sales report: monthly-sales.ts). */
    footnote?: string };
};

/** An earnings row's headline and table (earnings-flash-1208), from the result posts behind it; none for a row without figures (the
 * 「決算が発表されました。…」 line and a company release alone keep their text) or for TSMC's monthly revenue card. The release text
 * that only repeats those figures ("売上高：$1.735375B…", result-news.ts) is not shown again under the table. */
function flashLayout(urls: string[], briefs: ResultBrief[], body: string, lang: Language): Pick<FlashRow, "flash"> {
  const behind = briefs.filter(brief => brief.kind === "earnings" && brief.facts.length && urls.includes(brief.url))
    .toSorted((a, b) => Number(!a.researchId.startsWith("ir-")) - Number(!b.researchId.startsWith("ir-")));
  const headline = behind.length ? earningsHeadline(behind[0]) : null;
  if (!headline) return {};
  const repeats = behind.flatMap(brief => brief.facts.map(fact => `${fact[lang]}${lang === "ja" ? "：" : ": "}`));
  const prose = body.split(/\n+/).map(line => line.trim()).filter(line => line && !repeats.some(start => line.startsWith(start))).join("\n\n");
  return { flash: { ...headline.lines[lang], table: earningsFlashTable(behind, lang), ...(prose ? { prose } : {}) } };
}

/** Sort key: a date-only row sits at the start of its day. */
export const flashInstant = (row: Pick<FlashRow, "at" | "timeKind">) => Date.parse(row.timeKind === "date" ? `${row.at}T00:00:00Z` : row.at);

export function flashRows(feed: Partial<GeneralNewsFeed> | null | undefined, wire: Record<string, CompanyWireItem[]>, lang: Language): FlashRow[] {
  const ja = lang === "ja";
  const rows: FlashRow[] = [];
  const watched = (tickers: string[]) => tickers.filter(ticker => WATCH_TICKERS.has(ticker));
  const official = Array.isArray(feed?.officialUpdates) ? feed.officialUpdates : [];
  // The live feed keeps results for about seven days; the 速報 page's request adds the stored ones of about three months (resultHistory).
  const briefs = withResultHistory(Array.isArray(feed?.resultBriefs) ? feed.resultBriefs : [], Array.isArray(feed?.resultHistory) ? feed.resultHistory : undefined);
  // PRO audit, Nov 29: Google posted one article at two addresses (…/developers-tools/file-slicing-controls/ and
  // …/gemini-models/file-slicing-controls/), and 速報 listed it twice. One issuer story on one site under the same final path name, the
  // same day, is one row; the copy with a stated time (or the first) is kept.
  const officialRow = new Map<string, number>();
  const sameStory = (url: string, publisher: string, day: string) => {
    try {
      const { hostname, pathname } = new URL(url);
      const slug = pathname.split("/").filter(Boolean).pop();
      return slug && slug.length >= 12 ? `${publisher}|${hostname}|${slug}|${day}` : null;
    } catch { return null; }
  };
  for (const item of official) {
    try {
      const tickers = watched(item.tickers);
      const time = officialTime(item);
      // Earnings releases belong to the earnings rows below; a story with no
      // source time is never listed (owner, Oct 10).
      // A monthly sales report's copy in the official feed (resultNewsUpdate) is the 「月次売上」 row below, never a second ニュース row.
      if (!tickers.length || isEarningsRelated(item) || item.researchId?.startsWith("ir-monthly-") || isNotNews(item) || socialChatter(item) || blogWithoutAnnouncement(item) || time.kind === "observed" || !shownInLanguage(item, lang)) continue;
      const display = officialNewsDisplay(item, lang, briefs);
      // A date-only source shows (and sorts by) when the monitor first saw it that day (owner, Nov 26).
      const found = time.kind === "date" ? firstSeenOnDay(time.at, item.observedAt) : null;
      const row: FlashRow = { id: `official:${item.id}`, kind: "news", tickers, title: display.title, body: display.body ?? undefined, at: found ?? time.at,
        timeKind: found ? "found" : time.kind === "date" ? "date" : "published", observedAt: item.observedAt, source: item.publisher };
      const key = sameStory(item.url, item.publisher, time.at.slice(0, 10));
      const earlier = key === null ? undefined : officialRow.get(key);
      if (earlier !== undefined) {
        if (rows[earlier].timeKind !== "published" && row.timeKind === "published") rows[earlier] = row;
        continue;
      }
      if (key !== null) officialRow.set(key, rows.length);
      rows.push(row);
    } catch { /* One malformed row never hides the others. */ }
  }
  for (const item of Array.isArray(feed?.analystUpdates) ? feed.analystUpdates : []) {
    if (!WATCH_TICKERS.has(item.ticker)) continue;
    const display = analystNewsDisplay(item, lang);
    rows.push({ id: `analyst:${item.id}`, kind: "news", tickers: [item.ticker], title: display.title, body: display.body ?? undefined, at: item.publishedAt, timeKind: "published", observedAt: item.observedAt });
  }
  for (const item of Array.isArray(feed?.items) ? feed.items : []) {
    const tickers = watched(item.tickers);
    const title = ja ? item.summaryJa : item.summaryEn;
    if (tickers.length && title) rows.push({ id: `news:${item.id}`, kind: "news", tickers, title, body: ja ? item.impactJa : item.impactEn, at: item.publishedAt, timeKind: "published", observedAt: item.observedAt });
  }
  // One story is one row, naming every watched company it concerns (owner, Oct 17).
  const wireItems = new Map(Object.values(wire ?? {}).flat().map(item => [item.id, item]));
  for (const story of wireStories(wire, lang, WATCH_TICKERS)) {
    const raw = wireItems.get(story.id)?.[ja ? "summaryJa" : "summaryEn"];
    const summary = typeof raw === "string" ? fitSummary(raw, ja) : undefined;
    const short = story.short?.trim();
    rows.push({ id: `wire:${story.id}`, kind: "news", tickers: story.tickers, title: story.title, url: story.url, source: story.publisher, at: story.at, timeKind: "published",
      ...(short && short !== story.title ? { short } : {}), ...(summary && summary !== story.title ? { summary } : {}) });
  }
  // A monthly sales report (TSMC; owner, Dec 10): not 決算. Its own row kind and the earnings rows' layout, never 「TSMC 月次売上…｜TSMC …」.
  // earningsResults leaves it out (owner pack fix-1213 §6), so it is read here from the briefs themselves.
  const monthsListed = new Set<string>();
  for (const brief of briefs.toSorted((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))) {
    if (brief.kind !== "earnings" || !isMonthlySales(brief) || monthsListed.has(`${brief.ticker}|${brief.period}`)) continue;
    const monthly = monthlySalesFlash(brief, lang);
    if (!monthly) continue;
    monthsListed.add(`${brief.ticker}|${brief.period}`);
    const { footnote, ...headline } = monthly;
    rows.push({ id: `earnings:flash-${brief.id}`, kind: "monthly", tickers: [brief.ticker],
      title: `${monthly.period}${ja ? "：" : ": "}${monthly.figures.join(ja ? "・" : " · ")}`,
      body: monthly.table.map(line => `${line.label} ${line.value}`).join("\n"), at: brief.publishedAt, timeKind: "published", source: brief.publisher,
      flash: { ...headline, footnote } });
  }
  for (const row of earningsResults(official, briefs)) {
    const result = ja ? row.result.ja : row.result.en;
    // Every announced result is listed, as on the calendar (owner, Oct 22: Tesla, Meta and Lam Research were missing).
    if (ja && !row.result.ja) continue;
    rows.push({ id: `earnings:${row.id}`, kind: "earnings", tickers: [row.ticker], title: result ? `${row.title[lang]}｜${result}` : row.title[lang],
      body: [...row.facts.map(fact => ja ? fact.ja : fact.en), (ja ? row.body.ja : row.body.en) ?? ""].filter(Boolean).join("\n") || undefined,
      at: row.releasedAt, timeKind: "published", source: row.sourceName, facts: row.facts.map(fact => ja ? fact.ja : fact.en),
      ...flashLayout(row.sources.map(source => source.url), briefs, (ja ? row.body.ja : row.body.en) ?? "", lang) });
  }
  return rows.sort((a, b) => flashInstant(b) - flashInstant(a) || a.id.localeCompare(b.id));
}

/** What raises the NEW dot on 速報: rows with a stated publication time, within three days. */
export function flashAlerts(feed: Partial<GeneralNewsFeed> | null | undefined, wire: Record<string, CompanyWireItem[]>, now = Date.now()) {
  return flashRows(feed, wire, "ja").filter(row => row.timeKind === "published").map(row => ({ id: row.id, title: row.title, at: Date.parse(row.at) }))
    .filter(item => Number.isFinite(item.at) && item.at <= now + 60_000 && now - item.at < NEWS_MAX_AGE_MS);
}
