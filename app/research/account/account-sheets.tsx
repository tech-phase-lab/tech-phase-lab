"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { billingRequest, postCardForm, sandboxApproval } from "@/lib/membership/billing-client";
import { INITIAL, TILES, tileBackground, tileById } from "./avatars";
import styles from "./account.module.css";
import { dayLabel } from "./billing/billing-data";
import AgreeButton from "../../legal/agree-button";
import { ConsentCheck, ConsentError, useConsent } from "../../legal/consent-check";

export type Mode = "live" | "sandbox";

function Sheet({ title, onClose, children, plain = false, dismissible = true, className = "" }: { title: string; onClose: () => void; children: ReactNode; plain?: boolean; dismissible?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && dismissible) onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus?.(); };
  }, [onClose, dismissible]);
  return <div className={styles.scrim} onClick={() => dismissible && onClose()}>
    <div ref={ref} tabIndex={-1} className={`${styles.sheet} ${plain ? styles.sheetPlain : ""} ${className}`} role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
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
/** Card (ROBOT PAYMENT, live only): the server opens the checkout and builds ROBOT PAYMENT's form; the browser posts it there. */
export async function startCardCheckout(period: "month" | "year", consentAt: string, language: "ja" | "en", email: string | null) {
  const result = await billingRequest("card-create", { period, acceptedTerms: "pro-live-v1", consentAt, language, ...(email ? { email } : {}) }, AbortSignal.timeout(20_000), "live");
  if (typeof result.id !== "string") throw Error("billing-unavailable");
  postCardForm(result.form, { kind: "pro", id: result.id });
}
const SHEET_PRICE = { JPY: { month: "¥2,980", year: "¥29,800" }, USD: { month: "$20", year: "$200" } } as const;

/** Resume sheet (used after stopping renewal): the consent line starts unticked; pressing the button without it shows the red line (lawyer review, Nov 24).
 * Above the consent line only the plan and payment box (owner, Dec 2): renewal and charging are in the terms the member agrees to. */
export function UpgradeSheet({ ja, mode, blocked, refresh, onClose, currency = "JPY", period = "month" }: { ja: boolean; mode: Mode | null; blocked?: boolean; refresh: (force?: boolean) => Promise<unknown>; onClose: () => void; currency?: "JPY" | "USD"; period?: "month" | "year" }) {
  const consent = useConsent();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = (a: string, b: string) => ja ? a : b;
  const closed = !mode || blocked;
  async function go() {
    if (!mode || busy) return;
    const consentAt = consent.require();
    if (!consentAt) return;
    setBusy(true); setError("");
    try {
      await startCheckout(mode, refresh, currency, period, consentAt);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error && e.message === "existing-subscription" ? "existing" : "failed");
    }
  }
  return <Sheet title={t("PROにアップグレード", "Upgrade to PRO")} onClose={onClose} dismissible={!busy}>
    <div className={styles.sBox}>
      <div className={styles.kv}><span>{t("プラン", "Plan")}</span><b>Tech Phase PRO</b></div>
      <div className={styles.kv}><span>{t("料金", "Price")}</span><b>{SHEET_PRICE[currency][period]} / {period === "year" ? t("年", "year") : t("月", "month")}</b></div>
      <div className={styles.kv}><span>{t("更新", "Renewal")}</span><b>{period === "year" ? t("毎年自動で更新", "Renews yearly") : t("毎月自動で更新", "Renews monthly")}</b></div>
      <div className={styles.kv}><span>{t("お支払い", "Payment")}</span><b>PayPal</b></div>
    </div>
    {closed && <p className={styles.err}>{t("お申し込みの受付は、現在停止中です。", "New subscriptions are closed right now.")}</p>}
    {error === "failed" && <p className={styles.err} role="alert">{t("お申し込みを開始できませんでした。時間をおいて、もう一度お試しください。", "Could not start checkout. Please try again shortly.")}</p>}
    {error === "existing" && <p className={styles.err} role="alert">{t("手続き中の契約があります。", "A checkout is already in progress.")} <Link href="/research/account/billing" style={{ color: "#e7c982" }}>{t("手続きを再開する", "Resume")}</Link></p>}
    <ConsentCheck en={!ja} consent={consent} />
    <AgreeButton en={!ja} className={`${styles.btn} ${styles.gbt}`} disabled={busy || closed} busy={busy} busyLabel={t("PayPalへ移動しています…", "Opening PayPal…")} onClick={() => void go()} />
    <ConsentError en={!ja} consent={consent} />
    <button type="button" className={styles.sCancel} disabled={busy} onClick={onClose}>{t("キャンセル", "Cancel")}</button>
  </Sheet>;
}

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
  "pro-cancel-unverified": ["PROの解約を確認できなかったため、アカウントは削除していません。時間をおいてもう一度お試しください。", "We could not confirm the PRO cancellation, so your account was not deleted. Please try again later."],
  "resolute-unverified": ["RESOLUTEの自動更新の状態を確認できませんでした。時間をおいてもう一度お試しください。", "We could not confirm your RESOLUTE automatic renewal. Please try again later."],
  "resolute-stop-unverified": ["RESOLUTEの自動更新を止められなかったため、アカウントは削除していません。時間をおいてもう一度お試しください。", "We could not stop RESOLUTE automatic renewal, so your account was not deleted. Please try again later."],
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

const crownDot = <svg width="13" height="13" viewBox="0 0 24 24" fill="#e0b95c" stroke="#8a6a22" strokeWidth="1" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8l4.5 4 4-7 4 7 4.5-4-1.8 10H5.3z" /></svg>;
const anchorDot = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8fc3dc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2.2" /><path d="M12 7.2V21M7 11h10M5 15c0 3 3 6 7 6s7-3 7-6" /></svg>;

/** 見本2 (owner pack, Dec 2): one line in the red box; a PRO line and a RESOLUTE line only for members they apply to; a tick, then the button. */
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
      <p className={styles.delWarn}><i aria-hidden="true">!</i><span>{t("削除すると元に戻せません。保存したデータもすべて消えます。", "This cannot be undone. All your saved data is deleted too.")}</span></p>
      {proLine && <p className={styles.delLine} data-delete-pro=""><span className={`${styles.delDot} ${styles.delDotPro}`}>{crownDot}</span>
        <span>{until ? t(`PROの自動更新も止まります。${until}までの残り期間は使えなくなり、返金はありません。`, `PRO auto-renewal will also stop. You'll lose access for the rest of your paid period, through ${until}, with no refund.`)
          : t("PROの自動更新も止まります。残り期間は使えなくなり、返金はありません。", "PRO auto-renewal will also stop. You'll lose access for the rest of your paid period, with no refund.")}</span></p>}
      {resoluteLine && <p className={styles.delLine} data-delete-resolute=""><span className={`${styles.delDot} ${styles.delDotRes}`}>{anchorDot}</span>
        <span>{t("購入したRESOLUTEも使えなくなります。", "You'll also lose access to your RESOLUTE purchase.")}</span></p>}
      <label className={styles.delCheck}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => { setConfirmed(event.target.checked); if (event.target.checked) setNeedTick(false); }} />
        <span>{t("確認して削除します", "I understand. Delete my account")}</span></label>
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
