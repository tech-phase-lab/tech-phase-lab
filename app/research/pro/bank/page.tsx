import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ClerkProvider } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { membershipConfigured } from "@/lib/membership/server";
import { proBankLeave } from "@/lib/membership/pro-bank";
import { readProBankOrder, waitingProBankOrder } from "@/lib/membership/pro-bank-server";
import { BankSignIn } from "../../../resolute/bank/parts";
import ProBankGuide from "./guide";
import styles from "../../../resolute/bank/styles.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tech Phase PRO | お振込のご案内", robots: { index: false, follow: false }, referrer: "no-referrer" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * お振込のご案内 for Tech Phase PRO yearly (owner, Dec 11). Where ROBOT PAYMENT's bank form returns to (through the shared return page),
 * and where 申し込む sends a member whose bank order still waits for money. /research/pro/bank?order=<id> is stable for its owner.
 * Paid → the account page (PRO on); expired, cancelled or refused → the PRO page. The account comes only from ROBOT PAYMENT's 受付 notice.
 */
export default async function ProBankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
 if (!membershipConfigured()) redirect("/research/pro");
 const p = await searchParams;
 const asked = typeof p.order === "string" && UUID.test(p.order) ? p.order : null;
 let userId: string | null = null;
 try { userId = (await auth()).userId; } catch { /* treated as signed out */ }
 if (!userId) {
  const target = asked ? `/research/pro/bank?order=${asked}` : "/research/pro/bank";
  return <main className={styles.page} lang="ja"><section className={styles.gate}>
   <ClerkProvider appearance={clerkAppearance} signInUrl={target} signUpUrl="/research/account/sign-up"><BankSignIn target={target} /></ClerkProvider>
  </section></main>;
 }
 const orderId = asked ?? await waitingProBankOrder(userId);
 if (!orderId) redirect("/research/pro");
 const view = await readProBankOrder(userId, orderId);
 const leave = view ? proBankLeave(view.status) : null;
 if (leave) redirect(leave);
 return <ProBankGuide view={view} />;
}
