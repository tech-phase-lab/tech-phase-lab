import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { hasSessionCookie } from "@/lib/research/member-first-paint";
import { membershipConfigured } from "@/lib/membership/server";
import { canReviewResolute } from "@/lib/resolute/review-policy";
import { loadThermometerSnapshot } from "@/lib/resolute/thermometer-server";
import { waitingBankOrder } from "@/lib/resolute/bank-server";
import HomeScreen from "../home/screen";
import ResoluteIdentity from "../server-identity";
import EntryGate from "../entry-gate";
import Landing from "../lp/landing";
import LandingEn from "../lp/landing-en";
import { homePrefetchScript } from "@/lib/resolute/home-prefetch";
export const metadata: Metadata = { title: "RESOLUTE | あなたの投資ルール", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function ResolutePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
 if(!membershipConfigured()) return <HomeScreen />;
 // The home card uses this shared entry. Only a verified owner account is
 // routed to the existing sandbox; customer purchase checks stay unchanged.
 let userId: string | null = null, getToken: (() => Promise<string | null>) | null = null;
 try { ({userId, getToken} = await auth()); } catch { /* Fail closed to normal access checks. */ }
 const params = await searchParams;
 // A bank transfer still waiting for money (owner pack resolute-bank-1209 §3-2): お振込のご案内 instead of RESOLUTE or its landing page.
 // Asked only while bank transfer is on; any failure opens RESOLUTE as before.
 if(userId && getToken && process.env.ROBOT_PAYMENT_BANK_ENABLED === "true") {
  let waiting: string | null = null;
  try { waiting = await waitingBankOrder(await getToken()); } catch { waiting = null; }
  if(waiting) redirect(`/resolute/bank?order=${waiting}`);
 }
 // The owner opens RESOLUTE like a visitor (landing page); `?view=review` goes to the sandbox home (owner, Oct 27).
 if(params.view === "review" && canReviewResolute(userId)) redirect("/resolute/review");
 const snapshot = await loadThermometerSnapshot();
 // Purchasers go to the home, everyone else sees the landing page (decided on the device; see EntryGate).
 // `?lang=en` shows the English page; everything else the Japanese one.
 const english = params.lang === "en";
 // No user and no session cookie at all: the landing page is drawn in the first HTML (entry-gate.tsx `visitor`).
 const visitor = !userId && !hasSessionCookie((await cookies()).getAll());
 // A signed-in purchaser's device asks for the home's answers as soon as this HTML arrives (lib/resolute/home-prefetch.ts).
 return <>{visitor ? null : <script dangerouslySetInnerHTML={{ __html: homePrefetchScript() }} />}<EntryGate visitor={visitor} landing={english ? <LandingEn embedded /> : <Landing embedded />}>
  <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><ResoluteIdentity extra="home" thermometerSnapshot={snapshot} /></ClerkProvider>
 </EntryGate></>;
}
