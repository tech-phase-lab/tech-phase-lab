import { auth } from "@clerk/nextjs/server";
import { getMembership } from "@/lib/membership/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import { readHoldings, decodeImages, visionConfigured } from "@/lib/portfolio/vision";
import { takeRead } from "@/lib/portfolio/limit";
import { reconcile } from "@/lib/portfolio/parse";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });

/** Screenshot in, holdings out. Same-origin, signed-in only, a few per day, and the picture is never stored. */
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "forbidden" }, 403);
  const { userId } = await auth();
  if (!userId) return json({ error: "sign-in" }, 401);
  // PRO members only (the owner counts as PRO): the reading costs money and the feature is part of PRO.
  if (!proPageAllowed(await getMembership())) return json({ error: "pro-only" }, 403);
  if (!visionConfigured()) return json({ error: "not-configured" }, 503);
  // One screenshot, or a tall one cut into overlapping slices in the browser (lib/portfolio/tiles.ts): one read either way.
  let images;
  try { images = decodeImages(await request.json()); } catch { images = null; }
  if (!images) return json({ error: "invalid-image" }, 400);
  try {
    const turn = await takeRead(userId);
    if (!turn.ok) return json({ error: "limit" }, 429);
    const parsed = await readHoldings(images);
    return json({ broker: parsed.broker, holdings: parsed.holdings, incomplete: parsed.incomplete, order: parsed.order, warnings: parsed.warnings, noNumbers: parsed.noNumbers, mismatch: reconcile(parsed), left: turn.left });
  } catch (error) {
    // Only the short provider reason (for example vision-401:invalid_api_key) goes back, so a failure can be told apart.
    const reason = error instanceof Error && /^vision-[a-z0-9_.:-]{1,64}$/i.test(error.message) ? error.message : undefined;
    return json({ error: "unavailable", ...(reason ? { reason } : {}) }, 503);
  }
}
