/** The gold sign-up box of the PRO feature tour on a computer (owner pack pc-3pages-1129, section 1). Display prices only: the
 * charged amounts are set on the server and in PayPal (app/research/pro-offer-card.tsx carries the same figures). */
export type JoinCurrency = "JPY" | "USD";

export const JOIN_HREF = "/research/pro";
export const ACCOUNT_HREF = "/research/account";

const MONTH: Record<JoinCurrency, string> = { JPY: "¥2,980", USD: "$20" };
const YEAR: Record<JoinCurrency, string> = { JPY: "¥29,800", USD: "$200" };

export function joinPanelText(currency: JoinCurrency, ja: boolean) {
  return {
    price: MONTH[currency],
    unit: ja ? "/ 月" : "/ month",
    yearly: ja ? `年額 ${YEAR[currency]}（17%OFF）` : `Yearly ${YEAR[currency]} (17% OFF)`,
    start: ja ? "PROに申し込む" : "Start PRO",
    cancel: ja ? "いつでも解約できます" : "Cancel anytime",
    member: ja ? "PRO会員です" : "You're a PRO member",
    account: ja ? "マイアカウントへ" : "Go to my account",
  };
}

/** Whether the box shows the yearly line (owner, Dec 7): hidden only when the billing service says this member may not choose
 * yearly (`yearlyEligible` false in /api/research/account/contract); true, null, missing, signed out or unreadable show it. */
export function joinYearlyShown(contract: unknown): boolean {
  return !(contract && typeof contract === "object" && (contract as { yearlyEligible?: unknown }).yearlyEligible === false);
}

/** The yearly line's state in the box: signed-out readers see it at once; a signed-in FREE member waits (unseen, place kept) for
 * the contract answer (undefined until then; null when it could not be read, which shows it), so it never shows and then goes. */
export function joinYearlyState(plan: string | null, answer: boolean | null | undefined): "shown" | "pending" | "hidden" {
  if (plan !== "free") return "shown";
  return answer === undefined ? "pending" : answer === false ? "hidden" : "shown";
}

/** Yen unless the reader picked dollars on a PRO card in this tab, or reads in English (the PRO card's own first choice). */
export function joinCurrency(remembered: JoinCurrency | undefined, ja: boolean): JoinCurrency {
  return remembered ?? (ja ? "JPY" : "USD");
}

/** What the box holds: nothing until the membership check answers (no flash), the sign-up for everyone who is not PRO, and
 * 「PRO会員です」 for PRO members and the owner's accounts (AGENTS.md, operator access). */
export function joinPanelMode(member: { settled: boolean; plan: string | null; ownerAccount: boolean; ownerRole: boolean }): "wait" | "join" | "member" {
  if (member.plan === "pro" || member.ownerAccount || member.ownerRole) return "member";
  return member.settled ? "join" : "wait";
}
