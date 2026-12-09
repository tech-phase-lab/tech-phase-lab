import "server-only";
import {auth} from "@clerk/nextjs/server";
import {liveGateway} from "@/services/tech-phase-billing/live-transport.mjs";
import {bankCheckoutAllowed,cardCheckoutAllowed,guestCardCheckoutAllowed} from "./card-payment";
const gateway=liveGateway({env:process.env,identity:async()=>(await auth()).userId});
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
/** PayPal actions go straight to the billing service. Card (ROBOT PAYMENT) actions are only for members allowed to see card
 * checkout (flag + audience/testers + owner accounts); "card-available" answers that question without calling the service. */
export async function handleLiveBilling(request:Request,action:string){
  if(action==="card-available"||action.startsWith("card-")){
    let userId:string|null=null;
    try{userId=(await auth()).userId;}catch{return reply({error:"billing-unavailable"},503);}
    const allowed=cardCheckoutAllowed(process.env,userId);
    // bank: RESOLUTE bank transfer allowed for this member (flag only; the payment service still says whether its table is ready).
    // guestCard: signed out, and RESOLUTE card purchase without an account is open (resolute-paysheet-1209 §3). PRO never reads it.
    if(action==="card-available")return request.method==="GET"?reply({card:allowed,bank:allowed&&bankCheckoutAllowed(process.env,userId),guestCard:!userId&&guestCardCheckoutAllowed(process.env)}):reply({error:"method"},405);
    if(!allowed)return reply({error:"card-disabled"},403);
  }
  return gateway(request,action);
}
