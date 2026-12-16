import { PaymentError } from './policy.mjs';
import { readJson } from './paypal.mjs';
import { parseKickback } from './robot-payment.mjs';
import { bankOverpaidCode, cardReviewCode } from './monitor-alert.mjs';
import { isHqAuditAccount } from '../../../lib/membership/entitlements.ts';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const short=v=>typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : undefined;
export function paymentFailureLine(environment,method,route,e) {
  const known=e instanceof PaymentError;
  return { event:'RESOLUTE_PAYMENT_ERROR', environment, method, route:String(route).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id').replace(/^\/internal\/v1\//,''),
    code:known ? e.code : 'PAYMENT_UNAVAILABLE', status:known ? e.status : 503,
    ...(known && e.detail ? { paypal:e.detail } : {}),
    ...(!known ? { error:short(e?.name), pg:short(e?.code), clerk:short(e?.errors?.[0]?.code), httpStatus:Number.isInteger(e?.status) ? e.status : undefined } : {}) };
}
function logFailure(environment,method,route,e) {
  try { console.error(JSON.stringify(paymentFailureLine(environment,method,route,e))); } catch { /* logging never changes the answer */ }
}
/** Dec 14 (owner): which failures reach the owner's phone (monitor-alert.mjs): our webhook or kickback failing with a 5xx or an
 * unexpected error, PayPal signatures failing repeatedly, any other route failing with an unexpected (non-PaymentError) error. A
 * PaymentError below 500 (a declined card, a refused input, an abandoned order) is the customer's own outcome and stays silent. */
