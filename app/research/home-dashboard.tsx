"use client";
import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import ResearchDashboard from "./research-dashboard";
import type { InitialNewsSnapshot } from "@/lib/research/general-news";
import type { ResearchEvent, ResearchNote } from "@/lib/research/data";
import { deduplicateResearchEvents } from "@/lib/research/deduplicate-events";
import { withNoteArticles } from "@/lib/research/research-note-articles";

type LiveSnapshot = { events: ResearchEvent[]; news: InitialNewsSnapshot | null; articles?: Record<string, ResearchNote> };
const LiveEvents = createContext<(snapshot: LiveSnapshot) => void>(() => {});
/** Keep the usable dashboard mounted while server data streams in behind it. */
export default function HomeDashboard({ children, events, ...props }: ComponentProps<typeof ResearchDashboard> & { children: ReactNode }) {
  const [live, setLive] = useState<LiveSnapshot>({ events: [], news: null });
  // The Research Note articles written from the full announcement (owner, Dec 6) also reach the hand-checked records listed here.
  const combined = withNoteArticles(deduplicateResearchEvents([...live.events, ...events]), live.articles ?? {}).toSorted((a, b) => b.publishedOn.localeCompare(a.publishedOn) || a.id.localeCompare(b.id));
  return <LiveEvents.Provider value={setLive}><ResearchDashboard {...props} events={combined} initialNews={live.news} />{children}</LiveEvents.Provider>;
}
export function LiveHomeUpdate({ events, news, articles }: LiveSnapshot) {
  const update = useContext(LiveEvents);
  useEffect(() => { update({ events, news, articles }); }, [events, news, articles, update]);
  return null;
}
