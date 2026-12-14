"use client";
import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { billingRequest, paypalButtonCheckout, postBankForm, postCardForm, proBankUrl, sandboxApproval, type PaypalButtonCheckout } from "@/lib/membership/billing-client";
import { loadPaypalSdk, paypalSdkUrl } from "@/lib/membership/paypal-sdk";
import { INITIAL, TILES, tileBackground, tileById } from "./avatars";
import styles from "./account.module.css";
import { dayLabel } from "./billing/billing-data";

export type Mode = "live" | "sandbox";

function Sheet({ title, onClose, children, plain = false, dismissible = true, className = "", pull = false }: { title: string; onClose: () => void; children: ReactNode; plain?: boolean; dismissible?: boolean; className?: string; pull?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // pull: a pull down closes it, as the pay sheet does (pay-screens-1214 §3, the logout confirmation).
  const start = useRef<number | null>(null), [drag, setDrag] = useState(0);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && dismissible) onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus?.(); };
  }, [onClose, dismissible]);
  return <div className={styles.scrim} onClick={() => dismissible && onClose()}>
    <div ref={ref} tabIndex={-1} className={`${styles.sheet} ${plain ? styles.sheetPlain : ""} ${className}`} role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}
      {...(pull ? { style: drag ? { transform: `translateY(${drag}px)` } : undefined,
        onTouchStart: (event: TouchEvent) => { start.current = event.touches[0].clientY; },
        onTouchMove: (event: TouchEvent) => { if (start.current !== null) setDrag(Math.max(0, event.touches[0].clientY - start.current)); },
        onTouchEnd: () => { const pulled = drag; start.current = null; setDrag(0); if (pulled > 70 && dismissible) onClose(); } } : {})}>
      <div className={styles.handle} />
      <h2 className={styles.sTitle}>{title}</h2>
      {children}
    </div>
  </div>;
}

/** Start a checkout and go straight to PayPal. The server chooses the PayPal plan from currency and period; no plan id is sent.
 * consentAt: when the member ticked 「利用規約とプライバシーポリシーに同意する」 above the button; the server refuses a checkout without it. */
export async function startCheckout(mode: Mode, refresh: (force?: boolean) => Promise<unknown>, currency: "JPY" | "USD", period: "month" | "year", consentAt: string) {
  await refresh(true);
  const result = await billingRequest("create", { currency, period, acceptedTerms: mode === "live" ? "pro-live-v1" : "sandbox-v1", consentAt }, AbortSignal.timeout(20_000), mode);
  window.location.assign(sandboxApproval(result.approvalUrl, mode));
}
/** The public client id of the PayPal app that creates PRO subscriptions (billing service), for PayPal's own button. */
export async function readPaypalClient(mode: Mode, signal: AbortSignal): Promise<string> {
  const clientId = (await billingRequest("paypal-client", undefined, signal, mode)).clientId as string;
  try { if (typeof clientId === "string") localStorage.setItem(PAYPAL_CLIENT_KEY, JSON.stringify({ mode, clientId })); } catch { /* optional */ }
  return clientId;
}
/** Load PayPal's script before 「申し込む」, so the button is there when お支払い方法 opens. */
export function preloadPaypal(clientId: string) { loadPaypalSdk(clientId).catch(() => {}); }
/** The public PayPal app id last read on this device (never a secret). Used only to start downloading PayPal's script while the
 * fresh read is still on its way (Dec 9: the download waited for that read). It never draws the button: the button and the
 * checkout use the fresh id only, and a download for an old id is simply never run. */
