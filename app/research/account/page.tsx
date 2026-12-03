import { redirect } from "next/navigation";
import { renderAccount } from "./render";
export const dynamic = "force-dynamic";
/** The PRO sign-up card moved to /research/pro (owner pack account-compact-1203): older ?upgrade=1 links go there with their query. */
export default async function AccountPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const search = (await searchParams) ?? {};
  if (search.upgrade === "1") {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(search)) for (const item of [value ?? []].flat()) if (key !== "upgrade") query.append(key, item);
    redirect(`/research/pro${query.size ? `?${query}` : ""}`);
  }
  return renderAccount("account");
}
