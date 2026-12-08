"use client";
import { useState, type CSSProperties } from "react";
import { CONSENT_ERROR, CONSENT_LINE, NO_CONSENT, pressPurchase, tickConsent, type ConsentState } from "@/lib/legal/consent";
import LegalLink from "./legal-link";

/** The controls for a consent state kept by the screen (one useState). `require()` is called first by every purchase button:
 * null means stop (and the red line shows). */
export function consentControls(state: ConsentState, setState: (next: ConsentState) => void) {
  return { ...state, set: (checked: boolean) => setState(tickConsent(checked)),
    /** Starts ticked with a time carried from the previous screen's tick (see carriedConsent). */
    restore: (agreedAt: string) => setState({ agreedAt, missing: false }),
    require: () => { const r = pressPurchase(state); setState(r.state); return r.consentAt; } };
}
/** One consent per purchase screen. */
export function useConsent() {
  const [state, setState] = useState<ConsentState>(NO_CONSENT);
  return consentControls(state, setState);
}
export type Consent = ReturnType<typeof consentControls>;

// Only the box and the words are the label (owner, Nov 29): it is as wide as its text, so a tap on the empty space beside it
// does nothing. The words stay one paragraph: the links are inline whatever the surrounding page does with links.
const rowStyle: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "flex-start", gap: 8, width: "fit-content", maxWidth: "100%", margin: "12px 0 10px", fontSize: 12.5, lineHeight: 1.5, textAlign: "left", cursor: "pointer" };
const textStyle: CSSProperties = { display: "inline", minWidth: 0 };
// A gold-edged square like the owner's sample; ticked, it fills gold with a dark check.
const TICK = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%232a1f05' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12l5 5 9-10'/%3E%3C/svg%3E\")";
const boxStyle = (checked: boolean): CSSProperties => ({ appearance: "none", WebkitAppearance: "none", boxSizing: "border-box", width: 18, height: 18, margin: 0, flex: "none", cursor: "pointer",
  border: "1.5px solid #d9b25f", borderRadius: 4, background: checked ? `#d9b25f ${TICK} center / 14px no-repeat` : "transparent" });
// Every purchase screen (owner pack checkout-1203, 4; owner, Dec 7: the underlined links were still on screens without card
// payment): the two links in gold, never underlined. The links open the same documents as before.
export const CONSENT_LINK_COLOR = "#e6c47a";
const linkStyle: CSSProperties = { display: "inline", margin: 0, padding: 0, color: CONSENT_LINK_COLOR, textDecoration: "none" };
const keepTogether: CSSProperties = { whiteSpace: "nowrap" };
const errorStyle:CSSProperties = { margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.5, color: "#f07b6b", textAlign: "center" };

/** 「利用規約とプライバシーポリシーに同意する」: small, one line, right above the purchase button. The links open the
 * document in a sheet over the page, so the tick and the scroll position stay (owner, Dec 2); without JavaScript they open a new tab. */
export function ConsentCheck({ en, consent, className }: { en: boolean; consent: Consent; className?: string }) {
  const w = CONSENT_LINE[en ? "en" : "ja"];
  // wrap-fix-1208: when the line has to wrap (phones, and the narrowest two-column PRO page), it breaks only between the two
  // documents: 「I agree to the Terms of Service / and Privacy Policy」, never 「Privacy / Policy」 with one word left alone.
  const gap = w.between.match(/^\s*/)?.[0] ?? "";
  return <label className={className} style={className ? undefined : rowStyle} data-consent="">
    <input type="checkbox" style={boxStyle(consent.agreedAt !== null)} checked={consent.agreedAt !== null} aria-invalid={consent.missing || undefined} onChange={e => consent.set(e.target.checked)} />
    <span style={textStyle}>{w.before}<span style={keepTogether}><LegalLink doc="terms" en={en} target="_blank" rel="noopener" style={linkStyle}>{w.terms}</LegalLink></span>{gap}<span style={keepTogether}>{w.between.slice(gap.length)}<LegalLink doc="privacy" en={en} target="_blank" rel="noopener" style={linkStyle}>{w.privacy}</LegalLink>{w.after}</span></span>
  </label>;
}
/** The red line right under the button, only after pressing it without the tick. */
export function ConsentError({ en, consent }: { en: boolean; consent: Consent }) {
  return consent.missing ? <p role="alert" style={errorStyle} data-consent-error="">{CONSENT_ERROR[en ? "en" : "ja"]}</p> : null;
}
