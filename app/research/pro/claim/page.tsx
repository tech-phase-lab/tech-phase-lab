import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { membershipConfigured } from "@/lib/membership/server";
import ProClaimScreen from "./screen";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tech Phase PRO | PROを受け取る", robots: { index: false, follow: false }, referrer: "no-referrer" };
/** PRO bought without logging in (owner, Dec 12): the link in 「Tech Phase PROのお申し込みありがとうございます」 opens here. Sign in or
 * create an account (the address is filled in), then 「このアカウントで受け取る」 attaches PRO. ?paid=bank: arrived from お振込のご案内. */
export default async function ProClaimPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await searchParams, language = p.lang === "en" ? "en" : "ja";
  if (!membershipConfigured()) return <main><p>{language === "en" ? "Please try again later." : "時間をおいて、もう一度お試しください。"}</p></main>;
  return <ClerkProvider appearance={clerkAppearance}><ProClaimScreen language={language} signingUp={p.signup === "1"} bankPaid={p.paid === "bank"} /></ClerkProvider>;
}
