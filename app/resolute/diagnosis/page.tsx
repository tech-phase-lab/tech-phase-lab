import {ClerkProvider} from '@clerk/nextjs';
import {clerkAppearance} from '@/lib/clerk-appearance';
import {membershipConfigured} from '@/lib/membership/server';
import ResoluteIdentity from '../server-identity';
import DiagnosisScreen from '../screen';
// audit-fixes-1208 B5: the tab names the page (it said only 「Tech Phase Research」).
export const metadata={title:'RESOLUTE | 投資ルール診断'};
export const dynamic='force-dynamic';
export default function Page(){if(!membershipConfigured())return <DiagnosisScreen/>;return <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><ResoluteIdentity/></ClerkProvider>;}
