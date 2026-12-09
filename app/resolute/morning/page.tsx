import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkAppearance } from "@/lib/clerk-appearance";
import { membershipConfigured } from "@/lib/membership/server";
import ResoluteIdentity from "../server-identity";
import NotificationScreen from "../notifications-screen";
export const metadata:Metadata={title:"RESOLUTE | 翌朝のひとこと",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
export default function Page(){
 if(!membershipConfigured())return <NotificationScreen mode="morning"/>;
 return <ClerkProvider appearance={clerkAppearance} signInUrl="/research/account" signUpUrl="/research/account/sign-up"><ResoluteIdentity notification="morning"/></ClerkProvider>;
}
