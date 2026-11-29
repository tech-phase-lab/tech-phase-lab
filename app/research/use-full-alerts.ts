"use client";
import { useEffect, useRef, useState } from "react";
import { needsFullReread, type AlertsAccess } from "@/lib/research/alerts-access";
import { useMemberDisplay, useMemberSettled, useOwnerAccount, useResearchOwner } from "./member-display-provider";

/** Whether this viewer sees the full 速報 data (PRO, the owner's accounts, or the owner role), as the 速報 page decides it,
 * and whether the membership check has settled. */
export function useFullAlertsView() {
  const plan = useMemberDisplay();
  const ownerAccount = useOwnerAccount();
  const ownerRole = useResearchOwner();
  const settled = useMemberSettled();
  return { full: plan === "pro" || ownerAccount || ownerRole, settled };
}

/** PRO audit, Nov 29 (follow-up): the home band, the home news list and the 速報 dot read /api/research/news and
 * /api/research/company-wire too, often from the page's first script, before the sign-in has been renewed, so a PRO member got the
 * FREE answer there as on 速報. `note(access)` records which view an answer carried (the X-Tech-Alerts-Access header); once full access
 * is confirmed, `reread` is called again for a FREE answer, after 0 s, 1 s and 2 s at most (needsFullReread). */
export function useFullReread(reread: () => void) {
  const { full, settled } = useFullAlertsView();
  const [served, setServed] = useState<{ access: AlertsAccess | null; seq: number }>({ access: null, seq: 0 });
  const rereads = useRef(0);
  const latest = useRef(reread);
  useEffect(() => { latest.current = reread; });
  useEffect(() => {
    if (!needsFullReread(full, settled, served.access, rereads.current)) return;
    rereads.current += 1;
    const timer = setTimeout(() => latest.current(), (rereads.current - 1) * 1_000);
    return () => clearTimeout(timer);
  }, [full, settled, served]);
  return (access: AlertsAccess | null) => {
    if (access === "full") rereads.current = 0;
    setServed(previous => ({ access, seq: previous.seq + 1 }));
  };
}
