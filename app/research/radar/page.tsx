import type { Metadata } from "next";
import { after } from "next/server";
import { getMembership } from "@/lib/membership/server";
import { comparisonAccess } from "@/lib/research/comparison";
import { buildRadar, radarGenres } from "@/lib/research/radar";
import { afterRadar, loadGenreEntries } from "@/lib/research/radar-server";
import RadarScreen from "./screen";

export const metadata: Metadata = { title: "財務レーダー | Tech Phase Research", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** The first genre's chart is drawn into the page itself, as this visitor will keep seeing it (speed, Dec 9: the chart had waited for the
 * browser to ask the API whether the visitor is PRO, about a second after the page appeared). The visitor's plan is checked here, side
 * by side with the figures, exactly as the API checks it (comparisonAccess, checked again after the figures arrived), so a PRO member's
 * first HTML already holds the PRO chart and a FREE visitor's only the public dots. If the plan cannot be had, the page sends the public
 * dots and the screen asks the API as before; if the figures are not ready within a moment, the page opens anyway and the screen fetches them. */
export default async function Page() {
  const first = radarGenres[0].id;
  const checking = getMembership().catch(() => null);
  const ready = loadGenreEntries(first).then(async entries => {
    const member = await checking;
    const tier = member && comparisonAccess(member) === 200 ? "pro" : "free";
    return { radar: buildRadar(first, entries, tier), confirmed: member !== null && member.status !== "unavailable" };
  }).catch(() => null);
  const initial = await Promise.race([ready, new Promise<null>(resolve => setTimeout(() => resolve(null), 2500))]);
  after(() => afterRadar(first));
  return <RadarScreen initial={initial?.radar ?? null} initialConfirmed={initial?.confirmed ?? false} />;
}
