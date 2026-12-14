"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignIn } from "@clerk/nextjs";
import { BANK_COPY } from "@/lib/resolute/bank-order";
import styles from "./styles.module.css";

/** The account number, copied with one tap (the button reads 「コピーしました」 for a moment). */
export function CopyNumber({ value }: { value: string }) {
 const [done, setDone] = useState(false);
 useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1800); return () => clearTimeout(t); }, [done]);
 return <button type="button" className={styles.copy} data-copy="" aria-live="polite" onClick={() => {
  void navigator.clipboard?.writeText(value).then(() => setDone(true), () => {});
 }}>{done ? BANK_COPY.copied : BANK_COPY.copy}</button>;
}
/** While ROBOT PAYMENT's 受付 notice is not in yet: ask the server again (every 2 s for 3 minutes, then every 15 s up to 30 minutes).
 * The account appears by itself when it arrives; a paid, expired or cancelled order leaves this page (the server redirects). */
export function Refresh() {
 const router = useRouter();
 useEffect(() => {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
   const elapsed = Date.now() - started;
   if (elapsed > 30 * 60_000) return;
   timer = setTimeout(() => { router.refresh(); tick(); }, elapsed < 180_000 ? 2000 : 15_000);
  };
  tick();
  return () => clearTimeout(timer);
 }, [router]);
 return null;
}
/** No account yet (pay-wait-1214 §2): a CSS spinner and two lines; the box goes when the account arrives. */
export function Preparing() {
 return <div className={styles.preparing} role="status" aria-live="polite">
  <span className={styles.spinner} aria-hidden="true" />
  <b>{BANK_COPY.preparing}</b>
  <small>{BANK_COPY.preparingNote}</small>
 </div>;
}
/** Not signed in: the order belongs to an account, so sign in first and come back to the same address. */
export function BankSignIn({ target }: { target: string }) {
 return <SignIn routing="hash" forceRedirectUrl={target} signUpForceRedirectUrl={target} />;
}
