import {cardStore} from './card-store.mjs';
import {cardService} from './card.mjs';
import {robotPaymentApi,robotPaymentConfig} from './robot-payment.mjs';
/** null while ROBOT_PAYMENT_ENABLED is off: then nothing card-related runs and no 014 column is read. */
export function cardWiring({env,pool,store,mode,termsVersion,fetcher=fetch,now=Date.now}){
 const config=robotPaymentConfig(env);
 if(!config.enabled)return null;
 const cards=cardStore(pool,mode),service=cardService({cards,store,config,api:robotPaymentApi(config,env,fetcher),termsVersion,now});
 return {config,cards,service,
  async owns(userId,id){return Boolean(await cards.get(userId,id));},
  releaseUnpaid:userId=>cards.releaseUnpaid(userId),
  kickback:(kind,query)=>service.kickback(kind,query)};
}
