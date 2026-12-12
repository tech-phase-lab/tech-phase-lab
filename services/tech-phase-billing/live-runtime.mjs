import {accountContract} from './account-view.mjs';
import {accountDeletionCheck} from './account-deletion-check.mjs';
import {billingAbuse} from './abuse.mjs';
import {liveRecoveryQueue} from './live-recovery.mjs';
import {Pool} from 'pg';
import {liveConfig,createPaypal} from './paypal.mjs';
import {liveDatabaseConfig} from './database-config.mjs';
import {liveGuest,liveMember} from './live-http.mjs';
import {guestMailWorker,guestStore} from './guest.mjs';
import {billingStore} from './store.mjs';
import {proBuyerList} from './buyer-list.mjs';
import {checkoutService} from './checkout.mjs';
import {reconciliationService} from './settlement.mjs';
import {webhookService} from './webhook.mjs';
import {cardWiring} from './card-wiring.mjs';
import {robotPaymentConfig} from './robot-payment.mjs';
import {cardPaymentMailWorker,clerkUsers,proBankNoticeWorker,proRenewalMailWorker,signupMailProvider,signupMailWorker} from './signup-mail.mjs';
export function liveRuntime(env){
 let cached,pool;
 return {
  services(){
   if(cached)return cached;
   const config=liveConfig(env);pool=new Pool(liveDatabaseConfig(env));
   const store=billingStore(pool,'live',{cardGrace:robotPaymentConfig(env).enabled}),paypal=createPaypal(config);
   const reconciliation=reconciliationService({store,paypal,plans:config.plans});
   const card=cardWiring({env,pool,store,mode:'live',termsVersion:'pro-live-v1'});
   // PRO without logging in (owner Dec 12): guest buyers and their claim links (020). Answers GUEST_DISABLED until 020 is applied.
   const guests=guestStore(pool,'live');
   cached={card,guests,buyers:()=>proBuyerList(pool),accountDeletionCheck:userId=>accountDeletionCheck({store,paypal,plans:config.plans,bankWaiting:card?.bank?async id=>(await card.bank.pending(id)).orderId:null},userId),accountContract:userId=>accountContract({store,paypal,plans:config.plans,card},userId),store,reconciliation,abuse:billingAbuse(pool),recoveryQueue:liveRecoveryQueue(pool),checkout:checkoutService({store,paypal,termsVersion:'pro-live-v1'}),// A guest's PayPal subscription is reconciled like a member's (its PRO stays unused until claimed).
   webhook:webhookService({store,paypal,reconciliation,allowedUser:id=>liveMember(id)||liveGuest(id)})};return cached;
  },
  /** PRO signup confirmation email, one run (server.mjs runs it every few minutes). Off unless TECH_PHASE_SIGNUP_MAIL_ENABLED is
   * exactly "true"; then it needs TECH_PHASE_CLERK_SECRET_KEY (production Clerk), TECH_PHASE_RESEND_API_KEY, TECH_PHASE_MAIL_FROM,
   * TECH_PHASE_MAIL_PUBLIC_ORIGIN and db/tech-phase/015 applied (016 for the card payment emails). */
  signupMail:env.TECH_PHASE_SIGNUP_MAIL_ENABLED==='true'?async function(){
   this.services();
   const origin=new URL(env.TECH_PHASE_MAIL_PUBLIC_ORIGIN??'');
   if(origin.protocol!=='https:'||origin.origin!==env.TECH_PHASE_MAIL_PUBLIC_ORIGIN)throw Error('Public origin required');
   const mail={pool,mode:'live',enabled:true,origin:origin.origin,getUser:clerkUsers({secretKey:env.TECH_PHASE_CLERK_SECRET_KEY}),
    provider:signupMailProvider({apiKey:env.TECH_PHASE_RESEND_API_KEY,from:env.TECH_PHASE_MAIL_FROM})};
   const report=await signupMailWorker(mail)();
   // Renewal reminders for a bank-paid PRO year (~30 and ~7 days before it ends; owner Dec 11). Same flag; inert until 019 is applied.
   // Runs whatever the card flag says: a bank-paid member may renew by PayPal too.
   let renewal;try{renewal=await proRenewalMailWorker(mail)();}catch{renewal={error:'PRO_RENEWAL_MAIL_UNAVAILABLE'};}
   // The guest buyer's one mail with the claim link (guest.mjs, owner Dec 12). Same flag; inert until 020 is applied. Runs whatever the
   // card flag says (a guest may have paid by PayPal).
   let guest;try{guest=await guestMailWorker({...mail,guests:cached.guests})();}catch{guest={error:'PRO_GUEST_MAIL_UNAVAILABLE'};}
   // Card payment emails (failed charge / PRO stopped), same flag; only while card payments are on. Needs db/tech-phase/016.
   if(!robotPaymentConfig(env).enabled)return {...report,renewal,guest};
   let card;try{card=await cardPaymentMailWorker(mail)();}catch{card={error:'CARD_PAYMENT_MAIL_UNAVAILABLE'};}
   // 「お振り込みは不要になりました」 for a PRO bank order cancelled by another purchase (018). Same flag; inert until 018 is applied.
   let bank;try{bank=await proBankNoticeWorker(mail)();}catch{bank={error:'PRO_BANK_NOTICE_UNAVAILABLE'};}
   return {...report,card,bank,renewal,guest};
  }:null,
  async close(){await pool?.end();}
 };
}
