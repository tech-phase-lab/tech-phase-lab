type StartupResult = { data: unknown; access?: "full" | "free"; error?: never } | { error: true; data?: never; access?: never };
type Startup = { startedAt: number; request: Promise<StartupResult> };
declare global { interface Window { __techPhaseNewsStartup?: Startup; __techPhaseWireStartup?: Startup } }

/** Start the public feed with the initial HTML, not after the dashboard hydrates. */
export const newsStartupScript = `(function(){
if(window.location.pathname.replace(/\\/$/,'')!=='/research'||document.visibilityState!=='visible'||window.__techPhaseNewsStartup)return;
var began=Date.now();
// Which view (full / free) the answer carries, so a PRO page can read a FREE answer again (PRO audit, Nov 29).
function withAccess(data,r){var a=r.headers&&r.headers.get?r.headers.get('X-Tech-Alerts-Access'):null;return a?{data:data,access:a}:{data:data};}
window.__techPhaseNewsStartup={startedAt:began,request:fetch('/api/research/news',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000)})
.then(function(r){console.info('[TechPhase news] response',Date.now()-began,'ms',r.status,r.headers?r.headers.get('server-timing'):'');if(!r.ok)throw Error('News unavailable');return r.json().then(function(data){return withAccess(data,r);});})
.then(function(result){return result;},function(){return {error:true};})};
// The company headlines that join the top strip start together with the news, not after it.
window.__techPhaseWireStartup={startedAt:began,request:fetch('/api/research/company-wire',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000)})
.then(function(r){if(!r.ok)throw Error('Wire unavailable');return r.json().then(function(data){return withAccess(data,r);});})
.then(function(result){return result;},function(){return {error:true};})};
})();`;

/** Adopt exactly once, so mounting the panel does not start a second request. */
export function takeNewsStartup(): Promise<StartupResult> | null {
  if (typeof window === "undefined") return null;
  const pending = window.__techPhaseNewsStartup;
  delete window.__techPhaseNewsStartup;
  if (!pending || Date.now() - pending.startedAt > 15_000) return null;
  return pending.request;
}

/** Adopt the company-wire request that started with the page, once. */
export function takeWireStartup(): Promise<StartupResult> | null {
  if (typeof window === "undefined") return null;
  const pending = window.__techPhaseWireStartup;
  delete window.__techPhaseWireStartup;
  if (!pending || Date.now() - pending.startedAt > 15_000) return null;
  return pending.request;
}
