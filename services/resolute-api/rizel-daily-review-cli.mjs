import {createReportReader,withReportReader,reportMaxPages,SHOCK_WATCH_TICKERS} from './rizel-report-source.mjs';
import {Pool} from 'pg';
import {resoluteDatabaseConfig} from '../../lib/resolute/database-config.ts';
import {riskPool} from './risk-store.mjs';
import {createNewsReader,withSourceRetry} from './rizel-news-source.mjs';
import {prepareDailyReview,dailyReviewFailure,reselectStoredDay,selectDailyCandidates,previewSelection,readStart} from './rizel-daily-review.mjs';

import {createMovesReader,withThermometerFallback,withSessionMovesFallback} from './risk-moves.mjs';
import {judgeDay} from './shock-judge.mjs';
import {sendOwnerShockMail} from './shock-owner-mail.mjs';
import {createClerkClient} from '@clerk/backend';
import {runCandidates,publishOrRetry,sendCandidatesMail} from './shock-candidates.mjs';
import {isCandidateRun} from '../../lib/resolute/shock-picks.ts';
import {numbersMode,marketMode,withCardBars} from './shock-numbers.mjs';
// The numbers version (owner, shock-numbers-1210): the cards' daily bars (QQQ, SPY, the watched 22) join the moves.
const cardBars=read=>numbersMode()?withCardBars(read,{apiKey:process.env.TWELVE_DATA_API_KEY}):read;
import {redoEnabled,runRedoMail,publishRedoOrRetry,sendRedoMail,runRedoBacktest,dumpBacktestInputs,backtestTableJa,withNdxClose,withCryptoMoves,backtestDays,checkBacktestFeed} from './shock-redo.mjs';
import {redoRunAt} from '../../lib/resolute/shock-redo.ts';
import {readStoredFeedItems} from './shock-feed-store.mjs';
import {pollFeeds} from './shock-feed-store.mjs';
import {isPublishRunHour} from '../../lib/resolute/risk.ts';
import {watchJob} from '../../lib/resolute/job-log.ts';
// The owner pick (owner, Nov 27) replaces the automatic selection once RESOLUTE_SHOCK_OWNER_PICK=true (needs migration 030).
// `node rizel-daily-review-cli.mjs candidates` is the candidate run (06:00 / 06:30 JST); without an argument, the publish run (08:20 JST).
// The redesign (owner pack shock-gauge-redo-1202; shock-redo.mjs) replaces both once RESOLUTE_SHOCK_REDO=true: the candidate service
// then mails at 01:00 and 06:00 JST (REDO_CRON, set on Railway at the switch) and the publish run publishes the final plan.
// `node rizel-daily-review-cli.mjs redo-backtest` (one-off, RESOLUTE_SHOCK_REDO_BACKTEST_DAYS=2026-11-18,… or a count such as 10) prints the 10-day table.
const ownerPick=process.env.RESOLUTE_SHOCK_OWNER_PICK==='true',mode=process.argv[2]??'publish';
// The first line of every run (Nov 30: a run killed at its memory limit printed nothing); RESOLUTE_JOB_END closes it.
const job=watchJob('rizel-daily-review',mode);
// A claim refused because the day's one takeover was already used means the day has no result: logged as an error, exit 1.
const say=(event,r)=>{if(r.reason==='takeover-used'){console.error(JSON.stringify({event,...r}));process.exitCode=1;}else console.log(JSON.stringify({event,...r}));};
const mailClerk=()=>{const secretKey=process.env.RESOLUTE_MAIL_CLERK_SECRET_KEY;return secretKey?createClerkClient({secretKey}):null;};
// The day's AI judgement of the stars (owner, Nov 26) is on unless RESOLUTE_SHOCK_AI_JUDGE=false; it falls back to the numeric rule.
const judge=process.env.RESOLUTE_SHOCK_AI_JUDGE==='false'?null:judgeDay;

