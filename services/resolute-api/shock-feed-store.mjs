import {BLOOMBERG_SOURCES,sourceReader} from './shock-sources.mjs';

/** Shock Gauge headline feeds, polled through the day (owner, Dec 7). Bloomberg's public RSS feeds keep only their latest 20 items,
 * so a read at 01:00 / 06:00 JST alone misses most of the day: `pollFeeds` reads them (every 15 minutes, the `shock-feeds` mode of
 * rizel-daily-review-cli.mjs) and keeps each item once in resolute.shock_feed_items (db/resolute/035_shock_feed_items.sql). Only the
 * feed itself is read: headline, one-sentence description, link and date. The article pages are paywalled and never fetched.
 * Items are kept FEED_KEEP_DAYS days. Everything fails soft: a feed that cannot be read is skipped, and the candidate run goes on
 * without the stored items when the table cannot be read. */
export const FEED_KEEP_DAYS=7;
const clip=(s,n)=>String(s??'').slice(0,n);
export async function pollFeeds({pool,now=new Date(),reader=sourceReader(),sources=BLOOMBERG_SOURCES,log=console.log}){
 const seen=new Set(),items=[];
 for(const s of sources)for(const x of await reader.feed(s,now)){const k=x.url.replace(/#.*$/,'');if(seen.has(k))continue;seen.add(k);items.push({...x,url:k,source:s.id});}
 let added=0;
 for(const x of items){
  const r=await pool.query(`INSERT INTO resolute.shock_feed_items(url,source,publisher,title,summary,published_at,seen_at) VALUES($1,$2,$3,$4,$5,$6,$7)
   ON CONFLICT(url) DO NOTHING RETURNING url`,[clip(x.url,2048),x.source,clip(x.publisher,100),clip(x.title,300),clip(x.summary,1200),x.publishedAt,now.toISOString()]);
  added+=r.rows?.length??0;
 }
 await pool.query(`DELETE FROM resolute.shock_feed_items WHERE published_at<$1`,[new Date(now.getTime()-FEED_KEEP_DAYS*86400000).toISOString()]);
 const result={feeds:reader.stats.feeds,failed:reader.stats.failed.map(f=>f.id),items:items.length,added};
 log(JSON.stringify({event:'RIZEL_SHOCK_FEEDS',...result,...(reader.stats.feeds?{}:{level:'warning'})}));
 return result;
}
/** The stored items published in [since, until], newest first, in the shape the feed reader returns; [] when the read fails. */
export async function readStoredFeedItems(pool,{since,until}){
 try{
  const rows=(await pool.query(`SELECT url,source,publisher,title,summary,published_at FROM resolute.shock_feed_items WHERE published_at>=$1 AND published_at<=$2 ORDER BY published_at DESC LIMIT 600`,
   [new Date(since).toISOString(),new Date(until).toISOString()])).rows??[];
  return rows.flatMap(r=>{const at=new Date(r.published_at);return typeof r.url==='string'&&typeof r.title==='string'&&Number.isFinite(at.getTime())?[{title:r.title,url:r.url,publishedAt:at.toISOString(),summary:r.summary??'',publisher:r.publisher??'Bloomberg',source:r.source}]:[];});
 }catch{return [];}
}
