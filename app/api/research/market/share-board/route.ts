import { marketDataConfigured } from "@/lib/research/market-data";
import { loadShareBoardView } from "@/lib/research/share-board-server";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
/** シェアボード (FREE, signed-out visitors included): the tiles, the heatmap cells and the レバETF rows, from the shared snapshots only
 * (lib/research/share-board-server.ts). Never asks the provider, so the credits spent do not grow with visitors; the answer is also shared
 * 30 seconds by the CDN. */
export async function GET() {
  if (!marketDataConfigured()) return Response.json({ ok: false, error: "not-configured" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const view = await loadShareBoardView();
  if (!view) return Response.json({ ok: false, error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return Response.json({ ok: true, ...view }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=30" } });
}
