"use client";
import { createContext, startTransition, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

import { memberHintFresh, writeMemberHintCookie, type FirstMemberView } from "@/lib/research/member-first-paint";

import { recoverMember } from "@/lib/research/member-recovery";
import { useIdentityRefresh } from "./identity-provider";
/** The pageshow that ends this page's own first load (not a back/forward-cache restore): the reads have just started, so it is not
 * a return (the same rule as firstLoadPageshow in lib/research/page-activity.ts; kept here so this file needs no new import). */
const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;

type InitialDisplay = { plan: "free" | "pro"; owner: boolean; ownerMode: boolean; ownerAccount?: boolean; accessExpiresAt: number; verifiedAt?: number };
type DisplayPlan = "free" | "pro" | null;
// Presentation hint only (APIs still verify server-side): the last verified paid state lets the header and
// RIZEL'S DESK render at once on the next open; the real check below confirms or clears it.
const HINT_KEY = "tech-phase:member-hint";
function readHint(): InitialDisplay | null {
  try {
    const hint = JSON.parse(window.localStorage.getItem(HINT_KEY) ?? "null") as InitialDisplay | null;
    return (hint?.plan === "pro" || hint?.ownerAccount === true) && Number.isFinite(hint.accessExpiresAt) && hint.accessExpiresAt > Date.now() ? hint : null;
  } catch { return null; }
}
const LAST_VIEW_PREFIX = "tech-phase:last-view:";
function forgetLastViews() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) { const k = window.localStorage.key(i); if (k?.startsWith(LAST_VIEW_PREFIX)) keys.push(k); }
    keys.forEach(k => window.localStorage.removeItem(k));
  } catch { /* storage may be blocked */ }
}
function writeHint(hint: InitialDisplay | null) {
  try { if (hint) window.localStorage.setItem(HINT_KEY, JSON.stringify(hint)); else window.localStorage.removeItem(HINT_KEY); } catch { /* storage may be blocked */ }
  // The server reads the same hint from a cookie to draw the next page as this member (lib/research/member-first-paint.ts).
  writeMemberHintCookie(hint && (hint.plan === "pro" || hint.ownerAccount === true) ? { ...hint, ownerAccount: hint.ownerAccount === true } : null);
  // The news pages' kept PRO views go with the hint (lib/research/member-last-view.ts, same key prefix).
  if (!hint) forgetLastViews();
  showHint(hint);
}
/** Keeps <html data-member-hint> (set before the first paint by member-hint-boot) in step with the stored hint: put back if React
 * ever re-creates <html> (which drops its attributes), and taken away once the hint is cleared. */
