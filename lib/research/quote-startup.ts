import { favoriteListsKey } from "./favorite-lists.ts";
import { favoriteStocksKey } from "./favorites.ts";
import { watchlistSnapshotKey } from "./watchlist-snapshot.ts";
import { STOCK_LOGOS } from "./stock-logos.ts";

/** Speed audit (Dec 8, owner: 「ウォッチリストの株価が出るまで数秒」): the watchlist asked for its quotes only after the page's script had
 * loaded and hydrated (~1.9 s on a phone over 4G before the request even left). This script runs with the first HTML and starts the same
 * request the watchlist's first poll makes (app/research/price/use-market.ts useQuotes), for the list the page will show first:
 *  - signed out (every __client_uat cookie "0"): this device's lists (use-favorite-lists.ts),
 *  - signed in: the lists this device last showed for the same sign-in (lib/research/watchlist-snapshot.ts), as the page does,
 *  - and the list selected in this tab (use-watchlist-selection.ts).
 * The page adopts the answer only when its first request has exactly the same address (takeQuoteStartup); otherwise it is ignored and
 * the page asks as before. Nothing is shown from it that the page's own first request would not show.
 * Watchlist-speed-1213: a signed-in browser also asks for the account's lists here (GET /api/research/favorites), beside the quotes, instead
 * of after the page's script and the identity SDK have loaded (~2–4 s on a phone). The page adopts that answer once, exactly as the lists
 * read when a watchlist link is touched (lib/research/watchlist-warm.ts takeWarmFavorites); a refused (401) answer is asked again there.
 * Only while the browser's session token is unexpired (its `exp`; the identity SDK renews it after loading), so a cold start asks nothing in vain.
 * With no copy of this sign-in's lists on the device, the quotes start as soon as the account's lists arrive. */
export const QUOTE_STARTUP_MS = 15_000;
/** Startup-followup, Dec 9: the logo tiles of the first rows (those on a phone's first screen and a little more) are asked for with the
 * quotes, so they are there when the rows appear instead of filling in one by one afterwards. Only tickers with a tile (STOCK_LOGOS). */
