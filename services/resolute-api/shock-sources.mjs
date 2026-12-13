import {isWrapTitle} from '../../lib/resolute/shock-redo.ts';
import {sameEvent} from '../../lib/resolute/risk-scope.ts';
import {namedCompanies} from '../../lib/resolute/risk-companies.ts';
import {priorityRank} from '../../lib/resolute/shock-priority.ts';
/** Market news first when article pages are read (the page cap is spent on what can move stocks, not on lifestyle stories). */
const MARKET_WORDS=/\b(?:stocks?|shares|Nasdaq|S&P|Dow|Wall Street|chips?|chipmakers?|semiconductors?|AI|Fed|rates?|yields?|Treasur\w+|earnings|guidance|outlook|oil|crude|tariffs?|inflation|jobs|payrolls|bitcoin|crypto\w*)\b/i;
export const marketRelevant=t=>namedCompanies(t).length>0||MARKET_WORDS.test(t);

/** Shock Gauge redesign, wider sources (owner pack shock-gauge-redo-1202 §2): the day's U.S. market wrap articles and the market
 * pages' latest news, next to the Tech Phase feed. Only public RSS feeds and pages a site's robots.txt allows; one fixed client name;
 * every source fails soft (the run goes on with the sources it could read, and logs which failed by code only). Nothing is paid.
 *
 * Fetch volume (per run; runs at 01:00 and 06:00 JST): REDO_SOURCES feeds (6) + one robots.txt per host (5) + at most
 * MAX_ARTICLE_FETCHES article pages (wraps and teaser backfills): about 25 requests and 2–3 MB a run, about 50 requests a day. */
export const CLIENT_NAME='TechPhaseNewsBot/1.0 (+https://techphase.app)';
/** The sources. Reuters has no public feed (its pages need a licence): not used. AP's hub page is read for its wrap headline only. */
/** Checked from the sandbox on Dec 2: CNBC and MarketWatch / WSJ feeds read; Yahoo's feed host disallows every path in its robots.txt
 * (kept: it is skipped by the robots check, and used if that changes); AP answers 403 to this client (fails soft). */
/** Bloomberg's public RSS feeds (owner, Dec 7: 「SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger」 was in the
 * technology feed while the Shock Gauge had nothing). robots.txt allows the feed host. A feed holds only its latest 20 items, so the
 * feeds are also polled every 15 minutes and stored (shock-feed-store.mjs). `headlineOnly`: the article pages are paywalled and are
 * NEVER fetched; the story is the headline and the feed's one-sentence description, and the summary is written from those only. */
export const BLOOMBERG_SOURCES=Object.freeze(['markets','technology','economics','politics','industries','wealth'].map(topic=>
 ({id:`bloomberg-${topic}`,kind:'rss',url:`https://feeds.bloomberg.com/${topic}/news.rss`,publisher:'Bloomberg',headlineOnly:true})));
