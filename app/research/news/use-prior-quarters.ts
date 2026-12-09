"use client";
import { useEffect, useState } from "react";
import type { FlashRow } from "@/lib/research/flash-rows";
import type { ResultBrief } from "@/lib/research/market-results";
import { checkedBriefs } from "@/lib/research/earnings-results-history";
import { priorRelease } from "@/lib/research/earnings-guidance";

/** The stored results of a month (/api/research/earnings-results: the monitor's stored results and the SEC backfill, the same for every
 * visitor), one request per month for the page. */
const months = new Map<string, Promise<ResultBrief[]>>();
function storedMonth(month: string) {
  let found = months.get(month);
  if (!found) {
    found = fetch(`/api/research/earnings-results?month=${encodeURIComponent(month)}`)
      .then(response => response.ok ? response.json() : null).then(body => checkedBriefs(body?.resultBriefs)).catch(() => []);
    months.set(month, found);
  }
  return found;
}
/** The two to four months before a release: where the previous quarter's release is filed. */
const monthsBefore = (at: string) => [2, 3, 4].map(back => { const date = new Date(at); return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1)).toISOString().slice(0, 7); });

/** Each shown earnings row's previous quarterly release (owner, Dec 9: the dots against the previous quarter), by row id; a row whose
 * previous release is not stored has none. Read only while the tables can be opened (`enabled`: PRO). */
export function usePriorQuarters(rows: FlashRow[], enabled: boolean): Record<string, ResultBrief | null> {
  const [found, setFound] = useState<Record<string, ResultBrief | null>>({});
  const wanted = enabled ? rows.filter(row => row.flash && !(row.id in found)) : [];
  const key = wanted.map(row => row.id).join("|");
  useEffect(() => {
    if (!key) return;
    let live = true;
    const list = wanted;
    Promise.all([...new Set(list.flatMap(row => monthsBefore(row.flash!.basis.publishedAt)))].map(storedMonth)).then(lists => {
      if (!live) return;
      const stored = lists.flat();
      setFound(previous => ({ ...previous, ...Object.fromEntries(list.map(row => [row.id, priorRelease(row.flash!.basis, stored)])) }));
    });
    return () => { live = false; };
    // `key` names the rows to look up; `wanted` is rebuilt from the same rows on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found;
}
