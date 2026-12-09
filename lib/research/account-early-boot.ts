import { paypalSdkUrl } from "@/lib/membership/paypal-sdk";

/** The two slow reads of the account and PRO pages (contract: 申し込む waits for it; RESOLUTE: the card under it). */
export const ACCOUNT_EARLY_READS = ["/api/research/account/contract", "/api/resolute/entitlements"] as const;
export const ACCOUNT_EARLY_KEY = "__techPhaseAccountEarly";
/** Where readPaypalClient (app/research/account/account-sheets.tsx) keeps the public PayPal app id last read on this device. */
export const PAYPAL_CLIENT_KEY = "tech-phase:paypal-client:v1";
const ID_PATTERN = "^[A-Za-z0-9_-]{16,128}$";

/** Inline script the server puts in the account and PRO pages for a signed-in member, run as soon as the HTML arrives instead of
 * after the page's scripts have loaded and started (about two seconds later on a phone, Dec 9):
 * - the two reads start (the screen takes each answer once: takeEarlyRead in app/research/account/account-data.ts, same addresses
 *   and key; the same cookie and the same requests as before);
 * - with `paypalMode` (purchases open), PayPal's script starts downloading for the app id this device last saw in that mode. Only a
 *   preload: nothing runs until the screen adds the same address with the fresh id, and an old id is simply never used. */
export function accountEarlyBoot(paypalMode: "live" | "sandbox" | null): string {
  const sample = "A".repeat(16), url = paypalSdkUrl(sample), [prefix, suffix] = [url.slice(0, url.indexOf(sample)), url.slice(url.indexOf(sample) + sample.length)];
  const paypal = paypalMode ? `try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(PAYPAL_CLIENT_KEY)})||'null');if(p&&p.mode===${JSON.stringify(paypalMode)}&&typeof p.clientId==='string'&&new RegExp(${JSON.stringify(ID_PATTERN)}).test(p.clientId)){var l=document.createElement('link');l.rel='preload';l.as='script';l.href=${JSON.stringify(prefix)}+encodeURIComponent(p.clientId)+${JSON.stringify(suffix)};document.head.appendChild(l);}}catch(_){}` : "";
  return `(function(){try{var e=window.${ACCOUNT_EARLY_KEY}={at:Date.now(),tasks:{}};${JSON.stringify(ACCOUNT_EARLY_READS)}.forEach(function(u){var t=fetch(u,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout?AbortSignal.timeout(20000):undefined});t.catch(function(){});e.tasks[u]=t;});}catch(_){}${paypal}})();`;
}
