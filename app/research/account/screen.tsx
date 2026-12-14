"use client";
import { AuthenticateWithRedirectCallback, SignIn, SignUp, useAuth } from "@clerk/nextjs";
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { recoverMember } from "@/lib/research/member-recovery";
import { useIdentityRefresh, useIdentityWordingReady } from "../identity-provider";
import { readAccountReturn } from "@/lib/research/account-return";
import AccountView from "./account-view";
import { prefetchAccountData } from "./account-data";
import styles from "./styles.module.css";
import accountStyles from "./account.module.css";
import ProOfferCard from "../pro-offer-card";
import { FreeCard, ProFeatures } from "../plan-cards";
/** The pageshow that ends this page's own first load (not a back/forward-cache restore): the reads have just started, so it is not
 * a return (the same rule as firstLoadPageshow in lib/research/page-activity.ts; kept here so this file needs no new import). */
const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;
const subscribeReturn = () => () => {};
// After a member deletes their account the screen only waits for the sign-out and the move to the home page (owner, Dec 6:
// a membership/sign-in message flashed there). The deletion sets this flag and sends the event; the screen then shows nothing.
const LEAVING_EVENT = "tech-phase:account-leaving";
const subscribeLeaving = (notify: () => void) => { window.addEventListener(LEAVING_EVENT, notify); return () => window.removeEventListener(LEAVING_EVENT, notify); };
const leavingSnapshot = () => (window as { techPhaseAccountLeaving?: boolean }).techPhaseAccountLeaving === true;
function returnSnapshot() {
  try { return readAccountReturn(window.sessionStorage); } catch { return "/research/account"; }
}
const upgradeSnapshot = () => new URLSearchParams(window.location.search).get("upgrade") === "1";
function useUpgradeFirst() { return useSyncExternalStore(subscribeReturn, upgradeSnapshot, () => false); }
function useAccountReturn() { return useSyncExternalStore<string | null>(subscribeReturn, returnSnapshot, () => null); }
function AccountUnavailable() {
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  return <ResearchToolShell lang={lang} setLang={setLang} eyebrow="MY ACCOUNT" title={ja ? "マイアカウント" : "My account"} description="">
    <section className={styles.card} role="alert">
      <h2>{ja ? "会員機能に接続できませんでした" : "We couldn’t load your account"}</h2>
      <p>{ja ? "時間をおいて、もう一度お試しください。" : "Please wait a moment and try again."}</p>
      <button type="button" onClick={() => window.location.reload()}>{ja ? "再読み込み" : "Reload"}</button>
      <Link href="/research">{ja ? "ホームへ戻る" : "Back to home"}</Link>
    </section>
  </ResearchToolShell>;
}
/** PRO without logging in: the sheet rows for a signed-out buyer (lib/membership/pro-guest.ts proGuestRows), decided on the server. */
type GuestCheckout = { card: boolean; bank: boolean };
type Member = { adminMfaRequired?: boolean; accessExpiresAt?: number; status: string; plan: string; isAdmin: boolean; ownerMode: boolean; ownerAccount?: boolean; canTest: boolean; testing: boolean };
function AccountContent({ status, plan, signingUp = false, initialMember, billingAvailable = false, cardAvailable = false, bankAvailable = false, guestCheckout = null, initialProfile = null, view = "account" }: { initialProfile?: unknown; status: string; plan: string; signingUp?: boolean; initialMember?: Member; billingAvailable?: boolean; cardAvailable?: boolean; bankAvailable?: boolean; guestCheckout?: GuestCheckout | null; view?: "account" | "pro" }) {
  const [lang, setLang] = useResearchLanguage(); const ja = lang === "ja";
  const { isLoaded, isSignedIn } = useAuth();
  const remembered = useAccountReturn();
  // The PRO page (/research/pro) signs in with the same form and comes back to itself.
  const returnTo = view === "pro" && remembered === "/research/account" ? "/research/pro" : remembered;
  const [verifiedMember, setMember] = useState(initialMember ?? {status, plan, isAdmin: false, ownerMode: false, canTest: false, testing: false});
  // Server hints may be signed-out while Clerk JS is still starting. Do not renew
  // a nonexistent session or replace the sign-in form with a membership error.
  const member: Member = isLoaded && isSignedIn === false
    ? {status:"signed-out",plan:"free",isAdmin:false,ownerMode:false,canTest:false,testing:false}
    : verifiedMember;
  const refreshIdentity = useIdentityRefresh();
  const wordingReady = useIdentityWordingReady();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const controller = new AbortController();
    recoverMember(refreshIdentity, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), true)
      .then(({ response, member }) => { if (!response.ok || (isSignedIn && member.status === "signed-out")) throw new Error("membership"); return member; })
      .then(value => { if (!controller.signal.aborted) setMember(value); })
      .catch(error => { if (!controller.signal.aborted && error.name !== "AbortError") setMember({status:"unavailable",plan:"",isAdmin:false,ownerMode:false,canTest:false,testing:false}); });
    return () => controller.abort();
  }, [isLoaded, isSignedIn, retry, initialMember, refreshIdentity]);
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let lastResume = 0;
    const refresh = () => setRetry(value => value + 1);
    const resume = (event?: Event) => {
      // The first load's own pageshow is not a return: the membership read above has just started.
      if (firstLoadPageshow(event) || document.visibilityState !== "visible" || Date.now() - lastResume < 1000) return;
      lastResume = Date.now(); refresh();
    };
    // Re-read the server at expiry instead of retaining an old PRO account card.
    const expiry = member.plan === "pro" && !member.ownerMode && Number.isFinite(member.accessExpiresAt)
      ? setTimeout(refresh, Math.max(1000, Math.min(member.accessExpiresAt! - Date.now(), 2_147_483_647)))
      : undefined;
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    window.addEventListener("tech-phase:membership-changed", refresh);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearTimeout(expiry);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("tech-phase:membership-changed", refresh);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [isLoaded, isSignedIn, member.plan, member.ownerMode, member.accessExpiresAt]);
  const upgradeFirst = useUpgradeFirst();
  const leaving = useSyncExternalStore(subscribeLeaving, leavingSnapshot, () => false);
  // The account was just deleted: nothing but the empty placeholder until the move to the home page (owner, Dec 6).
  if (leaving) return <ResearchToolShell showHeading={false} lang={lang} setLang={setLang} title={ja ? "アカウント" : "Account"} description=""><div className={styles.placeholder} aria-busy="true" /></ResearchToolShell>;
  // The redesigned account screen (canvas A1-A11) replaces the old signed-in card.
  // The server already knows this reader is signed in, so the screen (and its data requests, which need only the cookie) does not wait for the sign-in SDK to load.
  if (member.status === "signed-in" && (!isLoaded || isSignedIn)) return <ResearchToolShell showHeading={false} lang={lang} setLang={setLang} title={view === "pro" ? "Tech Phase PRO" : ja ? "アカウント" : "Account"} description="">
    <AccountView ja={ja} initialProfile={initialProfile} member={member} billingAvailable={billingAvailable} cardAvailable={cardAvailable} bankAvailable={bankAvailable} upgradeFirst={upgradeFirst} view={view} onRecheck={() => setRetry(value => value + 1)} />
  </ResearchToolShell>;
  // The PRO page for signed-out readers (owner pack pro-page-flash-1204): the PRO card on top (its button signs in first, then comes
  // back here), the FREE card under it, as on the old plan page. The card's crown and name are the heading; the h1 is for screen readers.
  if (view === "pro" && member.status === "signed-out" && !(isLoaded && isSignedIn)) return <ResearchToolShell showHeading={false} lang={lang} setLang={setLang} title="Tech Phase PRO" description="">
    <div className={accountStyles.page}><h1 className={accountStyles.srOnly}>Tech Phase PRO</h1>
      {/* PRO without logging in (owner, Dec 12): with guestCheckout the same 「申し込む」 opens お支払い方法 (e-mail step first). */}
      <div className={accountStyles.plans}><ProOfferCard ja={ja} signInHref="/research/account" guest={guestCheckout ?? undefined}><ProFeatures ja={ja} /></ProOfferCard><FreeCard ja={ja} /></div>
    </div>
  </ResearchToolShell>;
  // Between finishing the sign-in code and the redirect the screen only waits: show nothing (no empty framed card).
  const waiting = member.status !== "unavailable" && (!isLoaded || returnTo === null || (isSignedIn && member.status === "signed-out")) && member.status !== "signed-in";
  // The PRO page has no visible heading over its card (owner pack pro-page-flash-1204): one h1 for screen readers only.
  const content = <ResearchToolShell lang={lang} setLang={setLang} showHeading={view !== "pro"} eyebrow="MY ACCOUNT" title={view === "pro" ? "Tech Phase PRO" : ja ? "マイアカウント" : "My account"} description="">
    {view === "pro" && <h1 className={accountStyles.srOnly}>Tech Phase PRO</h1>}
    {waiting ? <div className={styles.placeholder} aria-busy="true" aria-label={ja ? "ログイン画面を準備しています" : "Loading sign-in"} /> : <section className={styles.card}>
      {member.status === "unavailable" ? <><h2>{ja ? "会員情報を確認できませんでした" : "Could not verify your membership"}</h2><p>{ja ? "時間をおいて、もう一度お試しください。" : "Please wait a moment and try again."}</p><button onClick={() => setRetry(value => value + 1)}>{ja ? "再確認" : "Try again"}</button><Link href="/research">{ja ? "ホームへ戻る" : "Back to home"}</Link></> : (!isLoaded || !wordingReady || returnTo === null || (isSignedIn && member.status === "signed-out")) && member.status !== "signed-in" ? <div className={styles.placeholder} aria-busy="true" aria-label={ja ? "ログイン画面を準備しています" : "Loading sign-in"} /> : member.status === "signed-out" ? (signingUp ? <SignUp routing="hash" signInUrl="/research/account" forceRedirectUrl={returnTo ?? "/research/account"} /> : <SignIn routing="hash" signUpUrl="/research/account/sign-up" forceRedirectUrl={returnTo ?? "/research/account"} />) : null}
    </section>}
  </ResearchToolShell>;
  return content;
}