function showHint(hint: InitialDisplay | null) {
  try {
    const value = hint?.ownerAccount === true ? "owner" : hint?.plan === "pro" ? "pro" : "";
    if (value) document.documentElement.dataset.memberHint = value; else delete document.documentElement.dataset.memberHint;
    if (value && memberHintFresh(hint)) document.documentElement.dataset.memberChecked = "1"; else delete document.documentElement.dataset.memberChecked;
  } catch { /* no document */ }
}
/** Signing out on this device: the remembered owner/PRO header goes with it. */
export function forgetMemberHint() { writeHint(null); }
const MemberDisplay = createContext<DisplayPlan>(null);
const ResearchOwner = createContext(false);
const OwnerMode = createContext(false);
const OwnerAccount = createContext(false);
const MemberSettled = createContext(false);
const MemberVerified = createContext(false);
/** "card-failed" while a failed card charge awaits ROBOT PAYMENT's retry (server-decided, from the billing ledger). */
const PaymentNotice = createContext<"card-failed" | null>(null);
/** In-memory presentation state only. Every protected API still verifies membership server-side. */
export function MemberDisplayProvider({ children, initial, first }: { children: ReactNode; initial?: InitialDisplay; first?: FirstMemberView }) {
  const refreshIdentity = useIdentityRefresh();
  // What the server already knew from cookies (lib/research/member-first-paint.ts): a remembered PRO/owner display is drawn at once, the
  // same as the stored hint below would after hydration, and a visitor with no session at all is drawn signed out at once, so pages go
  // straight to their final form instead of 「会員情報を確認中…」 first. The home screen keeps its own start-up (owner, Dec 8).
  const pathname = usePathname();
  const opening = initial || pathname === "/research" ? null : first ?? null;
  const openSeed = opening?.kind === "remembered" ? opening.display : undefined;
  const [plan, setPlanNow] = useState<DisplayPlan>(initial?.plan ?? openSeed?.plan ?? null);
  // The owner's special access shows only while the owner is actually on PRO: previewing FREE must look exactly like FREE (owner, Nov 12).
  const [owner, setOwnerNow] = useState(initial ? initial.owner && initial.plan === "pro" : openSeed ? openSeed.owner && openSeed.plan === "pro" : false);
  const [ownerMode, setOwnerModeNow] = useState(initial?.ownerMode ?? openSeed?.ownerMode ?? false);
  const [ownerAccount, setOwnerAccountNow] = useState(initial?.ownerAccount ?? openSeed?.ownerAccount ?? false);
  // Owner, Oct 10: the app must not open on FREE before the check answers. A visitor with no session is not a FREE member: the
  // signed-out view is what the check would answer for them.
  const [settled, setSettledNow] = useState(initial !== undefined || opening !== null);
  // True once the membership is known to be current. A remembered display (the hint, or the cookie the server drew from) can be out of
  // date: the owner's device still remembered the owner view after the account was switched to the FREE view on another device, so
  // RIZEL'S DESK drew the post box with its 「0 / 6,000」 counter and the header 「Owner」, and took them away when the check answered
  // (owner, Dec 18). A memory the check confirmed within the hour counts as current, so the owner's usual opening is drawn at once
  // (member-first-paint.ts, MEMBER_HINT_FRESH_MS; decided on the server for the first paint); an older one waits for this page's check.
  const [verified, setVerifiedNow] = useState(initial !== undefined || openSeed?.fresh === true);
  const [paymentNotice, setPaymentNoticeNow] = useState<"card-failed" | null>(null);
  // What the page opened with stays fixed (moving to another page later does not change it).
  const [boot] = useState(opening);
  const seed = boot?.kind === "remembered" ? boot.display : undefined;
  useEffect(() => {
    // Every display change is a transition: a change that reached a part of the page still hydrating made React throw that part's server
    // HTML away and show the full-screen loading mark until it was drawn again (a PRO member saw page → loading mark → page; owner, Dec 8).
    // As a transition, React finishes hydrating first and the page changes in place.
    const later = <T,>(set: (value: T) => void) => (value: T) => startTransition(() => set(value));
    const setPlan = later(setPlanNow), setOwner = later(setOwnerNow), setOwnerMode = later(setOwnerModeNow), setOwnerAccount = later(setOwnerAccountNow);
    const setSettled = later(setSettledNow), setPaymentNotice = later(setPaymentNoticeNow);
    const setVerified = later(setVerifiedNow);
    let active = true, generation = 0, lastChecked = 0;
    let request: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0, signedOutAnswers = 0;
    // True while the header shows a remembered or verified owner/PRO state; a transient bad answer (service waking, session still
    // restoring at startup or after the app comes back from the background) must not blank it or throw the hint away. Only a
    // repeated answer does. A single signed-out answer on resume had cleared the hint, so the next cold start opened without the
    // reload ring and the 「運営者」 label until the check answered (owner, Nov 18).
    let remembered = seed !== undefined;
    function retrySoon() {
      if (retries++ < 3) retryTimer = setTimeout(() => { void check(true, true, true); }, 2_000);
    }
    let expiry: ReturnType<typeof setTimeout> | undefined;
    async function check(force = false, resume = false, keepDisplay = false) {
      // focus, pageshow and visibilitychange can arrive together on resume.
      // Reuse the running verification instead of aborting/restarting it.
      if (!force && request && !request.signal.aborted) return;
      if (!force && Date.now() - lastChecked < (resume ? 1_000 : 30_000)) return;
      clearTimeout(retryTimer);
      lastChecked = Date.now(); const current = ++generation;
      request?.abort(); request = new AbortController(); const signal = request.signal;
      if (force && !(keepDisplay && remembered)) { setPlan(null); setOwner(false); setOwnerMode(false); setOwnerAccount(false); setSettled(false); setVerified(false); }
      try {
        const { response, member } = await recoverMember(refreshIdentity, AbortSignal.any([signal, AbortSignal.timeout(10000)]), resume || force);
        if (!active || signal.aborted || current !== generation) return;
        clearTimeout(expiry);
        setSettled(true);
        if (remembered && (!response.ok || member.status === "unavailable" || (member.status === "signed-out" && ++signedOutAnswers < 3))) { retrySoon(); return; }
        if (!response.ok || member.status === "unavailable") { setPlan(null); setOwner(false); setOwnerMode(false); setOwnerAccount(false); retrySoon(); return; }
        retries = 0; signedOutAnswers = 0;
        setVerified(true);
        const pro = member.status === "signed-in" && member.plan === "pro" && Number.isFinite(member.accessExpiresAt) && member.accessExpiresAt > Date.now();
        setOwner(member.status === "signed-in" && member.isAdmin === true && pro);
        setOwnerMode(member.status === "signed-in" && member.isAdmin === true && member.ownerMode === true);
        // Server-decided: only the approved owner account (never an admin role).
        setOwnerAccount(member.status === "signed-in" && member.ownerAccount === true);
        // A signed-out or restoring session is not a verified FREE membership.
        setPlan(member.status === "signed-in" ? (pro ? "pro" : "free") : null);
        setPaymentNotice(member.status === "signed-in" && member.paymentNotice === "card-failed" ? "card-failed" : null);
        // The owner account's live access window is only about an hour (and it may read as a member without a paid plan),
        // so its display hint keeps its own 7-day life instead of the server's access time.
        const ownerHint = member.status === "signed-in" && member.ownerAccount === true;
        remembered = pro || ownerHint;
        writeHint(pro || ownerHint ? { plan: pro ? "pro" : "free", owner: member.isAdmin === true, ownerMode: member.ownerMode === true, ownerAccount: ownerHint, accessExpiresAt: ownerHint ? Math.max(pro ? member.accessExpiresAt : 0, Date.now() + 7 * 24 * 3_600_000) : member.accessExpiresAt, verifiedAt: Date.now() } : null);
        if (pro) expiry = setTimeout(() => { setPlan(null); void check(true); }, Math.min(member.accessExpiresAt - Date.now(), 2147483647));
      } catch (error) { if (error instanceof Error && error.message === "identity-loading") return; if (active && !signal.aborted && current === generation) { if (remembered) { retrySoon(); return; } setSettled(true); setPlan(null); setOwner(false); setOwnerMode(false); setOwnerAccount(false); retrySoon(); } }
      finally { if (current === generation) request = null; }
    }
    const changed = () => { retries = 0; remembered = false; void check(true); };
    const reconnected = () => { retries = 0; void check(true, true, true); };
    // The first load's own pageshow is not a return (the check below has just started).
    const focused = (event?: Event) => { if (!firstLoadPageshow(event) && document.visibilityState === "visible") void check(false, true); };
    const periodic = () => { if (document.visibilityState === "visible") void check(); };
    if (seed?.plan === "pro") expiry = setTimeout(() => { setPlan(null); void check(true); }, Math.max(0, Math.min(seed.accessExpiresAt - Date.now(), 2147483647)));
    if (initial?.plan === "pro") expiry = setTimeout(() => { setPlan(null); void check(true); }, Math.max(0, Math.min(initial.accessExpiresAt - Date.now(), 2147483647)));
    const hint = initial ? null : readHint();
    if (hint) {
      remembered = true;
      showHint(hint);
      setPlan(hint.plan); setOwner(hint.owner && hint.plan === "pro"); setOwnerMode(hint.ownerMode); setOwnerAccount(hint.ownerAccount === true); setSettled(true);
      if (memberHintFresh(hint)) setVerified(true);
      if (hint.plan === "pro") expiry = setTimeout(() => { setPlan(null); void check(true); }, Math.max(0, Math.min(hint.accessExpiresAt - Date.now(), 2147483647)));
    }
    void check(); const timer = setInterval(periodic, 60_000);
    window.addEventListener("tech-phase:membership-changed", changed);
    window.addEventListener("focus", focused);
    window.addEventListener("online", reconnected);
    document.addEventListener("visibilitychange", focused);
    window.addEventListener("pageshow", focused);
    return () => { active = false; request?.abort(); clearTimeout(expiry); clearTimeout(retryTimer); clearInterval(timer); window.removeEventListener("online", reconnected); window.removeEventListener("tech-phase:membership-changed", changed); window.removeEventListener("focus", focused); document.removeEventListener("visibilitychange", focused); window.removeEventListener("pageshow", focused); };
  }, [initial, seed, refreshIdentity]);
  return <MemberDisplay.Provider value={plan}><ResearchOwner.Provider value={owner}><OwnerMode.Provider value={ownerMode}><OwnerAccount.Provider value={ownerAccount}><MemberSettled.Provider value={settled}><MemberVerified.Provider value={verified}><PaymentNotice.Provider value={paymentNotice}>{children}</PaymentNotice.Provider></MemberVerified.Provider></MemberSettled.Provider></OwnerAccount.Provider></OwnerMode.Provider></ResearchOwner.Provider></MemberDisplay.Provider>;
}
export function useMemberDisplay() { return useContext(MemberDisplay); }
export function useResearchOwner() { return useContext(ResearchOwner); }
export function useOwnerMode() { return useContext(OwnerMode); }
/** True only for the approved owner account (header "運営者/Owner" label). */
export function useOwnerAccount() { return useContext(OwnerAccount); }
/** False while the first membership check is still running (header shows no plan yet). */
export function useMemberSettled() { return useContext(MemberSettled); }
/** True once this page's own membership check has answered; false while only a remembered display is shown (presentation only). */
export function useMemberVerified() { return useContext(MemberVerified); }
/** "card-failed" while the member's card payment failed and awaits its retry; null otherwise. */
export function usePaymentNotice() { return useContext(PaymentNotice); }
