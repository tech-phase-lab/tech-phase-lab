import { Pool } from 'pg';
import { createClerkClient } from '@clerk/backend';
import { livePaymentConfiguration } from './live-services.mjs';
import { createPaypal } from './paypal.mjs';
import { paymentStore } from './store.mjs';
import { renewalStore } from './renewal-store.mjs';
import { cardRenewalStore } from './card-renewal-store.mjs';
import { robotPaymentConfig } from './robot-payment.mjs';
import { renewalJob, renewalMailProvider } from './renewal.mjs';

// RESOLUTE renewal, one run. Run on a schedule (hourly) by the Railway cron service built from services/resolute-auto-renewal/Dockerfile.
// Two switches (owner order Dec 13):
//   RESOLUTE_CARD_AUTO_RENEWAL_ENABLED=true  card plans: ROBOT PAYMENT charges them itself; this run sends their e-mails (30 days
//                                            before, a failed charge, stopped after failures) and flags a renewal day with no notice.
//                                            The renew-by-hand e-mail for PayPal and bank transfer buyers (30 days before) runs too.
//   RESOLUTE_AUTO_RENEWAL_ENABLED=true       PayPal charging with a saved PayPal (off: PayPal Vault is not approved).
// With neither on it prints {"enabled":false} and exits 0, so the hourly run does not show as failed. Never prints values.
let pool;
try {
  const env = process.env;
  const paypalCharging = env.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true', cardRenewal = env.RESOLUTE_CARD_AUTO_RENEWAL_ENABLED === 'true';
  if (!paypalCharging && !cardRenewal) {
    console.log(JSON.stringify({ enabled: false }));
  } else {
    if (env.RESOLUTE_PAYPAL_LIVE_ENABLED !== 'true') throw Error('Live payments required');
    const config = livePaymentConfiguration(env);
    pool = new Pool({ ...config.db, max: 2, application_name: 'resolute-auto-renewal' }); pool.on('error', () => {});
    const store = paymentStore(pool, { environment: 'live' });
    const clerk = createClerkClient({ secretKey: env.RESOLUTE_PAYMENT_CLERK_SECRET_KEY });
    const card = robotPaymentConfig(env);
    if (cardRenewal && !card.storeId) throw Error('ROBOT PAYMENT store required');
    const report = await renewalJob({ store, renewals: renewalStore(pool, store, { environment: 'live' }), paypal: createPaypal(config.paypal),
      merchantId: config.paypal.merchantId, getUser: id => clerk.users.getUser(id), enabled: true, charge: paypalCharging,
      cardRenewals: cardRenewal ? cardRenewalStore(pool, store) : null, storeId: card.storeId,
      mail: renewalMailProvider({ apiKey: env.RESOLUTE_RESEND_API_KEY, from: env.RESOLUTE_MAIL_FROM }) })();
    console.log(JSON.stringify({ event: 'RESOLUTE_AUTO_RENEWAL', ...report }));
    if (report.errors || report.uncertain || report.review || report.noticeErrors || report.cardNoticeErrors) process.exitCode = 1;
  }
} catch { console.log(JSON.stringify({ error: 'AUTO_RENEWAL_UNAVAILABLE' })); process.exitCode = 1; }
finally { await pool?.end(); }
