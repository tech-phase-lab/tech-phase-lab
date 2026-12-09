"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./pay-sheet.module.css";
import { yenNote } from "@/lib/membership/card-yen";
import { loadPaypalSdk, proSubscriptionButtons } from "@/lib/membership/paypal-sdk";

export type PayMethod = "card" | "paypal";
/** RESOLUTE's sheet (owner pack resolute-paysheet-1209) adds 銀行振込 under PayPal; PRO never shows it. */
export type SheetMethod = PayMethod | "bank";
/** English only (owner, Dec 5): the card is charged in yen, so its row says the yen price and that the card company sets the rate. */
export type CardYen = { amount: string; usd: string };
/** PayPal's own button (owner, Dec 8): PayPal log-in only, no guest card. start() creates the subscription on the billing service. */
export type PaypalButton = { clientId: string; start: () => Promise<{ id: string; paypalId: string }> };
const COPY = {
  ja: { title: "お支払い方法", card: "カード", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "銀行口座からも払えます", bank: "銀行振込", bankSub: "ネットバンキング・ATMから振り込む",
    paypalNote: "PayPalにログインしてお支払いください。", paypalLoading: "PayPalのボタンを読み込んでいます…", paypalApproved: "お申し込みを確認しています…",
    paypalError: "PayPalを開けませんでした。時間をおいて、もう一度お試しください。" },
  en: { title: "Payment method", card: "Card", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "You can also pay from a bank account",
    paypalNote: "Please sign in to PayPal to pay.", paypalLoading: "Loading the PayPal button…", paypalApproved: "Confirming your subscription…",
    paypalError: "Could not open PayPal. Please try again shortly." },
} as const;

/** The PayPal part of the sheet: one sentence and PayPal's button. The box keeps the button's height so nothing moves. */
function PaypalPart({ ja, paypal }: { ja: boolean; paypal: PaypalButton }) {
  const c = COPY[ja ? "ja" : "en"];
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "approved" | "error">("loading");
  const start = useRef(paypal.start);
  useEffect(() => { start.current = paypal.start; });
  useEffect(() => {
    let active = true, close: (() => Promise<void>) | undefined;
    loadPaypalSdk(paypal.clientId).then(async sdk => {
      if (!active || !box.current) return;
      const buttons = proSubscriptionButtons(sdk, () => start.current(), {
        onApproved: path => { setState("approved"); window.location.assign(path); },
        onCancel: () => undefined, // PayPal's window was closed: the sheet stays, the member may press the button again.
        onError: () => { if (active) setState("error"); },
      });
      if (!buttons.isEligible()) throw Error("paypal-sdk");
      close = buttons.close;
      // The button shows as soon as PayPal draws it; render() itself can settle a few seconds later.
      setState(current => current === "loading" ? "ready" : current);
      await buttons.render(box.current);
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; void close?.().catch(() => {}); };
  }, [paypal.clientId]);
  return <div className={styles.paypal} data-pay="paypal">
    <p className={styles.paypalNote}>{c.paypalNote}</p>
    <div ref={box} className={styles.paypalBox} data-paypal-button="" aria-busy={state === "loading"} />
    {state === "loading" && <p className={styles.paypalWait} role="status">{c.paypalLoading}</p>}
    {state === "approved" && <p className={styles.paypalWait} role="status">{c.paypalApproved}</p>}
    {state === "error" && <p className={styles.paypalError} role="alert">{c.paypalError}</p>}
  </div>;
}

/** PRO 「申し込む」 → お支払い方法 (owner pack checkout-1203). A row goes straight on; a tap outside or a pull down closes it.
 * card: the card row (ROBOT PAYMENT switch on). paypal: PayPal's own button in place of the PayPal row (owner, Dec 8); without it
 * (PayPal button not available, e.g. the PRO introduction card) the PayPal row as before.
 * Shared with RESOLUTE's 「購入する」 (owner pack resolute-paysheet-1209): the same sheet, with its own PayPal line (paypalSub) and,
 * Japanese only, the 銀行振込 row (bank). PRO passes neither, so PRO's sheet is exactly as before. */
export default function PaySheet<M extends SheetMethod = PayMethod>({ ja, onChoose, onClose, cardYen, card = true, paypal, paypalSub, bank = false }: { ja: boolean; onChoose: (method: M) => void; onClose: () => void; cardYen?: CardYen; card?: boolean; paypal?: PaypalButton; paypalSub?: string; bank?: boolean }) {
  const c = COPY[ja ? "ja" : "en"];
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector("button")?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus?.(); };
  }, [onClose]);
  const yen = !ja && cardYen ? cardYen : null;
  const row = (method: SheetMethod, name: string, sub: string) => <button type="button" className={styles.row} data-pay={method} onClick={() => onChoose(method as M)}>
    <span className={styles.text}><span className={styles.name}>{name}</span><span className={styles.sub}>{sub}</span>
      {method === "card" && yen && <><span className={styles.yen} data-card-yen="">{yen.amount}</span><span className={styles.yenNote}>{yenNote(yen.usd)}</span></>}</span>
    <span className={styles.chev} aria-hidden="true">›</span>
  </button>;
  return <div className={styles.scrim} onClick={onClose} data-pay-sheet="">
    <div ref={ref} className={styles.sheet} role="dialog" aria-modal="true" aria-label={c.title} onClick={event => event.stopPropagation()}
      style={drag ? { transform: `translateY(${drag}px)`, transition: "none" } : undefined}
      onTouchStart={event => { start.current = event.touches[0].clientY; }}
      onTouchMove={event => { if (start.current !== null) setDrag(Math.max(0, event.touches[0].clientY - start.current)); }}
      onTouchEnd={() => { const pulled = drag; start.current = null; setDrag(0); if (pulled > 70) onClose(); }}>
      <div className={styles.handle} aria-hidden="true" />
      <h2 className={styles.title}>{c.title}</h2>
      {card && row("card", c.card, c.cardSub)}
      {paypal ? <PaypalPart ja={ja} paypal={paypal} /> : row("paypal", "PayPal", paypalSub ?? c.paypalSub)}
      {bank && ja && row("bank", COPY.ja.bank, COPY.ja.bankSub)}
    </div>
  </div>;
}
