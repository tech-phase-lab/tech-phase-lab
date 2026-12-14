"use client";

import { useEffect, useRef, useState } from "react";
import { sectorFromProfile, type SicSector } from "@/lib/research/watchlist-sector";

// Resolve only the active list's missing classifications. One request at a time unless `parallel` says more;
// the existing SEC profile endpoint provides server caching and issuer validation.
/** `parallel` (銘柄検索's result cards, speed Dec 14: their tags came one after another): that many reads at once; the watchlist keeps one. */
export function useWatchlistSectors(tickers: string[], parallel = 1) {
  const key = [...new Set(tickers)].sort().join(",");
  const [sectors, setSectors] = useState<Record<string, SicSector>>({});
  const checked = useRef(new Map<string, number>());
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function refresh() {
      if (running || controller.signal.aborted || !key) return;
      running = true;
      const queue = key.split(",");
      const readNext = async () => {
        for (let ticker = queue.shift(); ticker !== undefined; ticker = queue.shift()) {
          if (controller.signal.aborted) return;
          if ((checked.current.get(ticker) ?? 0) > Date.now()) continue;
          try {
            const response = await fetch(`/api/research/stocks?ticker=${encodeURIComponent(ticker)}`, {
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
            });
            if (!response.ok) throw new Error("sector-unavailable");
            const data: unknown = await response.json();
            if (controller.signal.aborted) return;
            const sector = sectorFromProfile(ticker, data);
            if (sector) setSectors(current => ({ ...current, [ticker]: sector }));
            // Retry successful but unclassified responses on later visits too.
            checked.current.set(ticker, Date.now() + (sector ? 3_600_000 : 60_000));
          } catch {
            if (controller.signal.aborted) return;
            checked.current.set(ticker, Date.now() + 30_000);
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, queue.length)) }, readNext));
      } finally {
        running = false;
      }
    }
    const retry = () => { void refresh(); };
    const visible = () => { if (document.visibilityState === "visible") retry(); };
    void refresh();
    window.addEventListener("focus", retry);
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", retry);
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [key, parallel]);
  return sectors;
}
