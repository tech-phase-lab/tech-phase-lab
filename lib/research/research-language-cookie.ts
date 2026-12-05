import type { Language } from "./data";

/** The reader's research language, kept in a cookie as well as localStorage so the server draws the first screen in it: an English reader
 * no longer sees the Japanese page for a second before it switches (pre-launch QA, Dec 5). */
export const RESEARCH_LANGUAGE_COOKIE = "tp-research-lang";
const YEAR = 60 * 60 * 24 * 365;

/** The language the server draws: the saved choice, else the browser's first language (the same rule as browserLanguage on the device). */
export function serverResearchLanguage(cookie: string | undefined, acceptLanguage: string | null | undefined): Language {
  if (cookie === "ja" || cookie === "en") return cookie;
  const first = (acceptLanguage ?? "").split(",").map(part => part.split(";")[0].trim()).find(Boolean);
  return !first || /^ja\b/i.test(first) ? "ja" : "en";
}

/** Saves the choice for the server's next first screen. */
export function writeResearchLanguageCookie(value: Language) {
  try { document.cookie = `${RESEARCH_LANGUAGE_COOKIE}=${value}; Path=/; Max-Age=${YEAR}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; }
  catch { /* No document or cookies blocked: the device's saved language still applies after the first screen. */ }
}
