import type { Metadata } from "next";
import { renderAccount } from "../account/render";
// audit-fixes-1208 B5: the tab names the page (it said only 「Tech Phase Research」).
export const metadata: Metadata = { title: "PRO | Tech Phase Research" };
export const dynamic = "force-dynamic";
/** Tech Phase PRO (owner pack account-compact-1203): the full sign-up card, moved off the account page. Signed-out readers get the same sign-in form. */
export default async function ProPage() {
  return renderAccount("pro");
}
