import { privatePageRobots } from "@/lib/site-indexing";
import { sandboxMemberAllowed } from "@/services/tech-phase-billing/access.mjs";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { OWNER_ACCOUNT_ID, isOwnerAccount } from "@/lib/membership/entitlements";
import {liveEnabled} from "@/services/tech-phase-billing/live-http.mjs";
import BillingScreen, { type BillingPreview } from "./screen";
import GuestCardReturn from "./guest-card-return";
import { cookies } from "next/headers";
import { PRO_GUEST_COOKIE } from "@/lib/membership/pro-guest";

type Search = { preview?: string; period?: string; currency?: string; cod?: string | string[]; billing?: string | string[] };
/** ?preview=active|stopped|none (and the earlier ?preview=purchase, now the no-contract view), &period=year, &currency=USD. */
function previewOf(search: Search | undefined): BillingPreview | null {
  const kind = search?.preview === "purchase" ? "none" : search?.preview;
  if (kind !== "active" && kind !== "stopped" && kind !== "none") return null;
  return { kind, period: search?.period === "year" ? "year" : "month", currency: search?.currency === "USD" ? "USD" : "JPY" };
}

export const dynamic = "force-dynamic";
// Search indexing switch (lib/site-indexing.ts): nothing is added while SITE_INDEXING is off; noindex once it is on.
export const metadata = { ...privatePageRobots() };
export default async function BillingPage({ searchParams }: { searchParams?: Promise<Search> } = {}) {
  const live=liveEnabled(process.env);
  const preview = previewOf(await searchParams);
  if (preview) {
    // The display check of the three states (sample values, marked on screen): owner only, no billing call, nothing can be bought.
    const { userId } = await auth();
    if (!userId) redirect("/research/account");
    if (!isOwnerAccount(userId)) notFound(); // both owner accounts: the production one and the preview one
    return <BillingScreen mode={live ? "live" : "sandbox"} preview={preview} />;
  }
  if (!live && process.env.VERCEL_ENV !== "preview") notFound();
  const { userId } = await auth();
  // A RESOLUTE card purchase without an account (owner pack resolute-paysheet-1209 §3) comes back here too (ROBOT PAYMENT's single
  // return URL): it goes on to RESOLUTE's purchase-complete page instead of the sign-in page. Only the order code is read.
  const search = await searchParams;
  if (!userId && live && typeof search?.cod === "string" && /^R[0-9a-f]{32}$/.test(search.cod)) return <GuestCardReturn />;
  // Tech Phase PRO bought without logging in (owner, Dec 12) comes back here the same way: a P code (card), PayPal's return (billing=),
  // or a bank form started by a guest browser (PRO or RESOLUTE guest token). The page decides from the code and this device's checkout.
  if (!userId && live) {
    const jar = await cookies();
    const guestBrowser = jar.has(PRO_GUEST_COOKIE) || jar.has("__Host-resolute-guest");
    if (guestBrowser && ((typeof search?.cod === "string" && /^P[0-9a-f]{32}$/.test(search.cod)) || typeof search?.billing === "string" || search?.cod === undefined))
      return <GuestCardReturn />;
  }
  if (!userId) redirect("/research/account");
  if (!live && !sandboxMemberAllowed(process.env, OWNER_ACCOUNT_ID, userId)) notFound();
  return <BillingScreen mode={live ? "live" : "sandbox"} />;
}
