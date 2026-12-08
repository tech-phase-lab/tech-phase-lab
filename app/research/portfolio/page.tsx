import { redirect } from "next/navigation";
import { getMembership, membershipConfigured } from "@/lib/membership/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import PortfolioScreen from "./screen";
export const dynamic = "force-dynamic";
export const metadata = { title: "米国株の資産管理 | Tech Phase Research", robots: { index: false, follow: false } };
export default async function Page() {
  if (!membershipConfigured()) return <p>会員機能に接続できませんでした。</p>;
  const member = await getMembership();
  if (member.status !== "signed-in") redirect("/research/account");
  // PRO members whose access is open, and either owner account always, also while trying the FREE view (AGENTS.md, operator access).
  if (!proPageAllowed(member)) redirect("/research");
  return <PortfolioScreen />;
}
