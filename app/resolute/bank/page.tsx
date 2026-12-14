import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ClerkProvider } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { membershipConfigured } from "@/lib/membership/server";
import { cookies } from "next/headers";
import { readBankOrder, readGuestBankOrder, waitingBankOrder } from "@/lib/resolute/bank-server";
import BankGuide from "./guide";
import { BankSignIn } from "./parts";
import styles from "./styles.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "RESOLUTE | お振込のご案内", robots: { index: false, follow: false }, referrer: "no-referrer" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * お振込のご案内 (owner pack resolute-bank-1209 §3, 振込案内_見本.png). Where ROBOT PAYMENT's bank form returns to, and the page a member
 * with a bank order still waiting for money gets from the RESOLUTE entry, the LP and the checkout. /resolute/bank?order=<id> is stable:
 * the same account shows whenever the order's owner opens it again. Without ?order= the member's waiting order is shown.
 * Paid → RESOLUTE (its first screen, the 30-question quiz); expired, cancelled or refused → RESOLUTE (the landing page, as for anyone
 * who has not bought). The account comes only from ROBOT PAYMENT's 受付 notice, never from the address bar.
 */
export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
 if (!membershipConfigured()) redirect("/resolute");
 const p = await searchParams;
 const asked = typeof p.order === "string" && UUID.test(p.order) ? p.order : null;
 let userId: string | null = null, token: string | null = null;
 try { const session = await auth(); userId = session.userId; token = userId ? await session.getToken() : null; } catch { /* treated as signed out */ }
 // Bought without an account (owner order Dec 12): this browser's guest token reads its own order (?order= from the bank form's return).
 // Paid: the receipt with the 受け取り link has been mailed, so the receive page explains that.
 if (!userId && asked) {
  let guestToken: string | null = null;
  try { guestToken = (await cookies()).get("__Host-resolute-guest")?.value ?? null; } catch { guestToken = null; }
  const view = guestToken ? await readGuestBankOrder(guestToken, asked) : null;
  if (view) {
   if (!["preparing", "waiting", "underpaid"].includes(view.status)) redirect(view.status === "paid" || view.status === "confirming" ? "/resolute/receive?lang=ja" : "/resolute");
   return <BankGuide view={view} guest />;
  }
 }
 if (!userId) {
  const target = asked ? `/resolute/bank?order=${asked}` : "/resolute/bank";
  return <main className={styles.page} lang="ja"><section className={styles.gate}>
   <ClerkProvider appearance={clerkAppearance} signInUrl={target} signUpUrl="/research/account/sign-up"><BankSignIn target={target} /></ClerkProvider>
  </section></main>;
 }
 const orderId = asked ?? await waitingBankOrder(token);
 if (!orderId) redirect("/resolute");
 const view = await readBankOrder(token, orderId);
 if (view && !["preparing", "waiting", "underpaid"].includes(view.status)) redirect("/resolute");
 return <BankGuide view={view} />;
}
