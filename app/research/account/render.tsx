import { getMembership } from "@/lib/membership/server";
import {liveEnabled} from "@/services/tech-phase-billing/live-http.mjs";
import { readProfile } from "@/lib/account/server";
import { cardCheckoutAllowed, proBankCheckoutAllowed } from "@/lib/membership/card-payment";
import { proGuestRows } from "@/lib/membership/pro-guest";
import { PRICE_FONT_URL } from "../price-font";
import { PAYPAL_SDK_HOSTS } from "@/lib/membership/paypal-sdk";
import { accountEarlyBoot } from "@/lib/research/account-early-boot";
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
  // PRO yearly by bank transfer (owner, Dec 11): the card audience with the bank flag, decided here too (owner accounts always).
  const bankAvailable = cardAvailable && "userId" in member && proBankCheckoutAllowed(process.env, member.userId);
  // PRO without logging in (owner, Dec 12): a signed-out reader on the PRO page buys without signing in when it is on.
  const rows = proGuestRows(process.env), guestCheckout = view === "pro" && member.status === "signed-out" && rows.enabled ? { card: rows.card, bank: rows.bank } : null;
  const screen = <AccountScreen initialProfile={initialProfile} view={view} billingAvailable={billingAvailable} cardAvailable={cardAvailable} bankAvailable={bankAvailable} guestCheckout={guestCheckout} status={member.status} plan={member.plan} initialMember={{accessExpiresAt:"accessExpiresAt" in member ? member.accessExpiresAt : 0,status:member.status,plan:member.plan,isAdmin:"isAdmin" in member && member.isAdmin,ownerMode:"ownerMode" in member && member.ownerMode,ownerAccount:"ownerAccount" in member && member.ownerAccount === true,canTest:"canTest" in member && member.canTest,testing:"testing" in member && member.testing}} />;
  // The plan cards' price font is preloaded on these two pages only (owner pack pro-page-flash-1204). A <link> element (React puts it in the
  // HTML right before the card) rather than preload(): the page streams after the shell, and a preload() hint arrived only with the RSC data.
  // A signed-in member may open お支払い方法 here: the connections to PayPal's script and button hosts are opened with the first HTML,
  // not when the script is asked for (Dec 9). Hosts as in lib/membership/paypal-sdk.ts (the script loads without CORS).
  const paypalHosts = billingAvailable && (member.status === "signed-in" || guestCheckout) ? PAYPAL_SDK_HOSTS : [];
  // Signed in: the contract and RESOLUTE reads start with the HTML, not after the scripts (申し込む waits for the contract, Dec 9).
  // PayPal's script for the id this device last saw, in the same mode the screen uses (account-view.tsx: live, else the preview's sandbox).
  const paypalMode = billingAvailable ? "live" : "canTest" in member && member.canTest ? "sandbox" : null;
  const early = member.status === "signed-in" ? <script dangerouslySetInnerHTML={{ __html: accountEarlyBoot(paypalMode) }} /> : null;
  return <><link rel="preload" href={PRICE_FONT_URL} as="font" type="font/woff2" crossOrigin="anonymous" />
    {paypalHosts.map(host => <link key={host} rel="preconnect" href={host} />)}{early}{screen}</>;
}
