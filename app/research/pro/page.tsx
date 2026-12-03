import { renderAccount } from "../account/render";
export const dynamic = "force-dynamic";
/** Tech Phase PRO (owner pack account-compact-1203): the full sign-up card, moved off the account page. Signed-out readers get the same sign-in form. */
export default async function ProPage() {
  return renderAccount("pro");
}
