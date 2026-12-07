"use client";

import { useSyncExternalStore, type MouseEvent } from "react";
import { useMemberDisplay, useMemberSettled, useOwnerAccount } from "./member-display-provider";
import Link from "next/link";
import type { Language, ResearchEvent } from "@/lib/research/data";
import { dateLabel } from "@/lib/research/presentation";
import { useStockFavorites } from "./use-stock-favorites";
import { deskCovered } from "@/lib/research/home-desk";
import styles from "./home-tools.module.css";

export default function HomeTools({ lang, onWatch }: { lang: Language; onPro?: () => void; onWatch: () => void }) {
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const plan = useMemberDisplay();
  // Until the membership check answers, the DESK shows no dark cover, lock or PRO wording, so a PRO member never sees them flash (owner, Oct 21).
  // Once it answers, FREE members and signed-out visitors get the cover, and the whole card is a link to the PRO page (owner, fixes-1204); the owner's accounts read as PRO, so they never do.
  const settled = useMemberSettled();
  const ownerAccount = useOwnerAccount();
  const covered = deskCovered(plan, settled);
  // PRO tiles (owner pack home-tiles-1203): members and the owner's accounts (AGENTS.md, operator access); until the check
  // answers, the remembered member hint decides, as in the sidebar, so the grid does not change shape after it appears.
  const hint = useSyncExternalStore(() => () => {}, () => document.documentElement.dataset.memberHint ?? "", () => "");
  const proTiles = ownerAccount || plan === "pro" || (!settled && plan === null && hint !== "");
  // Every PRO name sits on two lines at the owner's break points; English stays on one line where it fits.
  const name = (first: string, second: string, en: string, joint?: string) => lang === "ja" ? <><span>{first}</span>{joint && <span className={styles.joint}>{joint}</span>}<span>{second}</span></> : en;
  // PRO tiles: the English names sit on two lines too, every tile alike (owner, Dec 7: 「Theme Ranking」 alone took two lines).
  const tileName = (first: string, second: string, enFirst: string, enSecond: string) => lang === "ja" ? name(first, second, "") : <><span>{enFirst}</span><span>{enSecond}</span></>;
  const openWatch = (event: MouseEvent<HTMLAnchorElement>) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onWatch(); };
  return <>
    {proTiles ? <nav className={`${styles.grid} ${styles.proGrid}`} aria-label={t("よく使う機能", "Quick tools")}>
      {/* PRO (owner pack home-tiles-1203): six identical tiles, icon and name only. The left column matches FREE's 決算・経済指標 and 資本マップ. */}
      <Link href="/research/calendar"><span className={styles.icon} aria-hidden="true">📅</span><strong>{tileName("決算", "経済指標", "Market", "Calendar")}</strong></Link>
      <Link href="/research#monitored-companies" onClick={openWatch}><span className={styles.icon} aria-hidden="true">🔭</span><strong>{tileName("監視", "22銘柄", "22 Tracked", "Stocks")}</strong></Link>
      <Link href="/research/themes"><span className={styles.icon} aria-hidden="true">📊</span><strong>{tileName("テーマ", "ランキング", "Theme", "Ranking")}</strong></Link>
      <Link href="/research/capital-map"><span className={styles.icon} aria-hidden="true">🗺️</span><strong>{tileName("資本", "マップ", "Capital", "Map")}</strong></Link>
      <Link href="/research/whales"><span className={styles.icon} aria-hidden="true">🐋</span><strong>{tileName("クジラの", "足あと", "Whale", "Tracks")}</strong></Link>
      <Link href="/research/treasure-hunt"><span className={styles.icon} aria-hidden="true">🧭</span><strong>{tileName("トレジャー", "ハント", "Treasure", "Hunt")}</strong></Link>
    </nav> : <nav className={styles.grid} aria-label={t("よく使う機能", "Quick tools")}>
      {/* FREE (owner pack home-tiles-1203): only tools FREE can use; no PRO-only tile appears here. */}
      <Link href="/research/calendar"><span className={styles.cardTop}><span className={styles.icon} aria-hidden="true">📅</span><strong>{name("決算", "経済指標", "Market calendar", "・")}</strong></span><small>{t("今週の予定を確認", "This week")}</small></Link>
      <Link href="/research/radar"><span className={styles.cardTop}><span className={styles.icon} aria-hidden="true">📡</span><strong>{name("財務", "レーダー", "Financial Radar")}</strong></span><small>{t("企業の体力をチェック", "Financial health")}</small></Link>
      <Link href="/research/capital-map"><span className={styles.cardTop}><span className={styles.icon} aria-hidden="true">🗺️</span><strong>{name("資本", "マップ", "Capital Map")}</strong></span><small>{t("運用会社・ETFの投資先", "Funds and ETFs")}</small></Link>
      <Link href="/research/share-board"><span className={styles.cardTop}><span className={styles.icon} aria-hidden="true">📤</span><strong>{name("シェア", "ボード", "Share Board")}</strong></span><small>{t("SNSに貼れる株価ボード", "Price boards to share")}</small></Link>
    </nav>}
    <nav id="rizels-desk" className={`${styles.reading} ${covered ? styles.readingLocked : ""} ${proTiles && !covered ? styles.proDesk : ""}`} aria-label={t("リゼルのリサーチ", "RIZEL’s research")}>
      <div className={styles.deskHeading}><span>RIZEL’S DESK</span><span className={styles.deskEdition}>TECH PHASE PRO</span></div>
      <div inert={covered || undefined}>
      <Link href="/research/notes" className={styles.deskLead}><div><strong>{t("リゼルのひとりごと", "RIZEL’s Notes")}</strong><p>{t("数字の先にある、相場の着眼点。", "A perspective beyond the numbers.")}</p></div><span aria-hidden="true">→</span></Link>
      <div className={styles.deskPair}>
        <Link href="/research/qa"><strong>{t("リゼルに聞く", "Ask Rizel")}</strong><span className={styles.deskSmall}>{t("疑問から、理解を深める", "Questions worth exploring")}</span><span aria-hidden="true">→</span></Link>
        <Link href="/research/weekly"><strong>{t("週刊PRO", "PRO Weekly")}</strong><span className={styles.deskSmall}>{t("一週間の変化と展望", "Recap & outlook")}</span><span aria-hidden="true">→</span></Link>
      </div>
      </div>
      {covered && <Link href="/research/pro" className={styles.deskOverlay}>
        <span className={styles.overlayCaption}><span className={styles.overlayLabel}>TECH PHASE PRO</span><strong><span className={styles.overlayLock} aria-hidden="true">🔒</span>{t("PRO会員限定", "Exclusive to PRO")}</strong></span>
      </Link>}
    </nav>
  </>;
}

