"use client";
import Link from "next/link";
import { useClerk } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useIdentityRefresh } from "../identity-provider";
import { forgetMemberHint } from "../member-display-provider";
import Crown from "./crown";
import { INITIAL, tileBackground, tileById } from "./avatars";
import { AvatarSheet, ContactSheet, SUPPORT_EMAIL, DeleteAccountSheet, LogoutSheet, NameSheet, logoutGold, hintPaypalSdk, preloadPaypal, readPaypalClient, rememberedPaypalClient, startBankCheckout, startCardCheckout, startCheckout, startPaypalButtonCheckout, type Mode } from "./account-sheets";
import { dayLabel, untilLabel } from "./billing/billing-data";
import ProOfferCard, { remembered, rememberOffer } from "../pro-offer-card";
import { carriedConsent } from "@/lib/legal/consent";
import { RESOLUTE_RENEWAL_STOP_NOTE } from "../../legal/agree-button";
import { FreeCard, ProFeatures } from "../plan-cards";
import { contractComplete, formatAmount, freeMayCheckout, formatDay, maskEmail, getJson, patchProfile, readContract, readProfile, readResoluteRenewal, rpFormUrl, type Contract, type Profile, type ResoluteRenewal } from "./account-data";
import styles from "./account.module.css";
import CopyButton from "./copy-button";
import Phrases from "../phrases";
/** The pageshow that ends this page's own first load (not a back/forward-cache restore): the reads have just started, so it is not
 * a return (the same rule as firstLoadPageshow in lib/research/page-activity.ts; kept here so this file needs no new import). */
const firstLoadPageshow = (event?: Event) => event?.type === "pageshow" && (event as PageTransitionEvent).persisted === false;

export type Member = { adminMfaRequired?: boolean; accessExpiresAt?: number; status: string; plan: string; isAdmin: boolean; ownerMode: boolean; ownerAccount?: boolean; canTest: boolean; testing: boolean };
type ViewAs = "owner" | "free" | "pro";

