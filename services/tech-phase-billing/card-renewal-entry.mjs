import { Pool } from 'pg';
import { liveConfig, sandboxConfig, createPaypal } from './paypal.mjs';
import { liveDatabaseConfig, sandboxDatabaseConfig } from './database-config.mjs';
import { billingStore } from './store.mjs';
import { cardStore } from './card-store.mjs';
import { cardRenewalsEnabled } from './card-checkout.mjs';
import { cardRenewalJob } from './card-renewal.mjs';
import { cardNotifier, clerkUsers, resendMail } from './card-mail.mjs';

// Tech Phase PRO card renewals, one run. Intended as a Railway cron service on the billing image with the start command
// `node card-renewal-entry.mjs`, every 10 minutes (a renewal is charged within minutes after the paid period ends).
// Inert unless TECH_PHASE_CARD_RENEWALS_ENABLED=true (owner approval): it prints {"enabled":false} and exits 0.
// Live: the same runtime/branch fence as the live API service. Prints counts only: never ids, users, amounts or values.
export async function runCardRenewals(env, { log = console.log } = {}) {
  if (!cardRenewalsEnabled(env)) { log(JSON.stringify({ event: 'TECH_PHASE_CARD_RENEWALS', enabled: false })); return 0; }
  let pool;
  try {
    const live = env.TECH_PHASE_PAYPAL_ENV === 'live';
    if (live && (env.TECH_PHASE_BILLING_RUNTIME !== 'railway-live' || !env.TECH_PHASE_BILLING_LIVE_BRANCH || env.RAILWAY_GIT_BRANCH !== env.TECH_PHASE_BILLING_LIVE_BRANCH)) throw Error('fence');
    if (!live && (env.TECH_PHASE_BILLING_RUNTIME !== 'railway-sandbox' || env.RAILWAY_GIT_BRANCH !== 'codex/research-preview')) throw Error('fence');
    const config = live ? liveConfig(env) : sandboxConfig(env), mode = live ? 'live' : 'sandbox';
    pool = new Pool(live ? liveDatabaseConfig(env) : sandboxDatabaseConfig(env)); pool.on('error', () => {});
    const store = billingStore(pool, mode), cards = cardStore(pool, mode);
    // Mail is optional: without the keys every notice is recorded as skipped (and shown in the run's counts).
    let notify = null;
    if (env.TECH_PHASE_CARD_MAIL_ENABLED === 'true') notify = cardNotifier({ cards, getUser: clerkUsers(env.TECH_PHASE_CLERK_SECRET_KEY),
      send: resendMail({ apiKey: env.TECH_PHASE_RESEND_API_KEY, from: env.TECH_PHASE_MAIL_FROM }) });
    const report = await cardRenewalJob({ store, cards, paypal: createPaypal(config), notify, enabled: true })();
    log(JSON.stringify({ event: 'TECH_PHASE_CARD_RENEWALS', environment: mode, ...report }));
    return report.errors || report.uncertain || report.review || report.noticeErrors || report.tokenErrors ? 1 : 0;
  } catch { log(JSON.stringify({ event: 'TECH_PHASE_CARD_RENEWALS_FAILED' })); return 1; }
  finally { await pool?.end().catch(() => {}); }
}
if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await runCardRenewals(process.env);
