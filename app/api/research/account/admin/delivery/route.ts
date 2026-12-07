import {ownerIdentity,reply,accountError} from '@/lib/account/server';
import {deliveryView} from '@/lib/account/delivery';
import {bounded} from '@/services/tech-phase-billing/transport.mjs';
export const dynamic='force-dynamic';
export async function GET(){try{
 await ownerIdentity();
 try{
  const url=new URL(process.env.RESEARCH_MONITOR_URL??'');
  if(url.protocol!=='https:'||url.username||url.password)throw Error();
  url.pathname=url.pathname.replace(/\/$/,'')+'/health';url.search='';url.hash='';
  // The monitor's /health needs the server token since Dec 7 (owner): the same Bearer scheme as every other server read.
  const token=process.env.RESEARCH_MONITOR_TOKEN;
  if(!token)throw Error();
  const result=await fetch(url,{cache:'no-store',redirect:'error',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
  if(!result.ok){await result.body?.cancel();throw Error();}
  const state=JSON.parse((await bounded(result.body,524288,'UPSTREAM_BODY_LIMIT'))?.toString('utf8')||'null');
  if(!state||typeof state!=='object')throw Error();
  return reply(deliveryView(state));
 }catch{return reply({...deliveryView({}),verification:'unavailable'});}
}catch(e){return accountError(e);}}
