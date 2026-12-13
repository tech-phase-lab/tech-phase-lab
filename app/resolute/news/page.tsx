import type {Metadata} from 'next';
import {ClerkProvider} from '@clerk/nextjs';
import {clerkAppearance} from '@/lib/clerk-appearance';
import {membershipConfigured} from '@/lib/membership/server';
import ResoluteIdentity from '../server-identity';
import {loadThermometerSnapshot} from '@/lib/resolute/thermometer-server';
import NewsScreen from './screen';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'RESOLUTE | 衝撃度チェッカー',robots:{index:false,follow:false}};
// The market gauge snapshot: 今日やること reads the same day as the home card (owner, Dec 13).
export default async function Page(){const snapshot=await loadThermometerSnapshot();if(!membershipConfigured())return <NewsScreen snapshot={snapshot}/>;return <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><ResoluteIdentity extra="news" thermometerSnapshot={snapshot}/></ClerkProvider>;}
