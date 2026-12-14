"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./pay-sheet.module.css";
import { yenNote } from "@/lib/membership/card-yen";
import { loadPaypalSdk, proSubscriptionButtons } from "@/lib/membership/paypal-sdk";

export type PayMethod = "card" | "paypal";
/** 銀行振込 under PayPal (Japanese only): RESOLUTE's sheet (owner pack resolute-paysheet-1209) and PRO's yearly sheet (owner, Dec 11;
 * monthly never shows it). */
export type SheetMethod = PayMethod | "bank";
/** English only (owner, Dec 5): the card is charged in yen, so its row says the yen price and that the card company sets the rate. */
export type CardYen = { amount: string; usd: string };
/** PayPal's own button (owner, Dec 8): PayPal log-in only, no guest card. start() creates the subscription on the billing service. */
export type PaypalButton = { clientId: string; start: () => Promise<{ id: string; paypalId: string }> };
/**
 * A buyer without an account (owner, Dec 12) gives one e-mail address before paying: it is where the receipt and the link that attaches
 * the purchase to an account are sent. methods: the rows that ask for it (RESOLUTE: bank transfer only, after its row is tapped);
 * without it the step comes first, before every row (Tech Phase PRO). submit() keeps the address on the server; a refusal stays here.
 */
export type EmailStep = { submit: (address: string) => Promise<void>; note: string; methods?: SheetMethod[];
  /** Owner pack fix-1213 §7: 「アカウントをお持ちの方 ログイン ›」 under 次へ. Called with what was typed so far (kept for a cancelled sign-in). */
  signIn?: (draft: string) => void;
  /** Back from a sign-in that failed or was given up: the address typed before. */
  initial?: string;
  /** Open the sheet on the e-mail step of this method at once (RESOLUTE bank, back from a cancelled sign-in). */
  startAt?: SheetMethod };
/** The e-mail step's one-line note (owner pack fix-1213 §7-1). Pay-screens-1214 §1: the only mail comes after the payment is confirmed. */
export const EMAIL_STEP_NOTE = { ja: "お支払い後に、PROのご案内をメールでお送りします。", en: "We'll email your PRO access after payment." } as const;
/** The address shape the billing service accepts (services/tech-phase-billing/guest.mjs guestEmail). */
export const sheetEmail = (value: string) => { const v = value.trim();
  return v.length >= 6 && v.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v) ? v : null; };
