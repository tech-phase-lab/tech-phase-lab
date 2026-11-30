import { readFileSync } from 'node:fs';
import { getHeapStatistics } from 'node:v8';

/** Start and end lines of the RESOLUTE cron jobs (Nov 30). On Nov 29–30 two jobs were killed at their memory limit before they
 * printed anything, so the logs showed only "Starting Container". Every job now prints RESOLUTE_JOB_START first (job, mode, the
 * container's memory limit when known), RESOLUTE_JOB_MEMORY once when it passes MEMORY_WARN_SHARE of that limit, RESOLUTE_JOB_TERM
 * when `timeout` stops it, RESOLUTE_JOB_CRASH on an uncaught error, and RESOLUTE_JOB_END with its peak memory. A start line without an end line is a killed run.
 * Counts and fixed words only: never an address, a key or data. */
const MB = 1048576;
/** cgroup v2 reports "max" and cgroup v1 a huge number when there is no limit. */
const NO_LIMIT = 2 ** 60;
export const MEMORY_WARN_SHARE = 0.8;
export const CGROUP_LIMIT_FILES = Object.freeze(['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']);
type Read = (path: string) => string;
const readText: Read = path => readFileSync(path, 'utf8');
const nodeLimit = () => (process as unknown as { constrainedMemory?: () => number }).constrainedMemory?.() ?? 0;

/** The container's memory limit in bytes (cgroup v2, then v1, then Node's own view), or null when unknown or unlimited. */
export function memoryLimitBytes(read: Read = readText, constrained: () => number = nodeLimit): number | null {
  for (const path of CGROUP_LIMIT_FILES) {
    try {
      const raw = read(path).trim();
      if (/^\d+$/.test(raw)) { const n = Number(raw); if (n > 0 && n < NO_LIMIT) return n; }
    } catch { /* not this cgroup version */ }
  }
  try { const n = constrained(); if (Number.isFinite(n) && n > 0 && n < NO_LIMIT) return n; } catch { /* unknown */ }
  return null;
}
const mb = (bytes: number) => Math.round(bytes / MB);
export type JobStartLine = { event: 'RESOLUTE_JOB_START'; job: string; mode: string; startedAt: string; memoryLimitMB: number | null; heapLimitMB: number; rssMB: number };
export function jobStartLine(job: string, mode: string, { limit = memoryLimitBytes(), now = new Date(), rss = process.memoryUsage().rss, heapLimit = getHeapStatistics().heap_size_limit }: { limit?: number | null; now?: Date; rss?: number; heapLimit?: number } = {}): JobStartLine {
  return { event: 'RESOLUTE_JOB_START', job, mode, startedAt: now.toISOString(), memoryLimitMB: limit === null ? null : mb(limit), heapLimitMB: mb(heapLimit), rssMB: mb(rss) };
}
/** Peak resident memory of this process so far (MB); process.resourceUsage().maxRSS is in kilobytes. */
export const peakRssMB = (maxRSS = process.resourceUsage().maxRSS) => Math.round(maxRSS / 1024);
export type JobWatch = { start: JobStartLine; end: (extra?: Record<string, unknown>) => void };
/** Prints the start line now and returns `end` for the last line. `timers: false` (tests) leaves the memory check and the SIGTERM
 * line out; with them, the memory check never keeps the process alive and SIGTERM still ends it (exit 143, as without a handler). */
export function watchJob(job: string, mode: string, { log = (line: string) => console.log(line), limit = memoryLimitBytes(), timers = true, now = () => new Date(), rss = () => process.memoryUsage().rss }: { log?: (line: string) => void; limit?: number | null; timers?: boolean; now?: () => Date; rss?: () => number } = {}): JobWatch {
  const begun = now(), start = jobStartLine(job, mode, { limit, now: begun, rss: rss() });
  const say = (line: Record<string, unknown>) => { try { log(JSON.stringify(line)); } catch { /* logging never stops a job */ } };
  say(start);
  let check: ReturnType<typeof setInterval> | null = null, warned = false;
  const onTerm = () => { say({ event: 'RESOLUTE_JOB_TERM', job, mode, seconds: Math.round((now().getTime() - begun.getTime()) / 1000), peakRssMB: peakRssMB() }); process.exit(143); };
  const onCrash = (error: unknown, origin: string) => say({ event: 'RESOLUTE_JOB_CRASH', job, mode, origin, error: (error as Error)?.name && /^[A-Za-z]{2,40}$/.test((error as Error).name) ? (error as Error).name : 'unknown', peakRssMB: peakRssMB() });
  if (timers) {
    if (limit) {
      check = setInterval(() => {
        const used = rss();
        if (!warned && used >= limit * MEMORY_WARN_SHARE) { warned = true; say({ event: 'RESOLUTE_JOB_MEMORY', job, mode, rssMB: mb(used), memoryLimitMB: mb(limit) }); }
      }, 2000);
      check.unref();
    }
    process.once('SIGTERM', onTerm);
    // An uncaught error or rejection still ends the run as before; it is named first (a fixed name, never its message).
    process.on('uncaughtExceptionMonitor', onCrash);
  }
  return {
    start,
    end(extra = {}) {
      if (check) clearInterval(check);
      if (timers) { process.removeListener('SIGTERM', onTerm); process.removeListener('uncaughtExceptionMonitor', onCrash); }
      say({ event: 'RESOLUTE_JOB_END', job, mode, seconds: Math.round((now().getTime() - begun.getTime()) / 1000), peakRssMB: peakRssMB(), ...extra });
    },
  };
}
