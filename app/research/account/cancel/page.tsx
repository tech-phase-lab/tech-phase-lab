import { getMembership } from "@/lib/membership/server";
import { isOwnerAccount } from "@/lib/membership/entitlements";
import { liveEnabled } from "@/services/tech-phase-billing/live-http.mjs";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import CancelScreen from "./screen";

export const dynamic = "force-dynamic";
/** 解約の手続き (owner, Nov 5). Signed-in members only; the contract itself is read and changed through the existing billing calls. */
export default async function CancelPage({ searchParams }: { searchParams?: Promise<{ preview?: string }> } = {}) {
  // View mode FREE / PRO (audit-fixes-1208 D2): the owner accounts see the member's screen with a sample contract; nothing can be confirmed.
  if ((await searchParams)?.preview === "1") {
    const { userId } = await auth();
    if (!userId) redirect("/research/account");
    if (!isOwnerAccount(userId)) notFound(); // both owner accounts: the production one and the preview one
    return <CancelScreen mode={liveEnabled(process.env) ? "live" : "sandbox"} preview />;
  }
  let member;
  try { member = await getMembership(); } catch { member = { status: "unavailable" as const }; }
  // Signed out: the account page asks for sign-in. A temporary membership error still opens the page, which checks the contract itself.
  if (member.status !== "signed-in" && member.status !== "unavailable") redirect("/research/account");
  return <CancelScreen mode={liveEnabled(process.env) ? "live" : "sandbox"} />;
}