const PAYPAL_CLIENT_KEY = "tech-phase:paypal-client:v1";
export function rememberedPaypalClient(mode: Mode): string | null {
  try {
    const value = JSON.parse(localStorage.getItem(PAYPAL_CLIENT_KEY) ?? "null");
    return value?.mode === mode && typeof value.clientId === "string" ? value.clientId : null;
  } catch { return null; }
}
/** Ask the browser to fetch PayPal's script now (a preload hint: nothing runs until loadPaypalSdk adds the same address). */
export function hintPaypalSdk(clientId: string, doc: Document = document) {
  let href: string;
  try { href = paypalSdkUrl(clientId); } catch { return; }
  if (doc.querySelector(`link[rel="preload"][href="${CSS.escape(href)}"]`)) return;
  const link = doc.createElement("link");
  link.rel = "preload"; link.as = "script"; link.href = href;
  doc.head.appendChild(link);
}
/** The same checkout for PayPal's own button in お支払い方法 (owner, Dec 8: PayPal log-in only, no guest card). Called when the
 * member presses the PayPal button; the button then opens PayPal's window for the subscription the server created. */
export async function startPaypalButtonCheckout(mode: Mode, refresh: (force?: boolean) => Promise<unknown>, currency: "JPY" | "USD", period: "month" | "year", consentAt: string): Promise<PaypalButtonCheckout> {
  await refresh(true);
  const result = await billingRequest("create", { currency, period, acceptedTerms: mode === "live" ? "pro-live-v1" : "sandbox-v1", consentAt }, AbortSignal.timeout(20_000), mode);
  const button = paypalButtonCheckout(result);
  if (!button) throw Error("billing-unavailable");
  return button;
}
/** Card (ROBOT PAYMENT, live only): the server opens the checkout and builds ROBOT PAYMENT's form; the browser posts it there. */
export async function startCardCheckout(period: "month" | "year", consentAt: string, language: "ja" | "en", email: string | null) {
  const result = await billingRequest("card-create", { period, acceptedTerms: "pro-live-v1", consentAt, language, ...(email ? { email } : {}) }, AbortSignal.timeout(20_000), "live");
  if (typeof result.id !== "string") throw Error("billing-unavailable");
  postCardForm(result.form, { kind: "pro", id: result.id });
}
/** PRO yearly by bank transfer (owner, Dec 11): the server opens the bank order and builds ROBOT PAYMENT's bank form (29,800円, P code,
 * 支払期限); the browser posts it there. A member whose bank order still waits for money goes straight to its お振込のご案内. */
export async function startBankCheckout(consentAt: string) {
  const result = await billingRequest("bank-create", { acceptedTerms: "pro-live-v1", consentAt }, AbortSignal.timeout(20_000), "live");
  if (result.state === "waiting") { window.location.assign(proBankUrl(result.orderId)); return; }
  postBankForm(result.form, result.orderId, "pro-bank");
}
// The old resume sheet is gone (owner, Dec 6): 「PROを続ける」 opens the PRO page's sign-up card instead.

/** A9: the initial, or one of 23 emoji tiles. No photo upload. */
export function AvatarSheet({ ja, initial, current, onSave, onClose }: { ja: boolean; initial: string; current: string; onSave: (id: string) => Promise<void>; onClose: () => void }) {
  const [pick, setPick] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const t = (a: string, b: string) => ja ? a : b;
  const tile = tileById(pick);
  async function save() { setBusy(true); setError(false); try { await onSave(pick); onClose(); } catch { setBusy(false); setError(true); } }
  return <Sheet title={t("アイコンを選ぶ", "Choose an icon")} onClose={onClose} plain dismissible={!busy}>
    <div className={styles.preview}><div className={styles.pv} style={tile ? { background: tileBackground(tile), fontFamily: '"Noto Color Emoji",sans-serif' } : { background: "rgba(93,224,176,.06)", color: "#9fe3c4", borderColor: "#3d7a64", fontFamily: '"Noto Serif JP",serif', fontSize: 38, fontWeight: 600 }}>{tile ? tile.glyph : initial}</div></div>
    <div className={styles.tiles}>
      <button type="button" aria-pressed={pick === INITIAL} aria-label={t("頭文字", "Initial")} className={`${styles.tile} ${styles.tileInit}`} style={{ background: "radial-gradient(circle at 30% 25%,#5de0b055,#0f5a45cc 75%),#10161f" }} onClick={() => setPick(INITIAL)}>{initial}</button>
      {TILES.map(item => <button key={item.id} type="button" aria-pressed={pick === item.id} aria-label={item.glyph} className={styles.tile} style={{ background: tileBackground(item) }} onClick={() => setPick(item.id)}>{item.glyph}</button>)}
    </div>
    {error && <p className={styles.err} role="alert">{t("保存できませんでした。もう一度お試しください。", "Could not save. Please try again.")}</p>}
    <button type="button" className={`${styles.btn} ${styles.mbt}`} disabled={busy} onClick={() => void save()}>{busy ? t("保存しています…", "Saving…") : t("決定", "Done")}</button>
  </Sheet>;
}

