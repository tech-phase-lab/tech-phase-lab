import { readWantedLogos } from "@/lib/research/logo-requests";
import { createSharedRead } from "@/lib/research/shared-read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

/** The tickers still waiting for a logo tile (owner, Dec 6: 「新しい銘柄のロゴを毎日作る仕組みを動かしましょう」). Read once a day by
 * .github/workflows/daily-logos.yml, which needs no secret: the site reads the monitor's list (POST /logos/wanted/list) with its own server
 * token, and this answer holds only ticker symbols (no member data, nothing about who opened them).
 *
 * Load: the CDN keeps an answer for an hour; behind it each instance reads the monitor at most once every FRESH_MS whatever the number of
 * requests (query strings included), and a failed read is retried at most that often too. A monitor without the route yet (the site deploys
 * from main, the monitor from codex/research-preview), or one that fails, gives an empty list with `available: false`, never an error. */
const FRESH_MS = 10 * 60_000;
const shared = createSharedRead<Awaited<ReturnType<typeof readWantedLogos>>>({ freshMs: FRESH_MS, busyMs: FRESH_MS, lastGoodMs: 6 * 3_600_000, maxKeys: 1 });

export async function GET() {
  const wanted = await shared.read("wanted", () => readWantedLogos());
  return Response.json({ ok: true, ...wanted }, {
    headers: {
      "Cache-Control": "public, max-age=0",
      "Vercel-CDN-Cache-Control": `public, s-maxage=${wanted.available ? 3600 : 600}, stale-while-revalidate=600`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
