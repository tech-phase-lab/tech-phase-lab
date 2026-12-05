"use client";
import { useSyncExternalStore, type ReactNode } from "react";

// English LP (owner, Dec 5): while a buyer has Card selected, the price shows the yen amount that is actually charged.
let yen = false;
const listeners = new Set<() => void>();
export function setCardYen(next: boolean) { if (yen !== next) { yen = next; listeners.forEach(listener => listener()); } }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export default function PriceSwitch({ usd, yen: yenPrice }: { usd: ReactNode; yen: ReactNode }) {
  const showYen = useSyncExternalStore(subscribe, () => yen, () => false);
  return <>{showYen ? yenPrice : usd}</>;
}
