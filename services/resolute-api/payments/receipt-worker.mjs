import { Pool } from 'pg';
import { createClerkClient } from '@clerk/backend';
import { resoluteDatabaseConfig } from '../../../lib/resolute/database-config.ts';
import { createPaypal, livePaypalConfig } from './paypal.mjs';
import { recoveryTokens } from './recovery.mjs';
import { receiptProvider, receiptWorker } from './receipt-mail.mjs';
import { memberReceiptWorker } from './member-receipt-mail.mjs';
import { bankNoticeWorker } from './bank-notice-mail.mjs';
import { robotPaymentConfig } from './robot-payment.mjs';

// Explicit operator command only. Never run by app startup or a configured cron here.
// Members' purchase confirmation (member-receipt-mail.mjs) runs in the same job, after the guest receipts, only while
// RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED is exactly "true" (needs db/resolute/034 and RESOLUTE_PAYMENT_CLERK_SECRET_KEY).
// A member-side failure never stops the guest receipts; it is reported under "member" and fails the run.
let pool;
try {
  const env=process.env;
  if(env.RESOLUTE_GUEST_RECEIPT_DELIVERY_ENABLED!=='true') {
    console.log(JSON.stringify({enabled:false}));process.exitCode=1;
  }else{
    if(env.RESOLUTE_PAYPAL_LIVE_ENABLED!=='true'||env.RESOLUTE_GUEST_CHECKOUT_ENABLED!=='true')throw Error('Receipt prerequisites required');
    const key=env.RESOLUTE_GUEST_RECOVERY_KEY_HEX;
    if([env.RESOLUTE_PROTECTION_KEY_HEX,env.RESOLUTE_MAIL_STOP_KEY_HEX,env.RESOLUTE_API_SERVICE_TOKEN].includes(key))throw Error('Dedicated key required');
    const tokens=recoveryTokens(key),paypalConfig=livePaypalConfig(env);
    const config=resoluteDatabaseConfig(env.RESOLUTE_GUEST_RECEIPT_DB_URL);
    if(new URL(config.connectionString).username!=='resolute_guest_mail_sender')throw Error('Scoped sender required');
    const origin=new URL(env.RESOLUTE_MAIL_PUBLIC_ORIGIN??'');
    if(origin.protocol!=='https:'||origin.origin!==env.RESOLUTE_MAIL_PUBLIC_ORIGIN)throw Error('Public origin required');
    const provider=receiptProvider({apiKey:env.RESOLUTE_RESEND_API_KEY,from:env.RESOLUTE_MAIL_FROM});
    pool=new Pool({...config,max:2});pool.on('error',()=>{});
    const report=await receiptWorker({pool,paypal:createPaypal(paypalConfig),provider,tokens,origin:origin.origin,merchantId:paypalConfig.merchantId,enabled:true,
      // The guest receipt of a card order names ROBOT PAYMENT's stop form (its store id) for the yearly renewal (owner order Dec 13).
      storeId:robotPaymentConfig(env).storeId})();
    let member=null;
    if(env.RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED==='true') {
      try {
        if(!(env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY??'').startsWith('sk_live_'))throw Error('Production Clerk key required');
        const clerk=createClerkClient({secretKey:env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY});
        member=await memberReceiptWorker({pool,provider,getUser:id=>clerk.users.getUser(id),origin:origin.origin,enabled:true})();
        // 「お振り込みは不要になりました」 for a cancelled bank order (bank-notice-mail.mjs; nothing to do until db/resolute/036 is applied).
        try{member.bankNotice=await bankNoticeWorker({pool,provider,getUser:id=>clerk.users.getUser(id),origin:origin.origin,enabled:true})();}
        catch{member.bankNotice={error:'BANK_NOTICE_UNAVAILABLE'};}
      }catch{member={error:'MEMBER_RECEIPT_UNAVAILABLE'};}
    }
    console.log(JSON.stringify(member?{...report,member}:report));
    if(report.errors||report.uncertain||report.needsReview)process.exitCode=1;
    if(member&&(member.error||member.errors||member.uncertain||member.needsReview))process.exitCode=1;
    if(member?.bankNotice&&(member.bankNotice.error||member.bankNotice.errors||member.bankNotice.uncertain||member.bankNotice.needsReview))process.exitCode=1;
  }
}catch{console.log(JSON.stringify({error:'RECEIPT_WORKER_UNAVAILABLE'}));process.exitCode=1;}
finally{await pool?.end();}
