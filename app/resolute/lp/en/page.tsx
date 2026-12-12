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
 // Link previews (owner pack ogp-1212): the page's own title and description, the finished card image, absolute URLs.
 openGraph: { title: "RESOLUTE | When markets crash, when markets soar, stick to your rules", description: "Keep your investing rules on your phone for days when the market gets wild.", type: "website", siteName: "RESOLUTE", locale: "en_US", url: "https://techphase.app/resolute/lp/en",
   images: [{ url: "https://techphase.app/og/og-resolute.png", width: 1200, height: 630, alt: "RESOLUTE" }] },
 twitter: { card: "summary_large_image", title: "RESOLUTE | When markets crash, when markets soar, stick to your rules", description: "Keep your investing rules on your phone for days when the market gets wild.", images: ["https://techphase.app/og/og-resolute.png"] },
};
export default function Page() { return <LandingEn />; }
