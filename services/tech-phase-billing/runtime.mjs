import { sandboxMemberAllowed } from './access.mjs';
import { Pool } from 'pg';
import { sandboxConfig, createPaypal } from './paypal.mjs';
import { sandboxDatabaseConfig } from './database-config.mjs';
import { billingStore } from './store.mjs';
import { checkoutService } from './checkout.mjs';
import { reconciliationService } from './settlement.mjs';
import { webhookService } from './webhook.mjs';
import { cardStore } from './card-store.mjs';
import { cardCheckoutService, cardSalesEnabled, cardCurrencies, cardNotificationsEnabled, contractReconciler } from './card-checkout.mjs';
import { cardWebhook } from './card-webhook.mjs';
import { accountContract } from './account-view.mjs';
export function billingRuntime(env,ownerId) {
  let cached,pool;
  return {
    services() {
      if(cached)return cached;
      const config=sandboxConfig(env);
      pool=new Pool(sandboxDatabaseConfig(env));
      const store=billingStore(pool),paypal=createPaypal(config);
      const reconciliation=reconciliationService({store,paypal,plans:config.plans});
      const cards=cardStore(pool),card=cardCheckoutService({store,cards,paypal,termsVersion:'sandbox-v1',enabled:()=>cardSalesEnabled(env),currencies:()=>cardCurrencies(env)});
      cached={accountContract:userId=>accountContract({store,paypal,plans:config.plans,cards},userId),store,reconciliation,cards,card,reconcile:contractReconciler({store,reconciliation,card}),checkout:checkoutService({store,paypal,cards,termsVersion:'sandbox-v1'}),webhook:webhookService({store,paypal,reconciliation,ownerId,cards,allowedUser:userId=>sandboxMemberAllowed(env,ownerId,userId),
        card:cardNotificationsEnabled(env)?cardWebhook({store,cards,paypal,allowedUser:userId=>sandboxMemberAllowed(env,ownerId,userId)}):null})};
      return cached;
    },
    async close(){await pool?.end();}
  };
}
