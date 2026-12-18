import { DIVE_TICKERS } from "@/lib/research/company-dive";
import { loadEffectiveDive, recentBriefs } from "@/lib/research/company-earnings-live.server";
import { diveDepth, liveRelease, oldShape, sectionReport } from "@/lib/research/company-earnings-live";
import { loadCompanyDive } from "@/lib/research/company-dive-loader";
import { proVisibleFor } from "@/lib/research/deep-dive-access";
import { deepDiveContent, freshShape } from "@/lib/research/deep-dive.server";
import { watchEarningsPayload } from "@/lib/research/watch-earnings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

/** What each 監視銘柄 company page shows at the top of its earnings section (直近決算), for the monitor's patrol (owner, Nov 26:
 * check regularly that the figures are right). The same for every visitor: only what the page shows everyone (the quarter, the
 * release date and the three tiles) and yes/no answers about the deep dive; never the dive's own (PRO) figures. */
export async function GET() {
  const now = Date.now();
  const briefs = await recentBriefs(now);
  const companies = await Promise.all(DIVE_TICKERS.map(async ticker => {
    const dive = await loadEffectiveDive(ticker, now);
    if (!dive) return { ticker, missing: true };
    const decision = liveRelease(briefs, { ticker, period: dive.period, releasedOn: dive.releasedOn, currency: dive.currency }, now);
    // dive-thin (owner, Dec 18): the dive members see against the stored version before it (the committed file of the previous quarter,
    // when the page shows the monitor's newer draft). Only the yes/no answer leaves the server.
    const file = loadCompanyDive(ticker), previous = file && file.period !== dive.period ? file : null;
    let depth: boolean | null = null;
    try {
      if (proVisibleFor(ticker)) {
        const [now_, before] = await Promise.all([deepDiveContent(ticker, dive, false), previous ? deepDiveContent(ticker, previous, false) : null]);
        depth = now_ ? diveDepth(freshShape(now_, ticker), before ? freshShape(before, ticker) : null) : false;
      } else depth = diveDepth(oldShape(dive), previous ? oldShape(previous) : null);
    } catch { depth = null; }
    return sectionReport(dive, decision, briefs, depth);
  }));
  return Response.json({ ok: true, monitorRead: briefs !== null, generatedAt: new Date(now).toISOString(), companies, muDepth: await micronDepth() }, {
    headers: { "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=120", "X-Content-Type-Options": "nosniff" },
  });
}

/** MU's dive (the monitor's live snapshot, read as a PRO reader would on the server) against the same rule; only the answer leaves. */
async function micronDepth(): Promise<boolean | null> {
  try {
    if (proVisibleFor("MU")) {
      const content = await deepDiveContent("MU", null, false);
      return content ? diveDepth(freshShape(content, "MU"), null) : false;
    }
    const base = process.env.RESEARCH_MONITOR_URL, token = process.env.RESEARCH_MONITOR_TOKEN;
    if (!base || !token) return null;
    const url = new URL(base);
    if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) return null;
    url.pathname = `${url.pathname.replace(/\/$/, "")}/watch-earnings`; url.search = ""; url.hash = "";
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const text = await response.text();
    if (new TextEncoder().encode(text).length > 100_000) return null;
    const snapshot = watchEarningsPayload(JSON.parse(text), { status: "signed-in", plan: "pro", accessExpiresAt: Number.MAX_SAFE_INTEGER }).snapshot;
    const dive = snapshot?.dive ?? null;
    if (!dive?.numbers) return null;
    return diveDepth(oldShape({ numbers: dive.numbers, summary: dive.summary }), null);
  } catch { return null; }
}
