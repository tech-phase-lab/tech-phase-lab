"use client";
import type { InitialNewsSnapshot } from "@/lib/research/general-news";
import { useState } from "react";
import type { Language } from "@/lib/research/data";
import PriceTargetsPanel from "../price-targets-panel";
import GeneralNewsPanel from "./general-news-panel";
import styles from "./news-feed.module.css";
export default function NewsFeed({ lang, initialNews }: { lang: Language; initialNews?: InitialNewsSnapshot | null }) {
  const [view, setView] = useState<"all" | "official">("all");
  const ja = lang === "ja";
  return <>
    <section id="home-news" className={styles.feed} aria-label={ja ? "ニュース" : "News"}>
      <p className={styles.eyebrow}>NEWS</p>
      {/* 注目トピック / Top Topics, the same name as the menu item (owner, Dec 10: the earlier heading was never asked for). The
          「すべて / 公式発表」 tab stays (owner, Dec 10, correcting #1322). */}
      {/* The toggle sits on the heading's line, right-aligned (owner, Dec 14: techphase-topics-1214). */}
      <div className={styles.titleRow}>
      <h2>{ja ? "注目トピック" : "Top Topics"}</h2>
      <div className={styles.tabs} role="group" aria-label={ja ? "表示するニュース" : "News filter"}>{(["all", "official"] as const).map(key => <button key={key} aria-pressed={key === view} onClick={() => setView(key)}>{key === "all" ? (ja ? "すべて" : "All") : (ja ? "公式発表" : "Official releases")}</button>)}</div>
      </div>
      <div className={styles.newsSection}><GeneralNewsPanel initialNews={initialNews} lang={lang} officialOnly={view === "official"} stockNews /></div>
    </section>
    <PriceTargetsPanel lang={lang} />
  </>;
}
