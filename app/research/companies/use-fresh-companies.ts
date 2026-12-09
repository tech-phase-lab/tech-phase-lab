"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Language } from "@/lib/research/data";
import { availableNewsPayload, type GeneralNewsFeed } from "@/lib/research/general-news";
import { parseCompanyWire, type CompanyWireItem } from "@/lib/research/company-wire";
import { freshByCompany, readSeen } from "@/lib/research/company-freshness";
import { observePageActivity } from "@/lib/research/page-activity";
import { recentFeeds, rememberFeeds } from "@/lib/research/feed-memory";
import { servedAccess } from "@/lib/research/alerts-access";

const subscribe = (callback: () => void) => {
  window.addEventListener("storage", callback); window.addEventListener("tech-phase:company-seen", callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener("tech-phase:company-seen", callback); };
};
const seenSnapshot = () => { try { return localStorage.getItem("tech-phase:company-seen:v1") ?? "{}"; } catch { return "{}"; } };

/** The 「新着 N」 tags wait at most this long for the first answer when this tab holds none (speed-1209). */
export const FRESH_HOLD_MS = 1_500;
/** Which monitored companies have something new, read from the same feeds the
 * company pages use. Reads only; nothing here changes delivery. `enabled` false (the PRO feature tour's fixed sample) reads nothing.
 * Speed-1209 (owner: the 「新着 N」 tags appeared after the list): the list opened inside the app starts from the feeds this tab last read in
 * full (lib/research/feed-memory.ts), so the tags are in its first paint; `ready` is false only while a list opened with no such answer waits
 * for its first read (at most FRESH_HOLD_MS), so the page can keep the tiles back instead of adding the tags afterwards. */
export function useFreshCompaniesState(lang: Language, enabled = true) {
  // A page drawn by the server (/research/companies) hydrates with nothing kept (memory is empty on a first load), so both renders agree.
  const [first] = useState(() => enabled && typeof window !== "undefined" ? recentFeeds() : null);
  const [feed, setFeed] = useState<GeneralNewsFeed | null>(() => first ? availableNewsPayload(first.news) : null);
  const [wire, setWire] = useState<Record<string, CompanyWireItem[]>>(() => first?.wire ? parseCompanyWire(first.wire).items : {});
  const [now, setNow] = useState(first?.at ?? 0);
  const [holdOver, setHoldOver] = useState(false);
  useEffect(() => {
    if (!enabled || first) return;
    const timer = setTimeout(() => setHoldOver(true), FRESH_HOLD_MS);
    return () => clearTimeout(timer);
  }, [enabled, first]);
  const seenRaw = useSyncExternalStore(subscribe, seenSnapshot, () => "{}");
  useEffect(() => {
    if (!enabled) return;
    let alive = true, timer: ReturnType<typeof setInterval> | undefined;
    const load = async () => {
      try {
        let free = false;
        const [news, wired] = await Promise.allSettled([
          fetch("/api/research/news", { cache: "no-store" }).then(response => { if (servedAccess(response.headers) === "free") free = true; return response.ok ? response.json() : Promise.reject(new Error("news")); }),
          fetch("/api/research/company-wire", { cache: "no-store" }).then(response => { if (servedAccess(response.headers) === "free") free = true; return response.ok ? response.json() : Promise.reject(new Error("wire")); }),
        ]);
        if (!alive) return;
        if (!free && news.status === "fulfilled" && wired.status === "fulfilled") rememberFeeds(news.value, wired.value);
        if (news.status === "fulfilled") setFeed(availableNewsPayload(news.value));
        if (wired.status === "fulfilled") setWire(parseCompanyWire(wired.value).items);
        setNow(Date.now());
      } catch { /* keep what is shown */ }
    };
    const stop = observePageActivity(() => { void load(); timer ??= setInterval(load, 60_000); }, () => { clearInterval(timer); timer = undefined; });
    void load(); timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); stop(); };
  }, [enabled]);
  void seenRaw; // re-evaluate when a company is opened
  return { fresh: now ? freshByCompany(feed, wire, lang, readSeen(), now) : new Map<string, number>(), ready: !enabled || now > 0 || holdOver };
}
export function useFreshCompanies(lang: Language, enabled = true) {
  return useFreshCompaniesState(lang, enabled).fresh;
}
