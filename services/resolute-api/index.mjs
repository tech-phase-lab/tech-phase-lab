import {createMailFeedbackRuntime} from '../../lib/resolute/notification-feedback-runtime.ts';
import {mailStopRequest} from '../../lib/resolute/notification-stop-service.ts';
import {aiCheckRequest} from './ai-check.mjs';
import {rizelReviewRequest} from './rizel-review-store.mjs';
import { paymentRuntime } from './payments/runtime.mjs';
import { livePaymentRuntime } from './payments/live-runtime.mjs';
import { liveConfigSelfCheck } from './payments/live-config-check.mjs';
import {riskRequest,riskPool} from './risk-store.mjs';
import {createOwnerLine} from './owner-line.mjs';
import {createThermometerRead} from './thermometer-read.mjs';
import {createTodayPlanRead} from './today-plan-read.mjs';
import { operateNotificationSettings } from '../../lib/resolute/notification-database.ts';
import { operateLatestAlert } from '../../lib/resolute/latest-alert-database.ts';
import { operateTonight } from '../../lib/resolute/tonight-database.ts';
import { createApiServer } from './http-server.mjs';
import { authConfig } from './auth.mjs';
import { createHandler } from './handler.mjs';
import { getResoluteEntitlementsForUser } from '../../lib/resolute/database.ts';
import { operateResolutePlan } from '../../lib/resolute/plan-database.ts';
import { resoluteDatabaseConfig } from '../../lib/resolute/database-config.ts';
import { Pool } from 'pg';
import { createBuyerList } from './buyer-list.mjs';

const config=authConfig(process.env);
const db=resoluteDatabaseConfig(process.env.ENTITLEMENT_DB_URL);
if(new URL(db.connectionString).username!=='resolute_api_reader')throw Error('Read-only DB role required');
// Booleans only: tells whether the payment Clerk key is the production instance's, without revealing it.
console.log(JSON.stringify({event:'RESOLUTE_LIVE_CONFIG_CHECK',...liveConfigSelfCheck(process.env)}));
const payments=paymentRuntime(process.env,config);
const livePayments=livePaymentRuntime(process.env,config);
// A wrong thermometer setting must not take the whole API down: the page stays 「準備中」.
let thermometer;try{thermometer=createThermometerRead(process.env);}catch{console.error('RESOLUTE_THERMOMETER_READ_MISCONFIGURED');}
// 「今日やること」: off unless RESOLUTE_TODAY_PLAN_ENABLED=true; a wrong setting answers 503 and the site shows the fixed sentence.
let todayPlan;try{todayPlan=createTodayPlanRead(process.env);}catch{console.error('RESOLUTE_TODAY_PLAN_READ_MISCONFIGURED');}
// 今夜のひと息 (Nov 25): off unless RESOLUTE_TONIGHT_API_ENABLED=true (db/resolute/028_tonight.sql applied first); the AI questions are
// made by the daily member job (today-plan-job.mjs). Plan and settings are read through their own stores, as the member.
const tonightDeps={readPlan:async(id,owner)=>(await operateResolutePlan(id,'GET',undefined,owner)).plan,readSettings:async(id,owner)=>(await operateNotificationSettings(id,'GET',undefined,owner)).settings};
const tonight=(userId,input,ownerAccess)=>operateTonight(userId,input,ownerAccess,tonightDeps);
const handler=createHandler(config,getResoluteEntitlementsForUser,undefined,operateResolutePlan,operateNotificationSettings,riskRequest,rizelReviewRequest,aiCheckRequest,mailStopRequest,operateLatestAlert,thermometer,todayPlan,tonight);
const feedback=createMailFeedbackRuntime(process.env);
// The owner's RESOLUTE buyer list (Google spreadsheet, Dec 10): off unless RESOLUTE_BUYER_LIST_TOKEN is set; read-only reader role
// (checked above) on db/resolute/039's view only. Its own small pool, opened on the first request.
let buyerPool;
const buyers=createBuyerList(process.env,{pool:()=>{if(!buyerPool){buyerPool=new Pool({...db,max:1,application_name:'resolute-buyer-list'});buyerPool.on('error',()=>{});}return buyerPool;}});
// The owner's RIZEL line from the mail / bookmark link (owner, Dec 11): off (404) until RESOLUTE_OWNER_LINE_SECRET or
// RESOLUTE_OWNER_LINE_LINK_TOKEN is set; db/resolute/040 first.
const ownerLine=createOwnerLine(process.env,{config,pool:riskPool});
const server=createApiServer(async request=>await ownerLine(request) ?? await buyers?.(request) ?? await feedback(request) ?? await livePayments(request) ?? await payments(request) ?? await handler(request));
server.listen(Number(process.env.PORT || 3000),'::',()=>console.log('RESOLUTE_API_READY'));
process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
