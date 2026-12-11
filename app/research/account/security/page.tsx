import { privatePageRobots } from "@/lib/site-indexing";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { membershipConfigured } from "@/lib/membership/server";
import SecurityScreen from "./screen";
export const dynamic = "force-dynamic";
// Search indexing switch (lib/site-indexing.ts): nothing is added while SITE_INDEXING is off; noindex once it is on.
export const metadata = { ...privatePageRobots() };
export default async function Page() {
  if (!membershipConfigured()) return <p>会員機能に接続できませんでした。</p>;
  if (!(await auth()).userId) redirect("/research/account");
  return <SecurityScreen />;
}
