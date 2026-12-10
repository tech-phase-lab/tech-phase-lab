import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getMembership } from "@/lib/membership/server";
import { WHALES_URL, whaleMovesAccess, whaleMovesEnabled, type WhaleSnapshot } from "@/lib/research/whale-moves";
import { whaleSnapshot } from "@/lib/research/whale-snapshot-server";
import WhaleMovesScreen from "./screen";
import { earlyReadScript } from "@/lib/research/early-read";

export const metadata: Metadata = { title: "クジラの足あと | Tech Phase PRO", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** How long the page waits for the shared copy before it opens without it (the screen then asks the API, as before). */
const INITIAL_WAIT_MS = 1500;

/** Until the owner turns it on (NEXT_PUBLIC_WHALE_MOVES_ENABLED), only the owner's accounts can open the page.
 * Owner, Dec 10 (「クジラの足あと 役員の売買が開いたら切り替わった」): the page opened in its loading form (or with this browser's older copy)
 * and the list then switched to the server's answer. A member the server confirms (PRO, or the owner's accounts; whaleMovesAccess, the
 * API's own check) now gets the list drawn into the first HTML from the shared copy (lib/research/whale-snapshot-server.ts), as
 * トレジャーハント does; nobody else is sent it. Without a copy within INITIAL_WAIT_MS the page reads as before (the early read below). */
export default async function Page() {
  const member = await getMembership().catch(() => null);
  if (!whaleMovesEnabled() && (!member || member.status !== "signed-in" || !("ownerAccount" in member) || !(member.ownerAccount || member.ownerMode))) notFound();
  let initial: WhaleSnapshot | null = null;
  if (member && whaleMovesAccess(member, whaleMovesEnabled()) === 200) {
    const ready = whaleSnapshot().then(loaded => loaded.kind === "ok" ? loaded.snapshot : null).catch(() => null);
    initial = await Promise.race([ready, new Promise<null>(resolve => setTimeout(() => resolve(null), INITIAL_WAIT_MS))]);
  }
  if (initial) return <WhaleMovesScreen initial={initial} />;
  // A reader with a session (or this device's remembered PRO display) whose list the server could not draw: the data read starts with the
  // first HTML instead of after hydration (startup-followup, Dec 9). The API checks membership itself.
  return <><script dangerouslySetInnerHTML={{ __html: earlyReadScript(WHALES_URL, { session: true }) }} /><WhaleMovesScreen /></>;
}
