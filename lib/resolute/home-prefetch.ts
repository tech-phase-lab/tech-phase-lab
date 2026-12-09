/** RESOLUTE home start-up (owner, Dec 9: make it a bit faster, same final look, nothing swapped in after the first paint).
 *
 * The home waits behind its RESOLUTE loader until the access check, the day's Shock Gauge feed and the member's own lines have
 * answered. Those requests used to start only after the page's code had loaded and run (and the feed only after the access
 * answer), one after the other. A small script in the first HTML now asks for the same GET answers as soon as the HTML arrives,
 * on a device that already remembers a purchase; the screens then take each answer once instead of asking again.
 *
 * Nothing else changes: same requests, same cookies, same checks of each answer. An answer that is not 200, older than
 * PREFETCH_MAX_AGE_MS, or not there at all is ignored and the screen asks the server as before. Kept in this page's memory only. */
import { BAR_STATE_KEY } from "../research/resolute-bar-state.ts";
import { FIRST_VISIT_KEY } from "./landing-gate.ts";

export const HOME_PREFETCH_PATHS = ["/api/resolute/entitlements", "/api/resolute/risk", "/api/resolute/plan", "/api/resolute/notification-settings",
  "/api/resolute/today-plan", "/api/resolute/preferences", "/api/research/favorites"] as const;
export type HomePrefetchPath = typeof HOME_PREFETCH_PATHS[number];
export const PREFETCH_MAX_AGE_MS = 20_000;
const GLOBAL = "__resolutePrefetch";

type Entry = { at: number; p: Promise<Response | null> };

/** The first-HTML script: only signed in (Clerk's readable __client_uat cookie), with a remembered purchase on this device and
 * past the first-visit quiz, i.e. when the page is going to draw the home. Any error: nothing is asked early. */
export function homePrefetchScript(): string {
  return `try{if(/(?:^|;\\s*)__client_uat(?:_[A-Za-z0-9]+)?=[1-9]/.test(document.cookie)){var s=JSON.parse(localStorage.getItem(${JSON.stringify(BAR_STATE_KEY)})||"null");`
    + `if(s&&s.owned===true&&s.anon===false&&localStorage.getItem(${JSON.stringify(FIRST_VISIT_KEY)})){var w=window.${GLOBAL}={},t=Date.now();`
    + `${JSON.stringify(HOME_PREFETCH_PATHS)}.forEach(function(p){var o={cache:"no-store",credentials:"same-origin",redirect:"error"};`
    + `if(typeof AbortSignal!=="undefined"&&AbortSignal.timeout)o.signal=AbortSignal.timeout(20000);`
    + `w[p]={at:t,p:fetch(p,o).catch(function(){return null})}})}}}catch(e){}`;
}

/** The early answer for `path`, taken once: a 200 response, or null (none, too old, not 200, failed, or `signal` aborted). */
export function takePrefetched(path: HomePrefetchPath, signal?: AbortSignal): Promise<Response | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const store = (window as unknown as Record<string, Record<string, Entry> | undefined>)[GLOBAL];
  const entry = store?.[path];
  if (!entry) return Promise.resolve(null);
  delete store[path];
  if (Date.now() - entry.at > PREFETCH_MAX_AGE_MS || signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const abort = () => resolve(null);
    signal?.addEventListener("abort", abort, { once: true });
    entry.p.then(r => resolve(r && r.status === 200 ? r : null), () => resolve(null)).finally(() => signal?.removeEventListener("abort", abort));
  });
}

/** fetch(path, init) for a GET, served by the early answer when there is a usable one. */
export async function prefetchedFetch(path: HomePrefetchPath, init: RequestInit): Promise<Response> {
  return (await takePrefetched(path, init.signal ?? undefined)) ?? fetch(path, init);
}
