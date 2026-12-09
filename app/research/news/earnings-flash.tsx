"use client";
import type { MouseEvent } from "react";
import type { Language } from "@/lib/research/data";
import type { FlashRow } from "@/lib/research/flash-rows";
import type { ResultBrief } from "@/lib/research/market-results";
import { quarterTrend } from "@/lib/research/result-news";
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
 * the left and its value on the right, one line each (owner, Dec 9: no comparison line under the value). `open`: false (FREE) shows the
 * headline alone, as for every other row. A small dot left of a value: mint when it is higher than in the company's previous quarterly
 * release (`prior`), red when lower, none without that release (owner, Dec 9). */
export default function EarningsFlash({ flash, lang, open, prior = null }: { flash: NonNullable<FlashRow["flash"]>; lang: Language; open: boolean; prior?: ResultBrief | null }) {
  const ja = lang === "ja";
  const headline = <span className={`${story.headline} ${styles.headline}`} lang={lang}>
    <span className={styles.line}>{flash.period}</span>
    <span className={styles.line}>{whole(flash.figures, ja ? "・" : " ·", ja)}</span>
  </span>;
  if (!open || !flash.table.length) return <div className={story.shortStory}>{headline}</div>;
  return <details className={`${story.story} ${styles.flash}`}>
    <summary>{headline}<span className={story.expand} aria-hidden="true">＋</span><span className={story.srOnly}>{ja ? "詳細を開閉" : "Toggle details"}</span></summary>
    <div className={styles.table} lang={lang} onClick={closeOnTap}>
      {flash.table.map(row => {
        const trend = quarterTrend(row.fact, prior);
        return <div key={row.key} className={styles.row}>
          <span className={styles.label}>{row.label}</span>
          <span className={row.negative ? `${styles.value} ${styles.down}` : styles.value}>{trend && <span className={`${styles.trend} ${trend === "up" ? styles.up : styles.fall}`} role="img"
            aria-label={trend === "up" ? (ja ? "前の四半期より増加" : "Up from the previous quarter") : (ja ? "前の四半期より減少" : "Down from the previous quarter")} />}{row.value}</span>
        </div>;
      })}
      {flash.prose && <p className={styles.prose}>{flash.prose}</p>}
    </div>
  </details>;
}
