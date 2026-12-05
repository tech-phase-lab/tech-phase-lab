import type { Metadata } from "next";
import NotFoundView from "./not-found-view";
import { memberHintBoot } from "@/lib/research/member-hint-boot";

// Production QA, Nov 24: a missing page showed the framework's bare 404. This one says so in Japanese or English and leads home.
export const metadata: Metadata = { title: "ページが見つかりません | Tech Phase", robots: { index: false, follow: false } };

export default function NotFound() {
  // The remembered PRO/owner state, set before the first paint, keeps the gold button for PRO; FREE and signed out see mint (owner, Dec 5).
  return <><script dangerouslySetInnerHTML={{ __html: memberHintBoot }} /><NotFoundView /></>;
}