export function alertCode(kind,e) {
  const known=e instanceof PaymentError, status=known ? e.status : 503;
  if(kind === 'webhook' && known && e.code === 'INVALID_SIGNATURE') return 'signature';
  if(kind === 'webhook' || kind === 'kickback') return status >= 500 ? kind+'-error' : null;
  return known ? null : 'handler-error';
}
function alertFailure(alert,kind,e) {
  try {
    const code=alertCode(kind,e);
    if(code === 'signature') void alert?.signatureFailed();
    else if(code) void alert?.report(code);
  } catch { /* an alert never changes the answer */ }
}
export function paymentHttp({ engine, store, authenticate, enabled, allowedUsers, auditUsers = [], environment = 'sandbox', access = user => store.access(user), authenticateGuest = () => null, guestEnabled = () => false, authenticateService = () => false, alert = null }) {
  if (!['sandbox','live'].includes(environment)) throw Error('Invalid payment environment');
  const base=environment === 'live' ? '/internal/v1/live-payments' : '/internal/v1/payments';
  const webhookPath=environment === 'live' ? '/webhooks/paypal-live' : '/webhooks/paypal';
  const denied=environment === 'live' ? 'PAYMENT_ACCESS_DENIED' : 'SANDBOX_ACCESS_DENIED';
  let active=0; const windows=new Map();
  return async request=>{
    const url=new URL(request.url),path=url.pathname;
    if(path !== base && !path.startsWith(base+'/') && path !== webhookPath) return null;
    if(url.search) return json({error:'INVALID_PAYMENT_INPUT'},400);
    const webhook=path === webhookPath;
    const guestPath=environment === 'live' && path.startsWith(base+'/guest/');
    const route=guestPath ? base+path.slice((base+'/guest').length) : path;
    if(guestPath && !guestEnabled()) return json({error:'PAYMENT_DISABLED'},503);
    // Guests: PayPal orders and capture, card orders (resolute-paysheet-1209 §3; the engine refuses them until 037 is applied), and
    // reading their own order. Bank transfer since Dec 12 (owner order): the sheet's e-mail step sends the address with the order
    // (bank notices carry none), so the 入金 receipt and its 受け取り link reach the buyer; the buyer reads its own order's 案内.
    if(guestPath && !(route === base+'/orders' && request.method === 'POST') &&
       !(route === base+'/capture' && request.method === 'POST') &&
       !(route === base+'/card-orders' && request.method === 'POST') &&
       !(route === base+'/bank-orders' && request.method === 'POST') &&
       !(new RegExp('^'+base+'/bank-orders/[0-9a-f-]{36}$','i').test(route) && request.method === 'GET') &&
       !(new RegExp('^'+base+'/orders/[0-9a-f-]{36}$','i').test(route) && request.method === 'GET'))
      return json({error:'NOT_FOUND'},404);
    if(webhook && request.method !== 'POST') return json({error:'METHOD_NOT_ALLOWED'},405);
    // ROBOT PAYMENT kickback for a RESOLUTE card order: forwarded by the web gateway (service token only, no member).
    if(environment === 'live' && path === base+'/card-kickback') {
      if(request.method !== 'POST') return json({error:'METHOD_NOT_ALLOWED'},405);
      if(!authenticateService(request.headers)) return json({error:'AUTH_REQUIRED'},401);
      try {
        const body=await readJson(request,4096);
        if(!body || Object.keys(body).length !== 2 || !['payment','auto'].includes(body.kind) || typeof body.query !== 'string') return json({error:'INVALID_PAYMENT_INPUT'},400);
        const answer=await engine.cardKickback(body.kind,body.query);
        // Dec 15 (owner): an overpaid bank deposit (入金 mf=3), newly recorded, reaches the owner's phone once per order (monitor-alert.mjs).
        // Dec 16 (owner): a successful card payment held for review (e.g. a duplicate purchase) also reaches the owner, once per order.
        try { const k=parseKickback(body.kind,new URLSearchParams(body.query)); const code=bankOverpaidCode(k,answer?.result) ?? cardReviewCode(k,answer?.result); if(code) void alert?.report(code); } catch { /* never changes the answer */ }
        return json(answer);
      } catch(e) {
        logFailure(environment,request.method,path,e);
        alertFailure(alert,'kickback',e);
        return json({error:e instanceof PaymentError ? e.code : 'PAYMENT_UNAVAILABLE'},e instanceof PaymentError ? e.status : 503);
      }
    }
    let user;
    try {
      if(!webhook) {
        if(!(typeof enabled === 'function' ? enabled() : enabled)) return json({error:'PAYMENT_DISABLED'},503);
        user=await (guestPath ? authenticateGuest(request.headers) : authenticate(request.headers));
        if(!user) return json({error:'AUTH_REQUIRED'},401);
        const admitted = typeof allowedUsers === 'function' ? allowedUsers() : allowedUsers;
        if(!(environment === 'live' && admitted === null) && !admitted?.includes(user)) return json({error:denied},403);
        if(path === base+'/audit' && !auditUsers.includes(user)) return json({error:denied},403);
        // HQ audit account (owner, Nov 30): it reads RESOLUTE as a member but never buys, claims, renews or reads the payment audit.
        if(isHqAuditAccount(user) && (request.method !== 'GET' || path === base+'/audit')) return json({error:denied},403);
      }
      const now=Date.now(),key=user ?? 'webhook';
      for(const [k,v] of windows) if(v.until<=now) windows.delete(k);
      const w=windows.get(key) ?? {until:now+60000,count:0};
      if(active>=4 || w.count>=60 || windows.size>=1000 && !windows.has(key)) return json({error:'RATE_LIMITED'},429);
      w.count++;windows.set(key,w);active++;
      try {
        if(webhook) return json(await engine.webhook(request.headers,await readJson(request)));
        if(route === base+'/orders' && request.method === 'POST') return json(await engine.create(user,await readJson(request,2048)));
        if(route === base+'/capture' && request.method === 'POST') return json(await engine.capture(user,await readJson(request,2048)));
        if(route === base+'/card-orders' && request.method === 'POST') return json(await engine.cardCreate(user,await readJson(request,2048)));
        if(!guestPath && path === base+'/card-confirm' && request.method === 'POST') return json(await engine.cardConfirm(user,await readJson(request,2048)));
        // Bank transfer (members only): create the order and its form, read one order for 案内, and the order still waiting for money.
        if(environment === 'live' && route === base+'/bank-orders' && request.method === 'POST') return json(await engine.bankCreate(user,await readJson(request,2048)));
        if(environment === 'live' && !guestPath && path === base+'/bank-pending' && request.method === 'GET') return json(await engine.bankPending(user));
        const bankMatch=environment === 'live' ? route.slice(base.length).match(/^\/bank-orders\/([0-9a-f-]{36})$/i) : null;
        if(bankMatch && request.method === 'GET') return json(await engine.bankOrder(user,bankMatch[1]));
        if(path === base+'/recovery/claim' && request.method === 'POST') {
          if(!guestEnabled()) return json({error:'PAYMENT_DISABLED'},503);
          return json(await engine.claimRecovery(user,request.headers.get('x-resolute-recovery-token'),await readJson(request,2048)));
        }
        if(path === base+'/claim' && request.method === 'POST') {
          if(!guestEnabled()) return json({error:'PAYMENT_DISABLED'},503);
          return json(await engine.claim(user,await authenticateGuest(request.headers),await readJson(request,2048)));
        }
        if(path === base+'/access' && request.method === 'GET') return json(await access(user));
        // RESOLUTE automatic renewal: read, stop or restart (account screen). Not tied to sales being open.
        if(path === base+'/auto-renewal' && request.method === 'GET') return json(await engine.autoRenewal(user));
        if(path === base+'/auto-renewal' && request.method === 'POST') return json(await engine.setAutoRenewal(user,await readJson(request,256)));
        if(path === base+'/audit' && request.method === 'GET') return json({events:await store.auditList()});
        const match=route.slice(base.length).match(/^\/orders\/([0-9a-f-]{36})$/i);
        if(match && request.method === 'GET') return json(await engine.status(user,match[1]));
        return json({error:'NOT_FOUND'},404);
      } finally {active--;}
    } catch(e) {
      // One line per failed payment request so a failed purchase can be read from the service log (live, Nov 24):
      // route shape, our code, and PayPal's / Clerk's / Postgres's short error codes. No ids, tokens, bodies or payer data.
      logFailure(environment,request.method,route,e);
      alertFailure(alert,webhook ? 'webhook' : 'route',e);
      try { await store.flag(null,e instanceof PaymentError ? e.code : 'PAYMENT_HANDLER_FAILED'); } catch { /* DB outage stays a retryable failure. */ }
      return json({error:e instanceof PaymentError ? e.code : 'PAYMENT_UNAVAILABLE'},e instanceof PaymentError ? e.status : 503);
    }
  };
}
