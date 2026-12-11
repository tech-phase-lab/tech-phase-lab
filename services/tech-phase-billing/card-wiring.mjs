import {cardStore} from './card-store.mjs';
import {cardService} from './card.mjs';
import {bankService,bankStore} from './bank.mjs';
import {parseKickback,robotPaymentApi,robotPaymentConfig} from './robot-payment.mjs';
/** null while ROBOT_PAYMENT_ENABLED is off: then nothing card-related runs and no 014 column is read. bank: PRO yearly by bank
 * transfer (018); it answers BANK_DISABLED until its flag is on and 018 is applied. */
export function cardWiring({env,pool,store,mode,termsVersion,fetcher=fetch,now=Date.now}){
 const config=robotPaymentConfig(env);
 if(!config.enabled)return null;
 const cards=cardStore(pool,mode),service=cardService({cards,store,config,api:robotPaymentApi(config,env,fetcher),termsVersion,now});
 const bank=bankService({bank:bankStore(pool,mode),store,config,termsVersion,now});
 return {config,cards,service,bank,
  async owns(userId,id){return Boolean(await cards.get(userId,id));},
  releaseUnpaid:userId=>cards.releaseUnpaid(userId),
  // A バンクチェック notice (ap=BANK 受付 / ap=BAN_SAL 入金) for a P code is a PRO bank order; everything else is the card contract.
  async kickback(kind,query){
   let k=null;try{k=parseKickback(kind,new URLSearchParams(query));}catch{/* the card service refuses it the same way */}
   if(k?.method==='bank'&&k.order.line==='P')return bank.kickback(k);
   return service.kickback(kind,query);
  }};
}
