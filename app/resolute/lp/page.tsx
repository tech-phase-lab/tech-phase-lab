import { publicPageRobots } from "@/lib/site-indexing";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Landing from "./landing";

// Public, no sign-in: the address the video descriptions point to. Kept out of search until sales open.
// Rendered per request so the price switches by itself at 2027-03-01 00:00 JST (see lib/resolute/price.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
 title: "RESOLUTE｜暴落の夜も、急騰の夜も、自分のルールを守る",
 description: "相場が荒れた日に立ち戻る場所を、あなたのスマホに置いておくキットです。",
 robots: publicPageRobots(),
 // Link previews (owner pack ogp-1212): the page's own title and description, the finished card image, absolute URLs.
 openGraph: { title: "RESOLUTE｜暴落の夜も、急騰の夜も、自分のルールを守る", description: "相場が荒れた日に立ち戻る場所を、あなたのスマホに置いておくキットです。", type: "website", siteName: "RESOLUTE", locale: "ja_JP", url: "https://techphase.app/resolute/lp",
   images: [{ url: "https://techphase.app/og/og-resolute.png", width: 1200, height: 630, alt: "RESOLUTE" }] },
 twitter: { card: "summary_large_image", title: "RESOLUTE｜暴落の夜も、急騰の夜も、自分のルールを守る", description: "相場が荒れた日に立ち戻る場所を、あなたのスマホに置いておくキットです。", images: ["https://techphase.app/og/og-resolute.png"] },
};
// ?lang=en (links that carry the display language) opens the English page (production QA, Nov 24).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
 if ((await searchParams).lang === "en") redirect("/resolute/lp/en");
 return <Landing />;
}
