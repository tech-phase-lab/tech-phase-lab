"use client";
import { useSyncExternalStore } from "react";
import { useFacts } from "../price/use-market";
import { compact } from "@/lib/research/market-quote";

/** The PC watchlist (owner, Nov 29): a table across the width from 1024px. Phones keep their rows and never ask for the extra columns. */
const QUERY = "(min-width:1024px)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
export function useDesktopTable() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
/** 時価総額: the same statistics the stock page shows (kept six hours on the page, cached by the server). */
export function CapCell({ ticker, className }: { ticker: string; className?: string }) {
  const { data } = useFacts(ticker);
  return <span className={className}>{data?.marketCap ? compact(data.marketCap) : "—"}</span>;
}
