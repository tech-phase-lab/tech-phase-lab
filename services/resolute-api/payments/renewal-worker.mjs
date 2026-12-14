import { Pool } from 'pg';
import { createClerkClient } from '@clerk/backend';
import { livePaymentConfiguration } from './live-services.mjs';
import { createPaypal } from './paypal.mjs';
import { paymentStore } from './store.mjs';
import { renewalStore } from './renewal-store.mjs';
import { cardRenewalStore } from './card-renewal-store.mjs';
import { robotPaymentConfig } from './robot-payment.mjs';
import { renewalJob, renewalMailProvider } from './renewal.mjs';
import { monitorAlert } from './monitor-alert.mjs';

// RESOLUTE renewal, one run. Run on a schedule (hourly) by the Railway cron service built from services/resolute-auto-renewal/Dockerfile.
// The renewal e-mails go out whatever the charging switches say (audit resolute-promise-1213 #2): the 30-days-before notice for
// PayPal, bank transfer and guest buyers (renew if they wish), and the card plans' e-mails (30 days before, a failed charge,
// stopped after failures) for every card plan already registered with ROBOT PAYMENT. Charging stays behind its switches:
//   RESOLUTE_CARD_AUTO_RENEWAL_ENABLED=true  new card purchases register ROBOT PAYMENT's yearly billing (engine.mjs); ROBOT PAYMENT
//                                            charges by itself, so this run never charges a card.
//   RESOLUTE_AUTO_RENEWAL_ENABLED=true       PayPal charging with a saved PayPal (off: PayPal Vault is not approved).
// Outside live payments (RESOLUTE_PAYPAL_LIVE_ENABLED not true) it prints {"enabled":false} and exits 0. Never prints values.
let pool;
try {
  const env = process.env;
  const paypalCharging = env.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true', cardRenewal = env.RESOLUTE_CARD_AUTO_RENEWAL_ENABLED === 'true';
  if (env.RESOLUTE_PAYPAL_LIVE_ENABLED !== 'true') {
    console.log(JSON.stringify({ enabled: false }));
  } else {
    const config = livePaymentConfiguration(env);
    pool = new Pool({ ...config.db, max: 2, application_name: 'resolute-auto-renewal' }); pool.on('error', () => {});
    const store = paymentStore(pool, { environment: 'live' });
    const clerk = createClerkClient({ secretKey: env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY });
    const card = robotPaymentConfig(env);
    if (cardRenewal && !card.storeId) throw Error('ROBOT PAYMENT store required');
    // Card plans registered while the switch was on keep being billed by ROBOT PAYMENT, so their e-mails go whenever the store is known.
    const report = await renewalJob({ store, renewals: renewalStore(pool, store, { environment: 'live' }), paypal: createPaypal(config.paypal),
      merchantId: config.paypal.merchantId, getUser: id => clerk.users.getUser(id), enabled: true, charge: paypalCharging,
      cardRenewals: card.storeId ? cardRenewalStore(pool, store) : null, storeId: card.storeId,
      mail: renewalMailProvider({ apiKey: env.RESOLUTE_RESEND_API_KEY, from: env.RESOLUTE_MAIL_FROM }) })();
    console.log(JSON.stringify({ event: 'RESOLUTE_AUTO_RENEWAL', cardRenewal, ...report }));
    if (report.errors || report.uncertain || report.review || report.noticeErrors || report.cardNoticeErrors) process.exitCode = 1;
  }
} catch {
  console.log(JSON.stringify({ error: 'AUTO_RENEWAL_UNAVAILABLE' })); process.exitCode = 1;
  // Dec 14 (owner): the whole run failing reaches the owner's phone (monitor-alert.mjs). One customer's failed charge or e-mail (the
  // report's counts above) does not. Only for live payments: the switch-off run never gets here.
  if (process.env.RESOLUTE_PAYPAL_LIVE_ENABLED === 'true') await monitorAlert({ job: 'resolute-payments' }).report('renewal-job-failed');
}
finally { await pool?.end(); }
