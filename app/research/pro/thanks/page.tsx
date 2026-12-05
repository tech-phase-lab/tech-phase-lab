import type { Metadata } from "next";
import ProThanksScreen from "./screen";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tech Phase PRO", robots: { index: false, follow: false }, referrer: "no-referrer" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** PRO sign-up complete (owner pack pro-thanks-1205): card and PayPal sign-ups come back here through the billing page. */
export default async function ProThanksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await searchParams;
  const one = (k: string) => typeof p[k] === "string" ? p[k] as string : null;
  const card = one("card"), paypal = one("paypal"), gid = one("gid");
  return <ProThanksScreen language={one("lang") === "en" ? "en" : "ja"} card={card && UUID.test(card) ? card : null} paypal={paypal && UUID.test(paypal) ? paypal : null}
    gid={gid && /^\d{1,20}$/.test(gid) ? gid : null} cancelled={one("cancel") === "1"} />;
}
