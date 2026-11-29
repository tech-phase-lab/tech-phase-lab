"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./plan-cards.module.css";
import { billingRequest, cardConfig, type CardConfig, type CardResult } from "@/lib/membership/billing-client";
import { loadCardSdk, type CardFieldsInstance } from "@/lib/membership/paypal-card-sdk";

type Currency = "JPY" | "USD";
type Period = "month" | "year";
const configs = new Map<string, Promise<CardConfig>>();
/** card-config once per visit and mode. Any failure reads as "no card payment" (the PayPal button stays as it is). */
function readConfig(mode: "sandbox" | "live") {
  let task = configs.get(mode);
  if (!task) {
    task = billingRequest("card-config", undefined, AbortSignal.timeout(15_000), mode).then(v => cardConfig(v, mode)).catch((): CardConfig => ({ enabled: false }));
    configs.set(mode, task);
  }
  return task;
}

/**
 * Card payment under the PRO card's PayPal button (PayPal Expanded Checkout card fields). Shown only when the billing
 * service says card payment is on for this currency; otherwise nothing renders and the card looks exactly as before.
 * The card number, expiry and security code are PayPal's own fields (iframes): no card data reaches Tech Phase. No
 * name, address or sign-in field is added. 3-D Secure runs in PayPal's window when the card fields submit.
 * The consent tick above the PayPal button covers this button too: without it nothing starts and the red line shows.
 */
