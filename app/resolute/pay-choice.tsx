"use client";
import type { ReactNode } from "react";
import styles from "./pay-choice.module.css";

export type PayMethod = "card" | "paypal" | "bank";
const COPY = {
  ja: { card: "カード", cardSub: "VISA・Master・JCB・AMEX", paypalSub: "銀行口座からも払えます", bank: "銀行振込", group: "お支払い方法" },
  en: { card: "Card", cardSub: "VISA・Master・JCB・AMEX", paypalSub: "Or pay from a bank account", group: "Payment method" },
} as const;
/** RESOLUTE purchase blocks (owner pack checkout-1203): カード / PayPal side by side, then the consent row (children), centred,
 * the pair exactly as wide as the consent row. Card is the first choice. Only shown when card payment is available.
 * Bank transfer (owner pack resolute-bank-1209): Japanese only, three boxes カード / PayPal / 銀行振込 in the same total width, 6px apart,
 * each only the round mark and the name (no second line). English keeps the two boxes exactly as before. */
export default function PayChoice({ en, value, onChange, children, bank = false }: { en: boolean; value: PayMethod; onChange: (next: PayMethod) => void; children: ReactNode; bank?: boolean }) {
  const three = bank && !en;
  const box = (method: PayMethod, title: string, sub: string | null) => <label className={styles.box} data-selected={value === method ? "" : undefined} data-pay={method}>
    <input type="radio" name="resolute-pay-method" value={method} checked={value === method} onChange={() => onChange(method)} />
    <span className={styles.radio} aria-hidden="true" />
    <span className={styles.text}><span className={styles.title}>{title}</span>{sub !== null && <span className={styles.sub}>{sub}</span>}</span>
  </label>;
  if (three) return <div className={styles.stack} data-pay-choice="">
    <div className={`${styles.row} ${styles.three}`} role="radiogroup" aria-label={COPY.ja.group} data-count="3">{box("card", COPY.ja.card, null)}{box("paypal", "PayPal", null)}{box("bank", COPY.ja.bank, null)}</div>
    {children}
  </div>;
  const c = COPY[en ? "en" : "ja"];
  return <div className={styles.stack} data-pay-choice="">
    <div className={styles.row} role="radiogroup" aria-label={c.group}>{box("card", c.card, c.cardSub)}{box("paypal", "PayPal", c.paypalSub)}</div>
    {children}
  </div>;
}