/** Display name: saved on the existing sign-in account (first name). */
export function NameSheet({ ja, current, onSave, onClose }: { ja: boolean; current: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const t = (a: string, b: string) => ja ? a : b;
  const clean = value.trim();
  async function save() { setBusy(true); setError(false); try { await onSave(clean); onClose(); } catch { setBusy(false); setError(true); } }
  return <Sheet title={t("表示名を変更", "Change display name")} onClose={onClose} plain dismissible={!busy}>
    <label className={styles.field}><span>{t("表示名", "Display name")}</span><input value={value} maxLength={30} onChange={event => setValue(event.target.value)} autoComplete="nickname" /></label>
    {error && <p className={styles.err} role="alert">{t("保存できませんでした。もう一度お試しください。", "Could not save. Please try again.")}</p>}
    <button type="button" className={`${styles.btn} ${styles.mbt}`} disabled={busy || !clean || clean === current} onClick={() => void save()}>{busy ? t("保存しています…", "Saving…") : t("保存", "Save")}</button>
    <button type="button" className={styles.sCancel} disabled={busy} onClick={onClose}>{t("キャンセル", "Cancel")}</button>
  </Sheet>;
}


// Self-service account deletion (owner request, Nov 30). The server decides everything (app/api/research/account/deletion):
// this sheet shows what will happen, asks for an explicit confirmation and reports the result in plain words.
type DeletionInfo = { canDelete: boolean; reason: string; proWillBeCancelled: boolean; resoluteRenewalWillStop: boolean; proAccessLostAtDeletion: string | null };
const DELETION_REASON: Record<string, [string, string]> = {
  "owner-account": ["このアカウント(運営用)は削除できません。", "This operator account cannot be deleted."],
  "deletion-unavailable": ["いまは削除の受付を停止しています。時間をおいてお試しいただくか、お問い合わせください。", "Deletion is not available right now. Please try again later or contact us."],
  "contract-unverified": ["PROの契約の状態を確認できませんでした。時間をおいてもう一度お試しください。続く場合はお問い合わせください。", "We could not confirm your PRO contract. Please try again later, or contact us if this continues."],
  "card-stop-required": ["カード決済のPROの自動課金が続いています。先に「PROを解約する」から自動課金を止めてください。止まったことを確認できると、アカウントを削除できます。", "Your PRO card payments are still active. Cancel them first from Cancel PRO. Once we confirm they have stopped, you can delete your account."],
  "checkout-pending": ["PayPalでのPROのお申し込み手続きが途中のため、いまは削除できません。お申し込みを完了しない場合は、PayPalの画面を閉じて3日ほどたってからもう一度お試しください。", "A PRO checkout with PayPal is still in progress, so the account cannot be deleted now. If you are not completing it, close the PayPal page and try again in about 3 days."],
  "pro-cancel-unverified": ["PROの解約を確認できなかったため、アカウントは削除していません。時間をおいてもう一度お試しください。", "We could not confirm the PRO cancellation, so your account was not deleted. Please try again later."],
  "resolute-unverified": ["RESOLUTEの自動更新の状態を確認できませんでした。時間をおいてもう一度お試しください。", "We could not confirm your RESOLUTE automatic renewal. Please try again later."],
  "resolute-stop-unverified": ["RESOLUTEの自動更新を止められなかったため、アカウントは削除していません。カードの自動更新は、アカウント画面のRESOLUTEの欄からROBOT PAYMENTの停止フォームで止めてから、もう一度お試しください。", "We could not stop RESOLUTE automatic renewal, so your account was not deleted. For card renewal, stop it on ROBOT PAYMENT’s stop form from the RESOLUTE section of your account page, then try again."],
  "resolute-renewal-review": ["RESOLUTEの自動更新を確認中のため、いまは削除できません。お問い合わせください。", "Your RESOLUTE renewal is under review, so the account cannot be deleted now. Please contact us."],
  "erasure-failed": ["削除を完了できませんでした。アカウントは残っています。もう一度お試しください。", "Deletion did not complete (your account is still there). Please try again."],
  "identity-delete-failed": ["データは削除しましたが、アカウントの削除を完了できませんでした。もう一度お試しください。", "Your data was erased but the account itself was not deleted yet. Please try again."],
};
const deletionReason = (ja: boolean, code: string) => { const m = DELETION_REASON[code] ?? ["削除できませんでした。時間をおいてもう一度お試しください。", "Could not delete the account. Please try again later."]; return ja ? m[0] : m[1]; };

/** After the server confirms the deletion: forget this device's copies (local settings, saved copies, push subscription). */
async function forgetThisDevice() {
  try { const registration = await navigator.serviceWorker?.getRegistration?.(); const push = await registration?.pushManager?.getSubscription(); await push?.unsubscribe(); } catch { /* best effort */ }
  try { localStorage.clear(); } catch { /* optional */ }
  try { sessionStorage.clear(); } catch { /* optional */ }
}

const warnMark = <svg width="16" height="15" viewBox="0 0 16 15" aria-hidden="true"><path d="M8 .8 15.4 14.2H.6z" fill="#e0656f" stroke="#e0656f" strokeWidth="1.2" strokeLinejoin="round" /><path d="M8 5v4.6" stroke="#0c1118" strokeWidth="1.8" strokeLinecap="round" /><circle cx="8" cy="11.9" r="1" fill="#0c1118" /></svg>;
const folderDot = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#b8b2b5" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3 6.5h6l2 2.5h10v10H3z" /><path d="M3 11h18" /></svg>;
const crownDot = <svg width="13" height="13" viewBox="0 0 24 24" fill="#e0b95c" stroke="#8a6a22" strokeWidth="1" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8l4.5 4 4-7 4 7 4.5-4-1.8 10H5.3z" /></svg>;
const anchorDot = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8fc3dc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2.2" /><path d="M12 7.2V21M7 11h10M5 15c0 3 3 6 7 6s7-3 7-6" /></svg>;
/** One row of what deletion does: a round icon, a bold name and a one-line note under it. */
const delRow = (icon: ReactNode, ring: string, name: string, note: string, mark: Record<string, string>) => <div className={styles.delLine} {...mark}>
  <span className={`${styles.delDot} ${ring}`}>{icon}</span><span className={styles.delText}><b>{name}</b><small>{note}</small></span></div>;

/** 見本 (owner pack account-delete-sheet-1206): a red "cannot be undone" line, then saved data always, PRO and RESOLUTE only for members they apply to, the tick, then the button. */
export function DeleteAccountSheet({ ja, resoluteBought = false, onClose, onDeleted }: { ja: boolean; resoluteBought?: boolean; onClose: () => void; onDeleted: () => Promise<void> }) {
  const t = (a: string, b: string) => ja ? a : b;
  const [info, setInfo] = useState<{ state: "loading" } | { state: "error" } | { state: "ok"; value: DeletionInfo }>({ state: "loading" });
  const [confirmed, setConfirmed] = useState(false);
  const [needTick, setNeedTick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/research/account/deletion", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]) })
      .then(async response => { const value = await response.json(); if (!response.ok || typeof value?.canDelete !== "boolean") throw Error("unavailable");
        // A past end day (PRO that already ran out) is a FREE member: no PRO line.
        const lost = typeof value.proAccessLostAtDeletion === "string" && Date.parse(value.proAccessLostAtDeletion) > Date.now() ? value.proAccessLostAtDeletion : null;
        setInfo({ state: "ok", value: { ...value, proAccessLostAtDeletion: lost } }); })
      .catch(() => { if (!controller.signal.aborted) setInfo({ state: "error" }); });
    return () => controller.abort();
  }, []);
  async function run() {
    if (busy) return;
    if (!confirmed) { setNeedTick(true); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/research/account/deletion", { method: "DELETE", cache: "no-store", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "delete-my-account" }), signal: AbortSignal.timeout(120_000) });
      const value = await response.json().catch(() => null);
      if (!response.ok || value?.status !== "deleted") { setError(typeof value?.error === "string" ? value.error : "failed"); setBusy(false); return; }
      await forgetThisDevice();
      await onDeleted();
    } catch { setError("failed"); setBusy(false); }
  }
  const value = info.state === "ok" ? info.value : null;
  const until = value?.proAccessLostAtDeletion ? dayLabel(value.proAccessLostAtDeletion, ja) : null;
  const proLine = !!value && (value.proWillBeCancelled || !!until);
  const resoluteLine = !!value && (resoluteBought || value.resoluteRenewalWillStop);
  return <Sheet title={t("アカウントの削除", "Delete account")} onClose={onClose} plain dismissible={!busy}>
    {info.state === "loading" && <p className={styles.keepNote} aria-busy="true">{t("確認しています…", "Checking…")}</p>}
    {info.state === "error" && <p className={styles.err} role="alert">{t("いまは確認できませんでした。時間をおいてもう一度お試しください。", "Could not check right now. Please try again later.")}</p>}
    {value && !value.canDelete && <p className={styles.warn} role="status">{deletionReason(ja, value.reason)}</p>}
    {value?.canDelete && <>
      <p className={styles.delWarn}>{warnMark}<span>{t("削除すると元に戻せません", "This can’t be undone")}</span></p>
      {delRow(folderDot, styles.delDotData, t("保存したデータ", "Saved data"), t("ウォッチリスト、リサーチノートなど", "Watchlist, research notes, etc."), { "data-delete-data": "" })}
      {proLine && delRow(crownDot, styles.delDotPro, "PRO", t("自動更新は止まり、残り期間は返金なし", "Auto-renewal stops; no refund for the rest"), { "data-delete-pro": "" })}
      {resoluteLine && delRow(anchorDot, styles.delDotRes, "RESOLUTE", t("購入した分も使えなくなります", "Your purchase will no longer be available"), { "data-delete-resolute": "" })}
      <label className={styles.delCheck}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => { setConfirmed(event.target.checked); if (event.target.checked) setNeedTick(false); }} />
        <span>{t("上記の内容を確認しました", "I have read the above")}</span></label>
      {needTick && !confirmed && <p className={styles.err} role="alert" data-need-tick="">{t("確認のチェックを入れてください", "Please check the box to confirm")}</p>}
      {error && <p className={styles.err} role="alert">{deletionReason(ja, error)}</p>}
      <button type="button" className={`${styles.btn} ${styles.delGo}`} disabled={busy} onClick={() => void run()}>{busy ? t("削除しています…", "Deleting…") : t("アカウントを削除する", "Delete my account")}</button>
    </>}
    <button type="button" className={styles.sCancel} disabled={busy} onClick={onClose}>{t("やめる", "Keep my account")}</button>
  </Sheet>;
}