/** The text of a headline-only story: the headline and the description (never the article page). */
export const headlineText=(title,summary)=>{const t=String(title??'').trim(),s=String(summary??'').trim();return s&&s!==t?`${t}. ${s}`:t;};
/** Official news feeds (owner, Dec 13): headline-only, their pages are never fetched. */
export const OFFICIAL_SOURCES=Object.freeze([
 {id:'fed-press',kind:'rss',url:'https://www.federalreserve.gov/feeds/press_all.xml',publisher:'Federal Reserve',headlineOnly:true},
 {id:'fed-speeches',kind:'rss',url:'https://www.federalreserve.gov/feeds/speeches.xml',publisher:'Federal Reserve',headlineOnly:true},
 {id:'openai-news',kind:'rss',url:'https://openai.com/news/rss.xml',publisher:'OpenAI',headlineOnly:true},
 {id:'google-ai',kind:'rss',url:'https://blog.google/technology/ai/rss/',publisher:'Google',headlineOnly:true},
]);
export const REDO_SOURCES=Object.freeze([
 {id:'cnbc-markets',kind:'rss',url:'https://www.cnbc.com/id/20910258/device/rss/rss.html',publisher:'CNBC'},
 {id:'cnbc-top',kind:'rss',url:'https://www.cnbc.com/id/100003114/device/rss/rss.html',publisher:'CNBC'},
 {id:'marketwatch-top',kind:'rss',url:'https://feeds.content.dowjones.io/public/rss/mw_topstories',publisher:'MarketWatch'},
 {id:'marketwatch-bulletins',kind:'rss',url:'https://feeds.content.dowjones.io/public/rss/mw_bulletins',publisher:'MarketWatch'},
 {id:'wsj-markets',kind:'rss',url:'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain',publisher:'WSJ'},
 // Owner, Dec 13 (the weekend editions read about 370 headlines against 1,400–1,600 on weekdays): technology feeds that keep
 // publishing on weekends, the Fed's own press releases and speeches, and the AI companies' official news. Checked on Dec 13 with this
 // client (robots.txt allows each path; items parsed): CNBC Technology 30, WSJ Tech 40, Fed press 20, Fed speeches 15, OpenAI news
 // (the whole archive; the edition window keeps the day's), Google AI 20. All six are headline-only (their pages are
 // never fetched: the headline and the feed's description). Yahoo's feed host disallows every path in robots.txt and AP answered 403
 // to every run since Dec 2: both removed. Not added: MarketWatch MarketPulse (its feed stopped in July 2025) and Anthropic (no
 // public feed; its news reaches us through Bloomberg and CNBC Technology).
 // Headline-only too (Dec 13 check: as page-backfilled teasers 5 of 5 CNBC Technology stories of the window were dropped at the
 // article-page cap; their feed descriptions are full sentences).
 {id:'cnbc-technology',kind:'rss',url:'https://www.cnbc.com/id/19854910/device/rss/rss.html',publisher:'CNBC',headlineOnly:true},
 {id:'wsj-tech',kind:'rss',url:'https://feeds.content.dowjones.io/public/rss/RSSWSJD',publisher:'WSJ',headlineOnly:true},
 ...OFFICIAL_SOURCES,
 ...BLOOMBERG_SOURCES,
]);
export const MAX_ARTICLE_FETCHES=12,FETCH_TIMEOUT_MS=15000,MAX_BYTES=1_500_000;
/** A teaser shorter than this is backfilled from a full article on the same topic, or dropped. */
export const MIN_BODY_CHARS=400;
/** A headline-only story needs a description: the headline and the description together at least this long. */
export const MIN_HEADLINE_CHARS=100;
const decode=s=>String(s??'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
const tag=(xml,name)=>{const m=new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,'i').exec(xml);return m?decode(m[1]):'';};
/** RSS 2.0 / Atom items: title, link, publishedAt (ISO), summary. Malformed items are skipped. */
export function parseFeed(xml,publisher){
 const out=[];if(typeof xml!=='string')return out;
 for(const m of xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)){
  const x=m[0],title=tag(x,'title'),link=tag(x,'link')||(/<link[^>]+href="([^"]+)"/i.exec(x)?.[1]??''),when=tag(x,'pubDate')||tag(x,'published')||tag(x,'updated'),summary=tag(x,'description')||tag(x,'summary');
  const at=Date.parse(when);
  if(!title||!/^https:\/\//.test(link)||!Number.isFinite(at))continue;
  out.push({title:title.slice(0,300),url:link,publishedAt:new Date(at).toISOString(),summary:summary.slice(0,1200),publisher});
 }
 return out;
}
/** Links whose text matches `match` on a hub page (AP): title and absolute URL, no date (the run's day is used). */
export function parseLinks(html,base,match,publisher,at){
 const out=[];if(typeof html!=='string')return out;
 for(const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
  const title=decode(m[2]);if(!title||!match.test(title))continue;
  let url;try{url=new URL(m[1],base).href;}catch{continue;}
  if(!url.startsWith('https://')||out.some(o=>o.url===url))continue;
  out.push({title:title.slice(0,300),url,publishedAt:at,summary:'',publisher});
 }
 return out;
}
/** robots.txt rules for User-agent * (and our client name): the longest matching Allow / Disallow wins, as the RFC says. */
export function robotsAllows(robots,path,agent=CLIENT_NAME){
 if(typeof robots!=='string')return true;
 const groups=[];let cur=null,last='';
 for(const raw of robots.split(/\r?\n/)){
  const line=raw.replace(/#.*/,'').trim();if(!line)continue;const i=line.indexOf(':');if(i<0)continue;
  const k=line.slice(0,i).trim().toLowerCase(),v=line.slice(i+1).trim();
  if(k==='user-agent'){if(last!=='user-agent'){cur={agents:[],rules:[]};groups.push(cur);}cur.agents.push(v.toLowerCase());}
  else if((k==='allow'||k==='disallow')&&cur)cur.rules.push({allow:k==='allow',path:v});
  last=k;
 }
 const name=agent.toLowerCase().split('/')[0];
 const mine=groups.filter(g=>g.agents.some(a=>a!=='*'&&name.includes(a)));const use=mine.length?mine:groups.filter(g=>g.agents.includes('*'));
 let best=null;
 for(const r of use.flatMap(g=>g.rules)){
  if(!r.path)continue;
  const re=new RegExp('^'+r.path.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\\\$$/,'$'));
  if(re.test(path)&&(!best||r.path.length>best.path.length||r.path.length===best.path.length&&r.allow))best=r;
 }
 return !best||best.allow;
}
async function readText(fetcher,url,accept){
 const res=await fetcher(url,{headers:{'User-Agent':CLIENT_NAME,Accept:accept},redirect:'follow',signal:AbortSignal.timeout(FETCH_TIMEOUT_MS)});
 if(!res.ok){const e=Error('SOURCE_HTTP');e.status=res.status;throw e;}
 const text=await res.text();if(text.length>MAX_BYTES)throw Error('SOURCE_TOO_LARGE');return text;
}
/** A reader with one robots.txt read per host and a cap on article pages. As RFC 9309 says, a robots.txt answered with a 4xx status
 * means no rules (the site itself may still refuse the page: that source then fails soft); a 5xx or no answer means nothing is read. */
