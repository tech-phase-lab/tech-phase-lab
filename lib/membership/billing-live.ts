import "server-only";
import {auth} from "@clerk/nextjs/server";
import {liveGateway} from "@/services/tech-phase-billing/live-transport.mjs";
import {bankCheckoutAllowed,cardCheckoutAllowed,guestBankCheckoutAllowed,guestCardCheckoutAllowed,proBankCheckoutAllowed} from "./card-payment";
import {PRO_GUEST_ACTIONS,proGuestRows} from "./pro-guest";
import {currentGuestId,ensureGuestId} from "./pro-guest-server";
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
/** Who calls: the signed-in member, else (PRO without logging in, owner Dec 12) this browser's guest id for the guest actions only. */
async function caller(action:string):Promise<{userId:string|null;guestId:string|null}>{
  const userId=(await auth()).userId;
  if(userId)return {userId,guestId:null};
  if(!PRO_GUEST_ACTIONS.has(action)||!proGuestRows(process.env).enabled)return {userId:null,guestId:null};
  // The e-mail step creates this browser's token; every later guest call reads it (none yet: signed out, as before).
  // PayPal's public client id is asked for when the sheet opens, before the address: it gets the token too (harmless, nothing is bought).
  return {userId:null,guestId:action==="guest-email"||action==="paypal-client"?await ensureGuestId():await currentGuestId()};
}
/** PayPal actions go straight to the billing service. Card (ROBOT PAYMENT) actions are only for members allowed to see card
 * checkout (flag + audience/testers + owner accounts); "card-available" answers that question without calling the service.
 * Signed out (owner Dec 12): with TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED, the same calls run under this browser's guest id after the
 * pay sheet's e-mail step; card and bank only while card is open to everyone (pro-guest.ts proGuestRows). Members: unchanged. */
export async function handleLiveBilling(request:Request,action:string){
  let who:{userId:string|null;guestId:string|null};
  try{who=await caller(action);}catch{return reply({error:"billing-unavailable"},503);}
  const {userId,guestId}=who,guest=proGuestRows(process.env);
  if(action==="card-available"||action.startsWith("card-")){
    const allowed=userId?cardCheckoutAllowed(process.env,userId):Boolean(guestId)&&guest.card;
    // bank: RESOLUTE bank transfer allowed for this member (flag only; the payment service still says whether its table is ready).
    // guestCard: signed out, and RESOLUTE card purchase without an account is open (resolute-paysheet-1209 §3). PRO never reads it.
    // proBank: Tech Phase PRO yearly by bank transfer for this member (owner, Dec 11; same audience and bank flag).
    // Signed out only (owner, Dec 12): guestBank, RESOLUTE bank transfer without an account; proGuest, PRO without logging in (on, rows).
    if(action==="card-available")return request.method==="GET"?reply({card:Boolean(userId)&&allowed,bank:Boolean(userId)&&allowed&&bankCheckoutAllowed(process.env,userId),proBank:Boolean(userId)&&allowed&&proBankCheckoutAllowed(process.env,userId),guestCard:!userId&&guestCardCheckoutAllowed(process.env),
      ...(!userId?{guestBank:guestBankCheckoutAllowed(process.env),proGuest:guest}:{})}):reply({error:"method"},405);
    if(!allowed)return reply({error:"card-disabled"},403);
  }
  // PRO bank transfer: creating an order needs the same audience (owner accounts always). Reading the member's own order and the
  // waiting one (お振込のご案内) does not: an order may still wait after the audience or flag changed.
  if(action==="bank-create"&&!(userId?proBankCheckoutAllowed(process.env,userId):Boolean(guestId)&&guest.bank))return reply({error:"bank-disabled"},403);
  const identity=userId??guestId;
  const again=action==="guest-email"&&guestId?request.clone():null;
  const response=await liveGateway({env:process.env,identity:async()=>identity})(request,action);
  // This browser's token was already used for a purchase that has since been claimed: a new token, and the address goes with it.
  if(again&&response.status===409){
    const body=await response.clone().json().catch(()=>null) as {error?:string}|null;
    if(body?.error==="guest-claimed"){const fresh=await ensureGuestId(true);return liveGateway({env:process.env,identity:async()=>fresh})(again,action);}
  }
  return response;
}
