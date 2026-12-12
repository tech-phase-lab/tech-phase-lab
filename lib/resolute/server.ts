import "server-only";
import {auth,clerkClient} from '@clerk/nextjs/server';
import {isOwnerAccount} from '../membership/entitlements';
import {isOwnerFreePreview} from './owner-free-preview';
import {resolveResoluteEntitlements} from './entitlements';
import { fetchResoluteEntitlements } from "./transport";

/** Is this verified session the owner viewing the site as FREE? Reads the owner's private metadata only for the owner accounts. */
export async function ownerFreeViewFor(userId:string|null|undefined) {
  if(!userId||!isOwnerAccount(userId)) return false;
  const user=await (await clerkClient()).users.getUser(userId);
  return isOwnerFreePreview(userId,user.privateMetadata,process.env.VERCEL_ENV);
}
/** Vercel forwards a server-obtained session JWT, never a browser-selected ID. `freeView`: already known for this session (saves a read). */
export async function getResoluteEntitlementsForSession(token: string, freeView?: boolean) {
  // The owner viewing as FREE: no RESOLUTE purchase, as a FREE member who has not bought it.
  if(freeView ?? await ownerFreeViewFor((await auth()).userId))
    return resolveResoluteEntitlements([],new Date().toISOString());
  return fetchResoluteEntitlements(token, process.env.RESOLUTE_API_URL,
    process.env.RESOLUTE_API_SERVICE_TOKEN);
}