// ---- お問い合わせ (owner pack account-bottom-1203): no mail-app link (on iPhone it opens the unused Mail app). Copy the address, or open Gmail.
export const SUPPORT_EMAIL = "support@techphase.app";
export const GMAIL_WEB = `https://mail.google.com/mail/?view=cm&fs=1&to=${SUPPORT_EMAIL}`;
export const GMAIL_APP = `googlegmail://co?to=${SUPPORT_EMAIL}`;
export const isIos = (ua: string, touchPoints = 0) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);

/** iPhone: the Gmail app; when it did not open within about a second (the page never went to the background), Gmail on the web.
 * Android and computers: Gmail on the web (Android hands that link to the Gmail app). */
export function openGmail() {
  if (!isIos(navigator.userAgent, navigator.maxTouchPoints)) { window.open(GMAIL_WEB, "_blank", "noopener"); return; }
  let left = false;
  const away = () => { left = true; };
  const hidden = () => { if (document.visibilityState === "hidden") left = true; };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", away);
  window.addEventListener("blur", away);
  setTimeout(() => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", away);
    window.removeEventListener("blur", away);
    if (!left && document.visibilityState === "visible") window.location.assign(GMAIL_WEB);
  }, 1000);
  window.location.assign(GMAIL_APP);
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* older browsers: the selection below */ }
  const area = document.createElement("textarea");
  area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
  document.body.appendChild(area); area.select();
  try { if (!document.execCommand("copy")) throw Error("copy"); } finally { area.remove(); }
}

