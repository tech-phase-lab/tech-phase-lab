"use client";
import { createContext, type ReactNode } from "react";
import type { Language } from "@/lib/research/data";

/** The language the server drew the page in (from the cookie or the browser's languages): the first screen and hydration use it. */
export const ServerResearchLanguage = createContext<Language>("ja");

export function ResearchLanguageProvider({ initial, children }: { initial: Language; children: ReactNode }) {
  return <ServerResearchLanguage.Provider value={initial}>{children}</ServerResearchLanguage.Provider>;
}
