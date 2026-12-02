"use client";
import { useEffect, useId, useRef, useState, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import { parseLegal } from "@/lib/legal/parse";
import { legalHref, loadLegalSource, type LegalDoc } from "@/lib/legal/docs";
import LegalDocument from "./legal-document";
import s from "./legal-doc-sheet.module.css";

export type LegalSheetTheme = "site" | "resolute";
/** The only words the sheet adds: the × button's name. Everything else is the document itself. */
export const CLOSE_LABEL = { ja: "閉じる", en: "Close" } as const;
/** How far (px) a downward drag must go on a phone before the sheet closes. */
const SWIPE_CLOSE = 90;
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A legal document over the current page (owner, Dec 2): a bottom sheet up to 85% of the screen on a phone, a centred window
 * about 720px wide on a computer. It closes with ×, Esc, a tap on the dimmed backdrop, or (on a phone) a downward swipe.
 * The page behind keeps its scroll position and its state; it does not scroll while the sheet is open.
 * The text is the same source the /terms, /privacy and /commerce pages render.
 */
export default function LegalDocSheet({ doc, en, theme, label, onClose }: { doc: LegalDoc; en: boolean; theme: LegalSheetTheme; label: string; onClose: () => void }) {
  const [source, setSource] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ y: number; dy: number; active: boolean } | null>(null);
  const titleId = useId();
  const latestClose = useRef(onClose);
  useEffect(() => { latestClose.current = onClose; }, [onClose]);

  useEffect(() => {
    let live = true;
    // Should the text fail to load (offline), the page itself is the fallback.
    loadLegalSource(doc, en).then(text => { if (live) setSource(text); }, () => { if (live) window.location.assign(legalHref(doc, en)); });
    return () => { live = false; };
  }, [doc, en]);

  useEffect(() => {
    // The page behind stays where it is and does not scroll; the scrollbar's width is kept so nothing shifts sideways.
    const html = document.documentElement, page = document.body;
    const before = { html: html.style.overflow, body: page.style.overflow, pad: page.style.paddingRight };
    const gap = window.innerWidth - html.clientWidth;
    html.style.overflow = "hidden"; page.style.overflow = "hidden";
    if (gap > 0 && gap < 40) page.style.paddingRight = `${gap}px`;
    closeButton.current?.focus({ preventScroll: true });
    // Captured on window first, so Esc closes only this sheet and not a purchase sheet underneath it.
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); latestClose.current(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      if (!panel.current.contains(active)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      html.style.overflow = before.html; page.style.overflow = before.body; page.style.paddingRight = before.pad;
    };
  }, []);

  // Phone: a downward drag from the top bar, or from the text once it is scrolled to the top, pulls the sheet down.
  function touchStart(event: TouchEvent) {
    const fromBody = body.current?.contains(event.target as Node);
    drag.current = { y: event.touches[0].clientY, dy: 0, active: !fromBody || (body.current?.scrollTop ?? 0) <= 0 };
  }
  function touchMove(event: TouchEvent) {
    const d = drag.current;
    if (!d?.active || !panel.current) return;
    d.dy = event.touches[0].clientY - d.y;
    if (d.dy < 0 && body.current?.contains(event.target as Node)) { d.active = false; d.dy = 0; }
    panel.current.style.transition = "none";
    panel.current.style.transform = d.dy > 0 ? `translateY(${d.dy}px)` : "";
  }
  function touchEnd() {
    const d = drag.current;
    drag.current = null;
    if (!panel.current || !d) return;
    panel.current.style.transition = "";
    if (d.active && d.dy > SWIPE_CLOSE) { latestClose.current(); return; }
    panel.current.style.transform = "";
  }

  const title = source ? parseLegal(source).find(block => block.kind === "title")?.text ?? label : label;
  const sheet = <div className={`${s.scrim} ${theme === "resolute" ? s.resolute : s.site}`} data-legal-sheet={doc} data-theme={theme} lang={en ? "en" : "ja"}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) latestClose.current(); }}>
    <div ref={panel} className={s.panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
      onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}>
      <div className={s.handle} aria-hidden="true" />
      <div className={s.head}>
        <h2 id={titleId} className={s.title}>{title}</h2>
        <button ref={closeButton} type="button" className={s.close} aria-label={CLOSE_LABEL[en ? "en" : "ja"]} onClick={() => latestClose.current()} data-legal-close="">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div ref={body} className={s.body} tabIndex={0} aria-labelledby={titleId} role="region">
        {source && <LegalDocument source={source} hideTitle />}
      </div>
    </div>
  </div>;
  return createPortal(sheet, document.body);
}
