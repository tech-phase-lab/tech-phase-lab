"use client";
import { useMemberDisplay, useOwnerAccount, useResearchOwner } from "../member-display-provider";

/** PRO, the owner's account or the owner's role: the whole real-time list on ハイテク速報. Anyone else sees the FREE version (30 minutes
 * behind, the latest five). The FREE line under the title (screen.tsx) asks the same question as the page's own `full` (flash-page.tsx), so the line
 * shows exactly when the list is cut (owner pack free-note-1202). */
export function useFullAlerts() {
  const memberPlan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const ownerRole = useResearchOwner();
  const full = memberPlan === "pro" || ownerAccount || ownerRole;
  return full;
}
