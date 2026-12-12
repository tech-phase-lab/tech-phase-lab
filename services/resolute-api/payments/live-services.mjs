/** Lazy factory: live credentials and database are opened only behind the live gate. */
import { recoveryTokens } from './recovery.mjs';
import { Pool } from 'pg';
import { createClerkClient } from '@clerk/backend';
import { resoluteDatabaseConfig } from '../../../lib/resolute/database-config.ts';
import { livePaypalConfig, createPaypal } from './paypal.mjs';
import { paymentStore } from './store.mjs';
import { paymentEngine } from './engine.mjs';
import { createLiveEntitlementReader } from './live-entitlements.mjs';
import { renewalStore } from './renewal-store.mjs';
import { robotPaymentApi, robotPaymentConfig } from './robot-payment.mjs';
import { cardRenewalStore } from './card-renewal-store.mjs';

export function livePaymentConfiguration(env) {
  const paypal=livePaypalConfig(env);
  const db=resoluteDatabaseConfig(env.RESOLUTE_PAYMENT_LIVE_DB_URL);
  if (new URL(db.connectionString).username !== 'resolute_payment_live_writer' ||
      env.RESOLUTE_ENTITLEMENT_SOURCE !== 'live' || !env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY) throw Error('Live payment configuration unavailable');
  return {paypal,db};
}
export function createLivePaymentServices(env) {
  const config=livePaymentConfiguration(env);
  const recovery=env.RESOLUTE_GUEST_CHECKOUT_ENABLED === 'true' ? recoveryTokens(env.RESOLUTE_GUEST_RECOVERY_KEY_HEX) : null;
  if(recovery && [env.RESOLUTE_PROTECTION_KEY_HEX,env.RESOLUTE_MAIL_STOP_KEY_HEX,env.RESOLUTE_API_SERVICE_TOKEN].includes(env.RESOLUTE_GUEST_RECOVERY_KEY_HEX)) throw Error('Dedicated recovery key required');
  const pool=new Pool({...config.db,max:4,application_name:'resolute-payment-live'});
  pool.on('error',()=>{});
  const store=paymentStore(pool,{environment:'live'}), paypal=createPaypal(config.paypal);
  // Needs db/resolute/025_auto_renewal.sql. Off (the default) = no order asks PayPal to save a payment method.
  const renewals=renewalStore(pool,store,{environment:'live'});
  const clerk=createClerkClient({secretKey:env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY});
  // Guest checkout remains off until migration, receipt sender configuration and live acceptance are ready.
  return {store, access:createLiveEntitlementReader(pool), close:()=>pool.end(),
    engine:paymentEngine({store,paypal,recovery,environment:'live',merchantId:config.paypal.merchantId,
      getUser:id=>clerk.users.getUser(id), allowGuest:()=>env.RESOLUTE_GUEST_CHECKOUT_ENABLED === 'true', canCharge:()=>env.RESOLUTE_LIVE_SALES_ENABLED === 'true',
      renewals, autoRenewal:()=>env.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true',
      // ROBOT PAYMENT card orders: off unless ROBOT_PAYMENT_ENABLED=true and ROBOT_PAYMENT_STORE_ID are set on this service.
      card:robotPaymentConfig(env),
      // RESOLUTE bought by card renews yearly by ROBOT PAYMENT's automatic billing (owner order Dec 13): its own switch, separate from
      // PayPal's RESOLUTE_AUTO_RENEWAL_ENABLED (which stays off). Needs db/resolute/041_card_renewal.sql.
      cardRenewals:cardRenewalStore(pool,store), cardAutoRenewal:()=>env.RESOLUTE_CARD_AUTO_RENEWAL_ENABLED === 'true',
      // Stopping a card renewal: ROBOT PAYMENT's stop API only with ROBOT_PAYMENT_API_TRANSPORT set; otherwise its stop form.
      cardApi:robotPaymentApi(robotPaymentConfig(env),env),
      // Member purchase confirmation email: the thanks page names the address only while delivery is on (same flag as
      // services/resolute-api/payments/receipt-worker.mjs; set it on both services together).
      memberReceipts:()=>env.RESOLUTE_MEMBER_RECEIPT_DELIVERY_ENABLED === 'true'})};
}
