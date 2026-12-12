"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import ResearchToolShell from "../../research-tool-shell";
import { useResearchLanguage } from "../../use-research-language";
import { useIdentityRefresh } from "../../identity-provider";
import { billingRequest, billingSummary, verifyBillingReturn } from "@/lib/membership/billing-client";
import { getJson } from "../../account/account-data";
import { PRO_THANKS } from "./copy";
import { nextLabel, paidLabel, proThanksDelay, proThanksReconcileDue, type Phase } from "./logic";
import styles from "./styles.module.css";

type Info = { period: "month" | "year" | null; amount: number | null; currency: "JPY" | "USD"; next: string | null };
const PRICE = { JPY: { month: 2980, year: 29800 }, USD: { month: 20, year: 200 } } as const;

/**
 * PRO sign-up complete (owner pack pro-thanks-1205), built like RESOLUTE's (resolute-thanks-1203). ① checking → ② welcome, or ③ after
 * a minute (still checking in the background). Card: the server is asked every 2 s and, when the inquiry is on, asks ROBOT PAYMENT
 * itself; the kickback settles it too, whichever comes first. PayPal: the subscription is reconciled with PayPal on arrival and again
 * while the first payment is not in yet (every 10 s, then every minute).
 * When PRO is confirmed the header is told at once (fresh session token, then the membership check).
 */
