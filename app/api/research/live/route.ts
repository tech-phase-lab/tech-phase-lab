import { auth } from "@clerk/nextjs/server";
import rawSnapshot from "@/lib/research/intake-snapshot.json";
import { isOwnerAccount } from "@/lib/membership/entitlements";
import { quarantineSnapshot, type IntakeSnapshot } from "@/lib/research/intake";
import { publicLiveSummary } from "@/lib/research/live-public";
import {
  createMonitorFallbackLogger,
  monitorDiagnosticHeaders,
  monitorExceptionReason,
  monitorStatusReason,
  type MonitorFallbackReason,
} from "@/lib/research/live-monitor-observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const bundled = rawSnapshot as IntakeSnapshot;
const monitorLog = createMonitorFallbackLogger();
const liveHeaders = {
  "Cache-Control": "public, max-age=0, must-revalidate",
  // The public summary (lib/research/live-public.ts) is identical for every
  // viewer. Collapse concurrent callers to one monitor request per edge
  // region for a short interval.
  "Vercel-CDN-Cache-Control": "public, s-maxage=2, stale-while-revalidate=3",
};
// The operator view (?view=operator) is the owner's alone: never kept by any cache, and a different URL from the cached public summary.
const operatorHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Robots-Tag": "noindex" };

/** The owner's accounts only (the intake page, lib/membership/operator-page.ts). The user id comes from the verified Clerk session. */
async function ownerAsking() {
  try { return isOwnerAccount((await auth()).userId); } catch { return false; }
}

// The monitor keeps its /live snapshot under 2.4 MB (monitor.LIVE_SNAPSHOT_BUDGET_BYTES, Nov 20); this cap is the
// site's own guard. It counts the bytes actually received, so a response without Content-Length is bounded too.
const MAX_MONITOR_BYTES = 3_000_000;

async function boundedText(response: Response, limit: number) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "", bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) return null;
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function endpoint() {
  const value = process.env.RESEARCH_MONITOR_URL;
  if (!value) return null;
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && local))) {
    throw new Error("RESEARCH_MONITOR_URL must use HTTPS");
  }
  url.pathname = `${url.pathname.replace(/\/$/, "")}/live`;
  url.search = "";
  url.hash = "";
  return url;
}

function fallback(error: "not-configured" | "monitor-unavailable", reason: MonitorFallbackReason, operator: boolean) {
  monitorLog.failure(reason);
  const body = { ok: false, mode: "snapshot" as const, error, diagnosticReason: reason, snapshot: bundled };
  return Response.json(operator ? body : publicLiveSummary(body),
    { headers: { "Cache-Control": "no-store", ...(operator ? operatorHeaders : {}), ...monitorDiagnosticHeaders(reason) } },
  );
}

export async function GET(request: Request) {
  // FREE/PRO audit, Dec 7: the full answer (every watched company's newly found releases, real time) is the owner's intake page data.
  // Anyone else gets the public summary; asking for the operator view without the owner's session is answered as a missing page.
  const operator = new URL(request.url).searchParams.get("view") === "operator";
  if (operator && !(await ownerAsking())) return new Response(null, { status: 404, headers: operatorHeaders });
  let url: URL | null;
  try {
    url = endpoint();
  } catch {
    return fallback("not-configured", "invalid-config", operator);
  }
  if (!url) return fallback("not-configured", "not-configured", operator);

  try {
    const token = process.env.RESEARCH_MONITOR_TOKEN;
    const response = await fetch(url, {
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return fallback("monitor-unavailable", monitorStatusReason(response.status), operator);
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_MONITOR_BYTES) return fallback("monitor-unavailable", "oversized-response", operator);
    const text = await boundedText(response, MAX_MONITOR_BYTES);
    if (text === null) return fallback("monitor-unavailable", "oversized-response", operator);
    const payload = JSON.parse(text) as { ok?: boolean; mode?: string; monitor?: unknown; snapshot?: IntakeSnapshot };
    const checked = payload.ok && payload.mode === "automatic" && payload.snapshot ? quarantineSnapshot(payload.snapshot) : null;
    if (!checked) {
      return fallback("monitor-unavailable", "invalid-payload", operator);
    }
    monitorLog.recovered();
    const full = { ...payload, snapshot: checked.snapshot };
    return Response.json(operator ? full : publicLiveSummary(full), {
      headers: { ...(operator ? operatorHeaders : liveHeaders), "X-Tech-Phase-Monitor-Mode": "automatic",
        // Count only: no URLs or record details leave the server.
        "X-Tech-Phase-Monitor-Dropped": String(checked.dropped) },
    });
  } catch (error) {
    return fallback("monitor-unavailable", monitorExceptionReason(error), operator);
  }
}
