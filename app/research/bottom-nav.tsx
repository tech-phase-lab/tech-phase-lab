"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { useResearchLanguage } from "./use-research-language";
import { useAlertsUnread } from "./use-alerts-unread";
import { effectiveHash, rememberHash } from "@/lib/research/view-hash";
import { registerResoluteSlot } from "@/lib/research/resolute-slot";
import { warmWatchlist } from "@/lib/research/watchlist-warm";
import styles from "./bottom-nav.module.css";

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify); window.addEventListener("popstate", notify);
  return () => { window.removeEventListener("hashchange", notify); window.removeEventListener("popstate", notify); };
}
const getHash = () => effectiveHash();
const serverHash = () => "";

// Browser tab vs. home-screen app. Both checks: the display-mode media query
// and iOS Safari's navigator.standalone. Only a plain browser gets the dock;
// the installed app keeps the floating bar exactly as it is (owner, Oct 10).
const STANDALONE = "(display-mode: standalone)";
function subscribeMode(notify: () => void) {
  const query = window.matchMedia(STANDALONE);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
const isBrowser = () => !(window.matchMedia(STANDALONE).matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
const serverBrowser = () => false;

const icons = {
  home: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" /></svg>,
  alerts: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>,
  search: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>,
  watchlist: <svg className={styles.star} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" /></svg>,
  markets: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 4v2M12 18v2M4 12h2M18 12h2" /></svg>,
};

/** The glow's place before the bar has been measured, in the bar's own grid terms (two 1fr columns, the 84px search column, two 1fr columns,
 * between the side paddings --nav-pad-l / --nav-pad-r): the same place the measurement gives, so the glow does not move when it comes. A
 * translateX percentage is the glow's own width, which is one 1fr column. */
export function glowSlot(index: number) {
  return { width: "calc((100% - var(--nav-pad-l) - var(--nav-pad-r) - 84px) / 4)", transform: `translateX(calc(var(--nav-pad-l) + ${(index >= 3 ? index - 1 : index) * 100}%${index >= 3 ? " + 84px" : ""}))` };
}

/** Floating five-item bar (owner's final design): glow slides to the current
 * item, search is a raised orb, 速報 shows a blinking dot for unread news.
 * In a plain browser tab it docks to the bottom edge instead (see .browser). */
export default function BottomNav() {
  const pathname = usePathname();
  const hash = useSyncExternalStore(subscribe, getHash, serverHash);
  const browser = useSyncExternalStore(subscribeMode, isBrowser, serverBrowser);
  const [lang] = useResearchLanguage();
  const ja = lang === "ja";
  const bar = useRef<HTMLElement>(null);
  const [glow, setGlow] = useState<{ x: number; w: number } | null>(null);
  const alertsPage = pathname === "/research/news";
  const unread = useAlertsUnread(alertsPage);
  const tabs = [
    { key: "home", href: "/research#research-main", label: ja ? "ホーム" : "Home", active: pathname === "/research" && (!hash || hash === "#research-main") },
    { key: "alerts", href: "/research/news", label: ja ? "速報" : "Alerts", active: alertsPage },
    { key: "search", href: "/research/stocks", label: ja ? "銘柄検索" : "Search", active: pathname.startsWith("/research/stocks") },
    { key: "watchlist", href: "/research/watchlist", label: ja ? "お気に入り" : "Watchlist", active: pathname.startsWith("/research/watchlist") },
    { key: "markets", href: "/research/market", label: ja ? "マーケット" : "Markets", active: pathname === "/research/market" },
  ] as const;
  const current = tabs.findIndex(tab => tab.active);
  // Every page but the home screen (which keeps its own start-up, owner Dec 8): the dock's browser / home-screen-app form comes from the
  // pre-paint mark (lib/research/nav-mode-boot.ts) and the glow is placed by the stylesheet, so neither changes once the script runs
  // (startup-followup, Dec 9: the dock re-drew itself about 0.7 s after the first paint on every page).
  const auto = pathname !== "/research";
  const staticGlow = auto && glow === null && current >= 0 && tabs[current].key !== "search" ? glowSlot(current) : null;
  useLayoutEffect(() => {
    const place = () => {
      const item = current >= 0 ? bar.current?.querySelectorAll<HTMLElement>("[data-tab]")[current] : null;
      setGlow(item && tabs[current].key !== "search" ? { x: item.offsetLeft, w: item.offsetWidth } : null);
    };
    place();
    window.addEventListener("resize", place);
    void document.fonts?.ready.then(place);
    return () => window.removeEventListener("resize", place);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tabs` is derived from `current` inputs.
  }, [current, lang]);
  // シェアボード shows no bottom menu (owner pack share-board-1201: the card is the whole screen).
  if (pathname.endsWith("/widget") || pathname === "/research/write" || pathname === "/research/share-board") return null;
  function navigate(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (pathname !== "/research" || !href.startsWith("/research#")) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
    rememberHash(href.slice(href.indexOf("#")));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <>{(browser || auto) && <div className={styles.spacer} aria-hidden="true" />}<div className={[styles.dock, auto ? styles.auto : "", browser ? styles.browser : ""].filter(Boolean).join(" ")}>
    {/* RESOLUTE's home bar is drawn into this slot (a portal), so it rides on the same fixed element as the menu and stays
        attached right above it however Safari's toolbars move the viewport (owner, Nov 17). */}
    <div ref={registerResoluteSlot} data-resolute-slot="" className={styles.slot} />
    <nav ref={bar} data-bottom-nav className={styles.bar} aria-label={ja ? "メインメニュー" : "Main navigation"}>
      <span className={styles.glow} aria-hidden="true" style={glow ? { transform: `translateX(${glow.x}px)`, width: glow.w } : staticGlow ?? { opacity: 0 }} />
      {/* Watchlist-speed-1213: the お気に入り tab prefetches its whole route (the page and its script), not only down to the loading mark, so
          the touch does not wait for the server render and the page's script before the rows can be drawn. */}
      {tabs.map(tab => <Link key={tab.key} data-tab="" href={tab.href} className={tab.key === "search" ? styles.mid : undefined} prefetch={tab.key === "watchlist" ? true : undefined}
        aria-current={tab.active ? "page" : undefined} onClick={event => navigate(event, tab.href)}
        onPointerDown={tab.key === "watchlist" ? warmWatchlist : undefined}>
        {tab.key === "search" ? <span className={styles.orb} data-orb="">{icons.search}</span> : icons[tab.key]}
        <span className={styles.label}>{tab.label}</span>
        {tab.key === "alerts" && unread && <span className={styles.live} role="status" aria-label={ja ? "新着あり" : "New alerts"} />}
      </Link>)}
    </nav>
  </div></>;
}
