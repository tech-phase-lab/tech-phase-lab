"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { resoluteTitle } from "@/lib/resolute/page-titles";

/** audit-fixes-1208 B5: keeps the browser tab in the language shown (「RESOLUTE | 終値アラート」 / "RESOLUTE | Alerts").
 * Next.js writes the page's own (Japanese) title after a navigation, so the title is kept until the language or the page changes.
 * `lang` null: nothing is set (the page's own title stays). */
export function useResoluteTitle(lang: "ja" | "en" | null) {
  const pathname = usePathname();
  useEffect(() => {
    if (!lang) return;
    const wanted = resoluteTitle(pathname ?? "", lang);
    if (!wanted) return;
    const apply = () => { if (document.title !== wanted) document.title = wanted; };
    apply();
    const node = document.querySelector("title");
    const observer = node ? new MutationObserver(apply) : null;
    if (node) observer?.observe(node, { childList: true, characterData: true, subtree: true });
    return () => observer?.disconnect();
  }, [lang, pathname]);
}

/** For the pages whose language comes from the link only (?lang=en: the landing page, checkout, receive, thanks). */
const LINK_LANGUAGE_PAGES = new Set(["/resolute", "/resolute/checkout", "/resolute/receive", "/resolute/thanks"]);
export default function ResoluteLinkTitle() {
  const pathname = usePathname() ?? "";
  const english = LINK_LANGUAGE_PAGES.has(pathname.replace(/\/+$/, "")) && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("lang") === "en";
  useResoluteTitle(english ? "en" : null);
  return null;
}
