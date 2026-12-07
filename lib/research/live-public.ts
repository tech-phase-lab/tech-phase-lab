/** What /api/research/live answers anyone but the owner (FREE/PRO audit, Dec 7).
 *
 * The full answer is the operator intake page's data (/research/intake, owner only since Nov 24): every source the monitor found for the
 * 22 watched companies, with its title, URL and the minute it was found, and the monitor's internals. Served publicly, it gave anyone the
 * watched companies' new releases as soon as they were found, around the 30-minute delay and the newest-five limit of FREE ハイテク速報
 * (docs/TECH-PHASE-FREE-PRO-POLICY-2026-10-25.md). Everyone else, the production watch included, gets only whether the monitor is
 * running: no titles, URLs, tickers, times of a source or monitor internals. Built from an explicit allowlist, so a field added to the
 * monitor's answer later never leaks through. */
export type PublicLiveSummary = {
  ok: boolean;
  mode: "automatic" | "snapshot";
  error?: string;
  diagnosticReason?: string;
  monitor?: { ready: boolean | null; lastCycleAt: string | null; lastCycleAgeSeconds: number | null };
  snapshot: { generatedAt: string | null; sourceCount: number };
};

const text = (value: unknown) => typeof value === "string" && value.length <= 64 ? value : null;
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;

export function publicLiveSummary(payload: { ok?: unknown; mode?: unknown; error?: unknown; diagnosticReason?: unknown; monitor?: unknown; snapshot?: unknown }): PublicLiveSummary {
  const snapshot = payload.snapshot && typeof payload.snapshot === "object" ? payload.snapshot as { generatedAt?: unknown; sources?: unknown } : {};
  const monitor = payload.monitor && typeof payload.monitor === "object" ? payload.monitor as { ready?: unknown; lastCycleAt?: unknown; lastCycleAgeSeconds?: unknown } : null;
  const summary: PublicLiveSummary = {
    ok: payload.ok === true,
    mode: payload.mode === "automatic" ? "automatic" : "snapshot",
    snapshot: { generatedAt: text(snapshot.generatedAt), sourceCount: Array.isArray(snapshot.sources) ? snapshot.sources.length : 0 },
  };
  if (text(payload.error)) summary.error = text(payload.error)!;
  if (text(payload.diagnosticReason)) summary.diagnosticReason = text(payload.diagnosticReason)!;
  if (monitor) summary.monitor = { ready: typeof monitor.ready === "boolean" ? monitor.ready : null, lastCycleAt: text(monitor.lastCycleAt), lastCycleAgeSeconds: count(monitor.lastCycleAgeSeconds) };
  return summary;
}
