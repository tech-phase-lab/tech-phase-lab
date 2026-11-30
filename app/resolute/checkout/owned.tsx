"use client";
import { useEffect, useState } from "react";
import { checkoutUrl } from "@/lib/resolute/live-checkout";
import { OWNED_COPY, purchaseStateFromAnswer, type PurchaseState } from "@/lib/resolute/purchase-state";
import styles from "./styles.module.css";

/** One read of /api/resolute/entitlements per page, shared by every buy button on it (kept on the page's window, so a new page asks again). */
export function readPurchaseState(): Promise<PurchaseState> {
 const page = window as unknown as { __resolutePurchaseState?: Promise<PurchaseState> };
 return page.__resolutePurchaseState ??= fetch("/api/resolute/entitlements", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(15_000) })
  .then(async response => purchaseStateFromAnswer(response.status, await response.json().catch(() => null)))
  .catch(() => ({ state: "unknown" as const }));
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
