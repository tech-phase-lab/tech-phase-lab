"use client";

import Link from "next/link";
import SiteHeader from "./site-header";
import FreshnessNotice from "./freshness-notice";
import { usePathname } from "next/navigation";
import HomeSidebar from "./home-sidebar";
import PageHeading from "./page-heading";
import type { ReactNode } from "react";
import type { Language } from "@/lib/research/data";
import base from "./research.module.css";
import styles from "./research-tools.module.css";

export default function ResearchToolShell({ lang, setLang, title, description, children, desk = false, compactTitle = false, showTools = true, showHeading = true, freshness = false, eyebrow, sidebarFrom1024 = false, headingAction, headingNote }: { lang: Language; setLang: (lang: Language) => void; title: string; description: string; children: ReactNode; desk?: boolean; compactTitle?: boolean; showTools?: boolean; showHeading?: boolean; freshness?: boolean; eyebrow?: string; footer?: boolean; /** The left menu from 1024px instead of 1100px (owner pack pc-3pages-1129). */ sidebarFrom1024?: boolean; /** A control right of the title (with `eyebrow`). */ headingAction?: ReactNode; /** One line under the title (with `eyebrow`). */ headingNote?: ReactNode }) {
  const pathname = usePathname();
  return <div className={base.app} lang={lang}>
    <a className={base.skip} href="#tool-main">{lang === "ja" ? "本文へ移動" : "Skip to content"}</a>
    <SiteHeader lang={lang} setLang={setLang} />
    <div className={showTools ? `${styles.withSidebar}${sidebarFrom1024 ? ` ${styles.sidebarFrom1024}` : ""}` : undefined}>
    {showTools && <aside className={styles.toolSidebar}><HomeSidebar lang={lang} tab={pathname === "/research/calendar" ? "metrics" : "home"} standalone pathname={pathname} /></aside>}
    <main id="tool-main" className={`${styles.main} ${desk ? styles.desk : ""}`}>
      {/* The common top of a page (owner, Nov 10): Japanese only; English keeps the earlier look. */}
      {desk && lang === "ja" && showHeading
        ? <PageHeading eyebrow="RIZEL'S DESK" title={title === "RIZEL’S DESK" ? "リゼルのひとりごと" : title} description={title === "RIZEL’S DESK" && !description ? "PRO会員だけに、本音を。" : description} />
        : <>
          {desk && <div className={styles.deskSignature}><span>RIZEL’S DESK</span><small>TECH PHASE PRO</small></div>}
          {showHeading && (eyebrow ? <PageHeading eyebrow={eyebrow} title={title} description={description} action={headingAction} note={headingNote} /> : <><h1 className={compactTitle ? styles.compactTitle : undefined}>{title}</h1>{description && <p className={styles.description}>{description}</p>}</>)}
        </>}
      {desk && <nav className={styles.deskNav} aria-label={lang === "ja" ? "RIZEL’S DESKメニュー" : "RIZEL’S DESK navigation"}>
        <Link href="/research/notes" aria-current={pathname === "/research/notes" ? "page" : undefined}>{lang === "ja" ? "ひとりごと" : "Notes"}</Link>
        <Link href="/research/qa" aria-current={pathname?.startsWith("/research/qa") ? "page" : undefined}>{lang === "ja" ? "リゼルに聞く" : "Ask Rizel"}</Link>
        <Link href="/research/weekly" aria-current={pathname === "/research/weekly" ? "page" : undefined}>{lang === "ja" ? "週刊PRO" : "Weekly"}</Link>
      </nav>}
      {freshness && <FreshnessNotice lang={lang} />}
      {children}
    </main>
    </div>
  </div>;
}
