import {readBody} from './http.mjs';
import {liveConfig,liveReturnUrl} from './paypal.mjs';
import {liveDatabaseConfig} from './database-config.mjs';
import {robotPaymentConfig} from './robot-payment.mjs';
export const liveMember=id=>typeof id==='string'&&/^user_[A-Za-z0-9]{1,120}$/.test(id);
/** A signed-out PRO buyer (guest.mjs, owner order Dec 12): guest_<sha256 of the browser token>, set by the web gateway only. */
export const liveGuest=id=>typeof id==='string'&&/^guest_[a-f0-9]{64}$/.test(id);
/** PRO without logging in: off unless TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED is exactly "true" (web and billing service alike). Turning it
 * off stops new guest purchases only: claiming a paid guest purchase (and asking for a new link) keeps working while 020 is applied. */
export const liveGuestEnabled=env=>env.TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED==='true';
/** What a guest may do: give the address, start and follow its own checkout (card, PayPal, yearly bank transfer). Never the account,
 * cancel, deletion or entitlement reads: those are for an account, after the claim. */
export const GUEST_ACTIONS=Object.freeze(['guest-email','status','paypal-client','create','reconcile','card-create','card-status','bank-create','bank-order','bank-pending']);
/** No identity at all: the claim page reads its link, and a lost link is re-sent to the address it was bought with. */
export const OPEN_ACTIONS=Object.freeze(['guest-claim-preview','guest-resend']);
export const liveEnabled=env=>env.VERCEL_ENV==='production'&&env.TECH_PHASE_PAYPAL_ENV==='live'&&env.TECH_PHASE_BILLING_LIVE_ENABLED==='true';
export const liveSalesEnabled=env=>liveEnabled(env)&&env.TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED==='true'&&env.TECH_PHASE_BILLING_LIVE_SALES_ENABLED==='true';
export const liveOrigin=env=>new URL(liveReturnUrl(env.TECH_PHASE_BILLING_LIVE_ORIGIN)).origin;
export function liveReadiness(env){
 let configurationReady=true;
 try{liveConfig(env);liveDatabaseConfig(env);liveOrigin(env);}catch{configurationReady=false;}
 return {environment:'live',enabled:liveEnabled(env),salesEnabled:liveSalesEnabled(env),configurationReady,connectionVerified:false};
}
const response=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
const ACTIONS=['readiness','account','deletion-check','status','entitlement','paypal-client','create','cancel','reconcile','card-create','card-status','bank-create','bank-order','bank-pending',
 'guest-email','guest-claim-preview','guest-claim','guest-resend'];
