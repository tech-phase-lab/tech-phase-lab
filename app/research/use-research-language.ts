"use client";

import { useContext, useEffect, useSyncExternalStore } from "react";
import type { Language } from "@/lib/research/data";
import { writeResearchLanguageCookie } from "@/lib/research/research-language-cookie";
import { ServerResearchLanguage } from "./research-language-provider";

const key = "tech-phase:research-language:v1";
const eventName = "tech-phase:research-language";
let sessionLanguage: Language | undefined;

/** First visit: follow the browser's language until the reader picks one. */
export function browserLanguage(languages: readonly string[] | undefined): Language {
  const first = (languages ?? []).find(value => typeof value === "string" && value.trim());
  return !first || /^ja\b/i.test(first) ? "ja" : "en";
}

function snapshot(): Language {
  if (sessionLanguage) return sessionLanguage;
  try {
    const saved = localStorage.getItem(key);
    if (saved === "en" || saved === "ja") return saved;
  } catch { /* Storage can be unavailable; fall back to the browser setting. */ }
  try { return browserLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]); }
  catch { return "ja"; }
}
function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) { sessionLanguage = undefined; notify(); }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(eventName, notify);
  return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(eventName, notify); };
}

export function useResearchLanguage() {
  // The server drew the page in the cookie's (or the browser's) language; hydration starts from the same one, so nothing switches.
  const serverLang = useContext(ServerResearchLanguage);
  const lang = useSyncExternalStore(subscribe, snapshot, () => serverLang);
  // Keeps the cookie in step with the language shown (a device that chose before the cookie existed gets it here).
  useEffect(() => { if (lang !== serverLang) writeResearchLanguageCookie(lang); }, [lang, serverLang]);
  // The header is live: the pre-hydration tap handler (lib/research/lang-tap-boot.ts) leaves JA / EN to React from now on.
  useEffect(() => { document.documentElement.setAttribute("data-research-lang-ready", "1"); }, []);
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => { document.documentElement.lang = previous; };
  }, [lang]);
  function setLang(value: Language) {
    sessionLanguage = value;
    try { localStorage.setItem(key, value); } catch { /* Language still changes for this session. */ }
    writeResearchLanguageCookie(value);
    window.dispatchEvent(new Event(eventName));
  }
  return [lang, setLang] as const;
}
