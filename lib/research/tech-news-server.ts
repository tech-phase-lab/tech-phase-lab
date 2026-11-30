import "server-only";
import { getMembership } from "@/lib/membership/server";
import { isFullAccess } from "./tech-news-access";
import { readMonitorFeed, type MonitorFeed } from "./monitor-read";

/** Decided on the server from the session, never from the browser. Any failure is FREE. */
export async function viewerHasFullNews(): Promise<boolean> {
  try { return isFullAccess(await getMembership()); } catch { return false; }
}

/** PRO and FREE answers must never share a cache entry. */
export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } as const;

/** One read from the monitor, same checks as the public routes; shared by every request on Vercel (lib/research/monitor-read.ts). */
export async function readMonitor(path: MonitorFeed, maxBytes: number, timeoutMs: number, search: Record<string, string> = {}): Promise<unknown> {
  return readMonitorFeed(path, maxBytes, timeoutMs, search);
}
