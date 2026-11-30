import { getMembership } from "@/lib/membership/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import { deepAnalysisQuery, parseDeepAnalyses, type DeepAnalysis } from "@/lib/research/deep-analysis";
import { loadMarketReaction } from "@/lib/research/market-reaction-server";
import { sharedReader } from "@/lib/research/twelve-gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/** The analyses are the same for every PRO member: one copy per question (all / a kind / one company), read again once a minute at most.
 * Production audit, Nov 30: when the monitor fails, the last good copy (up to 30 days old, kept across instances) is answered instead of
 * hiding the section. */
const SPEC = { name: "deep-analyses-v1", slotMs: 60_000, staleMs: 30 * 86_400_000, durable: true };
const MAX_BYTES = 400_000;

/** PRO only (or either owner account, AGENTS.md): the monitor serves analyses to this server, never to browsers.
 * `?kind=earnings&subject=NVDA`: a company page asks for its own analyses only (the whole list could leave it out). */
export async function GET(request: Request) {
  try {
    const member = await getMembership();
    if (member.status === "unavailable") return Response.json({ error: "unavailable" }, { status: 503, headers });
    if (member.status !== "signed-in") return Response.json({ error: "sign-in" }, { status: 401, headers });
    if (!proPageAllowed(member)) return Response.json({ error: "pro-required" }, { status: 403, headers });
    const query = deepAnalysisQuery(new URL(request.url).searchParams);
    if (!query) return Response.json({ error: "bad-request" }, { status: 400, headers });
    const got = await sharedReader.read<DeepAnalysis[]>(SPEC, query.toString() || "all", () => readMonitor(query));
    if (!got) throw Error("Unavailable");
    return Response.json({ items: await withReactions(got.value) }, { headers });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}

async function readMonitor(query: URLSearchParams): Promise<DeepAnalysis[]> {
  const base = process.env.RESEARCH_MONITOR_URL, token = process.env.RESEARCH_MONITOR_TOKEN;
  if (!base || !token) throw Error("Not configured");
  const url = new URL(base);
  if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) throw Error("Invalid monitor");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/deep-analyses`; url.search = query.toString(); url.hash = "";
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Error("Unavailable");
  const text = await response.text();
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error("Oversized response");
  return parseDeepAnalyses(JSON.parse(text));
}

/** 「翌日の市場の反応」 (owner, Nov 18): each company's newest earnings analysis gets the next-day reaction computed from daily prices, once that
 * session has closed. Prices only, no model; a reaction that cannot be computed yet is simply absent. */
async function withReactions(items: DeepAnalysis[]): Promise<DeepAnalysis[]> {
  const newest = new Map<string, DeepAnalysis>();
  for (const item of items) if (item.kind === "earnings" && !newest.has(item.subject)) newest.set(item.subject, item);
  const reactions = new Map(await Promise.all([...newest.values()].map(async item =>
    [item.id, await loadMarketReaction(item.subject, item.releasedAt ?? item.publishedAt)] as const)));
  return items.map(item => reactions.get(item.id) ? { ...item, reaction: reactions.get(item.id) } : item);
}
