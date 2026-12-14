"use client";
import { useEffect, useState } from "react";
import ResearchToolShell from "../research-tool-shell";
import { useFavoriteLists } from "../watchlist/use-favorite-lists";
import { useResearchLanguage } from "../use-research-language";
import ListWheel from "../watchlist/list-wheel";
import { addFavoriteToList, listDisplayName, watchlistSlots } from "@/lib/research/favorite-lists";
import { WEEK_TICKER_LIMIT } from "@/lib/research/watchlist-week";
import { weekRangeLabel } from "@/lib/research/stock-notebook";
import StockNotebook from "./stock-notebook";
import WeekMoves from "./week-moves";
import EmptyNotebook from "./empty-notebook";
import { notebookSources, notebookWeek } from "./notebook-data";
import { useMemberSettled } from "../member-display-provider";
import { useSignInHint, useWatchlistSnapshot } from "../watchlist/use-watchlist-snapshot";
import type { FavoriteList } from "@/lib/research/favorite-lists";
import styles from "./screen.module.css";

const ALL = "all";
const WEEKS_BACK_LIMIT = 4;
/** The longest the page holds its outline before it shows whatever has arrived (each part then tells its own state). */
const OPEN_WAIT_MS = 6_000;
/** A list a person made while trying the sync out is not something to show a reader. */
const looksLikeTest = (name: string) => /同期確認|テスト|\btest\b/i.test(name);
/** The stocks of every shown list together, as the page reads them when no single list is chosen. */
const allTickers = (lists: FavoriteList[]) => [...new Set(lists.filter(list => list.tickers.length > 0 && !looksLikeTest(list.name)).flatMap(list => list.tickers))].sort();

