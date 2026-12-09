import { buildPublicNews } from "@/lib/research/public-news-response";
import { COMPANY_WIRE_MAX_BYTES, parseCompanyWire } from "@/lib/research/company-wire";
import { alertsAccessHeader } from "@/lib/research/alerts-access";
import { freeTechSelection, projectFreeNews } from "@/lib/research/tech-news-access";
import { PRIVATE_HEADERS, viewerHasFullNews } from "@/lib/research/tech-news-server";
import { readMonitorFeed } from "@/lib/research/monitor-read";
import { memoByInput } from "@/lib/research/shared-read";
import { flashEarningsHistory, historyBeyond } from "@/lib/research/flash-earnings-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

// One validated feed per shared monitor copy (the routes never modify either).
const feedOf = memoByInput((raw: object) => buildPublicNews(raw));
const previewFeedOf = memoByInput((raw: object) => buildPublicNews(raw, { allowOriginalPreview: true }));
const wireOf = memoByInput((raw: object) => parseCompanyWire(raw).items);

export async function GET(request?: Request) {
  const startedAt = performance.now();
  const headers = PRIVATE_HEADERS;
  // ?history=earnings (the 速報 page only): the stored earnings results of about three months beside the live feed's seven days (owner,
  // Dec 9). The home and the other pages read the feed without it, so their payload and windows are unchanged.
  const history = request && new URL(request.url).searchParams.get("history") === "earnings" ? flashEarningsHistory().catch(() => null) : null;
  try {
    // The membership check and, for FREE, the company headlines that decide the newest five run alongside the news read instead of
    // after it: the alerts page waits for this answer behind its loader (owner, Nov 18). A PRO viewer never triggers the wire read.
    // Both feeds are shared by every request this instance serves (lib/research/monitor-read.ts): one monitor read per feed every two
    // seconds whatever the number of visitors, and the last good copy when the monitor does not answer.
    const fullAccess = viewerHasFullNews();
    const freeWire = fullAccess.then(full => full ? null : readMonitorFeed("company-wire", COMPANY_WIRE_MAX_BYTES, 2_500).then(raw => wireOf(raw as object)).catch(() => null));
    const raw = await readMonitorFeed("news", 500_000, 10_000) as object;
    const upstreamMs = performance.now() - startedAt;
    const full = await fullAccess;
    let feed = full && process.env.VERCEL_ENV === "preview" ? previewFeedOf(raw) : feedOf(raw);
    if (!full) {
      // FREE: the watched companies' stories are limited here, before anything is sent (30 minutes behind, newest five, headlines only).
      // No wire: the other sources still limit themselves.
      const wire = (await freeWire) ?? {};
      feed = projectFreeNews(feed, freeTechSelection(feed, wire));
    }
    const stored = await history;
    if (stored) feed = { ...feed, resultHistory: historyBeyond(feed.resultBriefs, stored) };
    return Response.json(feed, { headers: { ...headers, ...alertsAccessHeader(full),
      "Server-Timing": `upstream;dur=${upstreamMs.toFixed(1)},total;dur=${(performance.now() - startedAt).toFixed(1)}`,
    } });
  } catch {
    // A monitor outage is not an empty, successfully refreshed news feed.
    return Response.json({ ok: false, enabled: false, items: [] }, { status: 503, headers });
  }
}
