/** A read the page's first HTML starts (startup-followup, Dec 9), so it does not wait for the page's script to load and hydrate (about 1.5 s on
 * a phone over 4G with a slow CPU) before it even leaves. The page's own first read of the same address adopts the answer once; any other
 * address, a second read, or an answer older than EARLY_READ_MS asks as before. Nothing is shown from it that the page's own read would not show.
 * Used by the stock page's chart when the server had no shared copy of it, and by クジラの足あと for a signed-in reader. */
export const EARLY_READ_MS = 15_000;
export type EarlyAnswer = { ok: boolean; status: number; body: Record<string, unknown> | null };
type Held = { at: number; answer: Promise<EarlyAnswer> };
declare global { interface Window { __techPhaseEarly?: Record<string, Held> } }

/** `session`: only in a browser with a session (a readable `__client_uat` cookie other than "0", the identity SDK's own) or this device's
 * remembered PRO display (`tp-member-hint`): a signed-out visitor asks for nothing. Checked in the browser, so the page need not read cookies
 * on the server and await them (an awaiting page streams the full-screen loading mark first). */
const SESSION_CHECK = `var c=document.cookie.split(';').map(function(p){return p.trim();});`
  + `if(!c.some(function(p){var i=p.indexOf('='),n=p.slice(0,i),v=p.slice(i+1);return (/^__client_uat(_[A-Za-z0-9-]+)?$/.test(n)&&v!==''&&v!=='0')||(n==='tp-member-hint'&&v!=='');}))return;`;

/** The inline script for `url` (a same-site path). `<` is escaped so the address can never close the script element. */
export function earlyReadScript(url: string, { session = false }: { session?: boolean } = {}): string {
  if (!url.startsWith("/api/")) throw new Error("early reads are for this site's API only");
  const address = JSON.stringify(url).replace(/</g, "\\u003c");
  return `(function(){try{${session ? SESSION_CHECK : ""}var u=${address},w=window.__techPhaseEarly=window.__techPhaseEarly||{};`
    + `var a=fetch(u,{cache:'no-store',credentials:'same-origin'}).then(function(r){return r.json().catch(function(){return null;}).then(function(b){return {ok:r.ok,status:r.status,body:b};});});`
    + `a.catch(function(){});w[u]={at:Date.now(),answer:a};}catch(e){}})();`;
}

/** The answer the first HTML started for `url`, once; null when there is none or it is too old. */
export function takeEarlyRead(url: string): Promise<EarlyAnswer> | null {
  if (typeof window === "undefined") return null;
  const held = window.__techPhaseEarly?.[url];
  if (!held) return null;
  delete window.__techPhaseEarly![url];
  return Date.now() - held.at > EARLY_READ_MS ? null : held.answer;
}
