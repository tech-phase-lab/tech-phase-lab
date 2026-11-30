import { auth } from "@clerk/nextjs/server";
import { membershipConfigured } from "@/lib/membership/server";
import { getResoluteEntitlementsForSession } from "@/lib/resolute/server";
import { isHqAuditAccount, isOwnerAccount } from "@/lib/membership/entitlements";

import { ResoluteRateLimited, ResoluteOwnerMfaRequired } from "@/lib/resolute/transport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  // The owner's and HQ's accounts (from the verified session) have every RESOLUTE feature without a purchase; the purchase screens show
  // them 「購入済みです」 (owner, Nov 30), also while the owner previews FREE or still needs MFA. Nothing else reads this field for access.
  let operatorAccount = false;
  try {
    if (!membershipConfigured()) throw new Error("Authentication unavailable");
    const { userId, getToken } = await auth();
    if (!userId) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401, headers });
    operatorAccount = isOwnerAccount(userId) || isHqAuditAccount(userId);
    const token = await getToken();
    if (!token) throw new Error("Authentication unavailable");
    const view = await getResoluteEntitlementsForSession(token);
    return Response.json(operatorAccount ? { ...view, operatorAccount } : view, { headers });
  } catch (error) {
    if (error instanceof ResoluteOwnerMfaRequired) return Response.json({ error: "OWNER_MFA_REQUIRED", ...(operatorAccount ? { operatorAccount } : {}) },
      { status: 403, headers });
    if (error instanceof ResoluteRateLimited) return Response.json({ error: "RATE_LIMITED" },
      { status: 429, headers: { ...headers, "Retry-After": "60" } });
    // DB/auth errors must not become a missing purchase or reveal secrets.
    return Response.json({ error: "ENTITLEMENT_UNAVAILABLE" }, { status: 503, headers });
  }
}