export default function ProThanksScreen({ language, card, paypal, gid, cancelled, guest = false }: { language: "ja" | "en"; card: string | null; paypal: string | null; gid: string | null; cancelled: boolean; guest?: boolean }) {
  const [lang, setLang] = useResearchLanguage();
  useEffect(() => { if (lang !== language) setLang(language); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, from the return link
  const ja = lang === "ja", c = PRO_THANKS[ja ? "ja" : "en"];
  const refreshIdentity = useIdentityRefresh();
  const method: "card" | "paypal" = card ? "card" : "paypal";
  const [phase, setPhase] = useState<Phase>(paypal && cancelled ? "failed" : "checking");
  const [info, setInfo] = useState<Info>({ period: null, amount: null, currency: "JPY", next: null });
  const started = useRef(0), reconciledAt = useRef<number | null>(null), done = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const again = useRef<() => void>(() => {});

  const confirmed = useCallback(async (next: string | null) => {
    done.current = true;
    setPhase("paid");
    // A guest has no account yet: nothing to refresh, no contract to read (the claim link was mailed).
    if (guest) return;
    // The header switches from FREE to PRO now: a fresh session token, then the membership check everywhere on the page.
    try { await refreshIdentity(true); } catch { /* the check below still reads the server */ }
    window.dispatchEvent(new Event("tech-phase:membership-changed"));
    if (!next) try { next = (await getJson("/api/research/account/contract")).nextBillingAt ?? null; } catch { next = null; }
    setInfo(value => ({ ...value, next }));
  }, [refreshIdentity, guest]);

  const check = useCallback(async () => {
    if (done.current || (!card && !paypal)) return;
    if (!started.current) started.current = Date.now();
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const signal = AbortSignal.timeout(25_000);
    try {
      if (card) {
        const r = await billingRequest("card-status", { id: card, ...(gid ? { gid } : {}) }, signal, "live");
        if (r.period === "month" || r.period === "year") setInfo(value => ({ ...value, period: r.period, amount: Number(r.amount) || PRICE.JPY[r.period as "month" | "year"], currency: "JPY" }));
        if (r.outcome === "paid") { await confirmed(r.nextBillingAt ?? null); return; }
        if (r.outcome === "declined") { done.current = true; setPhase("failed"); return; }
      } else if (paypal) {
        let summary = billingSummary(await billingRequest("status", undefined, signal, "live"), "live");
        const sub = summary.subscription;
        if (sub?.id === paypal) {
          const period = sub.period === "year" ? "year" : "month";
          setInfo(value => ({ ...value, period, amount: PRICE[sub.currency][period], currency: sub.currency }));
          // Back from PayPal: ask PayPal now instead of waiting for its webhook, and again while the first payment is not in yet
          // (proThanksReconcileDue); the webhook and the recovery job settle it too.
          const elapsed = Date.now() - started.current;
          if (summary.plan !== "pro" && proThanksReconcileDue(elapsed, reconciledAt.current)) {
            reconciledAt.current = elapsed;
            const result = await verifyBillingReturn({ id: paypal, cancelled: false }, summary, signal);
            if (result) summary = result.summary;
          }
          if (summary.plan === "pro" && summary.subscription?.id === paypal) { await confirmed(null); return; }
        }
      }
    } catch { /* a failed read is retried below */ }
    if (done.current) return;
    const elapsed = Date.now() - started.current, delay = proThanksDelay(elapsed);
    if (elapsed >= 60_000) setPhase("slow");
    if (delay !== null) timer.current = setTimeout(() => again.current(), delay);
  }, [card, paypal, gid, confirmed]);
  useEffect(() => { again.current = () => void check(); }, [check]);
  useEffect(() => {
    done.current = phase === "failed";
    if (!card && !paypal) { window.location.replace("/research/pro"); return; }
    const first = setTimeout(() => void check(), 0);
    return () => { clearTimeout(first); if (timer.current) clearTimeout(timer.current); done.current = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival
  }, [card, paypal, check]);

  const failed = phase === "failed";
  const mark = phase === "paid" ? <span className={`${styles.mark} ${styles.tick}`} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
    : phase === "checking" ? <span className={`${styles.mark} ${styles.spin}`} aria-hidden="true" />
    : <span className={`${styles.mark} ${styles.dots}`} aria-hidden="true">…</span>;
  const paidCopy = guest ? c.guestPaid : c.paid;
  const title = phase === "paid" ? paidCopy.title : phase === "slow" ? c.slow.title : failed ? c.failed.title : c.checking.title;
  const lines: readonly string[] = phase === "paid" ? paidCopy.lines : phase === "slow" ? c.slow.lines : failed ? [method === "card" ? c.failed.card : c.failed.paypal] : c.checking.lines;
  const plan = info.period ? c.box[info.period] : "—", paid = info.amount !== null ? paidLabel(info.amount, info.currency, ja) : "—";
  return <ResearchToolShell lang={lang} setLang={setLang} title="Tech Phase PRO" description="" showHeading={false}>
    <div className={styles.wrap}>
      <section className={styles.card} data-pro-thanks={phase} aria-live="polite">
        <p className={styles.word}><svg width="22" height="18" viewBox="0 0 26 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 18 L2 6 L8.5 11 L13 3 L17.5 11 L24 6 L23 18 Z" /></svg>TECH PHASE PRO</p>
        {mark}
        <h1 className={styles.title} data-one-line="">{title}</h1>
        <p className={`${styles.lines} ${failed ? styles.wrapLines : ""}`}>{lines.map(line => <span key={line} data-one-line={failed ? undefined : ""}>{line}</span>)}</p>
        {!failed && <dl className={styles.box} data-order-box="">
          <div><dt>{c.box.plan}</dt><dd>{plan}</dd></div>
          <div><dt>{c.box.paid}</dt><dd>{paid}</dd></div>
          {phase === "paid" && !guest
            ? <div><dt>{c.box.next}</dt><dd>{info.next ? nextLabel(info.next, ja) : "—"}</dd></div>
            : <div><dt>{c.box.method}</dt><dd>{method === "card" ? c.box.card : c.box.paypal}</dd></div>}
        </dl>}
        <div className={styles.actions}>
          {phase === "paid" && <a className={styles.primary} href={guest ? `/research/pro/claim${ja ? "" : "?lang=en"}` : "/research"}>{paidCopy.button}</a>}
          {phase === "slow" && <button type="button" className={styles.ghost} onClick={() => void check()}>{c.slow.button}</button>}
          {failed && <a className={styles.ghost} href="/research/pro">{c.failed.button}</a>}
        </div>
      </section>
    </div>
  </ResearchToolShell>;
}