export const STARTUP_LOGOS = 12;
export const quoteStartupScript = `(function(){try{
if(location.pathname.replace(/\\/$/,'')!=='/research/watchlist'||document.visibilityState!=='visible'||window.__techPhaseQuoteStartup&&Date.now()-window.__techPhaseQuoteStartup.startedAt<${QUOTE_STARTUP_MS})return;
var re=/^[A-Z][A-Z0-9.-]{0,14}$/,idRe=/^[a-zA-Z0-9-]{1,80}$/;
function clean(v){var o=[];if(Array.isArray(v))for(var i=0;i<v.length;i++){var t=v[i];if(typeof t==='string'&&re.test(t)&&o.indexOf(t)<0)o.push(t);}return o.slice(0,100);}
function parse(s){try{return s?JSON.parse(s):null;}catch(e){return null;}}
var uat=document.cookie.split(';').map(function(p){return p.trim();}).filter(function(p){return /^__client_uat(_[A-Za-z0-9-]+)?=/.test(p);}).map(function(p){return p.slice(p.indexOf('=')+1);}).sort();
if(!uat.length)return;
var out=uat.every(function(v){return v===''||v==='0';});
function start(lists){
var chosen=null;try{chosen=sessionStorage.getItem('tech-phase:watchlist-selection:v1');}catch(e){}
if(!chosen||!idRe.test(chosen))chosen='default';
var tickers=lists[0].tickers;
if(chosen!=='default'){tickers=[];for(var j=1;j<lists.length&&j<21;j++){var l=lists[j];if(l&&l.id===chosen&&typeof l.name==='string'){tickers=clean(l.tickers);break;}}}
if(!tickers.length)return;
var url='/api/research/market/quotes?tickers='+encodeURIComponent(tickers.join(','))+'&history=1&fast=1';
window.__techPhaseQuoteStartup={url:url,startedAt:Date.now(),request:fetch(url,{cache:'no-store',credentials:'same-origin'}).then(function(r){return r.json().then(function(body){return {ok:r.ok,body:body};});})};
window.__techPhaseQuoteStartup.request.catch(function(){});
try{var known=' '+${JSON.stringify([...STOCK_LOGOS].join(" "))}+' ';for(var k=0;k<tickers.length&&k<${STARTUP_LOGOS};k++){if(known.indexOf(' '+tickers[k]+' ')<0)continue;
var link=document.createElement('link');link.rel='preload';link.as='image';link.href='/logos/'+encodeURIComponent(tickers[k])+'.png';document.head.appendChild(link);}}catch(e){}}
function account(saved){return saved&&Array.isArray(saved.lists)&&saved.lists.length?[{id:'default',tickers:clean(saved.lists[0]&&saved.lists[0].tickers)}].concat(saved.lists):null;}
if(out){var legacy=localStorage.getItem(${JSON.stringify(favoriteStocksKey)}),raw=localStorage.getItem(${JSON.stringify(favoriteListsKey)});
var lists=[{id:'default',tickers:legacy&&legacy.length<=10000?clean(parse(legacy)):[]}];
var value=raw&&raw.length<=200000?parse(raw):null;if(value&&Array.isArray(value.lists))lists=lists.concat(value.lists);start(lists);return;}
var snap=parse(localStorage.getItem(${JSON.stringify(watchlistSnapshotKey)}));
var known=snap&&snap.owner==='uat:'+uat.join(',')?account(snap.lists):null;
if(known)start(known);
var exp=document.cookie.split(';').map(function(p){return p.trim();}).filter(function(p){return /^__session(_[A-Za-z0-9-]+)?=/.test(p);}).map(function(p){try{return JSON.parse(atob(p.slice(p.indexOf('=')+1).split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp*1000;}catch(e){return 0;}});
if(!exp.length||!exp.every(function(t){return t>Date.now()+5000;}))return;
var reply=fetch('/api/research/favorites',{method:'GET',cache:'no-store',credentials:'same-origin'}).then(function(r){return r.json().then(function(body){return {ok:r.ok,status:r.status,body:body};});});
reply.catch(function(){});
window.__techPhaseFavoritesStartup={startedAt:Date.now(),reply:reply};
if(!known)reply.then(function(a){var lists=a.ok&&a.body&&a.body.ok===true?account(a.body.document):null;if(lists&&!window.__techPhaseQuoteStartup)start(lists);},function(){});
}catch(e){}})();`;

type QuoteStartup = { url: string; startedAt: number; request: Promise<{ ok: boolean; body: Record<string, unknown> }> };
type FavoritesStartup = { startedAt: number; reply: Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> };
declare global { interface Window { __techPhaseQuoteStartup?: QuoteStartup; __techPhaseFavoritesStartup?: FavoritesStartup } }

/** Watchlist-toolbar-1214 (owner's screenshot: the rows stayed outlines with an empty list name): a request handed over from the first HTML
 * or from the touch on a watchlist link that never answers (a phone can leave a request hanging when the app is put away while it loads)
 * held the page on it for good: the list never loaded, or the prices never came and the 15-second polls never started. The page now waits
 * for a handed-over answer at most HANDOFF_WAIT_MS and then asks itself, as it does without one. */
export const HANDOFF_WAIT_MS = 6_000;
export function boundedHandoff<T>(answer: Promise<T>, ms: number = HANDOFF_WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("handoff-timeout")), ms); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
/** The request the page's first HTML started for `url`, once; null when there is none, it is for another address or it is old. */
export function takeQuoteStartup(url: string): QuoteStartup["request"] | null {
  if (typeof window === "undefined") return null;
  const pending = window.__techPhaseQuoteStartup;
  if (!pending || pending.url !== url) return null;
  delete window.__techPhaseQuoteStartup;
  return Date.now() - pending.startedAt > QUOTE_STARTUP_MS ? null : pending.request;
}