const ico = (d: ReactNode, color = "#a9b6c6", size = 18) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  user: ico(<><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>),
  mail: ico(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>),
  bell: ico(<><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z" /><path d="M10 21h4" /></>),
  key: ico(<><circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l3 3M14 9l2 2" /></>),
  shield: ico(<><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2.2 2.2L15.5 10" /></>),
  out: ico(<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />),
  doc: ico(<><path d="M7 3h8l4 4v14H7z" /><path d="M15 3v4h4M10 12h6M10 16h6" /></>),
  lock: ico(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  trash: ico(<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6" />, "#e5838c"),
  anchor: ico(<><circle cx="12" cy="5" r="2.2" /><path d="M12 7.2V21M7 11h10M5 15c0 3 3 6 7 6s7-3 7-6" /></>, "#f0b27c", 22),
  ext: ico(<path d="M14 5h5v5M19 5l-8 8M18 14v5H5V6h5" />, "#e7c982", 15),
  tick: ico(<path d="M5 12l5 5 9-10" />, "#e7c982", 16),
  plus: ico(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.7-3.6 3.2-5.5 6.5-5.5M17 14v6M14 17h6" /></>, "#e7c982"),
  feed: ico(<path d="M4 7h16M4 12h10M4 17h7" />, "#e7c982"),
  pencil: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#c9d3df" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z" /><path d="M14 7l3 3" /></svg>,
  seal: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#2a1f05" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" /><path d="M12 7.6l3.6 4-3.6 5-3.6-5z" /></svg>,
};
const lockMark = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#5d6c80" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
const chev = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5d6c80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>;


// RESOLUTE automatic renewal (owner, Nov 19): shown only when the member has a saved-PayPal renewal plan; stop anytime.
type AutoRenewal = ResoluteRenewal;
type Resolute = { state: "loading" } | { state: "unknown" } | { state: "none" } | { state: "bought"; alertsUntil: string | null };
type ContractState = { state: "loading" } | { state: "unknown" } | { state: "ok"; value: Contract };
type ProfileState = { state: "loading" } | { state: "error" } | { state: "ok"; value: Profile };

// "Turn on two-step verification" nudge: hidden for 14 days after the reader closes it (this device only).
const NUDGE_KEY = "tech-phase:two-step-nudge-until";
const nudgeListeners = new Set<() => void>();
const subscribeNudge = (notify: () => void) => { nudgeListeners.add(notify); return () => { nudgeListeners.delete(notify); }; };
const nudgeSnapshot = () => { try { return Number(localStorage.getItem(NUDGE_KEY)) > Date.now() ? "hidden" : "shown"; } catch { return "shown"; } };
function closeNudge() { try { localStorage.setItem(NUDGE_KEY, String(Date.now() + 14 * 86_400_000)); } catch { /* optional */ } nudgeListeners.forEach(listener => listener()); }

/** view "pro": the PRO page (/research/pro, owner pack account-compact-1203) shows only the PRO plan card (the full sign-up card for
 * FREE readers, the subscribed card for members); the account page shows a compact card that links there. */
export default function AccountView({ ja, member, billingAvailable, cardAvailable = false, bankAvailable = false, onRecheck, initialProfile = null, view = "account" }: { ja: boolean; initialProfile?: unknown; member: Member; billingAvailable: boolean; cardAvailable?: boolean; bankAvailable?: boolean; upgradeFirst: boolean; onRecheck: () => void; view?: "account" | "pro" }) {
  const t = (a: string, b: string) => ja ? a : b;
  const clerk = useClerk();
  const refresh = useIdentityRefresh();
  const owner = member.isAdmin && (member.ownerMode || member.testing);
  const savedView: ViewAs = member.testing ? (member.plan === "pro" ? "pro" : "free") : "owner";
  // The screen follows the tap at once; the server save and the membership refresh finish behind it.
  const [pendingView, setPendingView] = useState<ViewAs | null>(null);
  const viewAs = pendingView ?? savedView;
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState(false);
  useEffect(() => {
    if (pendingView === null || pendingView !== savedView) return;
    const id = setTimeout(() => setPendingView(null), 0);
    return () => clearTimeout(id);
  }, [pendingView, savedView]);
  async function changeView(value: ViewAs) {
    if (switching || value === viewAs) return;
    setSwitching(true); setSwitchError(false); setPendingView(value);
    try {
      const result = await fetch("/api/research/member/preview", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: value === "owner" ? "restore" : value }), signal: AbortSignal.timeout(15000) });
      if (!result.ok) throw Error("switch-failed");
      try { localStorage.removeItem("tech-phase:member-hint"); localStorage.removeItem("tech-phase:owner-view-as"); localStorage.removeItem("tech-phase:resolute-bar-state:v1"); } catch { /* optional display hints */ }
      // No page reload: the header, the menu and this screen listen for this and re-read the membership themselves.
      window.dispatchEvent(new Event("tech-phase:membership-changed"));
      // The remembered RESOLUTE answer belongs to the previous view: the entry and the bottom bar ask again.
      window.dispatchEvent(new Event("tech-phase:resolute-bar"));
      setSwitching(false);
      // If the membership read never confirms the change, fall back to what the server says.
      setTimeout(() => setPendingView(null), 8000);
    } catch { setPendingView(null); setSwitchError(true); setSwitching(false); }
  }
  const preview = owner && viewAs !== "owner";
  const mode: Mode | null = billingAvailable ? "live" : member.canTest ? "sandbox" : null;
  const [profile, setProfile] = useState<ProfileState>(() => { try { return initialProfile ? { state: "ok", value: readProfile(initialProfile) } : { state: "loading" }; } catch { return { state: "loading" }; } });
  const [contract, setContract] = useState<ContractState>({ state: "loading" });
  const [resolute, setResolute] = useState<Resolute>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [renewal, setRenewal] = useState<AutoRenewal>(null);
  const [renewalBusy, setRenewalBusy] = useState(false);
  const [sheet, setSheet] = useState<"" | "avatar" | "name" | "delete" | "resume" | "contact" | "logout">("");
  const [checkout, setCheckout] = useState<{ busy: boolean; error: "" | "failed" | "existing" }>({ busy: false, error: "" });
  // PayPal's own button in お支払い方法 (owner, Dec 8: PayPal log-in only, no guest card): the public client id of the app that creates
  // the subscriptions, read from the billing service. "none" (an older billing service, or the read failed): PayPal goes on as before.
  const [paypalClient, setPaypalClient] = useState<string | null>(null);
  useEffect(() => {
    if (!mode) return;
    const controller = new AbortController();
    // PayPal's script starts downloading now with the id this device last saw; the button waits for the fresh id below.
    const known = rememberedPaypalClient(mode);
    if (known) hintPaypalSdk(known);
    readPaypalClient(mode, controller.signal)
      .then(value => { if (!controller.signal.aborted) setPaypalClient(value); })
      .catch(() => { if (!controller.signal.aborted) setPaypalClient("none"); });
    return () => controller.abort();
  }, [mode]);
  const paypalClientId = paypalClient && paypalClient !== "none" ? paypalClient : undefined;
  // Load PayPal's script before 「申し込む」, so the button is there when お支払い方法 opens.
  useEffect(() => { if (paypalClientId) preloadPaypal(paypalClientId); }, [paypalClientId]);
  const [openSheetAt, setOpenSheetAt] = useState<string | null>(null);
  // Card payment (ROBOT PAYMENT) is offered only when the server says so for this member (flag, audience, owner accounts). The server
  // decides it before sending the page (render.tsx), so the card never shows the PayPal-only button first (owner pack pro-page-flash-1204).

  useEffect(() => {
    const controller = new AbortController();
    getJson("/api/research/account/profile", controller.signal)
      .then(value => { if (!controller.signal.aborted) setProfile({ state: "ok", value: readProfile(value) }); })
      .catch(() => { if (!controller.signal.aborted) setProfile(prev => prev.state === "ok" ? prev : { state: "error" }); });
    return () => controller.abort();
  }, [tick]);
  useEffect(() => {
    const controller = new AbortController();
    getJson("/api/research/account/contract", controller.signal)
      .then(value => { if (!controller.signal.aborted) setContract({ state: "ok", value: readContract(value) }); })
      .catch(() => { if (!controller.signal.aborted) setContract({ state: "unknown" }); });
    return () => controller.abort();
  }, [owner, tick]);
  useEffect(() => {
    if (owner) return;
    const controller = new AbortController();
    getJson("/api/resolute/entitlements", controller.signal)
      .then(value => {
        const use = value?.use?.status, alerts = value?.alerts;
        if (typeof use !== "string") throw new Error("entitlements");
        if (!controller.signal.aborted) setResolute(use === "active" ? { state: "bought", alertsUntil: alerts?.status === "active" && typeof alerts.expiresAt === "string" ? alerts.expiresAt : null } : use === "missing" ? { state: "none" } : { state: "unknown" });
      })
      .catch(() => { if (!controller.signal.aborted) setResolute({ state: "unknown" }); });
    return () => controller.abort();
  }, [owner, tick]);
  useEffect(() => {
    if (owner || resolute.state !== "bought") return;
    const controller = new AbortController();
    // 503/404 (feature off, no plan, payments closed) simply hides the row.
    getJson("/api/resolute/live-payments/auto-renewal", controller.signal)
      .then(value => { if (!controller.signal.aborted) setRenewal(readResoluteRenewal(value)); })
      .catch(() => { if (!controller.signal.aborted) setRenewal(null); });
    return () => controller.abort();
  }, [owner, resolute.state, tick]);
  async function toggleRenewal() {
    if (!renewal || renewalBusy) return;
    setRenewalBusy(true);
    try {
      const response = await fetch("/api/resolute/live-payments/auto-renewal", { method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !renewal.enabled }) });
      const value = await response.json();
      const next = response.ok ? readResoluteRenewal(value) : null;
      if (next) setRenewal(next);
    } catch { /* the row keeps showing the last confirmed state */ }
    finally { setRenewalBusy(false); }
  }
  const recheck = useCallback(() => { setContract({ state: "loading" }); setResolute({ state: "loading" }); setTick(v => v + 1); onRecheck(); }, [onRecheck]);

  useEffect(() => {
    let lastRefresh = 0;
    const resume = (event?: Event) => {
      // The first load's own pageshow is not a return: the reads above have just started (they ran twice before, Dec 9).
      if (firstLoadPageshow(event) || document.visibilityState !== "visible" || Date.now() - lastRefresh < 1000) return;
      lastRefresh = Date.now();
      // Silent: what is on screen stays (and an open sheet keeps its input) until the new answers arrive.
      setTick(v => v + 1);
    };
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  const me = profile.state === "ok" ? profile.value : null;
  const email = me?.email ?? "";
  // The owner often films this screen: the owner's own address is shown masked (am***@gmail.com). Everyone else sees their own address as is.
  const shownEmail = owner ? maskEmail(email) : email;
  const display = (me?.displayName || email.split("@")[0] || t("会員", "Member")).trim();
  const initial = Array.from(display)[0] ?? "?";
  const tile = tileById(me?.icon);
  const twoFactor = me ? me.twoFactorEnabled : null;
  const nudge = useSyncExternalStore(subscribeNudge, nudgeSnapshot, () => "hidden");
  const passwordRow = me?.passwordEnabled === true && !owner;

  const effective: "free" | "pro" = owner ? (viewAs === "pro" ? "pro" : "free") : me?.plan === "pro" ? "pro" : member.plan === "pro" && !me ? "pro" : "free";
  const c = contract.state === "ok" ? contract.value : null;
  const contractReady = !!c && contractComplete(c);
  const stopped = effective === "pro" && !preview && contractReady && c.status === "renewal-stopped";
  const activeContract = effective === "pro" && !preview && contractReady && c.status === "active";
  // PRO members whose contract cannot be confirmed (or contradicts the plan) see the "could not check" card.
  const unknown = effective === "pro" && !preview && contract.state !== "loading" && !stopped && !activeContract;
  const loadingContract = effective === "pro" && !preview && contract.state === "loading";
  // FREE members may subscribe when the billing service confirms no contract, or only an interrupted checkout (production, Dec 7).
  const freeUnverified = effective === "free" && !preview && !owner && (contract.state === "unknown" || (c !== null && !freeMayCheckout(c)));

  // The owner is one person with no contract: "no paid contract" is shown from the start and only replaced when the server says otherwise.
  const ownerContractText = c?.verification === "verified" && c.status === "active" ? t("有料契約\nあり", "Paid subscription")
    : c?.verification === "verified" && c.status === "renewal-stopped" ? t("自動更新\n停止済み", "Renewal stopped") : t("有料契約\nなし", "No paid contract");
  // Everything below the RESOLUTE card waits (at most 3 s) for what is above it, so it never jumps when a card grows.
  const [patient, setPatient] = useState(false);
  useEffect(() => { const id = setTimeout(() => setPatient(true), 3000); return () => clearTimeout(id); }, []);
  const settled = patient || profile.state === "error" || (profile.state !== "loading" && (owner || (contract.state !== "loading" && resolute.state !== "loading")));
  const closePlain = useCallback(() => setSheet(""), []);
  const ownerPreviewNote = <p className={styles.previewBar}>{t("表示の確認中です。金額や日付は表示例です。ここでの操作は、実際の契約や権限には反映されません。", "Preview mode. Amounts and dates are examples. Actions here won’t affect subscriptions or access.")}</p>;

  async function saveAvatar(id: string) { setProfile({ state: "ok", value: await patchProfile({ icon: id }) }); }
  async function saveName(name: string) { setProfile({ state: "ok", value: await patchProfile({ displayName: name }) }); }

  // The PRO card goes straight to PayPal (no confirmation sheet). The server picks the plan from currency and period.
  async function subscribe(currency: "JPY" | "USD", period: "month" | "year", consentAt: string) {
    if (!mode || checkout.busy) return;
    setCheckout({ busy: true, error: "" });
    try { await startCheckout(mode, refresh, currency, period, consentAt); }
    catch (e) { setCheckout({ busy: false, error: e instanceof Error && e.message === "existing-subscription" ? "existing" : "failed" }); }
  }

  // PayPal's button in お支払い方法: pressing it creates the checkout here; the button opens PayPal's window for it.
  async function paypalStart(currency: "JPY" | "USD", period: "month" | "year", consentAt: string) {
    if (preview || !mode || checkout.busy) throw Error("billing-unavailable");
    setCheckout({ busy: true, error: "" });
    try {
      const result = await startPaypalButtonCheckout(mode, refresh, currency, period, consentAt);
      // The button only approves subscriptions made by the same PayPal app.
      if (result.clientId !== paypalClientId) throw Error("billing-unavailable");
      setCheckout({ busy: false, error: "" });
      return result;
    } catch (e) {
      setCheckout({ busy: false, error: e instanceof Error && e.message === "existing-subscription" ? "existing" : "failed" });
      throw e;
    }
  }

  // Card: the server opens the checkout and builds ROBOT PAYMENT's form (amount, order code); the browser posts it there.
  async function subscribeByCard(period: "month" | "year", consentAt: string) {
    if (mode !== "live" || checkout.busy) return;
    setCheckout({ busy: true, error: "" });
    try {
      await startCardCheckout(period, consentAt, ja ? "ja" : "en", profile.state === "ok" ? profile.value.email : null);
    } catch (e) { setCheckout({ busy: false, error: e instanceof Error && e.message === "existing-subscription" ? "existing" : "failed" }); }
  }

  // PRO yearly by bank transfer (owner, Dec 11): the server opens the order and ROBOT PAYMENT's bank form; an order that still waits
  // for money goes to its お振込のご案内 instead. Refusals are the card's (a contract in progress, already PRO, yearly first-time only).
  async function subscribeByBank(consentAt: string) {
    if (mode !== "live" || checkout.busy) return;
    setCheckout({ busy: true, error: "" });
    try { await startBankCheckout(consentAt); }
    catch (e) { setCheckout({ busy: false, error: e instanceof Error && e.message === "existing-subscription" ? "existing" : "failed" }); }
  }

  // From the PRO page's お支払い方法 sheet (owner pack checkout-1203): the member already chose card or PayPal there, with the
  // tick carried in the link, so the chosen checkout starts once on arrival with the period and currency picked on that card.
  const arrival = useRef(false);
  useEffect(() => {
    if (arrival.current || mode !== "live" || preview || (effective !== "free" && !stopped) || contract.state !== "ok") return;
    const params = new URLSearchParams(window.location.search), pay = params.get("pay"), at = carriedConsent(params.get("consentAt"));
    if ((pay !== "card" && pay !== "paypal" && pay !== "bank" && pay !== "sheet") || !at || (pay === "card" && !cardAvailable) || (pay === "bank" && !bankAvailable)) return;
    if ((pay === "paypal" || pay === "sheet") && paypalClient === null) return; // wait for the PayPal button's answer
    arrival.current = true;
    params.delete("pay"); window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params}`);
    const offer = remembered(), period = !owner && c?.yearlyEligible === false ? "month" : offer.period ?? "month";
    // PayPal's window opens only from a press, so PayPal opens お支払い方法 with its button (the card keeps the choice made there).
    // 銀行振込 is yearly only: chosen on the PRO introduction card's yearly sheet (a member who may not choose yearly never sees it).
    // sheet (owner, Dec 13): signed in from the guest e-mail step: お支払い方法 opens at the method choice with the plan kept (the
    // card drops the record kept for a cancelled sign-in when it opens the sheet).
    const run = setTimeout(() => { if (pay === "sheet") setOpenSheetAt(at); else if (pay === "bank") { if (period === "year") void subscribeByBank(at); } else if (pay === "card") void subscribeByCard(period, at); else if (paypalClientId) setOpenSheetAt(at); else void subscribe(offer.currency ?? (ja ? "JPY" : "USD"), period, at); }, 0);
    return () => clearTimeout(run);
  });

  const row = (icon: ReactNode, label: ReactNode, opts: { href?: string; onClick?: () => void; value?: ReactNode; sub?: string; pro?: boolean; chevron?: boolean; className?: string; iconClassName?: string; disabled?: boolean } = {}) => {
    const body = <><span className={`${styles.ri} ${opts.iconClassName ?? ""}`}>{icon}</span><span className={`${styles.rt} ${opts.className ?? ""}`}>{label}{opts.sub && <small>{opts.sub}</small>}</span>{opts.pro && <span className={styles.proTag}>PRO</span>}{opts.value}{opts.chevron !== false && chev}</>;
    return opts.href ? <Link className={styles.row} href={opts.href} prefetch={false}>{body}</Link>
      : opts.onClick ? <button type="button" className={styles.row} disabled={opts.disabled} onClick={opts.onClick}>{body}</button>
      : <div className={styles.row} style={{ cursor: "default" }}>{body}</div>;
  };
  const avatar = <div className={styles.av}>
    <div className={`${styles.avc} ${effective === "pro" || owner ? styles.avPro : ""} ${owner ? styles.avOwner : ""} ${tile ? styles.avEmoji : ""}`} style={!owner && tile ? { background: tileBackground(tile), borderColor: "rgba(255,255,255,.18)" } : undefined}>
      {owner ? <img src="/rizel-avatar.webp" alt="" width={52} height={52} /> : tile ? tile.glyph : initial}
    </div>
    {!owner && me?.iconEditable !== false && <button type="button" className={styles.pencil} aria-label={t("アイコンを変更", "Change icon")} disabled={!me} onClick={() => setSheet("avatar")}>{I.pencil}</button>}
  </div>;
  // Renewing a bank-paid PRO year (owner, Dec 11): from 30 days before that access ends, and after it lapsed, the billing service says
  // bankRenewal; the member goes to the PRO page's sign-up card with the yearly plan already chosen (bank transfer, card or PayPal).
  const renewLink = !preview && c?.bankRenewal === true
    ? <Link className={`${styles.btn} ${styles.gbt}`} style={{ marginTop: 14 }} href="/research/pro" prefetch={false} data-bank-renew="" onClick={() => rememberOffer(ja ? "JPY" : "USD", "year")}>{t("PROを続ける（年額 ¥29,800）", "Keep PRO (yearly)")}</Link>
    : null;
  const stopTag = <span className={`${styles.pt} ${styles.ptUntil}`}>{c?.accessExpiresAt ? untilLabel(c.accessExpiresAt, ja) : "—"}</span>;

  // ---- plan card
  const price = c?.amount && c.currency ? formatAmount(c.amount, c.currency) : null;
  const period = c?.period === "year" ? "year" : "month"; // the contract's billing period; the amount above is per period
  // The sign-up card (card / PayPal chooser, gold consent row, 「申し込む」): FREE readers, and on the PRO page also a member whose
  // automatic renewal is stopped (owner, Dec 6: 「PROを続ける」 leads here, never to the old one-button sheet).
  // Yearly is hidden only when the billing service says this member may not choose it (false; true, null, missing or a failed
  // read show it). Until the answer is in, it waits unseen in its place (owner, Dec 7: no flash). The owner accounts always see it.
  const yearly = owner ? "shown" : contract.state === "loading" ? "pending" : c?.yearlyEligible === false ? "hidden" : "shown";
  const offerCard = <ProOfferCard ja={ja} busy={checkout.busy} disabled={!preview && (!mode || freeUnverified || contract.state === "loading")} yearly={yearly}
        onSubscribe={preview ? () => undefined : (currency, period, consentAt) => void subscribe(currency, period, consentAt)}
        // The owner viewing as FREE sees what a FREE member sees, the sheet included when card payment is on (nothing is charged in that view).
        onCardSubscribe={!cardAvailable ? undefined : preview ? () => undefined : (period, consentAt) => void subscribeByCard(period, consentAt)}
        onBankSubscribe={!bankAvailable ? undefined : preview ? () => undefined : consentAt => void subscribeByBank(consentAt)}
        paypalClientId={paypalClientId} onPaypalStart={paypalStart} openSheetAt={openSheetAt}
        notice={<>
          {freeUnverified && <div className={styles.ctaNote} role="status">{t("契約の状態を確認できませんでした。", "Could not check your contract.")} <button type="button" className={styles.link} style={{ display: "inline", width: "auto", margin: 0, padding: "0 0 0 6px", color: "#e7c982" }} onClick={recheck}>{t("再確認", "Check again")}</button></div>}
          {!freeUnverified && !mode && !preview && <div className={styles.ctaNote}>{t("お申し込みの受付は、現在停止中です。", "New subscriptions are closed right now.")}</div>}
          {checkout.error === "failed" && <div className={styles.ctaNote} role="alert">{t("お申し込みを開始できませんでした。時間をおいて、もう一度お試しください。", "Could not start checkout. Please try again shortly.")}</div>}
          {checkout.error === "existing" && <div className={styles.ctaNote} role="alert">{t("手続き中の契約があります。", "A checkout is already in progress.")} <Link href="/research/account/billing" prefetch={false} style={{ color: "#e7c982" }}>{t("手続きを再開する", "Resume")}</Link></div>}
        </>}><ProFeatures ja={ja} /></ProOfferCard>;
  const planCard = effective === "free" ? offerCard
    : <><div className={`${styles.cd} ${styles.cdGold} ${styles.pro}`} style={{ marginTop: 0, minHeight: loadingContract ? 285 : undefined }} data-pro-card="">
        {/* 見本1-1 / 1-4 (owner pack, Dec 2): the crown, the name and one tag on a line; the rest follows the contract. */}
        <div className={styles.proHead}><Crown size={40} /><div className={styles.proName} style={{ flex: 1, minWidth: 0 }}>Tech Phase PRO</div>
          {unknown ? <span className={`${styles.pt} ${styles.ptUnknown}`}>{t("確認できません", "Unavailable")}</span> : stopped ? stopTag : loadingContract ? <span className={`${styles.pt} ${styles.ptUnknown}`}>{t("確認中", "Checking")}</span> : <span className={`${styles.pt} ${styles.ptOn}`}>{t("契約中", "Active")}</span>}</div>
        {unknown ? <>
            <p className={styles.note} style={{ marginTop: 14 }} role="status">{t("契約の状態を確認できませんでした。", "Could not check your contract.")}</p>
            <button type="button" className={`${styles.btn} ${styles.gbtO} ${styles.btnS}`} style={{ marginTop: 12 }} onClick={recheck}>{t("再確認", "Check again")}</button>
          </>
          : stopped && c?.paymentMethod?.provider === "bank" ? <>
            {/* PRO yearly paid by bank transfer (owner, Dec 11): one year, no automatic renewal. The tag above is the last day. */}
            <p className={styles.note} style={{ marginTop: 14 }} data-bank-pro="">{t("有効期限", "Valid until")} {c.accessExpiresAt ? dayLabel(c.accessExpiresAt, ja) : "—"}<br />{t("銀行振込・自動更新なし", "Bank transfer · no automatic renewal")}</p>
            {renewLink}
            {(mode || preview) && <Link className={`${styles.btn} ${styles.gbtO} ${styles.btnS}`} style={{ marginTop: 14 }} href="/research/account/billing" prefetch={false}>{t("お支払いと履歴", "Billing & history")}</Link>}
          </>
          : stopped ? <>
            <p className={styles.note} style={{ marginTop: 14 }}>{t("自動更新は止まっています", "Auto-renew is off")}</p>
            <Link className={`${styles.btn} ${styles.gbt}`} style={{ marginTop: 14 }} href="/research/pro" prefetch={false} data-keep-pro="" onClick={preview ? e => e.preventDefault() : undefined}>{t("PROを続ける", "Keep PRO")}</Link>
          </>
          : !loadingContract && <>
            <div className={styles.price}><span className={styles.priceN}>{preview ? "¥29,800" : price ?? "—"}</span><span className={styles.priceU}>/ {(preview || period === "year") ? t("年", "year") : t("月", "month")}</span></div>
            <div className={styles.pair} data-pair="">
              <div><span>{t("次の請求日", "Next billing")}</span><b>{preview ? t("（表示例）", "(sample)") : c?.nextBillingAt ? dayLabel(c.nextBillingAt, ja) : "—"}</b></div>
              <div><span>{t("お支払い", "Payment")}</span><b>{c?.paymentMethod?.provider === "card" ? t("カード", "Card") : "PayPal"}</b></div>
            </div>
            {(mode || preview) && <Link className={`${styles.btn} ${styles.gbtO} ${styles.btnS}`} style={{ marginTop: 14 }} href="/research/account/billing" prefetch={false} onClick={preview ? e => e.preventDefault() : undefined}>{t("お支払いと履歴", "Billing & history")}</Link>}
          </>}
      </div>
      {(mode || preview) && activeContract && <Link className={styles.cancelLink} href="/research/account/cancel" prefetch={false}>{t("PROを解約する", "Cancel PRO")}</Link>}
      {preview && <button type="button" className={styles.cancelLink} disabled>{t("PROを解約する", "Cancel PRO")}</button>}
    </>;

  // ---- the account page's compact PRO card (owner pack account-compact-1203): the full sign-up card lives on /research/pro.
  const compactCard = <div className={`${styles.cd} ${styles.cdGold} ${styles.proMini}`} data-pro-compact="">
    <div className={styles.proMiniHead}><Crown size={22} /><span className={styles.proMiniName}>TECH PHASE PRO</span>
      <span className={styles.proMiniPrice}>{ja ? "2,980円" : "$20"}<small>{ja ? "/月" : "/mo"}</small></span></div>
    <p className={`${styles.proMiniList} ${ja ? "" : styles.proMiniWrap}`}>{ja ? <>決算リサーチ ◆ 連関マップ ◆ テーマランキング<br />トレジャーハント ◆ クジラの足あと ◆ 銘柄比較など</>
      : <>Earnings research ◆ Relationship maps ◆ Theme Ranking<br />Treasure Hunt ◆ Whale Tracks ◆ Stock comparison and more</>}</p>
    <Link className={`${styles.btn} ${styles.gbt} ${styles.proMiniGo}`} href="/research/pro" prefetch={false} onClick={preview ? e => e.preventDefault() : undefined}>{t("PROの内容を見る", "Explore PRO")}</Link>
  </div>;

  // ---- RESOLUTE
  const resoluteCard = <div className={styles.res}>
    <div className={styles.resHead}><span className={styles.resIcon}>{I.anchor}</span><span className={styles.resName}>RESOLUTE</span>
      {resolute.state === "bought" && !preview && <span className={`${styles.pt} ${styles.ptOn}`}>{t("購入済み", "Purchased")}</span>}
      <span className={styles.resSub}>{t("暴落の夜も、急騰の夜も、自分のルールに立ち戻るためのキット。", "A kit to help you return to your own rules when markets crash and when they soar.")}</span></div>
    {!preview && resolute.state === "unknown" && <p className={styles.note} role="status">{t("購入状況を確認できませんでした。", "Could not check your purchase.")} <button type="button" className={styles.link} onClick={recheck}>{t("再確認", "Check again")}</button></p>}
    {resolute.state === "bought" && !preview
      ? <>{resolute.alertsUntil && formatDay(resolute.alertsUntil, ja) && <div className={styles.kvs} style={{ marginTop: 6 }}><div className={styles.kv}><span>{t("通知サービスの有効期限", "Alerts valid until")}</span><b>{formatDay(resolute.alertsUntil, ja)}</b></div>
            {renewal?.available && !renewal.card && <div className={styles.kv}><span>{t("自動更新", "Auto-renewal")}</span><button type="button" className={styles.link} disabled={renewalBusy} aria-pressed={renewal.enabled} onClick={() => void toggleRenewal()}>{renewal.enabled ? t("オン（止める）", "On (stop)") : t("オフ（再開する）", "Off (resume)")}</button></div>}
            {renewal?.available && !renewal.card && renewal.enabled && <p className={styles.note} style={{ margin: "6px 0 0" }} data-renewal-stop="">{t(RESOLUTE_RENEWAL_STOP_NOTE.ja, RESOLUTE_RENEWAL_STOP_NOTE.en)}</p>}
            {renewal?.available && renewal.card && <ResoluteCardRenewalRows ja={ja} card={renewal.card} until={resolute.alertsUntil ? formatDay(resolute.alertsUntil, ja) || null : null} busy={renewalBusy} onStop={() => void toggleRenewal()} />}</div>}
          <div className={styles.stack}><Link className={`${styles.btn} ${styles.abt}`} href={ja ? "/resolute" : "/resolute?lang=en"}>{t("RESOLUTEを開く", "Open RESOLUTE")}</Link>
            {!(renewal?.available && renewal.card) && <Link className={`${styles.btn} ${styles.abt} ${styles.abtO}`} style={{ height: 46, fontSize: 14 }} href={ja ? "/resolute/checkout?lang=ja&kind=renewal" : "/resolute/checkout?lang=en&kind=renewal"}>{t("通知サービスを更新", "Renew alerts")}</Link>}</div></>
      : <Link className={`${styles.btn} ${styles.abt} ${styles.abtO}`} style={{ marginTop: 16 }} href={ja ? "/resolute" : "/resolute?lang=en"}>{t("RESOLUTEを見る", "See RESOLUTE")}</Link>}
  </div>;

  // ---- security / support
  const twoValue = <span className={`${styles.rv} ${twoFactor ? styles.rvOn : ""}`}>{twoFactor === null ? t("確認できません", "Unavailable") : twoFactor ? t("オン", "On") : t("オフ", "Off")}</span>;
  // スマホ通知 (owner pack account-bottom-1203): FREE without RESOLUTE sees a dim, locked row that does nothing; FREE with RESOLUTE opens
  // the RESOLUTE notices with no PRO tag; PRO and the owner keep the PRO row. The owner previewing FREE sees the locked row.
  const freeView = effective === "free" && (!owner || preview);
  const notifyLabel = t("スマホ通知の設定", "Mobile notifications");
  const notifyRow = freeView && (preview || resolute.state === "none")
    ? <div className={`${styles.row} ${styles.rowLocked}`} aria-disabled="true" data-notify-locked=""><span className={styles.ri}>{I.bell}</span><span className={styles.rt}>{notifyLabel}</span><span className={`${styles.proTag} ${styles.proTagDim}`}>PRO</span><span className={styles.lockMark}>{lockMark}</span></div>
    : freeView && resolute.state === "bought" ? row(I.bell, notifyLabel, { href: "/research/notifications", sub: t("RESOLUTEの暴落アラート", "RESOLUTE crash alerts") })
    : row(I.bell, notifyLabel, { href: "/research/notifications", pro: true });
  const security = <div className={styles.cd} style={{ marginTop: 0 }}>
    {notifyRow}
    {passwordRow && row(I.key, t("パスワードを変更", "Change password"), { href: "/research/account/security" })}
    {/* The owner's two-step verification is required for admin access: when it is on it is only shown (never offered to turn off);
        when it is off or cannot be read, the row opens the security page so it can be set up. */}
    {owner && twoFactor === true ? row(I.shield, t("2段階認証", "Two-step verification"), { value: twoValue, chevron: false }) : row(I.shield, t("2段階認証", "Two-step verification"), { href: "/research/account/security", value: twoValue })}
    {/* Pay-screens-1214 §3: the row only opens ログアウトしますか？; the sheet's 「ログアウトする」 logs out (the same calls, same order). */}
    {row(I.out, t("ログアウト", "Log out"), { onClick: () => setSheet("logout"), chevron: false, className: styles.muted })}
  </div>;

  // ---- owner menu
  const modes: [ViewAs, string][] = [["owner", t("運営者", "Owner")], ["free", "FREE"], ["pro", "PRO"]];
  const ownerMenu = owner && <>
    <div className={styles.sl} style={{ color: "#8a7a52" }}>{t("運営者専用メニュー", "Owner menu")}</div>
    <div className={styles.mode}><div className={styles.modeHead}>{t("表示モード", "View mode")}<span>VIEW AS</span></div>
      <div className={styles.seg} role="group" aria-label={t("表示モード", "View mode")}>{modes.map(([id, label]) => <button key={id} type="button" aria-pressed={viewAs === id} disabled={switching} onClick={() => void changeView(id)}>{label}</button>)}</div>
      {switchError && <p role="alert">{t("切り替えできませんでした。もう一度お試しください。", "Could not switch. Please try again.")}</p>}
      <p className={styles.modeNote}>{t("会員の画面を、運営者のまま確認できます。", "Preview the member experience while signed in as the owner.")}</p></div>
    <div className={`${styles.cd} ${styles.ownerMenu}`} style={{ marginTop: 14 }}>
      {row(I.plus, t("会員・契約の確認", "Members & contracts"), { href: "/research/account/members", sub: t("会員の検索と、契約状況・利用期限の確認", "Search members; contracts and expiry") })}
      {row(I.feed, t("配信状況", "Delivery status"), { href: "/research/account/delivery", sub: t("ニュース取得とスマホ通知の送信状況", "News intake and phone-alert sending") })}
    </div></>;

  // The PRO page (owner pack pro-page-flash-1204): the card is on top and its crown and name are the heading (the h1 is for screen
  // readers); FREE readers (and the owner previewing FREE) also see the FREE card under it, as on the old plan page. PRO: unchanged.
  const showFree = effective === "free" && (!owner || preview);
  return <div className={styles.page}>{view === "pro" ? <>
    <h1 className={styles.srOnly}>Tech Phase PRO</h1>
    {showFree ? <div className={styles.plans} data-plan-cards="">{planCard}<FreeCard ja={ja} /></div> : stopped ? offerCard : planCard}
  </> : <>
    <div className={`${styles.kick} ${owner || effective === "pro" ? styles.kickGold : ""}`}>{owner && !preview ? "OWNER" : effective === "pro" ? "PRO MEMBER" : "FREE MEMBER"}</div>
    <h1 className={styles.h1}>{t("アカウント", "Account")}</h1>

    {profile.state === "error" && <div className={styles.cd}><div style={{ padding: 16 }}><p className={styles.note} role="alert" style={{ margin: 0 }}>{t("アカウント情報を確認できませんでした。", "Could not load your account.")}</p>
      <button type="button" className={`${styles.btn} ${styles.gbtO} ${styles.btnS}`} style={{ marginTop: 12 }} onClick={() => { setProfile({ state: "loading" }); recheck(); }}>{t("再確認", "Check again")}</button></div></div>}
    {profile.state === "loading" && <div className={styles.skel} style={{ marginTop: 20, height: owner ? 84 : 191 }} aria-busy="true" />}
    {profile.state === "ok" && <div className={`${styles.cd} ${owner ? styles.ownerHero : ""}`}>
      <div className={styles.hero}>{avatar}
        <div className={styles.who}><div className={styles.name}>{owner ? t("リゼル", "Rizel") : display}</div><div className={styles.mail}>{shownEmail}</div></div>
        <span className={`${styles.pt} ${owner && !preview ? styles.ptOwner : effective === "pro" ? styles.ptPro : styles.ptFree}`}>{owner && !preview ? "OWNER" : effective === "pro" ? "PRO" : "FREE"}</span></div>
      {(!owner || preview) && <div className={`${styles.grp} ${styles.cdIn}`}>
        {preview ? <>{row(I.user, t("表示名を変更", "Change display name"))}{row(I.mail, t("メールアドレスを変更", "Change email"))}</>
          : <>{row(I.user, t("表示名を変更", "Change display name"), { onClick: () => setSheet("name") })}
        {row(I.mail, t("メールアドレスを変更", "Change email"), { href: "/research/account/security" })}</>}
      </div>}
    </div>}

    {owner && viewAs === "owner" && <div className={styles.ownerBadge}><span className={styles.seal}>{I.seal}</span>
      <div style={{ flex: 1, minWidth: 0 }}><div className={styles.ownerWord}>OWNER</div><div className={styles.ownerSub}>{t("全機能をご利用中です", "All features unlocked")}</div></div>
      {ownerContractText && <span className={styles.ownerNone}>{ownerContractText}</span>}</div>}

    {effective === "pro" && (!owner || preview) && <div className={styles.ownerBadge}><span className={styles.seal}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#2a1f05" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8l4.5 4 4-7 4 7 4.5-4-1.8 10H5.3z" /></svg></span>
      <div style={{ flex: 1, minWidth: 0 }}><div className={styles.ownerWord} style={{ letterSpacing: ".22em" }}>PRO MEMBER</div><div className={styles.ownerSub}>{t("全機能をご利用中です", "All features unlocked")}</div></div></div>}

    {!owner && twoFactor === false && nudge === "shown" && <div className={styles.nudge} role="note">
      <span className={styles.nudgeIcon} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9bdec6" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2.2 2.2L15.5 10" /></svg></span>
      <div className={styles.nudgeText}><b>{t("2段階認証の設定", "Two-step verification")}</b><span>{t("不正ログインを防げます", "Stop unauthorized sign-ins")}</span></div>
      <Link className={styles.nudgeGo} href="/research/account/security">{t("設定する", "Set up")}</Link>
      <button type="button" className={styles.nudgeX} aria-label={t("閉じる(14日間表示しません)", "Close (hidden for 14 days)")} onClick={closeNudge}>×</button>
    </div>}

    {member.adminMfaRequired && <p className={styles.warn} role="alert" style={{ marginTop: 12 }}>{t("管理機能には2段階認証が必要です。設定後、ログインし直してください。", "Admin access requires two-step verification. Set it up, then sign in again.")} <Link href="/research/account/security" style={{ color: "#e7c982" }}>{t("2段階認証を設定する", "Set up")}</Link></p>}

    {owner && !preview && c?.verification === "verified" && (c.status === "active" || c.status === "renewal-stopped") && <div className={styles.cd}>
      {row(I.key, t("有料契約を確認", "View paid subscription"), { href: "/research/account/billing" })}
    </div>}
    {ownerMenu}
    {preview && ownerPreviewNote}

    {(!owner || preview) && <>
      <div className={styles.sl}>{t("PROプラン", "PRO plan")}</div>
      {effective === "free" ? <>{compactCard}{renewLink}</> : planCard}
      <div className={styles.sl}>RESOLUTE</div>
      {resoluteCard}
    </>}

    {!settled && <div className={styles.skel} style={{ marginTop: 30, height: owner ? 270 : 640 }} aria-busy="true" />}
    {settled && <>
    <div className={styles.sl}>{t("通知・セキュリティ", "Notifications & security")}</div>
    {security}

    {!owner && <>
      <div className={styles.sl}>{t("サポート", "Support")}</div>
      <div className={styles.cd} style={{ marginTop: 0 }}>
        {row(I.doc, t("よくある質問・使い方", "FAQ & help"), { href: "/research/faq#add-to-home" })}
        {row(I.mail, t("お問い合わせ", "Contact"), { onClick: () => setSheet("contact"), sub: SUPPORT_EMAIL })}
        {row(I.doc, t("利用規約", "Terms"), { href: "/terms" })}
        {row(I.lock, t("プライバシーポリシー", "Privacy policy"), { href: "/privacy" })}
        {/* Self-service deletion (owner, Nov 30; moved into this card by owner pack account-bottom-1203): the sheet asks the server what will happen, then confirms. */}
        {row(I.trash, t("アカウントを削除", "Delete account"), { onClick: () => setSheet("delete"), className: styles.danger, iconClassName: styles.riDanger })}
      </div>
    </>}
    <div className={styles.foot}>Tech Phase Research</div>
    </>}
  </>}

    {sheet === "avatar" && me && <AvatarSheet ja={ja} initial={initial} current={tile ? tile.id : INITIAL} onSave={saveAvatar} onClose={closePlain} />}
    {sheet === "name" && me && <NameSheet ja={ja} current={display} onSave={saveName} onClose={closePlain} />}
    {sheet === "contact" && <ContactSheet ja={ja} onClose={closePlain} />}
    {/* Gold for the members whose account page shows the gold PRO card, and always for the owner accounts (owner, Nov 13). */}
    {sheet === "logout" && <LogoutSheet ja={ja} gold={logoutGold({ effective, owner, ownerAccount: member.ownerAccount })} onClose={closePlain} onLogout={async () => {
      if (!clerk.loaded) throw Error("not-ready");
      forgetMemberHint(); await clerk.signOut({ redirectUrl: "/research" });
    }} />}
    {sheet === "delete" && <DeleteAccountSheet ja={ja} resoluteBought={resolute.state === "bought"} onClose={closePlain} onDeleted={async () => {
      (window as { techPhaseAccountLeaving?: boolean }).techPhaseAccountLeaving = true; window.dispatchEvent(new Event("tech-phase:account-leaving"));
      forgetMemberHint();
      try { await clerk.signOut({ redirectUrl: "/research?account=deleted" }); } catch { /* the session already ended with the account */ }
      window.location.assign("/research?account=deleted");
    }} />}
  </div>;
}

/**
 * RESOLUTE bought by card (owner order Dec 13): it renews every year by ROBOT PAYMENT's automatic billing. The row has
 * the stop button. Pressing stop stops it at once where ROBOT PAYMENT's stop API is set up; otherwise ROBOT PAYMENT's stop form
 * finishes it, so the stop guide shows until ROBOT PAYMENT confirms. A failed charge (ROBOT PAYMENT retries in 7 days)
 * shows the card change form with the two numbers.
 * Stop guide (owner, Dec 14: the same as PRO's CardStopGuide, card-stop-1214 / #1431): the form opens with the 決済番号 already
 * filled in (tid), so only the 自動課金番号 shows, in a box with its label and a copy button, and the form link sits below it.
 * What ends at the period's end is the alerts service (terms §21-5), so the line names RESOLUTEの通知サービス.
 */
function ResoluteCardRenewalRows({ ja, card, until, busy, onStop }: { ja: boolean; card: NonNullable<ResoluteRenewal>["card"] & object; until: string | null; busy: boolean; onStop: () => void }) {
  const t = (jp: string, en: string) => ja ? jp : en;
  const numbers = <div data-card-numbers="">
    <p className={styles.note} style={{ margin: "6px 0 0" }}>{t("決済番号", "Payment number")}: <b>{card.paymentNumber}</b></p>
    <p className={styles.note} style={{ margin: "4px 0 0" }}>{t("自動課金番号", "Recurring payment number")}: <b>{card.autoChargeNumber}</b></p>
  </div>;
  return <>
    <div className={styles.kv}><span>{t("自動更新", "Auto-renewal")}</span>{card.stopRequested
      ? <b data-card-renewal="stopping">{t("停止の手続き中", "Stopping")}</b>
      : <button type="button" className={styles.link} disabled={busy} aria-pressed={true} onClick={onStop} data-card-renewal="on">{t("オン（止める）", "On (stop)")}</button>}</div>
    {card.retrying && <p className={styles.note} style={{ margin: "6px 0 0" }} role="status" data-card-renewal-retry="">{t("更新料をお支払いいただけませんでした。7日後に、同じカードでもう一度お支払いを試みます。カードを変える場合は、カード変更フォームで次の2つの番号を入力してください。", "We couldn’t charge the renewal fee. ROBOT PAYMENT will try the same card again in 7 days. To use another card, enter these two numbers on the card change form.")}
      {card.changeUrl && <> <a className={styles.link} href={rpFormUrl(card.changeUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("カード変更フォームを開く", "Open card change form")}</a></>}</p>}
    {card.retrying && numbers}
    {card.stopRequested && <div className={styles.resStop} role="status" data-card-renewal-stop="">
      <p className={styles.resStopTitle}><Phrases text={t("カード決済の自動課金を止める", "Cancel automatic card payments")} /></p>
      <p className={styles.resStopText}>{ja
        ? <><Phrases text="下記の番号をコピーしたあとに" /><wbr /><span style={{ whiteSpace: "nowrap" }}>退会フォームを開き、</span><wbr /><Phrases text={"解約の手続きを進めてください。止めたあとも" + (until ?? "期間の終わり") + "まではRESOLUTEの通知サービスが使えます。"} /></>
        : "Copy the number below, then open the cancellation form and follow the steps. You can keep using RESOLUTE alerts until " + (until ?? "the end of the paid period") + "."}</p>
      {card.autoChargeNumber && <div className={styles.resStopBox} data-card-numbers="">
        <span className={styles.resStopLabel}>{t("自動課金番号", "Recurring payment number")}</span>
        <span className={styles.resStopRow}><b className={styles.resStopNumber}>{card.autoChargeNumber}</b><CopyButton ja={ja} value={card.autoChargeNumber} className={styles.resStopCopy} /></span>
      </div>}
      {card.stopUrl && <a className={`${styles.link} ${styles.resStopForm}`} href={rpFormUrl(card.stopUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("退会フォームを開く", "Open cancellation form")}</a>}
    </div>}
  </>;
}
