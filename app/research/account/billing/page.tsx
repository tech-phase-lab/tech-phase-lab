import { sandboxMemberAllowed } from "@/services/tech-phase-billing/access.mjs";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { OWNER_ACCOUNT_ID, isOwnerAccount } from "@/lib/membership/entitlements";
import {liveEnabled} from "@/services/tech-phase-billing/live-http.mjs";
import BillingScreen, { type BillingPreview } from "./screen";

type Search = { preview?: string; period?: string; currency?: string };
/** ?preview=active|stopped|none (and the earlier ?preview=purchase, now the no-contract view), &period=year, &currency=USD. */
function previewOf(search: Search | undefined): BillingPreview | null {
  const kind = search?.preview === "purchase" ? "none" : search?.preview;
  if (kind !== "active" && kind !== "stopped" && kind !== "none") return null;
  return { kind, period: search?.period === "year" ? "year" : "month", currency: search?.currency === "USD" ? "USD" : "JPY" };
}

export const dynamic = "force-dynamic";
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
  if (!userId) redirect("/research/account");
  if (!live && !sandboxMemberAllowed(process.env, OWNER_ACCOUNT_ID, userId)) notFound();
  return <BillingScreen mode={live ? "live" : "sandbox"} />;
}
