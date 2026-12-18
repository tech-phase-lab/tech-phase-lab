import { isOwnerAccount } from "../membership/entitlements.ts";
import { proPageAllowed, type PageMember } from "../membership/pro-access.ts";
import release from "./deep-dive/release.json" with { type: "json" };

/** THE switch of the new 決算の深掘り (owner, Dec 18: members see nothing new before the owner has seen and approved it).
 * lib/research/deep-dive/release.json `proVisible`: false (now) shows the new section to the owner accounts only; true shows it to every PRO
 * member as well. The monitor may write the new content in production meanwhile; it never leaves the server for anyone else. */
export const DEEP_DIVE_PRO_VISIBLE: boolean = (release as { proVisible?: unknown }).proVisible === true;

/** Who gets the new section instead of today's 直近決算 + 決算の深掘り: the owner accounts (also before approval), never while the owner
 * previews FREE (owner, Dec 16: the FREE preview shows what a FREE member sees); every PRO member once the switch is on. */
export function deepDiveAllowed(member: PageMember, now = Date.now(), proVisible = DEEP_DIVE_PRO_VISIBLE): boolean {
  if (member.status !== "signed-in") return false;
  if (isOwnerAccount(member.userId) && member.testing !== true) return true;
  return proVisible && proPageAllowed(member, now);
}