function subscribeCallbackRoute(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}
function isCallbackRoute() {
  // Match only the route, never parse, log, or rewrite OAuth credentials.
  return /^#\/sso-callback(?:[?#]|$)/.test(window.location.hash);
}
function AccountCallback() {
  const returnTo = useAccountReturn();
  const [lang] = useResearchLanguage();
  return <>
    <p role="status">{lang === "ja" ? "ログインを完了しています…" : "Completing sign-in…"}</p>
    {returnTo !== null && <AuthenticateWithRedirectCallback
      signInUrl="/research/account"
      signUpUrl="/research/account/sign-up"
      signInForceRedirectUrl={returnTo}
      signUpForceRedirectUrl={returnTo}
    />}
  </>;
}

export default function AccountScreen(props: {initialProfile?:unknown; status:string; plan:string; signingUp?:boolean; initialMember?:Member; billingAvailable?:boolean; cardAvailable?:boolean; bankAvailable?:boolean; guestCheckout?:GuestCheckout|null; view?:"account"|"pro"}) {
  const callback = useSyncExternalStore(subscribeCallbackRoute, isCallbackRoute, () => false);
  // Signed in per the server: ask for the contract and RESOLUTE now, not after the screen has mounted.
  if (props.status === "signed-in") prefetchAccountData();
  // Handle the OAuth return independently of the SignIn widget's hash router.
  // In particular, a nested return fragment must not leave an empty Clerk card.
  if (callback) return <AccountCallback />;
  if (props.status === "unavailable") return <AccountUnavailable />;
  return <AccountContent {...props} />;
}
