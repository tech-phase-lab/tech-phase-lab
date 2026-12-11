import { privatePageRobots } from "@/lib/site-indexing";
import { getMembership } from "@/lib/membership/server";
import AccountScreen from "../screen";
export const dynamic = "force-dynamic";
// Search indexing switch (lib/site-indexing.ts): nothing is added while SITE_INDEXING is off; noindex once it is on.
export const metadata = { ...privatePageRobots() };
export default async function SignUpPage() {
  let member;
  try { member = await getMembership(); } catch { member = {status:"unavailable",plan:"free"}; }
  const screen = <AccountScreen status={member.status} plan={member.plan} initialMember={{accessExpiresAt:"accessExpiresAt" in member ? member.accessExpiresAt : 0,status:member.status,plan:member.plan,isAdmin:"isAdmin" in member && member.isAdmin,ownerMode:"ownerMode" in member && member.ownerMode,canTest:"canTest" in member && member.canTest,testing:"testing" in member && member.testing}} signingUp />;
  return screen;
}
