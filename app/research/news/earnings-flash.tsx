"use client";
import type { MouseEvent } from "react";
import type { Language } from "@/lib/research/data";
import type { FlashRow } from "@/lib/research/flash-rows";
import story from "./general-news.module.css";
import styles from "./earnings-flash.module.css";

/** An opened flash closes on a tap anywhere on it, as every story on the alerts page does (news-story.tsx). */
function closeOnTap(event: MouseEvent<HTMLDivElement>) {
  if ((event.target as HTMLElement).closest("a") || window.getSelection()?.toString()) return;
  event.currentTarget.closest("details")?.removeAttribute("open");
}

/** Parts joined by a separator, each part kept whole (a number and its unit are never split): a line may break only after the separator. */
function whole(parts: string[], separator: string, ja: boolean) {
  return parts.map((part, index) => <span key={index} className={styles.figure}>{part}{index < parts.length - 1 ? separator : ""}</span>)
    .flatMap((part, index) => index ? [ja ? <wbr key={`b${index}`} /> : " ", part] : [part]);
}

/** An earnings row of ハイテク速報 (earnings-flash-1208 見本): under the 「SNOW 決算」 line, the quarter and the first two figures on two
 * lines (each figure kept whole: a narrow screen breaks only after the 「・」). The ＋ opens a rule and a table of every figure, its name on
 * the left and its value on the right, with the comparisons in one small grey line under the value. `open`: false (FREE) shows the
 * headline alone, as for every other row. */
export default function EarningsFlash({ flash, lang, open }: { flash: NonNullable<FlashRow["flash"]>; lang: Language; open: boolean }) {
  const ja = lang === "ja";
  const headline = <span className={`${story.headline} ${styles.headline}`} lang={lang}>
    <span className={styles.line}>{flash.period}</span>
    <span className={styles.line}>{whole(flash.figures, ja ? "・" : " ·", ja)}</span>
  </span>;
  if (!open || !flash.table.length) return <div className={story.shortStory}>{headline}</div>;
  return <details className={`${story.story} ${styles.flash}`}>
    <summary>{headline}<span className={story.expand} aria-hidden="true">＋</span><span className={story.srOnly}>{ja ? "詳細を開閉" : "Toggle details"}</span></summary>
    <div className={styles.table} lang={lang} onClick={closeOnTap}>
      {flash.table.map((row, index) => {
        // The sources' names (only where they disagree) follow the comparisons, kept whole like them.
        const sources = row.sources ? <span className={styles.figure}>{ja ? `（${row.sources}）` : `(${row.sources})`}</span> : null;
        return <div key={`${row.key}-${index}`} className={styles.row}>
          <span className={styles.label}>{row.label}</span>
          <span className={row.negative ? `${styles.value} ${styles.down}` : styles.value}>{row.value}</span>
          {(row.note || sources) && <span className={styles.note}>{row.note && whole(row.note.split(ja ? "／" : " · "), ja ? "／" : " ·", ja)}
            {row.note && sources && (ja ? <wbr /> : " ")}{sources}</span>}
        </div>;
      })}
      {flash.prose && <p className={styles.prose}>{flash.prose}</p>}
    </div>
  </details>;
}
