"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./pay-sheet.module.css";
import { yenNote } from "@/lib/membership/card-yen";

export type PayMethod = "card" | "paypal";
/** English only (owner, Dec 5): the card is charged in yen, so its row says the yen price and that the card company sets the rate. */
export type CardYen = { amount: string; usd: string };
const COPY = {
  ja: { title: "お支払い方法", card: "カード", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "銀行口座からも払えます" },
  en: { title: "Payment method", card: "Card", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "You can also pay from a bank account" },
} as const;
/** PRO 「申し込む」 → お支払い方法 (owner pack checkout-1203). A row goes straight on; a tap outside or a pull down closes it. */
export default function PaySheet({ ja, onChoose, onClose, cardYen }: { ja: boolean; onChoose: (method: PayMethod) => void; onClose: () => void; cardYen?: CardYen }) {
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
  const row = (method: PayMethod, name: string, sub: string) => <button type="button" className={styles.row} data-pay={method} onClick={() => onChoose(method)}>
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
      {row("card", c.card, c.cardSub)}
      {row("paypal", "PayPal", c.paypalSub)}
    </div>
  </div>;
}