const COPY = {
  // The PayPal row reads the same on PRO and RESOLUTE (owner, Dec 11: the two sheets must look exactly alike; = RESOLUTE_PAYPAL_SUB).
  ja: { title: "お支払い方法", card: "カード", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "PayPalのアカウントで支払う", bank: "銀行振込", bankSub: "ネットバンキング・ATMから振り込む",
    paypalNote: "下のボタンでPayPalを開きます。", back: "戻る", paypalLoading: "PayPalのボタンを読み込んでいます…", paypalApproved: "お申し込みを確認しています…",
    paypalError: "PayPalを開けませんでした。時間をおいて、もう一度お試しください。",
    emailTitle: "メールアドレス", emailLabel: "メールアドレス", emailNext: "次へ", haveAccount: "アカウントをお持ちの方", logIn: "ログイン", emailBad: "メールアドレスを確認してください。", emailFailed: "うまくいきませんでした。時間をおいて、もう一度お試しください。" },
  en: { title: "Payment method", card: "Card", cardSub: "VISA・Mastercard・JCB・AMEX・Diners", paypalSub: "Pay with your PayPal account",
    paypalNote: "Continue with PayPal below.", back: "Back", paypalLoading: "Loading the PayPal button…", paypalApproved: "Confirming your subscription…",
    paypalError: "Could not open PayPal. Please try again shortly.",
    emailTitle: "Your email", emailLabel: "Email", emailNext: "Continue", haveAccount: "Have an account?", logIn: "Sign in", emailBad: "Please check your email address.", emailFailed: "Something went wrong. Please try again shortly." },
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

/** The e-mail step: one field, the sheet's own colours, 次へ. */
function EmailPart({ ja, step, onDone }: { ja: boolean; step: EmailStep; onDone: () => void }) {
  const c = COPY[ja ? "ja" : "en"];
  const [value, setValue] = useState(step.initial ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<"bad" | "failed" | null>(null);
  async function next() {
    const address = sheetEmail(value);
    if (!address) { setError("bad"); return; }
    setBusy(true); setError(null);
    try { await step.submit(address); onDone(); } catch { setError("failed"); } finally { setBusy(false); }
  }
  return <form data-pay-step="email" onSubmit={event => { event.preventDefault(); void next(); }}>
    {/* Owner pack fix-1213 §7: one-line note, no label over the field (the heading says it), example@email.com as its placeholder. */}
    <p className={styles.emailNote}>{step.note}</p>
    <input className={styles.emailField} type="email" inputMode="email" autoComplete="email" required maxLength={254} placeholder="example@email.com"
      aria-label={c.emailLabel} value={value} onChange={event => setValue(event.target.value)} aria-invalid={error === "bad" || undefined} />
    <button type="submit" className={styles.emailNext} disabled={busy}>{c.emailNext}</button>
    {error && <p className={styles.emailError} role="alert">{error === "bad" ? c.emailBad : c.emailFailed}</p>}
    {step.signIn && <p className={styles.emailLogin}>{c.haveAccount}<button type="button" className={styles.emailLoginLink} data-pay-signin=""
      onClick={() => step.signIn?.(value)}>{c.logIn} ›</button></p>}
  </form>;
}

/** PRO 「申し込む」 → お支払い方法 (owner pack checkout-1203). A row goes straight on; a tap outside or a pull down closes it.
 * card: the card row (ROBOT PAYMENT switch on). paypal: PayPal's own button in place of the PayPal row (owner, Dec 8); without it
 * (PayPal button not available, e.g. the PRO introduction card) the PayPal row as before.
 * Shared with RESOLUTE's 「購入する」 (owner pack resolute-paysheet-1209): the same sheet, with its own PayPal line (paypalSub) and,
 * Japanese only, the 銀行振込 row (bank). PRO passes bank only for the yearly plan (owner, Dec 11: 29,800円 by bank transfer), with its
 * own sub line (bankSub: 自動更新なし); monthly PRO passes neither, so that sheet is exactly as before.
 * renewal: one more line per row on how that method renews (RESOLUTE, owner order Dec 13: card renews yearly, PayPal and bank do not).
 * onEmailDone: the e-mail step alone (PRO お振込のご案内 「変更」, pay-screens-1214 §2): after 次へ saves the address, this is called
 * instead of showing the rows. */
export default function PaySheet<M extends SheetMethod = PayMethod>({ ja, onChoose, onClose, cardYen, card = true, paypal, paypalSub, bank = false, bankSub, email, renewal, onEmailDone }: { ja: boolean; onChoose: (method: M) => void; onClose: () => void; cardYen?: CardYen; card?: boolean; paypal?: PaypalButton; paypalSub?: string; bank?: boolean; bankSub?: string; email?: EmailStep; renewal?: Partial<Record<SheetMethod, string>>; onEmailDone?: () => void }) {
  const c = COPY[ja ? "ja" : "en"];
  // The e-mail step (a buyer without an account): first, or once one of `email.methods` is tapped (that method then goes on).
  const [asking, setAsking] = useState<SheetMethod | "first" | null>(email ? (!email.methods ? "first" : email.startAt && email.methods.includes(email.startAt) ? email.startAt : null) : null);
  const [given, setGiven] = useState(false);
  const pick = (method: SheetMethod) => { if (email?.methods?.includes(method) && !given) setAsking(method); else onChoose(method as M); };
  const [drag, setDrag] = useState(0);
  // PRO (owner, Dec 11): the first view is the same gold rows as RESOLUTE's sheet; PayPal's own button (Dec 8: the subscription is
  // created when that button is pressed) appears only after the PayPal row is tapped, on a second step of the same height.
  const [step, setStep] = useState<{ height: number } | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  const clientId = paypal?.clientId;
  useEffect(() => { if (clientId) loadPaypalSdk(clientId).catch(() => {}); }, [clientId]); // warm PayPal's script while the rows show
  const start = useRef<number | null>(null), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector("button")?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus?.(); };
  }, [onClose]);
  const yen = !ja && cardYen ? cardYen : null;
  const row = (method: SheetMethod, name: string, sub: string) => <button type="button" className={styles.row} data-pay={method} onClick={() => pick(method)}>
    <span className={styles.text}><span className={styles.name}>{name}</span><span className={styles.sub}>{sub}</span>
      {renewal?.[method] && <span className={styles.renew} data-renew={method}>{renewal[method]}</span>}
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
      <h2 className={styles.title}>{asking ? c.emailTitle : c.title}</h2>
      {/* No 「‹ 戻る」 on the e-mail step (owner pack fix-1213 §7-6): closing the sheet goes back; PRO and RESOLUTE look the same. */}
      {email && asking ? <div className={styles.step}>
        <EmailPart ja={ja} step={email} onDone={() => { const method = asking; if (method === "first" && onEmailDone) { onEmailDone(); return; } setGiven(true); setAsking(null); if (method !== "first") onChoose(method as M); }} />
      </div> : paypal && step ? <div className={styles.step} style={{ minHeight: step.height }} data-pay-step="paypal">
        <button type="button" className={styles.back} onClick={() => setStep(null)}>‹ {c.back}</button>
        <PaypalPart ja={ja} paypal={paypal} />
      </div> : <div ref={rows}>
        {card && row("card", c.card, c.cardSub)}
        {paypal ? <button type="button" className={styles.row} data-pay="paypal" onClick={() => setStep({ height: rows.current?.offsetHeight ?? 0 })}>
          <span className={styles.text}><span className={styles.name}>PayPal</span><span className={styles.sub}>{paypalSub ?? c.paypalSub}</span>
            {renewal?.paypal && <span className={styles.renew} data-renew="paypal">{renewal.paypal}</span>}</span>
          <span className={styles.chev} aria-hidden="true">›</span></button> : row("paypal", "PayPal", paypalSub ?? c.paypalSub)}
        {bank && ja && row("bank", COPY.ja.bank, bankSub ?? COPY.ja.bankSub)}
      </div>}
    </div>
  </div>;
}
