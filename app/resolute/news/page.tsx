import type {Metadata} from 'next';
import {ClerkProvider} from '@clerk/nextjs';
import {clerkAppearance} from '@/lib/clerk-appearance';
import {membershipConfigured} from '@/lib/membership/server';
import ResoluteIdentity from '../server-identity';
import NewsScreen from './screen';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'RESOLUTE | 衝撃度チェッカー',robots:{index:false,follow:false}};
export default function Page(){if(!membershipConfigured())return <NewsScreen/>;return <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><ResoluteIdentity extra="news"/></ClerkProvider>;}