export default function CardPay({ ja, mode, currency, period, requireConsent, disabled = false, onPaid, onExisting }: {
  ja: boolean; mode: "sandbox" | "live"; currency: Currency; period: Period; requireConsent: () => string | null; disabled?: boolean;
  onPaid: (status: CardResult) => void; onExisting?: () => void;
}) {
  const t = (a: string, b: string) => ja ? a : b;
  const [config, setConfig] = useState<CardConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"" | "declined" | "authentication" | "currency" | "failed" | "pending" | "review" | "unsupported" | "existing">("");
  const [refused, setRefused] = useState<Currency[]>([]);
  const fields = useRef<CardFieldsInstance | null>(null);
  const failure = useRef("");
  const number = useRef<HTMLDivElement>(null), expiry = useRef<HTMLDivElement>(null), cvv = useRef<HTMLDivElement>(null);
  const latest = useRef({ currency, period, consentAt: "", id: "" });
  latest.current.currency = currency; latest.current.period = period;

  useEffect(() => { let live = true; readConfig(mode).then(c => { if (live) setConfig(c); }); return () => { live = false; }; }, [mode]);
  const offered = config?.enabled === true && config.currencies.includes(currency) && !refused.includes(currency);

  // Card fields for the chosen currency (the SDK is loaded per currency). Rebuilt when the currency changes.
  useEffect(() => {
    if (!open || !offered || config?.enabled !== true) return;
    let live = true;
    const slots = [number.current, expiry.current, cvv.current];
    const reset = setTimeout(() => setReady(false), 0);
    loadCardSdk(config.clientId, currency).then(async sdk => {
      if (!live) return;
      const instance = sdk.CardFields({
        style: { input: { "font-size": "16px", color: "#f1f4f9", "font-family": "system-ui, sans-serif" }, ".invalid": { color: "#ff8a80" } },
        createOrder: async () => {
          try {
            const created = await billingRequest("card-create", { currency: latest.current.currency, period: latest.current.period,
              acceptedTerms: mode === "live" ? "pro-live-v1" : "sandbox-v1", consentAt: latest.current.consentAt }, AbortSignal.timeout(20_000), mode);
            latest.current.id = created.id;
            return created.orderId as string;
          } catch (error) { failure.current = error instanceof Error ? error.message : "billing-unavailable"; throw error; }
        },
        onApprove: async data => {
          try {
            const result = await billingRequest("card-capture", { id: latest.current.id, orderId: data.orderID }, AbortSignal.timeout(55_000), mode);
            finish(result.status as CardResult);
          } catch { setBusy(false); setNote("pending"); onPaid("payment-pending"); } // an interrupted answer is not a failed payment
        },
        onError: () => { setBusy(false); explain(); },
      });
      if (!instance.isEligible()) { if (live) setNote("unsupported"); return; }
      fields.current = instance;
      if (number.current) await instance.NumberField({ placeholder: t("カード番号", "Card number") }).render(number.current);
      if (expiry.current) await instance.ExpiryField({ placeholder: t("有効期限 (MM/YY)", "Expiry (MM/YY)") }).render(expiry.current);
      if (cvv.current) await instance.CVVField({ placeholder: t("セキュリティコード", "Security code") }).render(cvv.current);
      if (live) setReady(true);
    }).catch(() => { if (live) setNote("failed"); });
    return () => { live = false; clearTimeout(reset); fields.current = null; for (const el of slots) if (el) el.replaceChildren(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt per currency only
  }, [open, offered, currency, config]);

  /** Why the card form stopped: the billing service's answer to card-create when there was one, else a generic failure. */
  function explain() {
    const code = failure.current; failure.current = "";
    if (code === "existing-subscription") { if (onExisting) onExisting(); else setNote("existing"); }
    else if (code === "card-currency-unavailable") refuse();
    else setNote(current => current || "failed");
  }
  function refuse() { setRefused(list => list.includes(latest.current.currency) ? list : [...list, latest.current.currency]); setNote("currency"); setOpen(false); }
  function finish(status: CardResult) {
    setBusy(false);
    if (status === "verified") { setNote(""); onPaid(status); return; }
    if (status === "card-currency-unavailable") { refuse(); return; }
    setNote(status === "declined" ? "declined" : status === "authentication-failed" ? "authentication" : status === "payment-pending" ? "pending" : "review");
    if (status === "payment-pending" || status === "review-required") onPaid(status);
  }
  async function pay() {
    if (busy || disabled || !fields.current) return;
    const at = requireConsent();
    if (!at) return;
    latest.current.consentAt = at;
    setBusy(true); setNote(""); failure.current = "";
    // A rejected submit is an invalid card form, a closed 3-D Secure window or a failed create: nothing was charged.
    try { await fields.current.submit(); }
    catch { setBusy(false); if (failure.current) explain(); else setNote(current => current || "declined"); }
  }

  const message = {
    declined: t("カードでのお支払いができませんでした。カードの内容を確かめるか、別のカードかPayPalでお試しください。", "The card payment did not go through. Check the card, or try another card or PayPal."),
    authentication: t("カード会社の本人確認（3Dセキュア）が完了しませんでした。もう一度お試しください。", "Your card issuer's verification (3-D Secure) was not completed. Please try again."),
    currency: t("この通貨ではカードをお使いいただけません。PayPalでお申し込みください。", "Cards can't be used in this currency. Please subscribe with PayPal."),
    failed: t("カードでのお申し込みを開始できませんでした。時間をおいて、もう一度お試しください。", "Could not start the card payment. Please try again shortly."),
    pending: t("お支払いを確認しています。しばらくしてから、もう一度ご確認ください。", "We're confirming your payment. Please check again shortly."),
    review: t("お支払いを確認しています。確認が終わるまでお待ちください。", "Your payment is being reviewed. Please wait for the check to finish."),
    unsupported: t("この端末ではカード入力を表示できません。PayPalでお申し込みください。", "The card form can't be shown on this device. Please subscribe with PayPal."),
    existing: t("手続き中の契約があります。", "A checkout is already in progress."),
  } as const;
  if (!config?.enabled) return null;
  if (!offered) return note === "currency" ? <p className={styles.cardNote} role="status">{message.currency}</p> : null;
  return <div className={styles.cardPay}>
    {!open
      ? <button type="button" className={styles.cardToggle} disabled={disabled} onClick={() => { setNote(""); setOpen(true); }}>{t("カードで支払う", "Pay by card")}</button>
      : <>
        <div className={styles.cardFields} aria-busy={!ready}>
          <div ref={number} className={styles.cardField} />
          <div className={styles.cardRow}><div ref={expiry} className={styles.cardField} /><div ref={cvv} className={styles.cardField} /></div>
        </div>
        <button type="button" className={styles.paypal} disabled={busy || disabled || !ready} onClick={() => void pay()}>
          {busy ? t("お支払いを確認しています…", "Confirming payment…") : t("カードで申し込む", "Subscribe with card")}</button>
      </>}
    {note && <p className={styles.cardNote} role={note === "pending" || note === "review" ? "status" : "alert"}>{message[note]}</p>}
  </div>;
}
