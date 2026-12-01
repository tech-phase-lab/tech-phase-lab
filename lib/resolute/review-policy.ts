import { isOwnerAccount } from "../membership/entitlements.ts";
/** The owner review workspace (/resolute/review) is separate from purchase entitlements. Owner accounts may open it in every
 * environment, production included (owner, Dec 1; AGENTS.md: the owner's accounts can use every feature everywhere); everyone
 * else is denied everywhere. The workspace keeps its plan and settings in its own store (review-store.ts) and sends no
 * notifications, so opening it never writes a member's real data. The recovery check stays preview-only on its own
 * (recovery-check.ts and its page check VERCEL_ENV themselves). */
export function canReviewResolute(userId: string | null | undefined) {
 return isOwnerAccount(userId);
}