// Standalone worker, disabled by default. Never start an HTTP listener or timer.
if(process.env.RESOLUTE_RIZEL_DAILY_REVIEW_ENABLED!=='true'){
 console.log(JSON.stringify({event:'RIZEL_DAILY_REVIEW',state:'disabled'}));
}else{
 let selectionPool,budgetPool,readFeed,readMoves;
 try{
  const config=resoluteDatabaseConfig(process.env.RESOLUTE_RIZEL_DB_URL);
  if(new URL(config.connectionString).username!=='resolute_rizel_writer')throw Error('SCOPE');
  if(!process.env.RESOLUTE_OPENAI_API_KEY)throw Error('KEY_REQUIRED');
  // A short monitor restart or deploy at 07:01 JST must not crash the job: the read is retried (5 attempts, about 10 minutes).
  readFeed=withSourceRetry(withReportReader(createNewsReader({origin:process.env.RESOLUTE_NEWS_ORIGIN,token:process.env.RESOLUTE_NEWS_READ_TOKEN}),createReportReader({enabled:process.env.RESOLUTE_REPORT_SOURCE_ENABLED==='true',token:process.env.RESOLUTE_REPORT_SOURCE_TOKEN,tickers:process.env.RESOLUTE_REPORT_SOURCE_TICKERS,marketWide:process.env.RESOLUTE_REPORT_MARKET_LANE!=='false',maxPages:reportMaxPages(),
   // The Shock Gauge's must-watch tickers in the same request, and the trending headlines (Dec 7; RESOLUTE_REPORT_TRENDING=false stops it).
   watch:[...SHOCK_WATCH_TICKERS],trending:process.env.RESOLUTE_REPORT_TRENDING!=='false'})));
  // Optional read-only thermometer access: without it every story starts as 'waiting for the market' and the react job fills it.
  readMoves=createMovesReader();
  selectionPool=new Pool({...config,max:2});selectionPool.on('error',()=>{});budgetPool=riskPool();
  if(process.env.RIZEL_DAILY_REVIEW_DRY_RUN==='true'){
   // Read-only preview (owner check): what today's selection picks under the current rules. No model call, no writes.
   const now=new Date(),feed=await readFeed({since:readStart(now)});
   let intake=selectDailyCandidates(feed,now);const moves=readMoves&&intake.sessions.length?await readMoves(intake.sessions):null;
   if(moves)intake=selectDailyCandidates(feed,now,{moves});
   console.log(JSON.stringify({event:'RIZEL_DAILY_REVIEW_PREVIEW',...previewSelection(intake,moves)}));
  }else if(mode==='shock-feeds'){
   // Every 15 minutes (owner, Dec 7): Bloomberg's public RSS feeds (headline, description, link, date only) into
   // resolute.shock_feed_items, read by the candidate runs. No model call, no article page.
   await pollFeeds({pool:budgetPool});
  }else if(mode==='redo-backtest'){
   // One-off, writes nothing (owner pack §7): the new pipeline over past days, as the Japanese table for the owner.
   // Dates (2026-11-18,…) or a count of the last closed sessions (10). Invalid or empty: an error, exit 1 (Dec 2: "10" read nothing).
   let days=[];try{days=backtestDays(process.env.RESOLUTE_SHOCK_REDO_BACKTEST_DAYS);}catch(e){console.error(JSON.stringify({event:'RIZEL_SHOCK_REDO_BACKTEST',state:'failed',reason:e.message}));process.exitCode=1;}
   // The feed is read once, back to the first day's window (the provider pages from the newest item: one read, not one per day).
   const all=days.length?await readFeed({since:Date.parse(`${days[0]}T08:20:00+09:00`)-72*3600000}):null;
   let feedCheck=null;if(days.length){try{feedCheck=checkBacktestFeed(all,days);}catch(e){console.error(JSON.stringify({event:'RIZEL_SHOCK_REDO_BACKTEST',state:'failed',reason:e.message,days}));process.exitCode=1;days=[];}}
   if(feedCheck)console.log(JSON.stringify({event:'RIZEL_SHOCK_REDO_BACKTEST_FEED',days,...feedCheck,...(feedCheck.reachesFirstDay?{}:{level:'warning',note:'the feed does not reach back to the first day: the earliest days have fewer stories'})}));
   // RESOLUTE_SHOCK_REDO_DUMP=true: the days' inputs only, no AI call (a local fixture; coordinator, Dec 10).
   if(days.length&&process.env.RESOLUTE_SHOCK_REDO_DUMP==='true'){
    await dumpBacktestInputs({days,readStored:readStoredFeedItems,readFeed:async()=>all,readMoves:withNdxClose(withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),{apiKey:process.env.TWELVE_DATA_API_KEY}),budgetPool});
    days=[];
   }
   if(days.length){
   const rows=await runRedoBacktest({market:marketMode(),numbers:numbersMode(),traceTitles:process.env.RESOLUTE_SHOCK_TRACE??null,days,readStored:readStoredFeedItems,readFeed:async()=>all,readMoves:cardBars(withCryptoMoves(withNdxClose(withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),{apiKey:process.env.TWELVE_DATA_API_KEY}),{apiKey:process.env.TWELVE_DATA_API_KEY})),budgetPool});
   console.log(JSON.stringify({event:'RIZEL_SHOCK_REDO_BACKTEST',days:days.length,table:backtestTableJa(rows)}));
   // Every day failed: an error, never a table of failures only.
   if(rows.every(r=>r.error)){console.error(JSON.stringify({event:'RIZEL_SHOCK_REDO_BACKTEST',state:'failed',reason:'BACKTEST_ALL_DAYS_FAILED'}));process.exitCode=1;}
   }
  }else if(mode==='candidates'&&redoEnabled()){
   const now=new Date(),run=redoRunAt(now);
   if(run!=='first'&&run!=='final')console.log(JSON.stringify({event:'RIZEL_SHOCK_REDO',state:'not-mail-time'}));
   else say('RIZEL_SHOCK_REDO',await runRedoMail({mode:run,pool:budgetPool,readFeed,readMoves:cardBars(withCryptoMoves(withNdxClose(withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),{apiKey:process.env.TWELVE_DATA_API_KEY}),{apiKey:process.env.TWELVE_DATA_API_KEY})),now,mail:x=>sendRedoMail({...x,clerk:mailClerk()})}));
  }else if(mode==='candidates'){
   const now=new Date();
   if(!ownerPick)console.log(JSON.stringify({event:'RIZEL_SHOCK_CANDIDATES',state:'owner-pick-off'}));
   else if(!isCandidateRun(now))console.log(JSON.stringify({event:'RIZEL_SHOCK_CANDIDATES',state:'not-candidate-time'}));
   // The latest closed session's moves (owner, Nov 28): the snapshot is written at 07:30 JST, after this run, so a session it lacks is
   // measured here through the Twelve Data lease (background tier; TWELVE_DATA_API_KEY on this service). Nothing is stored.
   else{const r=await runCandidates({pool:budgetPool,readFeed,readMoves:withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),now,mail:x=>sendCandidatesMail({...x,clerk:mailClerk()})});
    say('RIZEL_SHOCK_CANDIDATES',r);}
  }else if(redoEnabled()){
   const now=new Date();
   // The 08:20 publish (unchanged), else the one-off RESOLUTE_SHOCK_PUBLISH_RETRY_DAY retry: today's final plan rebuilt and published
   // at once when the day was published empty or failed (publishRedoOrRetry).
   const {event,result,published}=await publishRedoOrRetry({hour:isPublishRunHour(now),now,pool:budgetPool,readFeed,
    readMoves:withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),
    buildMoves:cardBars(withCryptoMoves(withNdxClose(withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY),{apiKey:process.env.TWELVE_DATA_API_KEY}),{apiKey:process.env.TWELVE_DATA_API_KEY}))});
   if(published)say('RIZEL_SHOCK_PUBLISH',published);
   say(event,result);
   if(['ready','no-candidates','retried-ready','replaced-ready','retried-no-candidates'].includes(result.state)){try{const mail=await sendOwnerShockMail({pool:budgetPool,day:result.day,clerk:mailClerk()});console.log(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,...mail}));}catch{console.error(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,state:'failed'}));}}
  }else if(ownerPick){
   const now=new Date();
   const moves=withSessionMovesFallback(readMoves,process.env.TWELVE_DATA_API_KEY);
   // The publish run (unchanged), else the one-off RESOLUTE_SHOCK_PUBLISH_RETRY_DAY run (publishOrRetry).
   const {event,result,published}=await publishOrRetry({hour:isPublishRunHour(now),now,pool:budgetPool,readFeed,readMoves:moves});
   if(published)say('RIZEL_SHOCK_PUBLISH',published);
   say(event,result);
   if(['ready','no-candidates','retried-ready','retried-no-candidates'].includes(result.state)){
    try{const mail=await sendOwnerShockMail({pool:budgetPool,day:result.day,clerk:mailClerk()});console.log(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,...mail}));}
    catch{console.error(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,state:'failed'}));}
   }
  }else{
  // One-off (owner, Nov 25): re-select today's stored day under the current rules, once (reselectStoredDay).
  try{const r=await reselectStoredDay({publishPool:budgetPool,selectionPool,budgetPool,apiKey:process.env.RESOLUTE_OPENAI_API_KEY,readFeed,readMoves:process.env.RESOLUTE_SHOCK_GAUGE_RESELECT_DAY?withThermometerFallback(readMoves,process.env.TWELVE_DATA_API_KEY):readMoves});
   if(r.state!=='reselect-off')console.log(JSON.stringify({event:'RIZEL_SHOCK_GAUGE_RESELECT',...r}));}
  catch(error){const outcome=dailyReviewFailure(error,readFeed?.stats);console.error(JSON.stringify({...outcome.line,event:'RIZEL_SHOCK_GAUGE_RESELECT_FAILED'}));}
  const result=await prepareDailyReview({enabled:true,selectionPool,budgetPool,apiKey:process.env.RESOLUTE_OPENAI_API_KEY,
   readFeed,publishPool:budgetPool,readMoves,judge});
  say('RIZEL_DAILY_REVIEW',{...result,...(readFeed.stats.attempts?{sourceAttempts:readFeed.stats.attempts}:{})});
  // The owner's morning mail (off unless RESOLUTE_SHOCK_OWNER_MAIL_ENABLED=true). Only a fixed state is logged, never the address.
  if(['ready','none-today','no-candidates'].includes(result.state)){
   try{const mail=await sendOwnerShockMail({pool:budgetPool,day:result.day,withheld:result.withheldStories??[],clerk:mailClerk()});
    console.log(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,...mail}));}
   catch{console.error(JSON.stringify({event:'RIZEL_SHOCK_OWNER_MAIL',day:result.day,state:'failed'}));}
  }
  }
 }catch(error){
  const outcome=dailyReviewFailure(error,readFeed?.stats);
  (outcome.exitCode?console.error:console.log)(JSON.stringify(outcome.line));if(outcome.exitCode)process.exitCode=outcome.exitCode;
 }
 finally{await selectionPool?.end();await budgetPool?.end();await readMoves?.end();}
}
job.end();
