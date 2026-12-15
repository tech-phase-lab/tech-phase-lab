"use client";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "@/lib/research/data";
import { summaryToggle } from "@/lib/research/topics";
import styles from "./general-news.module.css";
import fold from "./long-headline.module.css";
import Phrases from "../phrases";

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

/** `fallback`: what a row of four lines or fewer shows instead of the plain headline (a 速報 row with story text keeps its NewsStory
 * and its ＋). `detail`: that story's opened text (storyOpening), shown under the full headline when a folded row is opened, so the row
 * has one ＋ only (owner, Dec 13); a text that restates the headline takes the headline's place. */
export default function LongHeadline({ title, short, summary, detail, fallback, lang, id }: {
  title: string; short?: string; summary?: string; detail?: { opened: string; replaces: boolean } | null; fallback?: ReactNode; lang: Language; id: string;
}) {
  const ja = lang === "ja";
  const shown = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // With a fallback (or once folded) a hidden copy of the full headline at the row's full width tells the length (the width changes on rotation).
  const copy = long || fallback !== undefined;
  useLayoutEffect(() => {
    const element = copy ? measure.current : shown.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const check = () => setLong(linesOf(element) >= FOLD_LINES);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [copy, title]);
  const measurer = copy ? <span ref={measure} className={`${styles.headline} ${fold.measure}`} aria-hidden="true"><Phrases text={title} /></span> : null;
  if (!long) return fallback !== undefined ? <div className={fold.fold}>{measurer}{fallback}</div>
    : <div className={styles.shortStory}><span ref={shown} className={styles.headline} lang={lang}><Phrases text={title} /></span></div>;
  const toggle = summaryToggle(open, ja);
  const panel = `${id}-full`;
  const replaced = open && !!detail?.replaces;
  const top = open && replaced && !short ? null : short ?? title;
  return <div className={`${styles.shortStory} ${fold.fold}`}>
    {measurer}
    <div className={fold.row}>
      {top === null ? <span className={`${styles.headline} ${fold.detail}`} lang={lang}>{detail!.opened}</span>
        : <span className={`${styles.headline} ${short ? fold.short : !open ? fold.cut : ""}`} lang={lang}><Phrases text={top} /></span>}
      <button type="button" className={styles.topicMore} aria-expanded={open} aria-controls={panel} aria-label={toggle.label} onClick={() => setOpen(!open)}>{toggle.text}</button>
    </div>
    {open && <div id={panel} className={fold.opened}>
      {short && !replaced && <span className={`${styles.headline} ${fold.full}`} lang={lang}><Phrases text={title} /></span>}
      {detail && top !== null && <span className={`${styles.headline} ${fold.detail}`} lang={lang}>{detail.opened}</span>}
      {summary && <p className={styles.topicSummary} lang={lang}>{summary}</p>}
    </div>}
  </div>;
}
