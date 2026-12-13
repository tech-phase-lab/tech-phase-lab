"use client";
import { useEffect } from "react";
import { DESCRIPTION_TAGS, ENGLISH_DESCRIPTION, ENGLISH_FALLBACK_TITLE, hasJapanese } from "@/lib/english-meta";

/** Owner, Dec 12: on an English page (the page sets <html lang="en">) a Japanese description or share tag is swapped for the English
 * one, and put back when the page returns to Japanese. Pages set the language through their own hooks; this only follows <html lang>. */
export default function EnglishMeta() {
  useEffect(() => {
    const originals = new Map<Element, string>();
    let ownTitle: string | null = null;
    const apply = () => {
      const english = document.documentElement.lang === "en";
      // A tab title still in Japanese (a page with no English title of its own) reads "Tech Phase" in English.
      if (english && hasJapanese(document.title)) { ownTitle ??= document.title; document.title = ENGLISH_FALLBACK_TITLE; }
      else if (!english && ownTitle !== null && document.title === ENGLISH_FALLBACK_TITLE) { document.title = ownTitle; ownTitle = null; }
      for (const selector of DESCRIPTION_TAGS) for (const tag of document.head.querySelectorAll(selector)) {
        const content = tag.getAttribute("content") ?? "";
        if (english && hasJapanese(content)) { if (!originals.has(tag)) originals.set(tag, content); tag.setAttribute("content", ENGLISH_DESCRIPTION); }
        else if (!english && originals.has(tag)) { tag.setAttribute("content", originals.get(tag)!); originals.delete(tag); }
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);
  return null;
}
