import { getMembership } from "@/lib/membership/server";
import { whaleMovesAccess, whaleMovesEnabled } from "@/lib/research/whale-moves";
import { whaleSnapshot } from "@/lib/research/whale-snapshot-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status, headers });
// The shared copy (one per server instance, FRESH_MS / KEEP_MS) lives in lib/research/whale-snapshot-server.ts, which the page reads too.

/** クジラの足あと (PRO; the owner's accounts always). Per-ticker totals from the research monitor (13F, FINRA, Form 4, buybacks). */
export async function GET() {
  try {
    // The membership check and (when no copy is held yet) the monitor request run side by side; nothing is sent before the check passes.
    const snapshot = whaleSnapshot();
    const member = await getMembership().catch(() => ({ status: "unavailable", plan: "free" }));
    const access = whaleMovesAccess(member, whaleMovesEnabled());
    if (access !== 200) return fail(access, access === 401 ? "sign-in" : access === 403 ? "pro-required" : access === 404 ? "not-found" : "unavailable");
    const loaded = await snapshot;
    if (loaded.kind === "fail") return fail(503, loaded.error);
    return Response.json(loaded.snapshot, { headers });
  } catch { return fail(503, "unavailable"); }
}
