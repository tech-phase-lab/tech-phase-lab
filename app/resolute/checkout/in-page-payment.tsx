"use client";
import { useEffect, useRef, useState } from "react";
import { loadPaypalSdk, type PaypalComponent, type PaypalSdkOptions } from "@/lib/payments/paypal-sdk";
import type { CheckoutMethods } from "./methods";
import type { LiveOrder, PaymentMethod } from "@/lib/resolute/live-checkout";
import styles from "./styles.module.css";

// In-page payment (PayPal Expanded Checkout, behind RESOLUTE_CARD_FIELDS_ENABLED): card fields (card number, expiry and
// security code only; PayPal needs no name or postal code), PayPal's 3-D Secure window on top of this page, the
// in-page PayPal button. Same panel, same consent tick right
// above the buttons, no sign-in prompt here. The server decides every amount and checks the 3-D Secure result.
// Anything that cannot start (the SDK does not load, cards are not offered to this account) falls back to today's
// "Pay with PayPal" redirect button (onFallback).

/* eslint-disable @typescript-eslint/no-explicit-any -- PayPal's browser SDK is an untyped global. */
type Sdk = any;
export type InPageProps = {
  en: boolean; kind: "initial" | "renewal"; methods: CheckoutMethods; disabled: boolean;
  /** The consent tick: the time it was ticked, or null (the red line shows and nothing is sent). */
  requireConsent: () => string | null;
  /** Creates (or returns, for the same try) the in-page order. */
  start: (method: PaymentMethod, consentAt: string) => Promise<LiveOrder>;
  /** Completes a confirmed order on the server (capture with the liability-shift gate). */
  finish: (order: LiveOrder) => Promise<void>;
  onError: (code: string, method: PaymentMethod) => void;
  onFallback: () => void;
  onBusy: (busy: boolean) => void;
  loadSdk?: (options: PaypalSdkOptions) => Promise<Sdk>;
};

const fieldStyle = { input: { "font-size": "16px", color: "#f0eee6", "font-family": "system-ui, sans-serif" },
  ".invalid": { color: "#f07b6b" }, ":focus": { color: "#fff2c6" } };
/** PayPal's card-field error names (and our own server codes) to the codes the screen has words for. */
export function cardErrorCode(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/^[A-Z_]{3,40}$/.test(text)) return text;
  if (/PAYER_CANNOT_PAY|CARD_TYPE_NOT_SUPPORTED|not eligible/i.test(text)) return "CARD_UNAVAILABLE";
  if (/INVALID_(NUMBER|EXPIRY|CVV|SECURITY_CODE)|INVALID_CARD|validation/i.test(text)) return "CARD_FIELDS_INVALID";
  if (/3DS|three.?d|authenticat/i.test(text)) return "CARD_AUTHENTICATION_REQUIRED";
  if (/DECLINED/i.test(text)) return "PAYMENT_DECLINED";
  return "PAYMENT_UNAVAILABLE";
}

