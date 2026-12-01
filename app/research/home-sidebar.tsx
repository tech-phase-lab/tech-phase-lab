"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import type { Language } from "@/lib/research/data";
import { researchViewHashes, type ResearchView } from "@/lib/research/navigation";
import { useAlertsUnread } from "./use-alerts-unread";
import { useMemberDisplay, useMemberSettled, useOwnerAccount } from "./member-display-provider";
import { valueCheckEnabled } from "@/lib/research/value-check";
import { whaleMovesEnabled } from "@/lib/research/whale-moves";
import { SnsLinks } from "./sns-links";
import styles from "./home-sidebar.module.css";

const icon = (paths: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true">{paths}</svg>;
const icons = {
  alerts: icon(<path d="M13 3L5 14h6l-1 7 8-11h-6z" />),
  search: icon(<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>),
  star: icon(<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />),
  market: icon(<path d="M3 17l5-6 4 3 8-9M15 5h5v5" />),
  share: icon(<path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />),
  news: icon(<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6M9 13h6" />),
  target: icon(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3" /></>),
  watch: icon(<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />),
  calendar: icon(<><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  map: icon(<><circle cx="8" cy="14" r="4.5" /><circle cx="17" cy="7" r="3" /><circle cx="18" cy="17" r="2.5" /><path d="M11.5 11.5L15 8.5M12 15.5h3.5" /></>),
  radar: icon(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12l5-5M12 3.5v2M3.5 12h2" /></>),
  compare: icon(<path d="M4 20V9h6v11M14 20V4h6v16M2 20h20" />),
  tag: icon(<><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.4 1.4 0 0 1 0 2l-6.2 6.2a1.4 1.4 0 0 1-2 0z" /><circle cx="8.3" cy="8.3" r="1.4" /></>),
  whale: icon(<path d="M12 20.5v-7.2M12 13.3C10.4 9.6 7 7.6 3 7.8c1 3.4 4.6 5.8 9 5.5zM12 13.3c1.6-3.7 5-5.7 9-5.5-1 3.4-4.6 5.8-9 5.5z" />),
  saved: icon(<path d="M6 3.5h12v17l-6-4-6 4z" />),
  wallet: icon(<><path d="M4 7a2 2 0 0 1 2-2h11v3M4 7v10a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6a2 2 0 0 1-2-2z" /><circle cx="16.5" cy="13.5" r="1" /></>),
  learn: icon(<path d="M12 3l9 5-9 5-9-5zM7 11v5c0 1.5 2.2 3 5 3s5-1.5 5-3v-5" />),
  gem: icon(<path d="M12 3l7 9-7 9-7-9z" />),
  anchor: icon(<><circle cx="12" cy="5" r="2" /><path d="M12 7v14M8 11h8M5 14a7 7 0 0 0 14 0" /></>),
  faq: icon(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" /></>),
};

type Item = { key: string; icon: ReactNode; label: string; href?: string; onClick?: () => void; current?: boolean; badge?: ReactNode; pro?: boolean };

/** Desktop left menu of the home (owner, Oct 14). Links are the existing ones. */
export default function HomeSidebar({ lang, tab, companyCount, savedCount, openView, standalone = false, pathname }: {
  lang: Language; tab: ResearchView; companyCount?: number; savedCount?: number; openView?: (view: ResearchView) => void; standalone?: boolean; pathname?: string;
}) {
  const ja = lang === "ja";
  const t = (jaText: string, en: string) => ja ? jaText : en;
  const unread = useAlertsUnread(false);
  // Same rule as the phone menu (owner, Oct 27): PRO-only rows are shown to members only, with no PRO tags; until the
  // membership check answers, the remembered plan decides, so the list never changes shape after it appears.
  const plan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const settled = useMemberSettled() || ownerAccount || plan !== null;
  const hint = useSyncExternalStore(() => () => {}, () => document.documentElement.dataset.memberHint ?? "", () => "");
  const member = ownerAccount || plan === "pro" || (!settled && hint !== "");
  // Same switches as the phone menu's PRO tiles; the owner's accounts always see them (AGENTS.md, operator access).
  const valueCheck = valueCheckEnabled() || ownerAccount;
  const whaleMoves = whaleMovesEnabled() || ownerAccount;
  const quick: Item[] = [
    { key: "alerts", icon: icons.alerts, label: t("ハイテク速報", "Tech Alerts"), href: "/research/news", badge: unread ? <em className={styles.freshDot} role="status" aria-label={t("新着あり", "New alerts")} /> : null },
    { key: "search", icon: icons.search, label: t("銘柄検索", "Stock search"), href: "/research/stocks" },
    // 米国株の資産管理 (PRO): members and the owner's accounts only, as in the phone menu's マイページ (資産管理, ウォッチリスト, 銘柄手帳).
    ...(member ? [{ key: "portfolio", icon: icons.wallet, label: t("資産管理", "Portfolio"), href: "/research/portfolio" }] : []),
    { key: "watchlist", icon: icons.star, label: t("ウォッチリスト", "Watchlist"), href: "/research/watchlist" },
    { key: "notebook", icon: icons.saved, label: t("銘柄手帳", "Stock Notebook"), href: "/research/notebook" },
    { key: "market", icon: icons.market, label: t("マーケット", "Markets"), href: "/research/market" },
    // シェアボード (owner pack share-board-1201): the same row as the phone menu, right under マーケット.
    { key: "share-board", icon: icons.share, label: t("シェアボード", "Share Board"), href: "/research/share-board" },
    { key: "news", icon: icons.news, label: t("注目トピック", "Top Topics"), href: "/research/general-news" },
    { key: "targets", icon: icons.target, label: t("目標株価", "Price targets"), href: "/research/price-targets" },
  ];
  const research: Item[] = [
    ...(member ? [{ key: "desk", icon: icons.gem, label: "RIZEL'S DESK", href: "/research/notes", current: pathname === "/research/notes" }] : []),
    ...(member ? [{ key: "watch", icon: icons.watch, label: t("監視22銘柄", "22 Tracked Stocks"), onClick: () => openView?.("companies"), current: tab === "companies", badge: companyCount === undefined ? null : <em className={styles.count}>{companyCount}</em> }] : []),
    { key: "metrics", icon: icons.calendar, label: t("決算・経済指標", "Market calendar"), href: "/research/calendar", current: pathname === "/research/calendar" },
    { key: "map", icon: icons.map, label: t("資本マップ", "Capital Map"), href: "/research/capital-map" },
    { key: "radar", icon: icons.radar, label: t("財務レーダー", "Financial Radar"), href: "/research/radar", current: pathname === "/research/radar" },
    ...(member ? [
      { key: "themes", icon: icons.market, label: t("テーマランキング", "Theme Ranking"), href: "/research/themes" },
      // Phone menu order (owner, Nov 22): Theme Ranking, Treasure Hunt, Compare, Whale Tracks.
      ...(valueCheck ? [{ key: "value-check", icon: icons.tag, label: t("トレジャーハント", "Treasure Hunt"), href: "/research/treasure-hunt" }] : []),
      { key: "compare", icon: icons.compare, label: t("銘柄比較", "Stock Comparison"), href: "/research/compare" },
      ...(whaleMoves ? [{ key: "whales", icon: icons.whale, label: t("クジラの足あと", "Whale Tracks"), href: "/research/whales" }] : []),
    ] : []),
    { key: "saved", icon: icons.saved, label: t("リサーチノート", "Research notes"), onClick: () => openView?.("saved"), current: tab === "saved", badge: savedCount === undefined ? null : <em className={styles.count}>{savedCount}</em> },
  ];
  const destinations: Record<string, string> = { watch: "/research" + researchViewHashes.companies, metrics: "/research/calendar", saved: "/research" + researchViewHashes.saved };
  const row = (original: Item) => {
    const item = standalone ? { ...original, href: original.href ?? destinations[original.key], current: original.href ? original.href === pathname : original.current } : original;
    const inner = <>{item.icon}<span>{item.label}</span>{item.badge}</>;
    const props = { className: `${styles.item} ${item.current ? styles.on : ""}`, "aria-current": item.current ? "page" as const : undefined };
    return item.href ? <Link key={item.key} href={item.href} {...props}>{inner}</Link> : <button key={item.key} type="button" onClick={item.onClick} {...props}>{inner}</button>;
  };
  return <nav className={styles.menu} aria-label={t("メインメニュー", "Main menu")}>
    {/* Same first row as the phone menu for FREE (owner, Nov 24); members, the owner's accounts included, do not see it. */}
    {!member && <div className={styles.group}>{row({ key: "pro-experience", icon: icons.gem, label: t("PRO機能体験", "PRO feature tour"), href: "/research/pro-experience", current: pathname === "/research/pro-experience", badge: <em className={styles.count}>PRO</em> })}</div>}
    <div className={styles.group}><p className={styles.eyebrow}>QUICK</p>{quick.map(row)}</div>
    <div className={styles.group}><p className={styles.eyebrow}>RESEARCH</p>{research.map(row)}</div>
    <div className={styles.group}>
      {standalone ? <Link href={"/research" + researchViewHashes.pro} className={[styles.item, styles.proLine].join(" ")}>{icons.gem}<span>Tech Phase PRO</span></Link> : <button type="button" className={`${styles.item} ${styles.proLine} ${tab === "pro" ? styles.on : ""}`} aria-current={tab === "pro" ? "page" : undefined} onClick={() => openView?.("pro")}>{icons.gem}<span>Tech Phase PRO</span></button>}
      <Link href={ja ? "/resolute" : "/resolute?lang=en"} className={`${styles.item} ${styles.rzLine}`}>{icons.anchor}<span>RESOLUTE</span></Link>
    </div>
    <div className={styles.foot}>
      <div className={styles.group}>
        <Link className={styles.item} href="/research/learn">{icons.learn}<span>{t("米国株のはじめ方", "US stock basics")}</span></Link>
        <Link className={styles.item} href="/research/faq">{icons.faq}<span>{t("よくある質問・使い方", "FAQ & help")}</span></Link>
      </div>
      <div className={styles.source}><b>SOURCE FIRST</b><p>{t("数字には、必ず根拠を。", "Every number, with its source.")}</p><SnsLinks lang={ja ? "ja" : "en"} className={styles.sns} /></div>
    </div>
  </nav>;
}
