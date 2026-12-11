import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID,previewPlan} from '../membership/entitlements.ts';

/** The owner viewing the site as FREE (アカウント → 表示モード → FREE): the production owner on production, and the development owner on
 * the preview deployment (the only places that switch can be used; api/research/member/preview). In that view every RESOLUTE screen
 * treats the owner as a member who has not bought RESOLUTE (owner, Dec 11: the purchase page shows the normal purchase button, never
 * 「購入済み」). Only pass a Clerk-authenticated ID and private metadata read on the server.
 * This can only remove access for a preview, never grant owner or purchase access. */
export function isOwnerFreePreview(userId:string,metadata:Record<string,unknown>,environment:string|undefined,now=Date.now()) {
 const ownerHere=(environment==='production'&&userId===PRODUCTION_OWNER_ACCOUNT_ID)||(environment==='preview'&&userId===OWNER_ACCOUNT_ID);
 return ownerHere&&previewPlan(metadata,true,'preview',now)==='free';
}
