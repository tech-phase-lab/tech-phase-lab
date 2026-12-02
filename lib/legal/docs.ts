/**
 * The three legal documents a purchase screen links to, and where each one lives. The pages (/terms, /privacy, /commerce) and the
 * in-page sheet (app/legal/legal-doc-sheet.tsx) both render the same generated sources (lib/legal/*-ja.ts / *-en.ts, from
 * content/legal/*.md), so there is one text for each document.
 */
export type LegalDoc = "terms" | "privacy" | "commerce";
export const LEGAL_PATH = { terms: "/terms", privacy: "/privacy", commerce: "/commerce" } as const satisfies Record<LegalDoc, string>;

/** The page's address: the real link behind every legal link (no JavaScript, ctrl/cmd-click, a new tab). */
export function legalHref(doc: LegalDoc, en: boolean) { return en ? `${LEGAL_PATH[doc]}?lang=en` : LEGAL_PATH[doc]; }

// Each text loads on demand (its own small chunk), so a purchase screen does not carry the legal texts until one is opened.
const LOADERS: Record<LegalDoc, Record<"ja" | "en", () => Promise<{ default: string }>>> = {
  terms: { ja: () => import("./terms-ja"), en: () => import("./terms-en") },
  privacy: { ja: () => import("./privacy-ja"), en: () => import("./privacy-en") },
  commerce: { ja: () => import("./commerce-ja"), en: () => import("./commerce-en") },
};
const loaded = new Map<string, Promise<string>>();
/** The document's Markdown in the reader's language (cached; a failed load is forgotten so the next tap tries again). */
export function loadLegalSource(doc: LegalDoc, en: boolean): Promise<string> {
  const key = `${doc}:${en ? "en" : "ja"}`;
  let promise = loaded.get(key);
  if (!promise) {
    promise = LOADERS[doc][en ? "en" : "ja"]().then(m => m.default);
    promise.catch(() => loaded.delete(key));
    loaded.set(key, promise);
  }
  return promise;
}