export default function NotebookScreen() {
  const [lang, setLang] = useResearchLanguage();
  const t = (a: string, b: string) => lang === "ja" ? a : b;
  const { lists, ready, update, editable } = useFavoriteLists();
  const [choice, setChoice] = useState(ALL);
  const [weeksBack, setWeeksBack] = useState(0);
  const [now] = useState(() => Date.now());
  // A member can keep up to seven lists; the notebook reads one list at a time, or all of them together.
  const filled = watchlistSlots(lists).map((list, index) => ({ id: list.id, tickers: list.tickers, name: list.name, label: listDisplayName(list.name, index, lang === "ja") }))
    .filter(list => list.tickers.length > 0 && !looksLikeTest(list.name));
  const everything = allTickers(filled);
  const selected = filled.find(list => list.id === choice);
  const tickers = (selected ? [...selected.tickers].sort() : everything).slice(0, WEEK_TICKER_LIMIT);
  const wheel = [...(filled.length > 1 ? [{ id: ALL, label: t("すべて", "All"), count: everything.length }] : []), ...filled.map(list => ({ id: list.id, label: list.label, count: list.tickers.length }))];
  const range = weekRangeLabel(now, weeksBack);
  // One opening (owner, Nov 18: "three visible stages"): the outline below stays, at the size of the filled page, until the saved lists,
  // the membership check, this week's prices and the news have all answered; then everything appears together.
  const settled = useMemberSettled();
  const key = tickers.join(",");
  const [loaded, setLoaded] = useState(false);
  const [waited, setWaited] = useState(false);
  useEffect(() => { void notebookSources(); const timer = setTimeout(() => setWaited(true), OPEN_WAIT_MS); return () => clearTimeout(timer); }, []);
  // Speed (Dec 9): this week's prices waited for the saved lists, one request after the other. The lists this device last showed for the
  // same sign-in (the watchlist's copy, read only) start that request now; the page still opens only with the saved lists' own answer,
  // and reuses the request only when the stocks are the same (notebookWeek keys by the stocks), so nothing is shown from the copy.
  const hint = useSignInHint(), kept = useWatchlistSnapshot();
  const guess = hint && hint !== "out" && kept.owner === hint && kept.lists ? allTickers(kept.lists.lists).slice(0, WEEK_TICKER_LIMIT).join(",") : "";
  useEffect(() => { if (guess && !ready) void notebookWeek(guess); }, [guess, ready]);
  useEffect(() => {
    if (!ready || loaded) return;
    let active = true;
    void Promise.allSettled(key ? [notebookSources(), notebookWeek(key)] : []).then(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, [ready, key, loaded]);
  const opening = !waited && (!ready || !loaded || (everything.length > 0 && !settled));

  // The empty notebook's quick-add (computers): to the first list, as on the empty watchlist.
  const firstList = watchlistSlots(lists)[0];
  const firstLabel = listDisplayName(firstList.name, 0, lang === "ja");
  const addToFirst = (ticker: string) => { update(current => addFavoriteToList(current, watchlistSlots(current.lists)[0].id, ticker)); };

  // Computers (owner pack pc-3pages-1129, sections 3 and 4): the left menu from 1024px, the week row, then two columns. Phones unchanged.
  return <ResearchToolShell lang={lang} setLang={setLang} title={t("銘柄手帳", "Stock Notebook")} description="" showHeading={false} sidebarFrom1024>
    <div className={styles.page}>
      <span className={styles.ribbon} aria-hidden="true" />
      <p className={styles.eyebrow}>STOCK NOTEBOOK</p>
      <h1>{t("銘柄手帳", "Stock Notebook")}</h1>
      <p className={styles.lead}>{t("ウォッチリストの銘柄の、今週の動きを一冊にまとめます。", "Your watchlist's weekly moves, all in one place.")}</p>
      {opening && <div className={styles.outline} role="status" aria-busy="true" aria-label={t("確認中…", "Checking…")}>
        <div className={styles.outlineControls}><i /><u /></div>
        <div className={styles.outlineTiles}>{[0, 1, 2, 3, 4].map(index => <i key={index} />)}</div>
        <div className={styles.outlineChips}>{[0, 1, 2, 3].map(index => <i key={index} />)}</div>
        <div className={styles.outlineSheet}>{[0, 1, 2].map(index => <i key={index} />)}</div>
      </div>}
      <div hidden={opening}>
      {!ready ? <p role="status" className={styles.status}>{t("確認中…", "Checking…")}</p>
        : everything.length ? <>
          <div className={styles.controls}>
            <div className={styles.week}>
              <button type="button" aria-label={t("前の週", "Previous week")} disabled={weeksBack >= WEEKS_BACK_LIMIT} onClick={() => setWeeksBack(value => value + 1)}>‹<span className={styles.weekWord} aria-hidden="true">{t("前の週", "Previous week")}</span></button>
              <time>{range}</time>
              <button type="button" aria-label={t("次の週", "Next week")} disabled={weeksBack === 0} onClick={() => setWeeksBack(value => Math.max(0, value - 1))}><span className={styles.weekWord} aria-hidden="true">{t("次の週", "Next week")}</span>›</button>
            </div>
            {wheel.length > 0 && <ListWheel triggerClass={styles.listButton} items={wheel} value={selected ? selected.id : filled.length > 1 ? ALL : filled[0].id}
              title={t("リストを選ぶ", "Choose a list")} doneLabel={t("決定", "Done")} stocksLabel={count => t(`${count}銘柄`, `${count}`)} onChange={id => setChoice(id)} />}
          </div>
          <div className={styles.columns}>
            <div className={styles.side}>
              {everything.length > WEEK_TICKER_LIMIT && !selected && <p className={styles.cap}>{t(`登録が多いため、先頭の${WEEK_TICKER_LIMIT}銘柄を集計しています。リストを選ぶと、そのリストの分を集計します。`, `Showing the first ${WEEK_TICKER_LIMIT} stocks. Pick a list to see that list.`)}</p>}
              {weeksBack === 0 ? <WeekMoves key={tickers.join(",")} tickers={tickers} lang={lang} /> : <p className={styles.cap}>{t("値動きは、今週の分だけ表示します。", "Price moves are available for the current week only.")}</p>}
            </div>
            <div className={styles.entries}><StockNotebook key={`${tickers.join(",")}:${weeksBack}`} tickers={tickers} lang={lang} weeksBack={weeksBack} /></div>
          </div>
        </>
        : <EmptyNotebook lang={lang} range={range} listLabel={firstLabel} disabled={!editable} onAdd={addToFirst} />}
      </div>
    </div>
  </ResearchToolShell>;
}
