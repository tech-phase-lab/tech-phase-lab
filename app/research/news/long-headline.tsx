"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { Language } from "@/lib/research/data";
import { summaryToggle } from "@/lib/research/topics";
import styles from "./general-news.module.css";
import fold from "./long-headline.module.css";

/** Owner, Dec 13 (wire-long-1213): a 速報 headline of five lines or more at the card's width is folded. Closed, the row shows the
 * company headline's one-line version when there is one, or else the first three lines fading out (no trailing dots, never smaller
 * text); the 注目トピック 「＋」 opens the full headline (and the article's summary, when there is one) and 「−」 closes it. A headline of
 * four lines or fewer is shown whole, as before, with no 「＋」. */
export const FOLD_LINES = 5;

/** How many lines the element's text takes. */
const linesOf = (element: HTMLElement) => {
  const line = parseFloat(getComputedStyle(element).lineHeight);
  return line > 0 ? Math.round(element.getBoundingClientRect().height / line) : 1;
};

export default function LongHeadline({ title, short, summary, lang, id }: { title: string; short?: string; summary?: string; lang: Language; id: string }) {
  const ja = lang === "ja";
  const shown = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    // Folded, a hidden copy of the full headline at the row's full width keeps telling the length (the width changes on rotation).
    const element = long ? measure.current : shown.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const check = () => setLong(linesOf(element) >= FOLD_LINES);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [long, title]);
  if (!long) return <div className={styles.shortStory}><span ref={shown} className={styles.headline} lang={lang}>{title}</span></div>;
  const toggle = summaryToggle(open, ja);
  const panel = `${id}-full`;
  const cut = !short && !open;
  return <div className={`${styles.shortStory} ${fold.fold}`}>
    <span ref={measure} className={`${styles.headline} ${fold.measure}`} aria-hidden="true">{title}</span>
    <div className={fold.row}>
      <span className={`${styles.headline} ${short ? fold.short : cut ? fold.cut : ""}`} lang={lang}>{short ?? title}</span>
      <button type="button" className={styles.topicMore} aria-expanded={open} aria-controls={panel} aria-label={toggle.label} onClick={() => setOpen(!open)}>{toggle.text}</button>
    </div>
    {open && <div id={panel} className={fold.opened}>
      {short && <span className={`${styles.headline} ${fold.full}`} lang={lang}>{title}</span>}
      {summary && <p className={styles.topicSummary} lang={lang}>{summary}</p>}
    </div>}
  </div>;
}