export function HomeHelp({ lang }: { lang: Language }) {
  const ja = lang === "ja";
  return <section className={styles.help} aria-label={ja ? "学びとご利用案内" : "Learning and help"}>
    <p className={styles.helpEyebrow}>GUIDE</p>
    <h2>{ja ? "学びとご利用案内" : "Learning and help"}</h2>
    <nav className={styles.helpLinks} aria-label={ja ? "学びとご利用案内" : "Learning and help"}>
      <Link href="/research/learn"><span className={styles.helpIcon} aria-hidden="true">🔰</span>{ja ? "米国株のはじめ方" : "US stock basics"}</Link>
      <Link href="/research/faq"><span className={styles.helpIcon} aria-hidden="true">💡</span>{ja ? "よくある質問・使い方" : "FAQ & help"}</Link>
    </nav>
  </section>;
}

export function FavoriteResearch({ lang, events, onOpenResearch }: { lang: Language; events: ResearchEvent[]; onOpenResearch: (event: ResearchEvent) => void }) {
  const { favorites } = useStockFavorites();
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const matches = events.filter((event) => favorites.includes(event.ticker)).toSorted((a, b) => b.publishedOn.localeCompare(a.publishedOn));
  const uncovered = favorites.filter((ticker) => !events.some((event) => event.ticker === ticker));
  return <section className={styles.favoriteResearch} aria-labelledby="favorite-research-title">
    <div className={styles.favoriteHead}><div><p className={styles.favoriteEyebrow}>YOUR WATCHLIST</p><h2 id="favorite-research-title">{t("ウォッチリストの更新", "Watchlist updates")}</h2></div><Link href="/research/watchlist">{t("ウォッチリスト", "Watchlist")} →</Link></div>
    {!favorites.length ? <div className={styles.favoriteEmpty}><p>{t("銘柄をウォッチリストに追加すると、公開済みリサーチをここで確認できます。", "Add stocks to your watchlist to see published research here.")}</p><Link href="/research/watchlist">{t("ウォッチリストを設定する", "Set up your watchlist")} →</Link></div> : <>
      {matches.length ? <ul className={styles.favoriteList}>{matches.slice(0, 3).map((event) => <li key={event.id}><button onClick={() => onOpenResearch(event)}><span className={styles.favoriteTicker}>{event.ticker}</span><span className={styles.favoriteTitle}>{event.title[lang]}</span><time dateTime={event.publishedOn}>{dateLabel(event.publishedOn, lang)}</time><span aria-hidden="true">→</span></button></li>)}</ul> : <p className={styles.favoriteEmptyCopy}>{t("ウォッチリストの銘柄に関する公開リサーチはまだありません。", "No published research is available for your watchlist yet.")}</p>}
      {uncovered.length > 0 && <p className={styles.favoriteCoverage}>{t("公開リサーチ未掲載", "No published research yet")}: {uncovered.join(", ")}</p>}
      <p className={styles.favoriteFoot}>{t("公開済みの過去リサーチです。", "Previously published research.")}</p>
    </>}
  </section>;
}
