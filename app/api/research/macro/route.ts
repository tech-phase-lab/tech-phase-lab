import { loadMacro } from "@/lib/research/macro";
import { peekBoardSnapshot } from "@/lib/research/market-data";

export const dynamic = "force-dynamic";

/** 原油・米国債. WTI comes from the market board's shared snapshot (never a provider call here) and the yields from the Treasury's daily
 * curve (data cache, one hour), so the shared cache keeps the answer ten minutes instead of six hours (audit, Nov 30: yields and WTI were
 * days old). */
export async function GET() {
  const items = await loadMacro(Date.now(), async () => (await peekBoardSnapshot())?.quotes["WTI/USD"] ?? null);
  return Response.json({ items }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=3600" } });
}