const GETS=['readiness','account','deletion-check','status','entitlement','paypal-client','bank-pending'];
// Plan facts a PLAN_MISMATCH refusal may log (paypal.mjs assertPlan). Plan facts only: no member, buyer or credential.
const PLAN_FACTS=['expectedIntervalUnit','expectedCurrency','expectedValue','planIdMatches','planStatus','planQuantitySupported','planCycles',
 'planTenureType','planSequence','planTotalCycles','planIntervalUnit','planIntervalCount','planPriceCurrency','planPriceValue','planPricingModel',
 'planTiers','planSetupFee','planSetupFeeCurrency','planSetupFeeValue','planTaxes','planTaxPercentage','planTaxInclusive','planAutoBillOutstanding'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function liveHandler({env,identity,services}){
 return async(request,action)=>{
  const notifications=action==='webhook'&&env.VERCEL_ENV==='production'&&env.TECH_PHASE_PAYPAL_ENV==='live'&&env.TECH_PHASE_BILLING_LIVE_WEBHOOK_ENABLED==='true';
  if(!liveEnabled(env)&&!notifications)return response({error:'billing-disabled'},503);
  let checkoutUser,checkoutServices;
  try{
   if(action==='webhook'){
    if(!notifications)return response({error:'billing-disabled'},503);
    if(request.method!=='POST')return response({error:'method'},405);
    const event=await readBody(request,131072);
    // One line per PayPal notification (Dec 8 launch audit: a 200 alone could not say which event came or what it did). The event
    // type and our outcome only: never ids, the member, amounts or PayPal's body.
    const type=typeof event.event_type==='string'&&/^[A-Z][A-Z0-9_.]{2,80}$/.test(event.event_type)?event.event_type:'OTHER';
    try{const result=await(await services()).webhook(request.headers,event);
     console.log(JSON.stringify({event:'TECH_PHASE_PAYPAL_WEBHOOK',type,outcome:outcomeOf(result),...planOf(result)}));return response(result);}
    catch(error){console.error(JSON.stringify({event:'TECH_PHASE_PAYPAL_WEBHOOK',type,...failureOf(error)}));throw error;}
   }
   if(!ACTIONS.includes(action))return response({error:'not-found'},404);
   if(request.method!==(GETS.includes(action)?'GET':'POST'))return response({error:'method'},405);
   if(request.method==='POST'&&request.headers.get('origin')!==liveOrigin(env))return response({error:'origin'},403);
   if(OPEN_ACTIONS.includes(action))return response(await guestOpen(action,await readBody(request,1024),await services()));
   const userId=await identity(),guest=liveGuest(userId)&&liveGuestEnabled(env)&&GUEST_ACTIONS.includes(action);
   if(!liveMember(userId)&&!guest)return response({error:'sign-in'},401);
   if(action==='guest-email'){if(!guest)return response({error:'sign-in'},401);return response(await guestEmailAction(userId,await readBody(request,1024),await services()));}
   if(action==='guest-claim')return response(await guestClaimAction(userId,await readBody(request,1024),await services()));
   // A guest starts a checkout only after giving the address the claim link goes to (the pay sheet's e-mail step).
   if(guest&&['create','card-create','bank-create'].includes(action)){const svc=await services();checkoutUser=userId;checkoutServices=svc;await guestReady(svc,userId);await svc.abuse?.attempt(userId);}
   if(action==='readiness')return response(liveReadiness(env));
   // The public REST app id for the PayPal JS SDK button (PRO, owner Dec 8): the same app that creates the subscriptions. Never the secret.
   if(action==='paypal-client')return response({clientId:liveConfig(env).clientId});
   if(action==='create'&&!liveSalesEnabled(env))return response({error:'billing-disabled'},503);
   if(action==='deletion-check')return response(await(await services()).accountDeletionCheck(userId));
   if(action==='account')return response(await(await services()).accountContract(userId));
   if(action==='status')return response(await(await services()).store.summary(userId));
   if(action==='entitlement')return response(await(await services()).store.entitlement(userId));
   if(action==='card-create'||action==='card-status')return response(await cardAction(action,userId,await readBody(request,2048),await services(),env,guest));
   if(action==='bank-create'||action==='bank-order'||action==='bank-pending')return response(await bankAction(action,userId,action==='bank-pending'?{}:await readBody(request,2048),await services(),env));
   if(action==='create'&&!guest){checkoutUser=userId;checkoutServices=await services();await checkoutServices.abuse?.attempt(userId);}
   const body=await readBody(request,2048),keys=action==='create'?['currency','acceptedTerms','consentAt']:['id'];
   // "period" (month|year) is optional; the server picks the PayPal plan from currency and period. No plan id is accepted.
   const extra=action==='create'&&Object.hasOwn(body,'period')?1:0;
   if(Object.keys(body).length!==keys.length+extra||keys.some(key=>!Object.hasOwn(body,key))||(extra&&!['month','year'].includes(body.period))||
    (action==='create'?!['JPY','USD'].includes(body.currency)||body.acceptedTerms!=='pro-live-v1':!uuid.test(body.id??'')))return response({error:'input'},400);
   const svc=await services();
   if(action==='create'){await svc.card?.releaseUnpaid(userId);return response(await svc.checkout.start(userId,body.currency,body.acceptedTerms,body.period??'month',body.consentAt));}
   // A card (ROBOT PAYMENT) contract has no PayPal id: its cancel stops automatic billing there; paid access stays.
   if(action==='cancel'&&svc.card&&await svc.card.owns(userId,body.id))return response(await svc.card.service.cancel(userId,body.id));
   if(action==='cancel')return response(logged(action,await svc.checkout.cancel(userId,body.id)));
   return response(logged(action,await svc.reconciliation.reconcile(userId,body.id)));
  }catch(error){
   const code=error?.message;
   // Checkout failures had left no trace (owner, Dec 6). The code only: never the member, the body or a provider response.
   // PayPal failures also say where (auth | request | timeout | network | response) and PayPal's HTTP status, nothing more.
   if(['create','card-create','bank-create'].includes(action)){const d=error?.detail;console.error(JSON.stringify({event:'TECH_PHASE_CHECKOUT_FAILED',action,code:typeof code==='string'&&/^[A-Z0-9_]{2,60}$/.test(code)?code:'UNKNOWN',
    ...(d&&['auth','request','timeout','network','response'].includes(d.stage)?{stage:d.stage}:{}),...(Number.isInteger(d?.status)?{status:d.status}:{}),
    // Which PayPal call refused, PayPal's error name / first issue / debug id (short codes only) and whether PayPal's API answered.
    ...Object.fromEntries(['op','name','issue','debugId'].filter(k=>typeof d?.[k]==='string'&&/^[A-Za-z0-9_.:-]{1,80}$/.test(d[k])).map(k=>[k,d[k]])),
    ...(typeof d?.paypalAnswered==='boolean'?{paypalAnswered:d.paypalAnswered}:{}),
    // PLAN_MISMATCH: which plan checks failed and the plan's own facts (status, cycle, price, setup fee, taxes), short values only.
    ...(code==='PLAN_MISMATCH'&&typeof d?.mismatch==='string'&&/^[a-z_,]{1,300}$/.test(d.mismatch)?{mismatch:d.mismatch}:{}),
    ...(code==='PLAN_MISMATCH'?Object.fromEntries(PLAN_FACTS.filter(k=>typeof d?.[k]==='boolean'||(typeof d?.[k]==='number'&&Number.isFinite(d[k]))||
     (typeof d?.[k]==='string'&&/^[A-Za-z0-9_.:-]{1,80}$/.test(d[k]))).map(k=>[k,d[k]])):{})}));}
   // A failed reconcile (the thanks page, after PayPal) or cancel says why, the same allowlisted fields as the webhook line.
   if(['reconcile','cancel'].includes(action))console.error(JSON.stringify({event:'TECH_PHASE_BILLING_ACTION',action,...failureOf(error)}));
   if(code==='RATE_LIMITED')return new Response(JSON.stringify({error:'rate-limited'}),{status:429,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Retry-After':String(Math.min(600,Math.max(1,error.retryAfter||600)))}});
   if(checkoutUser && checkoutServices?.abuse)try{await checkoutServices.abuse.failure(checkoutUser);}catch{ /* No raw exception, credentials or request body in logs. */ }

   if(code==='INVALID_SIGNATURE')return response({error:'signature'},401);
   if(['INVALID_INPUT','INVALID_EVENT'].includes(code))return response({error:'input'},400);
   if(code==='SUBSCRIPTION_NOT_FOUND')return response({error:'not-found'},404);
   if(['CARD_DISABLED','TOKEN_METHOD_NOT_BUILT'].includes(code))return response({error:'card-disabled'},503);
   if(code==='BANK_DISABLED')return response({error:'bank-disabled'},503);
   if(code==='GUEST_DISABLED')return response({error:'guest-disabled'},503);
   if(code==='CLAIM_EXPIRED')return response({error:'claim-expired'},410);
   if(code==='INVALID_CLAIM_LINK')return response({error:'invalid-claim-link'},400);
   if(code==='AUTH_REQUIRED')return response({error:'sign-in'},401);
   if(['GUEST_EMAIL_REQUIRED','GUEST_CLAIMED','CLAIM_NOT_PAID','ALREADY_SUBSCRIBED'].includes(code))return response({error:code.toLowerCase().replaceAll('_','-')},409);
   if(code==='CONSENT_REQUIRED')return response({error:'input'},400);
   if(['TERMS_REQUIRED','EXISTING_SUBSCRIPTION','RECONCILIATION_REQUIRED','SUBSCRIPTION_NOT_CANCELLABLE','SETTLEMENT_REVIEW_REQUIRED','YEARLY_FIRST_TIME_ONLY'].includes(code))return response({error:code.toLowerCase().replaceAll('_','-')},409);
   return response({error:'billing-unavailable'},503);
  }
 };
}
// Allowlisted log fields for the webhook / reconcile / cancel lines (Dec 8 launch audit). Fixed outcome words, the resulting plan
// ('pro' | 'free'), our own error code and PayPal's stage / HTTP status. Never ids, members, amounts, bodies or credentials.
const OUTCOMES=new Set(['ignored','review-required','verified','payment-pending','cancelled']);
const outcomeOf=result=>OUTCOMES.has(result?.status)?result.status:'other';
const planOf=result=>['pro','free'].includes(result?.plan)?{plan:result.plan}:{};
function failureOf(error){
 const code=error?.message,d=error?.detail;
 return {code:typeof code==='string'&&/^[A-Z0-9_]{2,60}$/.test(code)?code:'UNKNOWN',
  ...(d&&['auth','request','timeout','network','response'].includes(d.stage)?{stage:d.stage}:{}),...(Number.isInteger(d?.status)?{status:d.status}:{}),
  ...(typeof d?.op==='string'&&/^[a-z-]{1,40}$/.test(d.op)?{op:d.op}:{})};
}
function logged(action,result){console.log(JSON.stringify({event:'TECH_PHASE_BILLING_ACTION',action,outcome:outcomeOf(result),...planOf(result)}));return result;}
/** Tech Phase PRO yearly by bank transfer (ROBOT PAYMENT バンクチェック, owner Dec 11). Who may see it is decided by the web layer
 * (the same audience as card; owner accounts always). Creating needs the same sales switch as card; reading the member's own order
 * (お振込のご案内) and the waiting order does not (an order may still wait after the flag is turned off). Yearly, yen, 29,800 only. */
async function bankAction(action,userId,body,svc,env){
 const bank=svc.card?.bank;
 if(!bank||!robotPaymentConfig(env).enabled)throw Error('BANK_DISABLED');
 if(action==='bank-pending')return bank.pending(userId);
 if(action==='bank-order'){
  if(Object.keys(body).length!==1||!uuid.test(body.id??''))throw Error('INVALID_INPUT');
  const view=await bank.order(userId,body.id);
  // Bought without logging in (pay-screens-1214 §2): the address already saved at the e-mail step, shown as 送信先 on the guide.
  // Read only; a failed read leaves the guide as before. A claimed guest's address is already removed (null).
  if(!liveGuest(userId)||!svc.guests)return view;
  let email=null;try{email=(await svc.guests.buyer(userId))?.email??null;}catch{email=null;}
  return email?{...view,email}:view;
 }
 if(!liveSalesEnabled(env))throw Error('BANK_DISABLED');
 if(Object.keys(body).length!==2||body.acceptedTerms!=='pro-live-v1'||typeof body.consentAt!=='string')throw Error('INVALID_INPUT');
 await svc.checkout?.releaseLapsed?.(userId);
 return bank.create(userId,body.acceptedTerms,body.consentAt);
}
/** Card checkout (ROBOT PAYMENT). Who may see it is decided by the web layer (testers / everyone / owner accounts);
 * the service only requires the flag and the same sales switch as PayPal. Amounts come from the server, never the body. */
async function cardAction(action,userId,body,svc,env,guest=false){
 if(!svc.card||!robotPaymentConfig(env).enabled)throw Error('CARD_DISABLED');
 if(action==='card-status'){
  if(Object.keys(body).some(k=>!['id','gid'].includes(k))||!uuid.test(body.id??'')||(body.gid!==undefined&&!/^\d{1,20}$/.test(body.gid??'')))throw Error('INVALID_INPUT');
  return svc.card.service.status(userId,body.id,body.gid??null);
 }
 if(!liveSalesEnabled(env))throw Error('CARD_DISABLED');
 const keys=['period','acceptedTerms','consentAt'],optional=['email','language'];
 if(keys.some(k=>!Object.hasOwn(body,k))||Object.keys(body).some(k=>!keys.includes(k)&&!optional.includes(k))||
  !['month','year'].includes(body.period)||body.acceptedTerms!=='pro-live-v1'||(body.language!==undefined&&!['ja','en'].includes(body.language))||
  (body.email!==undefined&&(typeof body.email!=='string'||body.email.length>254)))throw Error('INVALID_INPUT');
 // An abandoned PayPal checkout that PayPal can no longer approve must not block the card (production, Dec 7; stale-checkout.mjs).
 await svc.checkout?.releaseLapsed?.(userId);
 // A guest's card form is prefilled with the address from the e-mail step (ROBOT PAYMENT sends its receipt there).
 const email=guest?(await svc.guests.buyer(userId))?.email??null:body.email??null;
 return svc.card.service.start(userId,body.period,body.acceptedTerms,body.consentAt,{email,language:body.language??'ja'});
}

/** PRO without logging in (guest.mjs). The guest store must be ready (020) and the guest must have given its address first. */
async function guestReady(svc,guestId){
 if(!svc.guests||!(await svc.guests.ready()))throw Error('GUEST_DISABLED');
 const buyer=await svc.guests.buyer(guestId);
 if(!buyer)throw Error('GUEST_EMAIL_REQUIRED');
 if(buyer.claimed_at)throw Error('GUEST_CLAIMED');
}
async function guestEmailAction(guestId,body,svc){
 if(!svc.guests||!(await svc.guests.ready()))throw Error('GUEST_DISABLED');
 if(Object.keys(body).some(k=>!['email','language'].includes(k))||typeof body.email!=='string'||(body.language!==undefined&&!['ja','en'].includes(body.language)))throw Error('INVALID_INPUT');
 return svc.guests.remember(guestId,body.email,body.language??'ja');
}
async function guestClaimAction(userId,body,svc){
 if(!svc.guests||!(await svc.guests.ready()))throw Error('GUEST_DISABLED');
 if(Object.keys(body).length!==1||typeof body.token!=='string')throw Error('INVALID_INPUT');
 const state=await svc.guests.claim(body.token,userId);
 console.log(JSON.stringify({event:'TECH_PHASE_PRO_GUEST_CLAIM',outcome:state}));
 return {state};
}
async function guestOpen(action,body,svc){
 if(!svc.guests||!(await svc.guests.ready()))throw Error('GUEST_DISABLED');
 if(action==='guest-claim-preview'){
  if(Object.keys(body).length!==1||typeof body.token!=='string')throw Error('INVALID_INPUT');
  return svc.guests.preview(body.token);
 }
 if(Object.keys(body).length!==1||typeof body.email!=='string')throw Error('INVALID_INPUT');
 // The answer is the same whether or not the address bought anything.
 await svc.guests.resend(body.email);
 return {ok:true};
}
