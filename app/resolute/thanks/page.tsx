import type { Metadata } from "next";
import ThanksScreen from "./screen";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "RESOLUTE | ご購入ありがとうございます", robots: { index: false, follow: false }, referrer: "no-referrer" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** RESOLUTE purchase complete (owner pack resolute-thanks-1203): card and PayPal first purchases come back here, guests too. */
export default async function ThanksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await searchParams;
  const one = (k: string) => typeof p[k] === "string" ? p[k] as string : null;
  const order = one("order"), gid = one("gid");
  return <ThanksScreen orderId={order && UUID.test(order) ? order : null} language={one("lang") === "en" ? "en" : "ja"}
    guest={one("guest") === "1"} cancelled={one("cancel") === "1"} gid={gid && /^\d{1,20}$/.test(gid) ? gid : null} />;
}
