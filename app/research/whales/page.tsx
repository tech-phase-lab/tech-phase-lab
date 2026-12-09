import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getMembership } from "@/lib/membership/server";
import { WHALES_URL, whaleMovesEnabled } from "@/lib/research/whale-moves";
import WhaleMovesScreen from "./screen";
import { earlyReadScript } from "@/lib/research/early-read";

export const metadata: Metadata = { title: "クジラの足あと | Tech Phase PRO", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Until the owner turns it on (NEXT_PUBLIC_WHALE_MOVES_ENABLED), only the owner's accounts can open the page. */
export default async function Page() {
  if (!whaleMovesEnabled()) {
    const member = await getMembership().catch(() => null);
    if (!member || member.status !== "signed-in" || !("ownerAccount" in member) || !(member.ownerAccount || member.ownerMode)) notFound();
  }
  // A reader with a session (or this device's remembered PRO display): the data read starts with the first HTML instead of after hydration
  // (startup-followup, Dec 9). The API checks membership itself; a signed-out visitor is shown the PRO notice and the script asks for nothing.
  return <><script dangerouslySetInnerHTML={{ __html: earlyReadScript(WHALES_URL, { session: true }) }} /><WhaleMovesScreen /></>;
}
