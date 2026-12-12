"use client";
import { useEffect, useState } from "react";
import { checkoutUrl } from "@/lib/resolute/live-checkout";
import { OWNED_COPY, ownerFreeViewAnswer, purchaseStateFromAnswer, type PurchaseState } from "@/lib/resolute/purchase-state";
import styles from "./styles.module.css";

/** One read of /api/resolute/entitlements per page, shared by every buy button on it (kept on the page's window, so a new page asks again). */
export function readPurchaseState(): Promise<PurchaseState> {
 const page = window as unknown as { __resolutePurchaseState?: Promise<PurchaseState>; __resoluteOwnerFreeView?: boolean };
 return page.__resolutePurchaseState ??= fetch("/api/resolute/entitlements", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(15_000) })
  .then(async response => {
   const body = await response.json().catch(() => null);
   // The owner viewing the site as FREE (owner, Dec 11): the purchase screens look like a FREE member's; see ownerFreeViewRefusal.
   page.__resoluteOwnerFreeView = ownerFreeViewAnswer(body);
   return purchaseStateFromAnswer(response.status, body);
  })
  .catch(() => ({ state: "unknown" as const }));
}
/** One read per page of whether this member may pay by card (ROBOT PAYMENT). It starts with the purchase check above instead of
 * after it, so the buy section opens once with its final button (Dec 9: 「PayPalで支払う」 turned into 「購入する」 a moment later).
 * Any failure is "no card" (PayPal only), as before. */
export function readCardAvailable(): Promise<boolean> {
 const page = window as unknown as { __resoluteCardAvailable?: Promise<boolean>; __resoluteBankFlag?: boolean; __resoluteGuestCard?: boolean };
 return page.__resoluteCardAvailable ??= fetch("/api/research/billing/live/card-available", { cache: "no-store", credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(15_000) })
  .then(async response => {
   const body = response.ok ? await response.json().catch(() => null) : null;
   // The same answer says whether bank transfer is offered to this member (owner pack resolute-bank-1209).
   page.__resoluteBankFlag = body?.card === true && body?.bank === true;
   // Signed out: whether card without an account is open (owner pack resolute-paysheet-1209 §3; audience everyone only).
   page.__resoluteGuestCard = body?.card !== true && body?.guestCard === true;
   // Signed out: whether bank transfer without an account is open (owner order Dec 12; the sheet then asks for an address).
   (page as { __resoluteGuestBank?: boolean }).__resoluteGuestBank = body?.card !== true && body?.guestBank === true;
   return body?.card === true;
  })
  .catch(() => false);
}
/** Card without an account (signed out, owner pack resolute-paysheet-1209 §3), from the same one read. Any failure is "no card". */
export function readGuestCardAvailable(): Promise<boolean> {
 const page = window as unknown as { __resoluteGuestCard?: boolean };
 return readCardAvailable().then(() => page.__resoluteGuestCard === true, () => false);
}
/** Bank transfer without an account (signed out, owner order Dec 12), from the same one read. Any failure is "no bank". */
export function readGuestBankAvailable(): Promise<boolean> {
 const page = window as unknown as { __resoluteGuestBank?: boolean };
 return readCardAvailable().then(() => page.__resoluteGuestBank === true, () => false);
}
/** `enabled` false: no read (null). */
export function useGuestCardAvailable(enabled: boolean): boolean | null {
 const [card, setCard] = useState<boolean | null>(null);
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  void readGuestCardAvailable().then(next => { if (active) setCard(next); });
  return () => { active = false; };
 }, [enabled]);
 return enabled ? card : null;
}
/** RESOLUTE bank transfer for this member: `available` (flag on and the payment service ready) and the order still waiting for money,
 * if any (`orderId`, the LP, checkout and entry then lead to お振込のご案内). One read per page, after the card answer; any failure is
 * "no bank, nothing waiting". */
export type BankState = { available: boolean; orderId: string | null };
export function readBankState(): Promise<BankState> {
 const page = window as unknown as { __resoluteBankFlag?: boolean; __resoluteBankState?: Promise<BankState> };
 return page.__resoluteBankState ??= readCardAvailable().then(async () => {
  if (page.__resoluteBankFlag !== true) return { available: false, orderId: null };
  const response = await fetch("/api/resolute/live-payments/bank-pending", { cache: "no-store", credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(15_000) });
  const body = response.ok ? await response.json().catch(() => null) : null;
  const orderId = typeof body?.orderId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.orderId) ? body.orderId : null;
  return { available: body?.available === true, orderId };
 }).catch(() => ({ available: false, orderId: null }));
}
/** `enabled` false: no read (null). */
export function useBankState(enabled: boolean): BankState | null {
 const [state, setState] = useState<BankState | null>(null);
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  void readBankState().then(next => { if (active) setState(next); });
  return () => { active = false; };
 }, [enabled]);
 return enabled ? state : null;
}
/** お振込のご案内 for one bank order (a stable address: the order's owner opens it again from the menu, a saved URL or a mail). */
export const bankGuideUrl = (orderId: string) => `/resolute/bank?order=${orderId}`;
/** `enabled` false: no read (null). */
export function useCardAvailable(enabled: boolean): boolean | null {
 const [card, setCard] = useState<boolean | null>(null);
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  void readCardAvailable().then(next => { if (active) setCard(next); });
  return () => { active = false; };
 }, [enabled]);
 return enabled ? card : null;
}
/** `enabled` false: no read ("unknown" at once). */
export function usePurchaseState(enabled: boolean): PurchaseState | null {
 const [state, setState] = useState<PurchaseState | null>(null);
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  void readPurchaseState().then(next => { if (active) setState(next); });
  return () => { active = false; };
 }, [enabled]);
 return enabled ? state : { state: "unknown" };
}

/** 「購入済みです」 with the way to the RESOLUTE home (owner, Nov 30), and the annual renewal for a buyer whose alerts have ended. */
export function OwnedNotice({ language, renew = false, heading = "h1" }: { language: "ja" | "en"; renew?: boolean; heading?: "h1" | "h2" }) {
 const copy = OWNED_COPY[language], Heading = heading;
 return <section className={styles.owned} data-owned="" aria-live="polite">
  <span className={styles.checkmark} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></span>
  <Heading>{copy.title}</Heading>
  <p className={styles.lead}>{copy.lead}</p>
  <a className={styles.button} href={`/resolute?lang=${language}`}>{copy.home}</a>
  {renew && <><p className={styles.small}>{copy.renewLead}</p><a className={styles.ghost} href={checkoutUrl(language, null, false, false, true)}>{copy.renew}</a></>}
 </section>;
}
