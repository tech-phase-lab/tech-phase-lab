import "server-only";
import {liveMembership} from "@/services/tech-phase-billing/live-membership.mjs";
import { cache } from "react";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { adminMfaAllowed } from "./admin-mfa";
import { isHqAuditAccount, isOwnerAccount, ownerPreviewMode, previewPlan, productionOwnerMode, resolveAdmin, resolvePlan } from "./entitlements";
export function membershipConfigured() {
  return Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
}
export const getMembership = cache(async function getMembership() {
  if (!membershipConfigured()) return { status: "unavailable", plan: "free" } as const;
  const { userId, sessionClaims } = await auth();
  if (!userId) return { status: "signed-out", plan: "free" } as const;
  return getMembershipForUser(userId, sessionClaims);
});

/** The sign-in service's user record, read once per server render: the account and PRO pages read it for the membership and
 * again for the top card's profile, one after the other, before the first byte was sent (Dec 9). Outside a render (route
 * handlers) React's cache does not keep anything, so every request still reads fresh. */
export const getClerkUser = cache(async (userId: string) => (await clerkClient()).users.getUser(userId));

/** Internal server-to-server use only; callers must authenticate before selecting an ID. */
export async function getMembershipForUser(userId: string, sessionClaims?: unknown, options: { monitorCheck?: boolean } = {}) {
  // Private metadata cannot be edited by the member. Never trust browser plan claims.
  const user = await getClerkUser(userId);
  const adminCandidate = resolveAdmin(userId, user.privateMetadata);
  // `monitorCheck`: the push monitor asks without a browser session, so there are no sign-in claims that could show a second factor. A device
  // can only be registered from a session that did show it, so the owner's later checks for that device do not ask for it again.
  const adminMfaRequired = adminCandidate && !options.monitorCheck && process.env.TECH_PHASE_REQUIRE_ADMIN_MFA === "true" && !adminMfaAllowed(user.twoFactorEnabled, sessionClaims);
  const isAdmin = adminCandidate && !adminMfaRequired;
  const productionOwner = productionOwnerMode(userId, isAdmin, process.env.VERCEL_ENV);
  // Only the approved, MFA-verified production owner may use the existing self-preview.
  const testPlan = previewPlan(user.privateMetadata, isAdmin, productionOwner ? "preview" : process.env.VERCEL_ENV);
  // Owner accounts may use every feature in every environment (owner, Nov 13), unless the owner is deliberately previewing a member
  // plan (testPlan): then the previewed plan applies, as before. Operational access, not a subscription.
  const ownerMode = (isOwnerAccount(userId) && isAdmin && testPlan === null) || ownerPreviewMode(user.privateMetadata, isAdmin, process.env.VERCEL_ENV);
  const test = user.privateMetadata.membershipPreview as Record<string, string> | undefined;
  // Owner access is operational access, not a paid subscription or payment receipt.
  // HQ's audit account sees PRO as a member does (entitlements.ts), with no owner or admin rights. Not a subscription either.
  const hqAudit = isHqAuditAccount(userId) && !isAdmin;
  const live=productionOwner || ownerMode || hqAudit ? null : await liveMembership(process.env,userId);
  const accessExpiresAt = live ? live.accessExpiresAt : ownerMode || hqAudit ? Date.now() + 3_600_000 : testPlan !== null ? Math.min(Date.parse(test?.proExpiresAt ?? ""), Date.parse(test?.testUntil ?? "")) : Date.parse(String(user.privateMetadata.proExpiresAt ?? ""));
  return { accessExpiresAt: Number.isFinite(accessExpiresAt) ? accessExpiresAt : 0, status: "signed-in", plan: live ? live.plan : ownerMode ? "pro" : hqAudit ? "pro" : testPlan ?? resolvePlan(user.privateMetadata), userId, isAdmin, ownerMode, adminMfaRequired,
    // Owner label: the approved account itself, unless it is previewing a member plan.
    ownerAccount: isOwnerAccount(userId) && testPlan === null,
    canTest: isAdmin && process.env.VERCEL_ENV === "preview", testing: testPlan !== null,
    // A failed card charge awaiting its retry (owner, Dec 5): the PRO screens show the card notice. Never for owner accounts,
    // which do not read the billing ledger (full access whatever it says).
    paymentNotice: live?.paymentNotice === "card-failed" ? "card-failed" as const : null } as const;
}
