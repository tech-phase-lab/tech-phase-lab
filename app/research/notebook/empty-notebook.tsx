import Link from "next/link";
import type { CSSProperties } from "react";
import type { Language } from "@/lib/research/data";
import { emptyWatchlistSuggestions } from "../watchlist/empty-watchlist";
import styles from "./screen.module.css";

/** 銘柄手帳 with no stock on the watchlist: a quiet notebook with a few sample lines, and the way to add stocks. On a computer the notebook
 * is large on the left and, on the right, the empty watchlist's eight quick-add stocks (to the first list) and the watchlist button
 * (owner pack pc-3pages-1129, section 4); the phone keeps the wide add button under the notebook. No phone-notice line: 銘柄手帳 has no
 * notification (owner, Dec 2). */
export default function EmptyNotebook({ lang, range, listLabel, disabled, onAdd }: { lang: Language; range: string; listLabel: string; disabled: boolean; onAdd: (ticker: string) => void }) {
  const t = (a: string, b: string) => lang === "ja" ? a : b;
  const samples = [{ kind: "earnings", label: t("決算", "Earnings"), ticker: "NVDA" }, { kind: "targets", label: t("目標株価", "Target"), ticker: "AMD" }] as const;
  return <>
    <div className={styles.emptyColumns}>
      <section className={styles.book} aria-label={t("まだ何も書かれていません", "Nothing written yet")}>
        <span className={styles.backTwo} aria-hidden="true" /><span className={styles.backOne} aria-hidden="true" />
        <div className={styles.sheet}>
          <span className={styles.spine} aria-hidden="true" />
          {[0, 1, 2, 3, 4].map(index => <i key={index} className={styles.ring} style={{ "--ring": index } as CSSProperties} aria-hidden="true" />)}
          <div className={styles.paper}>
            <div className={styles.dates}><time>{range}</time><span>{t("今週", "This week")}</span></div>
            <svg className={styles.pen} width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#5de0b0" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" /><path d="M14.5 6.5l3 3" /></svg>
            <h2>{t("まだ何も書かれていません", "Nothing written yet")}</h2>
            <p>{lang === "ja" ? <>ウォッチリストに銘柄を入れると<br />決算、目標株価、ニュースが<br />ここに書き込まれます</> : <>Add stocks to your watchlist and<br />earnings, price targets and news<br />will be written here</>}</p>
            <ul className={styles.samples} aria-hidden="true">
              {samples.map(sample => <li key={sample.kind} data-kind={sample.kind}><span>{sample.label}</span><b>{sample.ticker}</b><i><u /><u /></i></li>)}
            </ul>
            <p className={styles.pageNo} aria-hidden="true">— 1 —</p>
          </div>
        </div>
      </section>
      <div className={styles.emptySide}>
        <section className={styles.starter} aria-labelledby="notebook-starter">
          <h2 id="notebook-starter">{t("まずはここから追加", "Start with these")}</h2>
          <div className={styles.starterChips}>
            {emptyWatchlistSuggestions.map(ticker => <button key={ticker} type="button" disabled={disabled} onClick={() => onAdd(ticker)}>＋{ticker}</button>)}
          </div>
          <p className={styles.starterNote}>{lang === "ja" ? `押すと、${listLabel}に追加されます` : `Click to add to ${listLabel}`}</p>
          <Link className={styles.starterButton} href="/research/watchlist">＋ {t("ウォッチリストを開く", "Open your watchlist")}</Link>
        </section>
      </div>
    </div>
    <Link className={styles.add} href="/research/watchlist">＋ {t("ウォッチリストに銘柄を追加", "Add stocks to your watchlist")}</Link>
  </>;
}
