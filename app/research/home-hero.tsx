"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Language } from "@/lib/research/data";
import { usMarketSession, type MarketSession } from "@/lib/research/us-market-session";
import { formatDisplay } from "@/lib/research/display-time";
import styles from "./home-hero.module.css";

/** Today's date in the site's zone: Japan time in Japanese, U.S. Eastern in English (owner, Nov 17). */
export const dateLabel = (lang: Language, now: number | Date = new Date()) => formatDisplay(now, lang, { month: lang === "ja" ? "long" : "short", day: "numeric", weekday: "short" });

/** Home heading: date, market state, one-line headline (EN shortened to fit one line on a phone, owner Dec 17; never a smaller font). Visual only. The market
 * state comes from the clock and the NYSE holiday calendar (lib/research/us-market-session). */
export default function HomeHero({ lang }: { lang: Language }) {
  const ja = lang === "ja";
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);
  const date = useSyncExternalStore(() => () => {}, () => dateLabel(lang), () => "");
  const session = now ? usMarketSession(new Date(now)) : null;
  const labels: Record<MarketSession, [string, string]> = {
    regular: ["米国市場 取引中", "US MARKET OPEN"], pre: ["米国市場 プレマーケット", "US PRE-MARKET"], post: ["米国市場 アフター取引", "US AFTER-HOURS"],
    closed: ["米国市場 閉場中", "US MARKET CLOSED"], holiday: ["米国市場 休場日", "US MARKET HOLIDAY"],
  };
  return <header className={styles.hero}>
    <p className={styles.status}>
      {session ? <b className={session === "regular" ? undefined : styles.idle}><i aria-hidden="true" />{labels[session][ja ? 0 : 1]}</b> : <b className={styles.idle}><i aria-hidden="true" /></b>}
      <span>{date}</span>
    </p>
    <h1 id="research-page-title" className={ja ? styles.ja : styles.en}>{ja ? <>米国株の変化を、<em>先読み</em>する。</> : <><em>Next</em> for US stocks?</>}</h1>
    <p className={styles.sub}>{ja ? "速報・決算・資金の流れをひとつの画面で" : "News, earnings & money flows."}</p>
  </header>;
}
