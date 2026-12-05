import {accountContract} from './account-view.mjs';
import {accountDeletionCheck} from './account-deletion-check.mjs';
import {billingAbuse} from './abuse.mjs';
import {liveRecoveryQueue} from './live-recovery.mjs';
import {Pool} from 'pg';
import {liveConfig,createPaypal} from './paypal.mjs';
import {liveDatabaseConfig} from './database-config.mjs';
import {liveMember} from './live-http.mjs';
import {billingStore} from './store.mjs';
import {checkoutService} from './checkout.mjs';
import {reconciliationService} from './settlement.mjs';
import {webhookService} from './webhook.mjs';
import {cardWiring} from './card-wiring.mjs';
import {clerkUsers,signupMailProvider,signupMailWorker} from './signup-mail.mjs';
export function liveRuntime(env){
 let cached,pool;
 return {
  services(){
   if(cached)return cached;
   const config=liveConfig(env);pool=new Pool(liveDatabaseConfig(env));
   const store=billingStore(pool,'live'),paypal=createPaypal(config);
   const reconciliation=reconciliationService({store,paypal,plans:config.plans});
   const card=cardWiring({env,pool,store,mode:'live',termsVersion:'pro-live-v1'});
   cached={card,accountDeletionCheck:userId=>accountDeletionCheck({store,paypal,plans:config.plans},userId),accountContract:userId=>accountContract({store,paypal,plans:config.plans,card},userId),store,reconciliation,abuse:billingAbuse(pool),recoveryQueue:liveRecoveryQueue(pool),checkout:checkoutService({store,paypal,termsVersion:'pro-live-v1'}),webhook:webhookService({store,paypal,reconciliation,allowedUser:liveMember})};return cached;
  },
  /** PRO signup confirmation email, one run (server.mjs runs it every few minutes). Off unless TECH_PHASE_SIGNUP_MAIL_ENABLED is
   * exactly "true"; then it needs TECH_PHASE_CLERK_SECRET_KEY (production Clerk), TECH_PHASE_RESEND_API_KEY, TECH_PHASE_MAIL_FROM,
   * TECH_PHASE_MAIL_PUBLIC_ORIGIN and db/tech-phase/015 applied. */
  signupMail:env.TECH_PHASE_SIGNUP_MAIL_ENABLED==='true'?async function(){
   this.services();
   const origin=new URL(env.TECH_PHASE_MAIL_PUBLIC_ORIGIN??'');
   if(origin.protocol!=='https:'||origin.origin!==env.TECH_PHASE_MAIL_PUBLIC_ORIGIN)throw Error('Public origin required');
   return signupMailWorker({pool,mode:'live',enabled:true,origin:origin.origin,getUser:clerkUsers({secretKey:env.TECH_PHASE_CLERK_SECRET_KEY}),
    provider:signupMailProvider({apiKey:env.TECH_PHASE_RESEND_API_KEY,from:env.TECH_PHASE_MAIL_FROM})})();
  }:null,
  async close(){await pool?.end();}
 };
}
