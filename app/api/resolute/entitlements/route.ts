import { auth } from "@clerk/nextjs/server";
import { membershipConfigured } from "@/lib/membership/server";
import { getResoluteEntitlementsForSession, ownerFreeViewFor } from "@/lib/resolute/server";
import { isHqAuditAccount, isOwnerAccount } from "@/lib/membership/entitlements";

import { ResoluteRateLimited, ResoluteOwnerMfaRequired } from "@/lib/resolute/transport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  // The owner's and HQ's accounts (from the verified session) have every RESOLUTE feature without a purchase; the purchase screens show
  // them 「購入済みです」 (owner, Nov 30), also while the owner still needs MFA. Nothing else reads this field for access.
  // The owner viewing the site as FREE is not marked (owner, Dec 11): every purchase screen then shows the normal purchase button,
  // exactly as to a FREE member who has not bought RESOLUTE (the answer itself is a non-purchaser's, lib/resolute/server.ts).
  let operatorAccount = false;
  try {
    if (!membershipConfigured()) throw new Error("Authentication unavailable");
    const { userId, getToken } = await auth();
    if (!userId) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401, headers });
    const freeView = await ownerFreeViewFor(userId);
    operatorAccount = (isOwnerAccount(userId) || isHqAuditAccount(userId)) && !freeView;
    const token = await getToken();
    if (!token) throw new Error("Authentication unavailable");
    const view = await getResoluteEntitlementsForSession(token, freeView);
    // ownerFreeView: lets the owner's own screens say "no purchase in this view" instead of 「購入済み」 when the payment proxy refuses
    // the owner's order (it always does; app/api/resolute/live-payments). Only ever sent to the owner's own session.
    return Response.json(operatorAccount ? { ...view, operatorAccount } : freeView ? { ...view, ownerFreeView: true } : view, { headers });
  } catch (error) {
    if (error instanceof ResoluteOwnerMfaRequired) return Response.json({ error: "OWNER_MFA_REQUIRED", ...(operatorAccount ? { operatorAccount } : {}) },
      { status: 403, headers });
    if (error instanceof ResoluteRateLimited) return Response.json({ error: "RATE_LIMITED" },
      { status: 429, headers: { ...headers, "Retry-After": "60" } });
    // DB/auth errors must not become a missing purchase or reveal secrets.
    return Response.json({ error: "ENTITLEMENT_UNAVAILABLE" }, { status: 503, headers });
  }
}
