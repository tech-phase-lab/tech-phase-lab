"use client";
import type { ReactNode } from "react";
import styles from "./pay-choice.module.css";

export type PayMethod = "card" | "paypal";
const COPY = {
  ja: { card: "カード", cardSub: "VISA・Master・JCB・AMEX", paypalSub: "銀行口座からも払えます", group: "お支払い方法" },
  en: { card: "Card", cardSub: "VISA・Master・JCB・AMEX", paypalSub: "Bank account also accepted", group: "Payment method" },
} as const;
/** RESOLUTE purchase blocks (owner pack checkout-1203): カード / PayPal side by side, then the consent row (children), centred,
 * the pair exactly as wide as the consent row. Card is the first choice. Only shown when card payment is available. */
export default function PayChoice({ en, value, onChange, children }: { en: boolean; value: PayMethod; onChange: (next: PayMethod) => void; children: ReactNode }) {
  const c = COPY[en ? "en" : "ja"];
  const box = (method: PayMethod, title: string, sub: string) => <label className={styles.box} data-selected={value === method ? "" : undefined} data-pay={method}>
    <input type="radio" name="resolute-pay-method" value={method} checked={value === method} onChange={() => onChange(method)} />
    <span className={styles.radio} aria-hidden="true" />
    <span className={styles.text}><span className={styles.title}>{title}</span><span className={styles.sub}>{sub}</span></span>
  </label>;
  return <div className={styles.stack} data-pay-choice="">
    <div className={styles.row} role="radiogroup" aria-label={c.group}>{box("card", c.card, c.cardSub)}{box("paypal", "PayPal", c.paypalSub)}</div>
    {children}
  </div>;
}
