"use client";
import { lazy, Suspense, useCallback, useRef, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { legalHref, loadLegalSource, type LegalDoc } from "@/lib/legal/docs";
import type { LegalSheetTheme } from "./legal-doc-sheet";

// The sheet's code loads only when a legal link is first pointed at, focused or tapped.
const loadSheet = () => import("./legal-doc-sheet");
const LegalDocSheet = lazy(loadSheet);

/** RESOLUTE's own pages (LP, checkout) get RESOLUTE's sheet; every other page gets the site's neutral navy sheet. */
function pageTheme(): LegalSheetTheme {
  return typeof window !== "undefined" && /^\/resolute(\/|$)/.test(window.location.pathname) ? "resolute" : "site";
}

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { doc: LegalDoc; en: boolean; theme?: LegalSheetTheme };

/**
 * A link to 利用規約 / プライバシーポリシー / 特定商取引法に基づく表記 that opens the document in a sheet over the current page
 * (owner, Dec 2): the buyer stays where they are, with the page's scroll position and the consent tick untouched.
 * The link keeps its real address, so it still works without JavaScript, and ctrl/cmd/shift-click or a middle click opens it
 * the browser's usual way (a new tab or window).
 */
export default function LegalLink({ doc, en, theme, onClick, onPointerEnter, onFocus, onTouchStart, children, ...rest }: Props) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [open, setOpen] = useState<{ label: string; theme: LegalSheetTheme } | null>(null);
  const prefetch = useCallback(() => { void loadSheet().catch(() => undefined); void loadLegalSource(doc, en).catch(() => undefined); }, [doc, en]);
  const close = useCallback(() => { setOpen(null); ref.current?.focus({ preventScroll: true }); }, []);
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setOpen({ label: ref.current?.textContent?.trim() ?? "", theme: theme ?? pageTheme() });
  }
  return <>
    <a ref={ref} href={legalHref(doc, en)} {...rest} data-legal-link={doc} aria-haspopup="dialog" onClick={click}
      onPointerEnter={e => { onPointerEnter?.(e); prefetch(); }} onFocus={e => { onFocus?.(e); prefetch(); }} onTouchStart={e => { onTouchStart?.(e); prefetch(); }}>{children}</a>
    {open && <Suspense fallback={null}><LegalDocSheet doc={doc} en={en} theme={open.theme} label={open.label} onClose={close} /></Suspense>}
  </>;
}
