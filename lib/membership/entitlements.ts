/** Only call with metadata fetched from the identity provider on the server. */
export function resolvePlan(metadata: Record<string, unknown>, now = Date.now()): "free" | "pro" {
  const expires = typeof metadata.proExpiresAt === "string" ? Date.parse(metadata.proExpiresAt) : NaN;
  return metadata.plan === "pro" && Number.isFinite(expires) && expires > now ? "pro" : "free";
}

/** Approved development owner; retained for existing Sandbox integrations. */
export const OWNER_ACCOUNT_ID = "user_3JulL4D07KtVl5Eg2zdY1iczKbC";
/** Production Clerk account explicitly supplied by the owner on 2026-10-27. */
export const PRODUCTION_OWNER_ACCOUNT_ID = "user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb";

/** HQ's production audit account (owner, Nov 29): sees every PRO feature exactly as a PRO member does, so HQ can check the live PRO pages
 * itself. Created on the server with no password; it can only be entered with a short-lived sign-in token minted with the production key.
 * It is never an owner or administrator: no Owner label, no owner pages, no admin rights. */
export const HQ_AUDIT_ACCOUNT_ID = "user_3Ml5gAiMzyr1GsYSq7BMzSqErb3";

/** Server use only: userId must come from a verified Clerk session. */
export function isHqAuditAccount(userId: string | null | undefined): boolean {
  return userId === HQ_AUDIT_ACCOUNT_ID;
}

/** Header "Owner" label: only the approved owner account, never a role. Server use only. */
export function isOwnerAccount(userId: string | null | undefined): boolean {
  return userId === OWNER_ACCOUNT_ID || userId === PRODUCTION_OWNER_ACCOUNT_ID;
}

/** Verified production owner only; isAdmin must include the server's MFA gate. */
export function productionOwnerMode(userId: string, isAdmin: boolean, environment: string | undefined): boolean {
  return environment === "production" && isAdmin && userId === PRODUCTION_OWNER_ACCOUNT_ID;
}

/** Server use only: userId must come from a verified Clerk session, never request input. */
export function resolveAdmin(userId: string | null | undefined, metadata: Record<string, unknown>): boolean {
  if (!userId) return false;
  // Explicitly approved owner account; identifier is not a credential.
  return isOwnerAccount(userId) || metadata.role === "admin";
}

/** Preview-only override for an authenticated administrator; never used in production. */
export function previewPlan(metadata: Record<string, unknown>, isAdmin: boolean, environment: string | undefined, now = Date.now()) {
  const test = metadata.membershipPreview;
  if (!isAdmin || environment !== "preview" || !test || typeof test !== "object") return null;
  const value = test as Record<string, unknown>;
  const until = typeof value.testUntil === "string" ? Date.parse(value.testUntil) : NaN;
  if (!Number.isFinite(until) || until <= now) return null;
  return resolvePlan(value, now);
}

/** Verified administrators start in owner mode on the development preview only. */
export function ownerPreviewMode(metadata: Record<string, unknown>, isAdmin: boolean, environment: string | undefined, now = Date.now()) {
  return isAdmin && environment === "preview" && previewPlan(metadata, isAdmin, environment, now) === null;
}
