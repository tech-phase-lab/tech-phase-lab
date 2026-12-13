import { COMPANY_WIRE_MAX_BYTES, parseCompanyWire, withoutTopicOnly } from "@/lib/research/company-wire";
import { buildPublicNews } from "@/lib/research/public-news-response";
import { alertsAccessHeader } from "@/lib/research/alerts-access";
import { freeTechSelection, projectFreeWire } from "@/lib/research/tech-news-access";
import { PRIVATE_HEADERS, viewerHasFullNews } from "@/lib/research/tech-news-server";
import { readMonitorFeed } from "@/lib/research/monitor-read";
import { memoByInput } from "@/lib/research/shared-read";
import { stockNewsWire } from "@/lib/research/home-stock-news";
import { markAlertsDuplicates } from "@/lib/research/topics";
import type { CompanyWireItem } from "@/lib/research/company-wire";
import type { GeneralNewsFeed } from "@/lib/research/general-news";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const headers = PRIVATE_HEADERS;
// One validated feed per shared monitor copy (never modified here).
const feedOf = memoByInput((raw: object) => buildPublicNews(raw));
// Owner, Dec 6: the rows only 注目トピック shows (topicOnly) are kept and sent; every page but 注目トピック drops them when it parses.
const wireOf = memoByInput((raw: object) => parseCompanyWire(raw, { topics: true }));
// One marked copy per pair of shared feeds (the news feed may be missing: null).
const marks = new WeakMap<object, { feed: GeneralNewsFeed | null; items: Record<string, CompanyWireItem[]> }>();
function markedOf(items: Record<string, CompanyWireItem[]>, feed: GeneralNewsFeed | null) {
  const cached = marks.get(items);
  if (cached && cached.feed === feed) return cached.items;
  const marked = markAlertsDuplicates(items, feed);
  marks.set(items, { feed, items: marked });
  return marked;
}

export async function GET() {
  try {
    // The membership check and the news read run alongside the wire read (owner, Nov 18). Both feeds are shared by every request this
    // instance serves (lib/research/monitor-read.ts). The news feed decides FREE's newest five and, for everyone, which watched
    // companies' Stock News API stories ハイテク速報 already shows (owner, Dec 13: markAlertsDuplicates).
    const fullAccess = viewerHasFullNews();
    const newsRead = readMonitorFeed("news", 500_000, 5_000).then(raw => ({ feed: feedOf(raw as object) })).catch(() => null);
    const parsed = wireOf(await readMonitorFeed("company-wire", COMPANY_WIRE_MAX_BYTES, 10_000) as object);
    const read = await newsRead;
    // Owner, Dec 13: the marks come from the full ハイテク速報 list, the same for FREE and PRO; without the news feed only the headlines count.
    const items = markedOf(parsed.items, read?.feed ?? null);
    if (await fullAccess) return Response.json({ ...parsed, items }, { headers: { ...headers, ...alertsAccessHeader(true) } });
    // FREE: only the headlines inside the same 30-minute-delayed newest five that /api/research/news allows.
    // The selection needs the news feed too; without it nothing is sent rather than everything.
    if (!read) throw new Error("News unavailable");
    const { feed } = read;
    // Owner, Dec 1: 注目トピック is real time for everyone, so every Stock News API row is sent whole beside the limited items; only the
    // pages built on the Stock News API read it (parseTopicWire), ハイテク速報 keeps reading `items`.
    // ハイテク速報's selection is made without the topicOnly rows, exactly as before Dec 6.
    const home = withoutTopicOnly(items);
    return Response.json({ ok: true, items: projectFreeWire(home, freeTechSelection(feed, home)), stockNews: stockNewsWire(items) }, { headers: { ...headers, ...alertsAccessHeader(false) } });
  } catch {
    return Response.json({ ok: false, items: {} }, { status: 503, headers });
  }
}