export function sourceReader({fetcher=fetch,log=()=>{}}={}){
 const robots=new Map();let articles=0;const stats={feeds:0,failed:[],articles:0,refusedByRobots:0};
 const allowed=async url=>{const u=new URL(url);if(!robots.has(u.host)){let r=null;try{r=await readText(fetcher,`${u.origin}/robots.txt`,'text/plain');}catch(e){r=e?.status>=400&&e?.status<500?'':null;}robots.set(u.host,r);}
  const r=robots.get(u.host);if(r===null)return false;return robotsAllows(r,u.pathname+u.search);};
 return {stats,
  async feed(source,now){
   try{if(!(await allowed(source.url))){stats.refusedByRobots++;stats.failed.push({id:source.id,code:'robots'});return [];}
    const text=await readText(fetcher,source.url,source.kind==='rss'?'application/rss+xml, application/xml, text/xml':'text/html');stats.feeds++;
    return source.kind==='rss'?parseFeed(text,source.publisher):parseLinks(text,source.url,source.match,source.publisher,now.toISOString());}
   catch(e){stats.failed.push({id:source.id,code:e?.status?`http-${e.status}`:'error'});log(JSON.stringify({event:'RIZEL_SHOCK_SOURCE_FAILED',source:source.id,code:e?.status?`http-${e.status}`:'error'}));return [];}
  },
  /** The article's paragraphs (plain text, at most 6000 characters), or null when not allowed, over the cap, or unreadable. */
  async article(url){
   if(articles>=MAX_ARTICLE_FETCHES)return null;
   try{if(!(await allowed(url))){stats.refusedByRobots++;return null;}articles++;stats.articles++;
    const html=await readText(fetcher,url,'text/html');
    const paras=[...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>decode(m[1])).filter(p=>p.length>=40);
    const text=paras.join('\n').slice(0,6000);return text.length>=MIN_BODY_CHARS?text:null;}
   catch{return null;}
  }};
}
/** The day's extra stories and wraps (fail soft): every source's items inside [since, until]; wraps (isWrapTitle) get their article
 * text when allowed. Teasers (shorter than MIN_BODY_CHARS) get the text of a full article on the same topic (a wrap's text when it
 * names the same event, or the article page itself), else they are dropped. */
