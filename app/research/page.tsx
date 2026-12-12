import { publicPageRobots } from "@/lib/site-indexing";
import { loadLiveHomeNews } from "@/lib/research/live-result-events";
import type { Metadata } from "next";
import { publicEvent } from "@/lib/research/access";
import { newsStartupScript } from "@/lib/research/news-startup";
import { Suspense } from "react";
import HomeDashboard, { LiveHomeUpdate } from "./home-dashboard";
import { events } from "@/lib/research/content-server";
import { evidenceIssues } from "@/lib/research/quality";
import { buildCompanyProfiles } from "@/lib/research/companies";
import { providers, sectorNames, sectorNamesEn } from "@/lib/research/intake";
import { companyWatches } from "@/lib/research/company-watch";
import { deduplicateResearchEvents } from "@/lib/research/deduplicate-events";

export const metadata: Metadata = {
  title: "Tech Phase Research",
  description: "米国ハイテク株の速報、決算、目標株価、資料をまとめて確認できる日本語の米国株リサーチアプリです。",
  robots: publicPageRobots(),
  // Link previews (owner pack ogp-1212): the page's own title and description, the finished card image, absolute URLs.
  openGraph: { title: "Tech Phase Research", description: "米国ハイテク株の速報、決算、目標株価、資料をまとめて確認できる日本語の米国株リサーチアプリです。", type: "website", siteName: "Tech Phase", locale: "ja_JP", url: "https://techphase.app/research",
    images: [{ url: "https://techphase.app/og/og-tech-phase.png", width: 1200, height: 630, alt: "TECH PHASE RESEARCH 米国AI株に特化したサイト" }] },
  twitter: { card: "summary_large_image", title: "Tech Phase Research", description: "米国ハイテク株の速報、決算、目標株価、資料をまとめて確認できる日本語の米国株リサーチアプリです。", images: ["https://techphase.app/og/og-tech-phase.png"] },
};

async function LiveHomeData() {
  const live = await loadLiveHomeNews();
  const currentEvents = deduplicateResearchEvents(live.events);
  for (const event of currentEvents) {
    const issues = evidenceIssues({ ...event, metrics: [...event.metrics, ...(event.previous ?? [])] });
    if (issues.length) throw new Error(`Invalid research record ${event.id}: ${issues.join(", ")}`);
  }
  // The news feed is not embedded in this public page: it carries the watched companies' stories in full, and FREE may see only the
  // limited feed that /api/research/news returns after a server-side membership check (the page starts that request with the HTML).
  // The live events already carry their articles; only the hand-checked records' articles are sent again (Dec 8: up to 60 articles).
  const listed = new Set(currentEvents.map(event => event.id));
  const articles = Object.fromEntries(Object.entries(live.articles).filter(([id]) => !listed.has(id)));
  return <LiveHomeUpdate events={currentEvents.map(publicEvent)} news={null} articles={articles} />;
}

export default function ResearchPage() {
  const verifiedTickers = new Set([
    ...buildCompanyProfiles(events).map((profile) => profile.ticker),
    ...companyWatches.map((item) => item.ticker),
  ]);
  const monitoredCompanies = providers.map((provider) => ({
    ticker: provider.ticker,
    name: provider.name,
    sector: { ja: sectorNames[provider.sector], en: sectorNamesEn[provider.sector] },
    verified: verifiedTickers.has(provider.ticker),
  }));
  return <><script dangerouslySetInnerHTML={{ __html: newsStartupScript }} /><HomeDashboard
    events={events.map(publicEvent).toSorted((a, b) => b.publishedOn.localeCompare(a.publishedOn) || a.id.localeCompare(b.id))}
    monitoredCompanies={monitoredCompanies}
  ><Suspense fallback={null}><LiveHomeData /></Suspense></HomeDashboard></>;
}
