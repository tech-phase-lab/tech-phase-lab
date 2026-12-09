"use client";
import { useEffect, useState } from "react";
import { bankGuideUrl, readBankState, readPurchaseState } from "../checkout/owned";

/** The sign-in service's readable cookie (same hint as buy-button.tsx): a signed-out device never asks anything. */
const maybeSignedIn = () => { try { return /(?:^|;\s*)__client_uat=[1-9]\d*(?:;|$)/.test(document.cookie); } catch { return false; } };

/** The PC menu's small gold button. A signed-in member whose bank order still waits for money (owner pack resolute-bank-1209 §3-3)
 * gets 「お振込のご案内を見る」 to お振込のご案内 instead; the shape stays the same. Japanese page only; everyone else as before. */
export default function PcBuy({ en, className, label }: { en: boolean; className: string; label: string }) {
 const [waiting, setWaiting] = useState<string | null>(null);
 useEffect(() => {
  if (en || !maybeSignedIn()) return;
  let active = true;
  void readPurchaseState().then(p => p.state === "available" ? readBankState() : null).then(state => { if (active && state?.orderId) setWaiting(state.orderId); });
  return () => { active = false; };
 }, [en]);
 if (waiting) return <a href={bankGuideUrl(waiting)} className={className} data-pc-buy="bank-guide">お振込のご案内を見る</a>;
 return <a href="#buy" className={className}>{label}</a>;
}
