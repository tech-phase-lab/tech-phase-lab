import { isOwnerAccount } from "./entitlements.ts";

/** What a PRO-only page needs to know about the reader (from getMembership on the server). */
export type PageMember = { status: string; plan: string; accessExpiresAt?: number; userId?: string | null; testing?: boolean };

/**
 * PRO-only pages (owner, Nov 25: the 監視22銘柄 pages): a signed-in PRO member whose access has not expired, or either owner
 * account (OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID) in every environment, also while the owner tries the app as FREE
 * (AGENTS.md: operator access). Signed out, FREE, expired or an unreadable membership: no.
 */
export function proPageAllowed(member: PageMember, now = Date.now()): boolean {
  if (member.status !== "signed-in") return false;
  // Owner, Dec 16 (「運営者でもFREEにしたらFREEの機能しか使えないようにして」): while the owner previews FREE (testing: the previewed plan,
  // lib/membership/server.ts) the owner gets what that plan gets, so a FREE demo shows the PRO locks a FREE member sees.
  if (isOwnerAccount(member.userId) && member.testing !== true) return true;
  return member.plan === "pro" && Number.isFinite(member.accessExpiresAt) && member.accessExpiresAt! > now;
}

/** Owner-only drafts (owner, Dec 18: the MU analysis written again with Micron's prepared remarks, 「どっちも見ないと分からないから」):
 * either owner account, signed in, and not while it previews FREE. PRO members, FREE members and everyone else: never. */
export function ownerDraftAllowed(member: PageMember): boolean {
  return member.status === "signed-in" && isOwnerAccount(member.userId) && member.testing !== true;
}
