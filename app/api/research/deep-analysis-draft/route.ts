import { getMembership } from "@/lib/membership/server";
import { draftAnswer } from "@/lib/research/deep-analysis-draft";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const MAX_BYTES = 200_000;

/** Owner accounts only (owner, Dec 18): the draft analysis with the prepared remarks, for comparison with the published one. No shared
 * copy (the members' route keeps one per question); anyone else gets 404 before the monitor is asked. */
export async function GET(request: Request) {
  try {
    const member = await getMembership();
    const answer = await draftAnswer(member, new URL(request.url).searchParams, readMonitor);
    return Response.json(answer.body, { status: answer.status, headers });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}

async function readMonitor(subject: string): Promise<{ status: number; body: unknown }> {
  const base = process.env.RESEARCH_MONITOR_URL, token = process.env.RESEARCH_MONITOR_TOKEN;
  if (!base || !token) throw Error("Not configured");
  const url = new URL(base);
  if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) throw Error("Invalid monitor");
  url.pathname = `${url.pathname.replace(/\/$/, "")}/deep-analysis-drafts`; url.search = new URLSearchParams({ subject }).toString(); url.hash = "";
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return { status: response.status, body: null };
  const text = await response.text();
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error("Oversized response");
  return { status: 200, body: JSON.parse(text) };
}
