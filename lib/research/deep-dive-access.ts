import { isOwnerAccount } from "../membership/entitlements.ts";
import { proPageAllowed, type PageMember } from "../membership/pro-access.ts";
import release from "./deep-dive/release.json" with { type: "json" };

/** THE switch of the new 決算の深掘り, per company (owner, Dec 18: members see nothing new before the owner has approved it;
 * 「できたのから出してよ」: each company goes out once its content is approved). lib/research/deep-dive/release.json `proVisible` lists
 * the tickers whose new section every PRO member sees; any other company shows it to the owner accounts only. */
const listed = (release as { proVisible?: unknown }).proVisible;
export const DEEP_DIVE_PRO_VISIBLE: readonly string[] = Array.isArray(listed) ? listed.filter((t): t is string => typeof t === "string") : [];
export const proVisibleFor = (ticker: string, visible: readonly string[] = DEEP_DIVE_PRO_VISIBLE) => visible.includes(ticker);

/** Who gets the new section instead of today's 直近決算 + 決算の深掘り: the owner accounts (also before approval), never while the owner
 * previews FREE (owner, Dec 16: the FREE preview shows what a FREE member sees); every PRO member for a company on the list. */
export function deepDiveAllowed(member: PageMember, ticker: string, now = Date.now(), visible: readonly string[] = DEEP_DIVE_PRO_VISIBLE): boolean {
  if (member.status !== "signed-in") return false;
  if (isOwnerAccount(member.userId) && member.testing !== true) return true;
  return proVisibleFor(ticker, visible) && proPageAllowed(member, now);
}

/** Whether this viewer is an owner account (not previewing FREE): only they may read words a model wrote before the owner approved them. */
export function ownerViewer(member: PageMember): boolean {
  return member.status === "signed-in" && isOwnerAccount(member.userId) && member.testing !== true;
}

/** Dec 18: a PRO member (never the owner's FREE preview, never FREE) may read an automatic draft the monitor has published to members
 * (scripts/research/auto_dive.py: RESEARCH_DIVE_AUTO_PUBLISH_HOURS after it was ready, unless the owner held it). */
export function autoDiveMemberAllowed(member: PageMember, now = Date.now()) {
  return member.status === "signed-in" && member.testing !== true && proPageAllowed(member, now);
}
