import {accountIdentity,reply,accountError,input} from '@/lib/account/server';
import {deletionPorts} from '@/lib/account/deletion-runtime';
import {deletionEligibility,deleteOwnAccount} from '@/lib/account/self-deletion';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=120;
// Self-service account deletion (owner request, Nov 30). GET: what deleting would do and whether it can run now.
// DELETE (same-origin JSON {confirm:"delete-my-account"}): runs it (lib/account/self-deletion.ts).
// Protected accounts (the two owner accounts and the HQ audit account) are always refused.
const affectedData=['profile','saved-research-and-notes','watchlists','notification-subscriptions','questions-and-reactions','resolute-personal-settings'];
const retainedData=['necessary-payment-and-security-records'];
export async function GET(){
 try{
  const id=await accountIdentity();
  return reply({...await deletionEligibility(id,deletionPorts(id)),affectedData,retainedData});
 }catch(e){return accountError(e);}
}
export async function DELETE(request:Request){
 try{
  const body=await input(request);
  const id=await accountIdentity();
  const result=await deleteOwnAccount(id,body?.confirm,deletionPorts(id));
  return reply(result.body,result.status);
 }catch(e){return accountError(e);}
}
