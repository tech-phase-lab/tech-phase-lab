"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { checkoutUrl, liveCheckoutRequest, liveOrder, type LiveOrder } from "@/lib/resolute/live-checkout";
import { resoluteBankUrl } from "@/lib/membership/billing-client";
import theme from "../diagnosis.module.css";
import { THANKS } from "./copy";
import { thanksDelay, thanksStep, type Phase } from "./logic";
import styles from "./styles.module.css";
import Phrases from "../../research/phrases";

function amount(order: LiveOrder | null, en: boolean) {
  if (!order) return "—";
  const c = THANKS[en ? "en" : "ja"].box, n = Number(order.quote.value);
  return order.quote.currency === "JPY" ? `¥${n.toLocaleString("en-US")}${c.taxIncl}` : `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/**
 * RESOLUTE purchase complete (owner pack resolute-thanks-1203). ① checking → ② thanks, or ③ after a minute (still checking in the
 * background). On arrival the server is asked directly: a PayPal order approved by the buyer is completed now (capture), a card
 * order asks ROBOT PAYMENT (card-confirm); ROBOT PAYMENT's notice and PayPal's webhook settle it too, whichever comes first.
 */
export default function ThanksScreen({ orderId, language, guest, cancelled, gid }: { orderId: string | null; language: "ja" | "en"; guest: boolean; cancelled: boolean; gid: string | null }) {
  const en = language === "en", c = THANKS[en ? "en" : "ja"];
  const [phase, setPhase] = useState<Phase>("checking");
  const [order, setOrder] = useState<LiveOrder | null>(null);
  const started = useRef(0), captured = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null), done = useRef(false);
  const again = useRef<() => void>(() => {});
  const check = useCallback(async () => {
    if (!orderId || done.current) return;
    if (!started.current) started.current = Date.now();
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    let next: LiveOrder | null = null;
    try {
      next = liveOrder(gid && !guest
        ? await liveCheckoutRequest("card-confirm", { orderId, gid })
        : await liveCheckoutRequest(`orders/${orderId}`, undefined, guest));
      // A bank transfer order that came back here (no hand-off record on this device): its page is お振込のご案内.
      if (next.provider === "bank") { done.current = true; window.location.replace(resoluteBankUrl(next.orderId)); return; }
      let step = thanksStep(next, cancelled);
      if (step === "capture" && !captured.current) {
        captured.current = true;
        try { await liveCheckoutRequest("capture", { orderId }, guest); }
        catch (e) { const code = e instanceof Error ? e.message : ""; if (!["PAYMENT_UNAVAILABLE", "PAYPAL_UNAVAILABLE", "RATE_LIMITED"].includes(code)) step = "checkout"; }
        if (step !== "checkout") { next = liveOrder(await liveCheckoutRequest(`orders/${orderId}`, undefined, guest)); step = thanksStep(next, cancelled); }
      }
      setOrder(next);
      if (step === "checkout") { done.current = true; window.location.replace(checkoutUrl(language, orderId, false, guest)); return; }
      if (step === "paid" || step === "cancelled" || step === "declined") { done.current = true; setPhase(step); return; }
    } catch { /* a failed read is retried below */ }
    const elapsed = Date.now() - started.current, delay = thanksDelay(elapsed);
    if (elapsed >= 60_000) setPhase("slow");
    if (delay !== null) timer.current = setTimeout(() => again.current(), delay);
  }, [orderId, gid, guest, cancelled, language]);
  useEffect(() => { again.current = () => void check(); }, [check]);
  useEffect(() => {
    done.current = false;
    if (!orderId) { window.location.replace(checkoutUrl(language)); return; }
    const first = setTimeout(() => void check(), 0);
    return () => { clearTimeout(first); if (timer.current) clearTimeout(timer.current); done.current = true; };
  }, [orderId, language, check]);

  const failed = phase === "cancelled" || phase === "declined";
  const mark = phase === "paid" ? <span className={`${styles.mark} ${styles.tick}`} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
    : phase === "checking" ? <span className={`${styles.mark} ${styles.spin}`} aria-hidden="true" />
    : <span className={`${styles.mark} ${styles.dots}`} aria-hidden="true">…</span>;
  const title = phase === "paid" ? c.paid.title : phase === "slow" ? c.slow.title : failed ? c.failed.title : c.checking.title;
  const lines: readonly string[] = phase === "paid" ? [c.paid.line1, order?.email ? c.paid.mailTo(order.email) : c.paid.mail]
    : phase === "slow" ? c.slow.lines : phase === "cancelled" ? [c.failed.paypal] : phase === "declined" ? [c.failed.card] : c.checking.lines;
  const start = order?.claimRequired ? checkoutUrl(language, orderId, false, true) : `/resolute?lang=${language}`;
  return <main className={`${theme.page} ${theme.mobile}`} lang={language}>
    <div className={styles.wrap}>
      <section className={styles.card} data-thanks={phase} aria-live="polite">
        <p className={styles.word}>RESOLUTE</p>
        {mark}
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.lines}>{lines.map(line => <span key={line}>{line}</span>)}</p>
        {!failed && <dl className={styles.box} data-order-box="">
          <div><dt>{c.box.product}</dt><dd>RESOLUTE</dd></div>
          <div><dt>{c.box.paid}</dt><dd>{amount(order, en)}</dd></div>
          <div><dt>{c.box.method}</dt><dd>{order ? (order.provider === "card" ? c.box.card : c.box.paypal) : "—"}</dd></div>
        </dl>}
        {phase === "paid" && order && !order.claimRequired && order.quote.kind === "initial" && <div className={styles.alertNote} data-alerts-unset="">
          <b>{c.alerts.title}</b><span><Phrases text={c.alerts.line} /></span>
          <a href={`/resolute/alerts?lang=${language}`} data-alerts-link="">{c.alerts.button}</a>
        </div>}
        <div className={styles.actions}>
          {phase === "paid" && <a className={styles.primary} href={start}>{c.paid.button}</a>}
          {phase === "slow" && <button type="button" className={styles.ghost} onClick={() => void check()}>{c.slow.button}</button>}
          {failed && <a className={styles.ghost} href={checkoutUrl(language)}>{c.failed.button}</a>}
        </div>
      </section>
    </div>
  </main>;
}
