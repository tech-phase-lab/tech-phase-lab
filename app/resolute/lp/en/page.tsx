import { publicPageRobots } from "@/lib/site-indexing";
import type { Metadata } from "next";
import LandingEn from "../landing-en";

// Public, no sign-in. Kept out of search until sales open.
// Rendered per request so the price switches by itself at 2027-03-01 00:00 JST (see lib/resolute/price.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
 title: "RESOLUTE | When markets crash, when markets soar, stick to your rules",
 description: "Keep your investing rules on your phone for days when the market gets wild.",
 robots: publicPageRobots(),
};
export default function Page() { return <LandingEn />; }
