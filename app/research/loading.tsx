"use client";
import ResearchToolShell from "./research-tool-shell";
import { useResearchLanguage } from "./use-research-language";
import styles from "./loading.module.css";
import { usePathname } from "next/navigation";
import NotesLoading from "./notes/loading";
import Questions from "./qa/questions";
import WeeklyIssues from "./weekly/issues";
import dynamic from "next/dynamic";

// 注目トピック's screen (its news panel, ~80 KB of script) is fetched only when this fallback is drawn for that page. Imported statically
// (Dec 8) it was loaded and run by every research page before it could respond, which made マーケット settle later (startup-followup, Dec 9).
const GeneralNewsScreen = dynamic(() => import("./general-news/screen"));

/** Lightweight route fallback; disappears as soon as the destination is ready. */
export default function ResearchLoading() {
  const [lang,setLang]=useResearchLanguage();
  // Opening RIZEL'S DESK from the menu shows this boundary first (it sits above the desk's own), so it shows the desk's layout instead
  // of the full-screen mark and the desk opens in one step (owner, Nov 18).
  const pathname=usePathname();
  if (pathname === "/research/notes") return <NotesLoading />;
  // The other two desk pages likewise (owner, Nov 21): the page itself in its waiting state, so the menu, title and footer stand still
  // and the content fills in as the one change.
  if (pathname === "/research/qa") return <Questions standby />;
  if (pathname === "/research/weekly") return <WeeklyIssues standby />;
  // 注目トピック waits up to 1.2 s on the server for the visitor's first list (news-first-paint.ts): meanwhile the page itself in its loading
  // state (heading and list outline) instead of the full-screen mark, so the list filling in is the one change (owner, Dec 8). ハイテク速報
  // keeps this loader: its own screen shows the same branded loader until its list is ready (owner, Oct 20).
  if (pathname === "/research/general-news") return <GeneralNewsScreen />;
  return <ResearchToolShell lang={lang} setLang={setLang} title="" description="" showHeading={false} footer={false}>
    <div className={styles.loading} role="status" aria-live="polite">
      <svg className={styles.mark} viewBox="0 0 104 104" fill="currentColor" aria-hidden="true"><path d="M2 32 72 2v28L2 60Z"/><path d="m27 56 19-8v50l-19-9Z"/><path d="m72 30 30 17v34l-49 21V65l19-9Z"/></svg>
      <strong className={styles.name}>TECH PHASE</strong>
      <span className={styles.edition}>RESEARCH</span>
      <span className={styles.progress} aria-hidden="true" />
      <span className={styles.caption}>{lang === "ja" ? "読み込み中…" : "Loading…"}</span>
    </div>
  </ResearchToolShell>;
}
