import {auth} from '@clerk/nextjs/server';
import {ClerkProvider} from '@clerk/nextjs';
import {clerkAppearance} from '@/lib/clerk-appearance';
import {membershipConfigured} from '@/lib/membership/server';
import {isOwnerAccount} from '@/lib/membership/entitlements';
import OwnerIdentity from './identity';
import {editTarget} from '@/lib/resolute/shock-picks';
export const dynamic='force-dynamic';
export const metadata={title:'RESOLUTE | Shock Gauge owner controls',robots:{index:false,follow:false}};
/** Owner accounts only. `?edit=<story id>` (the morning mail's 「このニュースを直す」) opens just that story.
 * ClerkProvider (owner, Dec 1): it keeps the 60-second session cookie fresh while the page is open; without it every save after the
 * first minute reached the API signed out (401) — lib/resolute/owner-save.ts. */
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){if(!membershipConfigured())return <p>ログインを確認できません</p>;const {userId}=await auth();if(!isOwnerAccount(userId))return <p>オーナー専用です <a href="/research/account">ログイン</a></p>;const edit=editTarget((await searchParams).edit);return <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><OwnerIdentity edit={edit}/></ClerkProvider>;}
