const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
const record=(value:unknown)=>(value&&typeof value==='object'&&!Array.isArray(value)?value:{}) as Record<string,unknown>;
/** /health issues that mean the news intake (official lists and article fetching) is not running normally. */
const NEWS_ISSUES=['monitor-stale','body-fetch-failed','body-fetch-stale','discovery-poll-stale','discovery-all-sources-failing'];
const PUSH_ISSUES=['monitor-stale','web-push-stale'];
const FETCHED_24H=['fetchedDetectedNeverFetched24Hours','fetchedBaselineNeverFetched24Hours','fetchedExtractionPending24Hours','fetchedRecheck24Hours'];
type Verification='verified'|'failing'|'unavailable';
/** Only explicitly defined aggregates. No endpoints, subscriber keys, errors or raw payloads.
 * News is the article fetching (bodyFetch.durable): last fetch = the last completed fetch pass; articles fetched (fresh
 * responses) and failures = the last 24 hours. Push: last sent = the last send the push service accepted; failures = sends in
 * the last 24 hours it did not accept (uncertain + expired). */
export function deliveryView(state:Record<string,unknown>){
 const push=record(state.webPush);
 const discovery=record(state.discoveryRuns);
 const bodyFetch=record(state.bodyFetch);
 const body=record(bodyFetch.durable);
 const health=record(state.health);
 const issues=Array.isArray(health.issues)?health.issues.filter((v):v is string=>typeof v==='string'):null;
 const measured=push.status==='ready';

 const lastFetchedAt=date(body.lastCompletedAt);
 const fetchedParts=FETCHED_24H.map(key=>count(body[key]));
 const fetchedCount=fetchedParts.every(v=>v!==null)?(fetchedParts as number[]).reduce((a,b)=>a+b,0):null;
 const failedCount=count(body.errors24Hours);
 const newsVerification:Verification=!issues||!lastFetchedAt?'unavailable'
  :issues.some(v=>NEWS_ISSUES.includes(v))||bodyFetch.healthy===false?'failing':'verified';

 const attempted=measured?count(push.attempted24Hours):null;
 const accepted=measured?count(push.accepted24Hours):null;
 const failureCount=attempted!==null&&accepted!==null&&accepted<=attempted?attempted-accepted:null;
 const lastSentAt=measured?date(push.lastAcceptedAt):null;
 const lastAttemptAt=date(push.lastAttemptAt);
 // Normal: polling on time with no failing poll, and the most recent send of the last 24 hours (if any) was accepted.
 const lastSendOk=attempted===0||(lastSentAt!==null&&lastAttemptAt!==null&&Date.parse(lastSentAt)>=Date.parse(lastAttemptAt));
 const pushVerification:Verification=push.status==='error'?'failing'
  :!measured||!issues||attempted===null?'unavailable'
  :push.pollOverdue!==true&&push.consecutiveFailures===0&&lastSendOk&&!issues.some(v=>PUSH_ISSUES.includes(v))?'verified':'failing';

 const news={lastFetchedAt,fetchedCount,failedCount,verification:newsVerification,window:'last-24-hours',lastPollCompletedAt:date(discovery.lastCompletedAt)};
 const pushView={lastSentAt,successCount:accepted,failureCount,window:'last-24-hours',successMeaning:'push-provider-accepted-not-device-read',
  lastAttemptAt,uncertainCount:measured?count(push.uncertain24Hours):null,expiredCount:measured?count(push.expired24Hours):null,verification:pushVerification};
 const unavailableFields=[
  ...(['lastFetchedAt','fetchedCount','failedCount'] as const).filter(key=>news[key]===null).map(key=>`news.${key}`),
  ...(['lastSentAt','failureCount'] as const).filter(key=>pushView[key]===null).map(key=>`push.${key}`)];
 return {news,push:pushView,unavailableFields};
}
