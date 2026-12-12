/** The claim page's sign-in and sign-up (owner pack receive-1212 §1-6): black and gold instead of the site's white card, and only the
 * address label, its field and 「続ける」 (Clerk's own heading and footer are hidden: the page has its heading and 「アカウントを作る」).
 * Applied to this page's SignIn / SignUp only, on top of the site-wide look (lib/clerk-appearance.ts). */
const text = "#f3e2b8", muted = "#c8b68c", ground = "#0c0a07", frame = "#6e5a2e", gold = "#e6c47a";
export const claimAppearance = {
  variables: { colorBackground: ground, colorForeground: text, colorMutedForeground: muted, colorInput: ground, colorInputForeground: text, colorPrimary: gold, colorNeutral: text, borderRadius: "10px" },
  elements: {
    cardBox: { width: "100%", boxShadow: "none", border: `1px solid ${frame}`, borderRadius: "16px", background: ground },
    card: { background: ground, boxShadow: "none", border: 0, borderRadius: "16px" },
    header: { display: "none" },
    footer: { display: "none" },
    formFieldLabel: { color: text, fontWeight: 700 },
    formFieldInput: { background: ground, borderColor: gold, borderRadius: "10px", color: text },
    formButtonPrimary: { background: "linear-gradient(90deg,#f1e1a8,#d9b665)", color: "#1a1409", borderRadius: "999px", border: 0, boxShadow: "none", fontWeight: 700 },
    socialButtonsBlockButton: { color: text, background: ground, border: `1px solid ${frame}` },
    socialButtonsBlockButtonText: { color: text },
    dividerLine: { background: frame },
    dividerText: { color: muted },
  },
} as const;
