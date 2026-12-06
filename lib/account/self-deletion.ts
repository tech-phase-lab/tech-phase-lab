// Self-service account deletion (owner request, Nov 30: members delete their own account before the Dec 16 launch).
// Order of the steps (each one safe to repeat; a failure leaves the Clerk account in place so the member can retry):
//   1. refuse the protected accounts (two owner accounts and the HQ audit account) before anything else;
//   2. PRO: the all-contract check (billing service). A renewing contract is cancelled through the existing cancel path
//      (the member confirmed it on the screen), then the check must say "no renewing contract"; otherwise stop;
//   3. RESOLUTE: an active automatic renewal is stopped through the existing stop path; a plan under review stops here;
//   4. research monitor: push devices, saved research and notes, watchlists, reactions erased, questions anonymised,
//      and the Postgres steps (PRO ledger, RESOLUTE) queued for scripts/member-erasure-job.mjs;
//   5. the Clerk user is deleted (sessions end with it). Clerk's user.deleted webhook repeats step 4 harmlessly;
//   6. a confirmation mail, when the mail sender is configured (best effort; never blocks or undoes the deletion).
// Payment and purchase records are not deleted here: the erasure job detaches them from the member (random pseudonym)
// and keeps them for the statutory period (docs/DATA-RETENTION-2026-11-20.md). Logs carry stage names and reason
// codes only: never a member id, an email address, a contract id or a key.
import { erasureEnabled, isProtectedAccount, MEMBER_ID, type Env } from "./member-erasure.ts";

export type ContractCheck = { verification: string; autoRenew: boolean | null; reason: string; proAccessLostAtDeletion: string | null };
/** RESOLUTE automatic renewal as the RESOLUTE API reports it; "unverified" when it could not be read. */
export type RenewalState = "none" | "active" | "stopped" | "failed" | "ended" | "review" | "unverified";

export type DeletionPorts = {
  env: Env;
  /** Billing service GET /live/deletion-check (every contract, checked at PayPal). */
  contract(): Promise<ContractCheck>;
  /** The member's current PRO contract from GET /live/status, if any. */
  proSubscription(): Promise<{ id: string; state: string } | null>;
  /** Existing cancel path (POST /live/cancel). True only when the service answered "cancelled". */
  cancelPro(id: string): Promise<boolean>;
  resoluteRenewal(): Promise<RenewalState>;
  /** Existing stop path (POST auto-renewal {enabled:false}). */
  stopResoluteRenewal(): Promise<boolean>;
  /** Research monitor erase + queue (requestMonitorErasure). */
  eraseMonitor(): Promise<"erased" | "failed" | "unconfigured">;
  monitorConfigured(): boolean;
  /** Verified primary address, read just before deletion for the confirmation mail. Never stored or logged. */
  primaryEmail(): Promise<string | null>;
  deleteIdentity(): Promise<"deleted" | "already-deleted">;
  /** Null when no mail sender is configured. */
  sendConfirmation: ((to: string) => Promise<boolean>) | null;
  log(line: Record<string, unknown>): void;
};

export const CONFIRM_WORD = "delete-my-account";

export type Eligibility = {
  canDelete: boolean;
  reason: "ready" | "owner-account" | "deletion-unavailable" | "contract-unverified" | "card-stop-required" | "checkout-pending" | "resolute-unverified" | "resolute-renewal-review";
  proWillBeCancelled: boolean;
  resoluteRenewalWillStop: boolean;
  proAccessLostAtDeletion: string | null;
};

const ready = (ports: DeletionPorts) => erasureEnabled(ports.env) && ports.monitorConfigured();

/** What the account screen shows before the member confirms. Never changes anything. */
export async function deletionEligibility(userId: string, ports: DeletionPorts): Promise<Eligibility> {
  const base = { canDelete: false, proWillBeCancelled: false, resoluteRenewalWillStop: false, proAccessLostAtDeletion: null };
  if (isProtectedAccount(userId) || !MEMBER_ID.test(userId)) return { ...base, reason: "owner-account" };
  if (!ready(ports)) return { ...base, reason: "deletion-unavailable" };
  const [contract, renewal] = await Promise.all([ports.contract(), ports.resoluteRenewal()]);
  const lost = contract.proAccessLostAtDeletion ?? null;
  if (contract.verification !== "verified" || typeof contract.autoRenew !== "boolean") return { ...base, proAccessLostAtDeletion: lost, reason: "contract-unverified" };
  // PRO paid by card (ROBOT PAYMENT, Dec 5): only the member can stop its automatic charge, on ROBOT PAYMENT's stop form that
  // 「PROを解約する」 leads to. Deletion waits until that stop has reached us; it is never cancelled for the member here.
  if (contract.reason === "card-stop-required") return { ...base, proAccessLostAtDeletion: lost, reason: "card-stop-required" };
  // A PayPal checkout opened in the last three hours and not yet approved (billing stale-checkout.mjs): it can still become a
  // contract, so deletion waits until the member finishes it or the approval window has passed (Dec 6).
  if (contract.reason === "checkout-pending") return { ...base, proAccessLostAtDeletion: lost, reason: "checkout-pending" };
  if (renewal === "unverified") return { ...base, proAccessLostAtDeletion: lost, reason: "resolute-unverified" };
  if (renewal === "review") return { ...base, proAccessLostAtDeletion: lost, reason: "resolute-renewal-review" };
  return { canDelete: true, reason: "ready", proWillBeCancelled: contract.autoRenew, resoluteRenewalWillStop: renewal === "active", proAccessLostAtDeletion: lost };
}

