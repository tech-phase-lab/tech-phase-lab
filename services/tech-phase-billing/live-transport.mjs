import {timingSafeEqual} from 'node:crypto';
import {bounded} from './transport.mjs';
import {GUEST_ACTIONS,OPEN_ACTIONS,liveEnabled,liveGuest,liveGuestEnabled,liveSalesEnabled,liveMember,liveOrigin,liveHandler} from './live-http.mjs';
import {parseKickback,relayHandler,robotPaymentConfig} from './robot-payment.mjs';
import {bankOverpaidCode,monitorAlert} from './monitor-alert.mjs';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
const actions=new Set(['readiness','account','deletion-check','status','entitlement','paypal-client','create','cancel','reconcile','card-create','card-status','bank-create','bank-order','bank-pending',
 'guest-email','guest-claim-preview','guest-claim','guest-resend']);
const GETS=['status','account','deletion-check','readiness','entitlement','paypal-client','bank-pending'];
const validToken=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(value);
export function liveTransportConfig(env){
 const token=env.TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN;
 if(!validToken(token))throw Error('INVALID_TRANSPORT');
 let url;try{url=new URL(env.TECH_PHASE_BILLING_LIVE_SERVICE_URL);}catch{throw Error('INVALID_TRANSPORT');}
 if(url.protocol!=='https:'||!url.hostname.endsWith('.up.railway.app')||url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.origin===env.TECH_PHASE_BILLING_SERVICE_URL?.replace(/\/$/,''))throw Error('INVALID_TRANSPORT');
 return {url:url.origin,token,origin:liveOrigin(env)};
}
export function liveGateway({env,identity,fetcher=fetch}){
 return async(request,action)=>{
  if(!liveEnabled(env))return reply({error:'billing-disabled'},503);
  if(!actions.has(action))return reply({error:'not-found'},404);
  if(request.method!==(GETS.includes(action)?'GET':'POST'))return reply({error:'method'},405);
  try{
   const config=liveTransportConfig(env);
   if(new URL(request.url).origin!==config.origin||(request.method==='POST'&&request.headers.get('origin')!==config.origin))return reply({error:'origin'},403);
   // identity(): the Clerk user id, or for a signed-out PRO buyer the guest id from its browser token (lib/membership/pro-guest.ts).
   // A guest id is accepted only for the guest actions; the claim page's two reads need no identity at all.
   const open=OPEN_ACTIONS.includes(action),userId=open?null:await identity();
   const guest=liveGuest(userId)&&liveGuestEnabled(env)&&GUEST_ACTIONS.includes(action);
   if(!open&&!liveMember(userId)&&!guest)return reply({error:'sign-in'},401);
   if(action==='create'&&!liveSalesEnabled(env))return reply({error:'billing-disabled'},503);
   const body=await bounded(request.body,2048);
   const headers=new Headers({Authorization:`Bearer ${config.token}`,Origin:config.origin});
   if(userId)headers.set('X-Tech-Phase-User',userId);
   const type=request.headers.get('content-type');if(type)headers.set('content-type',type);
   const upstream=await fetcher(`${config.url}/live/${action}`,{method:request.method,headers,body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(action==='entitlement'?5000:55000)});
   if(upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'){await upstream.body?.cancel().catch(()=>{});return reply({error:'billing-unavailable'},503);}
   const bytes=await bounded(upstream.body,16384,'UPSTREAM_BODY_LIMIT');
   return reply(JSON.parse(bytes?.toString('utf8')||'null'),upstream.status);
  }catch(error){return reply({error:error?.message==='BODY_LIMIT'?'input':'billing-unavailable'},error?.message==='BODY_LIMIT'?400:503);}
 };
}
/** Dec 14 (owner): our own PayPal webhook or ROBOT PAYMENT kickback failing (5xx), or PayPal signatures failing repeatedly, reach the
 * owner's phone through the monitor (monitor-alert.mjs). Never a customer's declined card: those answers are 2xx/4xx. Not awaited. */
export function alertOnAnswer(alert,kind,answer){
 try{
  if(kind==='webhook'&&answer.status===401)void alert.signatureFailed();
  else if(answer.status>=500)void alert.report(kind==='webhook'?'webhook-error':'kickback-error');
 }catch{ /* an alert never changes the answer */ }
 return answer;
}
export function liveBackend({env,services,alert=monitorAlert({env,job:'billing-live'})}){
 return async request=>{
  const secret=env.TECH_PHASE_BILLING_LIVE_SERVICE_TOKEN;
  if(env.TECH_PHASE_BILLING_RUNTIME!=='railway-live'||!env.TECH_PHASE_BILLING_LIVE_BRANCH||env.RAILWAY_GIT_BRANCH!==env.TECH_PHASE_BILLING_LIVE_BRANCH||!validToken(secret))return reply({error:'billing-disabled'},503);
  try{
   const url=new URL(request.url),origin=liveOrigin(env);
   const handler=liveHandler({env:{...env,VERCEL_ENV:'production'},services,identity:async()=>request.headers.get('x-tech-phase-user')});
   if(url.pathname==='/webhooks/paypal/live'&&!url.search){
    const answer=await handler(request,'webhook').catch(()=>reply({error:'billing-unavailable'},503));
    // A webhook that is switched off answers 503 billing-disabled by design: not a failure to alert on.
    return env.TECH_PHASE_BILLING_LIVE_WEBHOOK_ENABLED==='true'?alertOnAnswer(alert,'webhook',answer):answer;
   }
   // Static-IP relay for ROBOT PAYMENT's IP-restricted API (its own token; off unless ROBOT_PAYMENT_RELAY_SERVER=true).
   if(url.pathname==='/robot-payment/relay'&&!url.search)return relayHandler(robotPaymentConfig(env),env)(request);
   const received=Buffer.from(request.headers.get('authorization')||''),expected=Buffer.from(`Bearer ${secret}`);
   if(received.length!==expected.length||!timingSafeEqual(received,expected))return reply({error:'service-auth'},401);
   // A ROBOT PAYMENT kickback, forwarded by the web gateway after its source-address check (service token above).
   if(url.pathname==='/robot-payment/kickback'&&!url.search)return alertOnAnswer(alert,'kickback',await cardKickback(request,services,alert));
   // The owner's PRO buyer list (Google spreadsheet, Dec 10): read only, service token only; the web side adds e-mail and name.
   if(url.pathname==='/admin/buyers'&&!url.search)return buyerList(request,services);
   const action=url.pathname.split('/')[2];
   if(url.search||url.pathname!==`/live/${action}`||!actions.has(action))return reply({error:'not-found'},404);
   return handler(new Request(`${origin}/live/${action}`,{method:request.method,headers:request.headers,body:request.body,duplex:'half'}),action);
  }catch{return reply({error:'billing-unavailable'},503);}
 };
}
async function buyerList(request,services){
 if(request.method!=='GET')return reply({error:'method'},405);
 try{const list=(await services()).buyers;if(!list)return reply({error:'billing-unavailable'},503);return reply(await list());}
 catch{return reply({error:'billing-unavailable'},503);}
}
/** Web side: the PRO buyer list from the billing service (service token). Throws unless a complete list came back. */
export async function fetchProBuyerList(env,fetcher=fetch){
 const config=liveTransportConfig(env);
 const upstream=await fetcher(`${config.url}/admin/buyers`,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
  headers:{Authorization:`Bearer ${config.token}`}});
 if(upstream.status!==200)throw Error('BUYER_LIST_UNAVAILABLE');
 const body=await upstream.json();
 if(body?.version!==1||body.complete!==true||!Array.isArray(body.rows)||body.rows.length!==body.total)throw Error('BUYER_LIST_INCOMPLETE');
 return body;
}
/** Dec 15 (owner): an overpaid bank deposit (入金 mf=3), newly recorded, is reported once per order (monitor-alert.mjs). Never throws. */
export function alertOverpaid(alert,kind,query,result){
 try{const code=bankOverpaidCode(parseKickback(kind,new URLSearchParams(query)),result);if(code)void alert?.report(code);}catch{ /* never changes the answer */ }
}
async function cardKickback(request,services,alert=null){
 if(request.method!=='POST')return reply({error:'method'},405);
 try{
  const body=JSON.parse((await bounded(request.body,4096))?.toString('utf8')||'null');
  if(!body||Object.keys(body).length!==2||!['payment','auto'].includes(body.kind)||typeof body.query!=='string')return reply({error:'input'},400);
  const card=(await services()).card;
  if(!card)return reply({error:'card-disabled'},503);
  const result=await card.kickback(body.kind,body.query);
  alertOverpaid(alert,body.kind,body.query,result);
  return reply({result});
 }catch(error){
  const code=error?.message;
  if(['INVALID_KICKBACK','PAYMENT_MISMATCH','PAYMENT_CONFLICT','EVENT_CONFLICT'].includes(code))return reply({error:code.toLowerCase().replaceAll('_','-')},409);
  if(code==='SUBSCRIPTION_NOT_FOUND')return reply({error:'not-found'},404);
  return reply({error:'billing-unavailable'},503);
 }
}
/** Web side: forward one kickback to the billing service. Returns the service's answer (status + result/error). */
export async function forwardCardKickback(env,kind,query,fetcher=fetch){
 const config=liveTransportConfig(env);
 const upstream=await fetcher(`${config.url}/robot-payment/kickback`,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
  headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body:JSON.stringify({kind,query})});
 const result=await upstream.json().catch(()=>null);
 return {status:upstream.status,result};
}
