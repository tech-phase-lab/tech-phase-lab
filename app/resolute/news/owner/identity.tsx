"use client";
import {useAuth} from '@clerk/nextjs';
import OwnerScreen from './screen';
/** The owner page with Clerk's getToken: every save refreshes the session token first (lib/resolute/owner-save.ts ownerPost). */
export default function OwnerIdentity({edit}:{edit:string|null}){const {getToken}=useAuth();return <OwnerScreen edit={edit} getToken={getToken}/>;}