export default function InPagePayment(props: InPageProps) {
  const { en, methods, disabled } = props;
  const currency = en ? "USD" : "JPY";
  // The SDK callbacks are created once; they read the latest props from here.
  const ref = useRef(props);
  useEffect(() => { ref.current = props; });
  const number = useRef<HTMLDivElement>(null), expiry = useRef<HTMLDivElement>(null), cvv = useRef<HTMLDivElement>(null);
  const paypalButton = useRef<HTMLDivElement>(null);
  const card = useRef<Sdk>(null), sdkRef = useRef<Sdk>(null), lock = useRef(false), consentAt = useRef<string | null>(null);
  const cardOrder = useRef<LiveOrder | null>(null), walletOrder = useRef<LiveOrder | null>(null);
  const [ready, setReady] = useState(false), [cardOk, setCardOk] = useState(true);

  function busy(on: boolean) { lock.current = on; ref.current.onBusy(on); }
  function fail(code: string, method: PaymentMethod) {
    busy(false);
    if (code === "CARD_UNAVAILABLE" && method === "card") setCardOk(false);
    ref.current.onError(code, method);
  }

  useEffect(() => {
    let live = true;
    const load = ref.current.loadSdk ?? (options => loadPaypalSdk(options));
    const components: PaypalComponent[] = ["buttons", "card-fields"];
    // One namespace per currency, so switching the display language (JPY ↔ USD) never mixes two SDK configurations.
    load({ clientId: methods.clientId, currency, components, locale: en ? "en_US" : "ja_JP", disableFunding: ["card", "credit", "paylater"],
      namespace: `paypal_resolute_${currency.toLowerCase()}` }).then(async sdk => {
      if (!live) return;
      sdkRef.current = sdk;
      // Card fields. createOrder runs when the buyer presses the card button (submit); 3-D Secure opens on top of the page.
      const fields = sdk.CardFields({
        style: fieldStyle,
        createOrder: async () => {
          const order = await ref.current.start("card", consentAt.current as string);
          cardOrder.current = order;
          return order.paypalOrderId;
        },
        onApprove: async () => {
          try { if (cardOrder.current) await ref.current.finish(cardOrder.current); busy(false); }
          catch (e) { fail(cardErrorCode(e), "card"); }
        },
        onCancel: () => fail("CARD_AUTHENTICATION_REQUIRED", "card"),
        onError: (e: unknown) => fail(cardErrorCode(e), "card"),
      });
      let cards = false;
      if (fields.isEligible() && number.current && expiry.current && cvv.current) {
        await Promise.all([
          fields.NumberField({ placeholder: en ? "Card number" : "カード番号" }).render(number.current),
          fields.ExpiryField({ placeholder: en ? "MM / YY" : "月 / 年" }).render(expiry.current),
          fields.CVVField({ placeholder: en ? "Security code" : "セキュリティコード" }).render(cvv.current),
        ]);
        card.current = fields; cards = true;
      }
      if (!live) return;
      setCardOk(cards);
      // The PayPal button, on this page (PayPal's window opens on top; the vault request is the server's, as before).
      let paypalShown = false;
      const button = sdk.Buttons?.({ fundingSource: sdk.FUNDING?.PAYPAL, style: { layout: "horizontal", shape: "pill", height: 48, label: "paypal", tagline: false },
        onClick: (_data: unknown, actions: { resolve: () => unknown; reject: () => unknown }) => {
          if (lock.current || ref.current.disabled) return actions.reject();
          const at = ref.current.requireConsent();
          if (!at) return actions.reject();
          consentAt.current = at; return actions.resolve();
        },
        createOrder: async () => { const order = await ref.current.start("paypal", consentAt.current as string); walletOrder.current = order; busy(true); return order.paypalOrderId; },
        onApprove: async () => { try { if (walletOrder.current) await ref.current.finish(walletOrder.current); busy(false); } catch (e) { fail(cardErrorCode(e), "paypal"); } },
        onCancel: () => busy(false),
        onError: (e: unknown) => fail(cardErrorCode(e), "paypal") });
      if (button?.isEligible?.() && paypalButton.current) { await button.render(paypalButton.current); paypalShown = true; }
      if (!live) return;
      if (!cards && !paypalShown) { ref.current.onFallback(); return; }
      setReady(true);
    }).catch(() => { if (live) ref.current.onFallback(); });
    return () => { live = false; };
    // The SDK configuration follows the currency; the callbacks read the latest props through ref.
  }, [currency]); // eslint-disable-line react-hooks/exhaustive-deps

  async function payByCard() {
    if (lock.current || disabled || !card.current) return;
    const at = props.requireConsent();
    if (!at) return;
    consentAt.current = at;
    busy(true);
    try {
      const state = await card.current.getState?.();
      if (state && state.isFormValid === false) { fail("CARD_FIELDS_INVALID", "card"); return; }
      await card.current.submit();
    } catch (e) { fail(cardErrorCode(e), "card"); }
  }

  return <div className={styles.inPage} data-in-page="" aria-busy={!ready || undefined}>
   {cardOk && <div className={styles.cardFields} data-card-fields="">
    <div className={styles.cardField} ref={number} data-field="number" aria-label={en ? "Card number" : "カード番号"} />
    <div className={styles.cardRow}>
     <div className={styles.cardField} ref={expiry} data-field="expiry" aria-label={en ? "Expiry date" : "有効期限"} />
     <div className={styles.cardField} ref={cvv} data-field="cvv" aria-label={en ? "Security code" : "セキュリティコード"} />
    </div>
    <button type="button" className={styles.pay} disabled={disabled || !ready} onClick={() => void payByCard()}>{en ? "Pay by card" : "カードで支払う"}</button>
    <p className={styles.note}>{en ? "Your card company may ask you to confirm it’s you (3-D Secure)." : "カード会社の本人認証（3Dセキュア）画面が表示される場合があります。"}</p>
   </div>}
   {cardOk && <p className={styles.or}><span>{en ? "or" : "または"}</span></p>}
   <div className={styles.walletButton} ref={paypalButton} data-paypal-button="" />
   {!ready && <p role="status" className={styles.small}>{en ? "Loading payment options…" : "お支払い方法を読み込んでいます…"}</p>}
  </div>;
}