export function ContactSheet({ ja, onClose }: { ja: boolean; onClose: () => void }) {
  const t = (a: string, b: string) => ja ? a : b;
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(id); }, [copied]);
  async function copy() { try { await copyText(SUPPORT_EMAIL); setCopied(true); } catch { /* the address stays selectable */ } }
  return <Sheet title={t("お問い合わせ", "Contact")} onClose={onClose} plain className={styles.contactSheet}>
    <p className={styles.contactAddr} data-contact-address="">{SUPPORT_EMAIL}</p>
    <button type="button" className={`${styles.btn} ${styles.mbt}`} aria-live="polite" onClick={() => void copy()}>{copied ? t("コピーしました", "Copied") : t("アドレスをコピー", "Copy address")}</button>
    <button type="button" className={`${styles.btn} ${styles.nbtO}`} style={{ marginTop: 10 }} onClick={openGmail}>{t("Gmailで開く", "Open in Gmail")}</button>
    <button type="button" className={styles.sCancel} style={{ marginTop: 10 }} onClick={onClose}>{t("閉じる", "Close")}</button>
  </Sheet>;
}

/** The logout sheet is gold for a member whose account page shows the gold PRO card (effective PRO), for the owner view, and always for
 * the owner accounts (ownerAccount: OWNER_ACCOUNT_ID / PRODUCTION_OWNER_ACCOUNT_ID, from the server; owner, Nov 13). */