export async function readExtraSources({since,until,now=new Date(until),reader=sourceReader(),sources=REDO_SOURCES,stored=[]}){
 const headlineOnly=new Set(sources.filter(s=>s.headlineOnly).map(s=>s.id));
 // The items the poller stored during the day (Bloomberg's feeds keep 20 items each), then the live read; one per URL.
 const all=[...stored.map(x=>({...x,headlineOnly:true}))];
 for(const s of sources)all.push(...(await reader.feed(s,now)).map(x=>({...x,source:s.id,...(headlineOnly.has(s.id)?{headlineOnly:true}:{})})));
 const inWindow=all.filter(x=>{const t=Date.parse(x.publishedAt);return t>=since&&t<=until;});
 const seen=new Set(),items=inWindow.filter(x=>{const k=x.url.replace(/#.*$/,'');if(seen.has(k))return false;seen.add(k);return true;});
 const wraps=[];
 // A headline-only wrap (Bloomberg 「Markets Wrap」) is market-wide context from its description; its page is never fetched.
 for(const w of items.filter(x=>isWrapTitle(x.title)).slice(0,6)){const text=w.headlineOnly?null:await reader.article(w.url);wraps.push({...w,text:text??w.summary});}
 const stories=[];let dropped=0;
 for(const x of items.filter(x=>!isWrapTitle(x.title)).sort((a,b)=>marketRelevant(b.title)-marketRelevant(a.title))){
  // Headline-only sources: the headline and the description are the story (never the paywalled page).
  // Dec 9 (audit): a must-capture headline (shock-priority.ts) is kept with a short or missing description (「SpaceX and Tesla Call Off
  // Talks for Would-Be Blockbuster Merger」 alone is 63 characters): the intake keeps must-capture stories with a short text too.
  const must=priorityRank(x.title)!==null;
  if(x.headlineOnly){const body=headlineText(x.title,x.summary);if(body.length<MIN_HEADLINE_CHARS&&!must){dropped++;continue;}stories.push({title:x.title,url:x.url,publishedAt:x.publishedAt,publisher:x.publisher,body,source:x.source,headlineOnly:true});continue;}
  let body=x.summary;
  if(body.length<MIN_BODY_CHARS){
   const full=stories.find(s=>s.body.length>=MIN_BODY_CHARS&&sameEvent(s,x));
   body=full?full.body:(await reader.article(x.url))??'';
  }
  // A must-capture teaser without a full text is kept as a headline-only story (its own headline and teaser, never the page).
  if(body.length<MIN_BODY_CHARS&&must){stories.push({title:x.title,url:x.url,publishedAt:x.publishedAt,publisher:x.publisher,body:headlineText(x.title,x.summary),source:x.source,headlineOnly:true});continue;}
  if(body.length<MIN_BODY_CHARS){dropped++;continue;}
  stories.push({title:x.title,url:x.url,publishedAt:x.publishedAt,publisher:x.publisher,body,source:x.source});
 }
 return {stories,wraps,stats:{...reader.stats,items:items.length,wraps:wraps.length,stories:stories.length,teasersDropped:dropped}};
}
