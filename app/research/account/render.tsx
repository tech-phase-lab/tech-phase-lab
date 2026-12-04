import { getMembership } from "@/lib/membership/server";
import {liveEnabled} from "@/services/tech-phase-billing/live-http.mjs";
import { readProfile } from "@/lib/account/server";
import { cardCheckoutAllowed } from "@/lib/membership/card-payment";
import { PRICE_FONT_URL } from "../price-font";
import AccountScreen from "./screen";
/** The account page and the PRO page (/research/pro) share this server render. */
export async function renderAccount(view: "account" | "pro") {
  let member;
  try { member = await getMembership(); } catch { member = {status:"unavailable",plan:"free"}; }
  // The top card is rendered into the first HTML (a short wait, then the screen loads it itself) so it never pops in.
  let initialProfile = null;
  if (member.status === "signed-in" && "userId" in member) {
    try { initialProfile = await Promise.race([readProfile(member.userId), new Promise<null>(resolve => setTimeout(() => resolve(null), 1500))]); } catch { initialProfile = null; }
  }
  const billingAvailable = liveEnabled(process.env);
  // Card payment is decided here, before the page is sent, so the plan card's first paint already has the right button (owner pack pro-page-flash-1204).
  const cardAvailable = billingAvailable && "userId" in member && cardCheckoutAllowed(process.env, member.userId);
  const screen = <AccountScreen initialProfile={initialProfile} view={view} billingAvailable={billingAvailable} cardAvailable={cardAvailable} status={member.status} plan={member.plan} initialMember={{accessExpiresAt:"accessExpiresAt" in member ? member.accessExpiresAt : 0,status:member.status,plan:member.plan,isAdmin:"isAdmin" in member && member.isAdmin,ownerMode:"ownerMode" in member && member.ownerMode,canTest:"canTest" in member && member.canTest,testing:"testing" in member && member.testing}} />;
  // The plan cards' price font is preloaded on these two pages only (owner pack pro-page-flash-1204). A <link> element (React puts it in the
  // HTML right before the card) rather than preload(): the page streams after the shell, and a preload() hint arrived only with the RSC data.
  return <><link rel="preload" href={PRICE_FONT_URL} as="font" type="font/woff2" crossOrigin="anonymous" />{screen}</>;
}
