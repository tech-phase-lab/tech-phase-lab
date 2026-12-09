import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { auth } from "@clerk/nextjs/server";
import { sandboxTester } from "@/lib/resolute/sandbox-access";
import { membershipConfigured } from "@/lib/membership/server";
import { redirect } from "next/navigation";
import { waitingBankOrder } from "@/lib/resolute/bank-server";
import CheckoutIdentity from "./identity";
import LiveCheckoutIdentity from "./live-identity";
import LiveCheckoutScreen from "./live-screen";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "RESOLUTE | 購入手続き", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
 const params = await searchParams;
 const language = params.lang === "en" ? "en" : "ja";
 const order = typeof params.order === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(params.order) ? params.order : null;
 const live = process.env.RESOLUTE_PAYPAL_LIVE_ENABLED === "true";
 // Environment selection is server-owned, never a browser query or request field.
 if (!live && process.env.VERCEL_ENV !== "preview")
  return <LiveCheckoutScreen orderId={null} language={language} cancelled={false} salesEnabled={false}/>;
 if (live) {
  if (!membershipConfigured()) return <LiveCheckoutScreen orderId={null} language={language} cancelled={false} salesEnabled={false}/>;
  const guestOrder = Boolean(order && params.guest === "1");
  // A bank transfer still waiting for money (owner pack resolute-bank-1209 §3-3): a new first purchase opens お振込のご案内 instead.
  if(!order && params.kind !== "renewal" && process.env.ROBOT_PAYMENT_BANK_ENABLED === "true") {
   let waiting: string | null = null;
   try { const session = await auth(); waiting = session.userId ? await waitingBankOrder(await session.getToken()) : null; } catch { waiting = null; }
   if(waiting) redirect(`/resolute/bank?order=${waiting}`);
  }
  return <ClerkProvider appearance={clerkAppearance} signInUrl="/resolute/checkout" signUpUrl="/research/account/sign-up">
   <LiveCheckoutIdentity signingUp={params.signup === "1"} guestOrder={guestOrder} guestEnabled={process.env.RESOLUTE_GUEST_CHECKOUT_ENABLED === "true"} orderId={order} language={language} cancelled={params.cancel === "1"} salesEnabled={process.env.RESOLUTE_LIVE_SALES_ENABLED === "true"} renewal={params.kind === "renewal" && !order}/>
  </ClerkProvider>;
 }
 if (!membershipConfigured()) return <main><h1>RESOLUTE</h1><p>{language === "en" ? "Test checkout is unavailable." : "テスト購入は現在利用できません。"}</p></main>;
 const { userId } = await auth();
 const authorizedTester = process.env.VERCEL_ENV === "preview" && userId === sandboxTester(process.env) ? userId : null;
 return <ClerkProvider appearance={clerkAppearance} signInUrl="/resolute/checkout" signUpUrl="/research/account/sign-up">
  <CheckoutIdentity orderId={order} language={language} cancelled={params.cancel === "1"} authorizedTester={authorizedTester}/>
 </ClerkProvider>;
}
