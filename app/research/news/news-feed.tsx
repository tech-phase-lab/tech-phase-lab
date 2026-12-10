"use client";
import type { InitialNewsSnapshot } from "@/lib/research/general-news";
import type { Language } from "@/lib/research/data";
import PriceTargetsPanel from "../price-targets-panel";
import GeneralNewsPanel from "./general-news-panel";
import styles from "./news-feed.module.css";
export default function NewsFeed({ lang, initialNews }: { lang: Language; initialNews?: InitialNewsSnapshot | null }) {
  const ja = lang === "ja";
  return <>
    <section id="home-news" className={styles.feed} aria-label={ja ? "ニュース" : "News"}>
      <p className={styles.eyebrow}>NEWS</p>
      {/* 注目トピック / Top Topics, the same name as the menu item and the page the list's 「注目トピックをすべて見る」 opens (owner, Dec 10:
          「ニュース・企業の動き」 was never asked for). No 「公式発表」 tab: the reader is not told where items are taken from (owner, Dec 10). */}
      <h2 className={styles.title}>{ja ? "注目トピック" : "Top Topics"}</h2>
      <div className={styles.newsSection}><GeneralNewsPanel initialNews={initialNews} lang={lang} stockNews /></div>
    </section>
    <PriceTargetsPanel lang={lang} />
  </>;
}
