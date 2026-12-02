"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./page-heading.module.css";

const START_PX = 13, MIN_PX = 10.5, STEP_PX = 0.5;
/** The description stays on one line: on a narrow screen its text size shrinks a little (never below 10.5px) instead of wrapping.
 * `action`: a control right of the title (マーケット's シェアボード button, owner pack share-board-1201).
 * `note`: one line 2px under the title, with 14px before the content (ハイテク速報's FREE line, owner pack free-note-1202). */
export default function PageHeading({ eyebrow, title, description, titleId, action, note }: { eyebrow: string; title: string; description?: string; titleId?: string; action?: ReactNode; note?: ReactNode }) {
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const target = text.current;
    if (!target) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      let size = START_PX;
      target.style.fontSize = `${size}px`;
      while (size > MIN_PX && target.scrollWidth > target.clientWidth) { size -= STEP_PX; target.style.fontSize = `${size}px`; }
    };
    const request = () => { if (!frame) frame = requestAnimationFrame(fit); };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(request);
    observer?.observe(target);
    void document.fonts?.ready.then(request);
    return () => { observer?.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [description]);
  return <header className={note ? `${styles.head} ${styles.withNote}` : styles.head}>
    <p className={styles.eyebrow}>{eyebrow}</p>
    {action ? <div className={styles.titleRow}><h1 id={titleId}>{title}</h1>{action}</div> : <h1 id={titleId}>{title}</h1>}
    {note}
    {description && <p ref={text} className={styles.desc}>{description}</p>}
  </header>;
}