export type DeletionResult = { status: number; body: Record<string, unknown> };
const refuse = (status: number, error: string): DeletionResult => ({ status, body: { ok: false, error } });

/** Run the deletion for the signed-in member. `confirm` must be CONFIRM_WORD (the screen sends it after the member confirms). */
export async function deleteOwnAccount(userId: string, confirm: unknown, ports: DeletionPorts): Promise<DeletionResult> {
  const log = (stage: string, extra: Record<string, unknown> = {}) => ports.log({ event: "account-deletion", stage, ...extra });
  if (isProtectedAccount(userId)) { log("refused", { reason: "owner-account" }); return refuse(403, "owner-account"); }
  if (!MEMBER_ID.test(userId)) return refuse(400, "invalid-member");
  if (confirm !== CONFIRM_WORD) return refuse(400, "confirmation-required");
  if (!ready(ports)) { log("refused", { reason: "deletion-unavailable" }); return refuse(503, "deletion-unavailable"); }

  // 2. PRO contract.
  let contract = await ports.contract();
  if (contract.verification !== "verified" || typeof contract.autoRenew !== "boolean") { log("blocked", { reason: "contract-unverified" }); return refuse(409, "contract-unverified"); }
  if (contract.reason === "card-stop-required") { log("blocked", { reason: "card-stop-required" }); return refuse(409, "card-stop-required"); }
  if (contract.reason === "checkout-pending") { log("blocked", { reason: "checkout-pending" }); return refuse(409, "checkout-pending"); }
  if (contract.autoRenew) {
    const subscription = await ports.proSubscription().catch(() => null);
    const cancelled = subscription && ["active", "suspended"].includes(subscription.state) ? await ports.cancelPro(subscription.id).catch(() => false) : false;
    contract = await ports.contract();
    if (contract.verification !== "verified" || contract.autoRenew !== false) {
      log("blocked", { reason: "pro-cancel-unverified", cancelled });
      return refuse(409, "pro-cancel-unverified");
    }
    log("pro-cancelled");
  }

  // 3. RESOLUTE automatic renewal.
  let renewal = await ports.resoluteRenewal();
  if (renewal === "active") {
    const stopped = await ports.stopResoluteRenewal().catch(() => false);
    renewal = await ports.resoluteRenewal();
    if (renewal === "active" || renewal === "unverified") { log("blocked", { reason: "resolute-stop-unverified", stopped }); return refuse(409, "resolute-stop-unverified"); }
    log("resolute-renewal-stopped");
  }
  if (renewal === "unverified") { log("blocked", { reason: "resolute-unverified" }); return refuse(409, "resolute-unverified"); }
  if (renewal === "review") { log("blocked", { reason: "resolute-renewal-review" }); return refuse(409, "resolute-renewal-review"); }

  // 4. Research monitor data, and the queued Postgres steps.
  const erased = await ports.eraseMonitor();
  if (erased !== "erased") { log("failed", { reason: "monitor-" + erased }); return refuse(503, "erasure-failed"); }
  log("monitor-erased");

  // 5. The Clerk account.
  const email = ports.sendConfirmation ? await ports.primaryEmail().catch(() => null) : null;
  let identity: "deleted" | "already-deleted";
  try { identity = await ports.deleteIdentity(); }
  catch { log("failed", { reason: "identity-delete-failed" }); return refuse(503, "identity-delete-failed"); }
  log("identity-" + identity);

  // 6. Confirmation mail (best effort).
  let mail: "sent" | "failed" | "off" | "no-address" = "off";
  if (ports.sendConfirmation) mail = email ? (await ports.sendConfirmation(email).catch(() => false) ? "sent" : "failed") : "no-address";
  log("done", { mail });
  return { status: 200, body: { ok: true, status: "deleted", mail: mail === "sent" } };
}
