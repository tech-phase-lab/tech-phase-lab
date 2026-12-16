import { langTapBoot } from "@/lib/research/lang-tap-boot";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MemberDisplayProvider } from "./member-display-provider";
import AccountReturnTracker from "./account-return-tracker";
import ResoluteEntryMark from "./resolute-entry-mark";
import LaunchBrand from "./launch-brand";
import BottomNav from "./bottom-nav";
import PullToRefresh from "./pull-to-refresh";
import BackToTop from "./back-to-top";
import EnglishTitle from "./english-title";
import HomeInstallPrompt from "./home-install-prompt";
import PushOpenListener from "./push-open-listener";
import FirstStarPrompt from "./first-star-prompt";
import PaymentNotice from "./payment-notice";
import ResearchIdentityProvider from "./identity-provider";
import { membershipConfigured } from "@/lib/membership/server";
import { memberHintBoot } from "@/lib/research/member-hint-boot";
import { navModeBoot } from "@/lib/research/nav-mode-boot";
import { firstMemberView } from "@/lib/research/member-first-paint";
import { cookies, headers } from "next/headers";
import { RESEARCH_LANGUAGE_COOKIE, serverResearchLanguage } from "@/lib/research/research-language-cookie";
import { ResearchLanguageProvider } from "./research-language-provider";

// Protected APIs verify membership independently; the public shell must not wait for a remote user lookup.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { appleWebApp: { capable: true, title: "Tech Phase" }, icons: { apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] } };

// The shell does no identity lookup before it streams: the member badge is settled by the client check
// (which never shows FREE before it answers), so opening the app does not wait on the identity service (owner, Oct 21).
export default async function ResearchLayout({ children }: { children: ReactNode }) {
  // The first screen in the reader's language (cookie, else the browser's languages), so English readers never see Japanese first.
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  const lang = serverResearchLanguage(cookieStore.get(RESEARCH_LANGUAGE_COOKIE)?.value, headerList.get("accept-language"));
  // From cookies alone (no identity lookup): a visitor with no session, or this device's remembered PRO/owner display.
  const first = firstMemberView(cookieStore.getAll());
  return <ResearchLanguageProvider initial={lang}><script dangerouslySetInnerHTML={{ __html: memberHintBoot + navModeBoot + langTapBoot }} /><LaunchBrand /><AccountReturnTracker /><ResoluteEntryMark /><ResearchIdentityProvider enabled={membershipConfigured()} visitor={first?.kind === "visitor"}><MemberDisplayProvider first={first}><PaymentNotice />{children}<PullToRefresh /><BackToTop /><BottomNav /><HomeInstallPrompt /><EnglishTitle /><PushOpenListener /><FirstStarPrompt /></MemberDisplayProvider></ResearchIdentityProvider></ResearchLanguageProvider>;
}