export const logoutGold = ({ effective, owner, ownerAccount }: { effective: "free" | "pro"; owner: boolean; ownerAccount?: boolean }) =>
  effective === "pro" || owner || ownerAccount === true;
/** ログアウトしますか？ (pay-screens-1214 §3): 「ログアウト」 only opens this; 「ログアウトする」 logs out. キャンセル, a tap outside, Esc or a pull
 * down closes it. gold: PRO members (the gold card on the account page) and the owner accounts; otherwise the plain sheet and mint. */
export function LogoutSheet({ ja, gold, onLogout, onClose }: { ja: boolean; gold: boolean; onLogout: () => Promise<void>; onClose: () => void }) {
  const t = (a: string, b: string) => ja ? a : b;
  const [busy, setBusy] = useState(false);
  async function logout() { setBusy(true); try { await onLogout(); } catch { setBusy(false); } }
  return <Sheet title={t("ログアウトしますか？", "Log out?")} onClose={onClose} plain={!gold} dismissible={!busy} pull
    className={gold ? styles.logoutGold : styles.logoutPlain}>
    <button type="button" className={`${styles.btn} ${gold ? styles.logoutGo : styles.mbt}`} data-logout-confirm="" disabled={busy} onClick={() => void logout()}>{t("ログアウトする", "Log out")}</button>
    <button type="button" className={styles.sCancel} data-logout-cancel="" disabled={busy} onClick={onClose}>{t("キャンセル", "Cancel")}</button>
  </Sheet>;
}
