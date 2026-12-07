"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { remembered } from "../pro-offer-card";
import { useMemberDisplay, useMemberSettled, useOwnerAccount, useResearchOwner } from "../member-display-provider";
import { ACCOUNT_HREF, JOIN_HREF, joinCurrency, joinPanelMode, joinPanelText, joinYearlyShown, joinYearlyState, type JoinCurrency } from "@/lib/research/pro-join";
import styles from "./join-panel.module.css";

function useJoin(ja: boolean) {
  const plan = useMemberDisplay(), settled = useMemberSettled(), ownerAccount = useOwnerAccount(), ownerRole = useResearchOwner();
  const [picked, setPicked] = useState<JoinCurrency | undefined>(undefined);
  useEffect(() => { const id = setTimeout(() => setPicked(remembered().currency), 0); return () => clearTimeout(id); }, []);
  const mode = joinPanelMode({ settled, plan: plan ?? null, ownerAccount, ownerRole });
  // Yearly eligibility (owner, Dec 7): asked only for a signed-in FREE member's sign-up; signed-out readers see the line at once,
  // and the owner's accounts are "member" here, never asked. A failed read shows the line.
  const signedInFree = mode === "join" && plan === "free";
  const [answer, setAnswer] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    if (!signedInFree) return;
    const controller = new AbortController();
    fetch("/api/research/account/contract", { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(r => r.ok ? r.json() : null).then(v => { if (!controller.signal.aborted) setAnswer(v ? joinYearlyShown(v) : null); })
      .catch(() => { if (!controller.signal.aborted) setAnswer(null); });
    return () => controller.abort();
  }, [signedInFree]);
  return { mode, yearly: joinYearlyState(plan ?? null, answer), text: joinPanelText(joinCurrency(picked, ja), ja) };
}

const Crown = () => <span className={styles.crown} aria-hidden="true">
  <svg width="20" height="17" viewBox="0 0 26 22" fill="none" stroke="#2a1d07" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"><path d="M3 18 L2 6 L8.5 11 L13 3 L17.5 11 L24 6 L23 18 Z" /></svg>
</span>;

/** The gold sign-up box on the right of the PRO feature tour (owner pack pc-3pages-1129, section 1): computers only, it stays in view
 * while the page scrolls. A PRO member (or the owner) sees 「PRO会員です」 and the way to the account page instead of the button. */
export function JoinPanel({ ja }: { ja: boolean }) {
  const { mode, yearly, text } = useJoin(ja);
  return <aside className={styles.panel} aria-label="Tech Phase PRO" data-mode={mode}>
    <p className={styles.head}><Crown /><span>Tech Phase <b>PRO</b></span></p>
    {mode === "join" && <>
      <p className={styles.price}><strong>{text.price}</strong><span>{text.unit}</span></p>
      {/* Not eligible for yearly, or the answer not in yet: the line keeps its place, unseen, so nothing below it moves. */}
      <p className={styles.yearly} style={yearly === "shown" ? undefined : { visibility: "hidden" }} aria-hidden={yearly === "shown" ? undefined : true} data-yearly={yearly}>{text.yearly}</p>
      <Link className={styles.button} href={JOIN_HREF} prefetch={false}>{text.start}</Link>
      <p className={styles.cancel}>{text.cancel}</p>
    </>}
    {mode === "member" && <>
      <p className={styles.member}>{text.member}</p>
      <Link className={styles.account} href={ACCOUNT_HREF} prefetch={false}>{text.account}</Link>
    </>}
  </aside>;
}

/** On a sample page the real PRO screen fills the width, so the same sign-up is a gold 「PROに申し込む」 at the right end of the top row
 * (owner pack pro-samples-pc-1129, item 4). Computers only; nothing for a PRO member. */
export function JoinButton({ ja }: { ja: boolean }) {
  const { mode, text } = useJoin(ja);
  if (mode !== "join") return null;
  return <Link className={styles.topButton} href={JOIN_HREF} prefetch={false}>{text.start}</Link>;
}
