"use client";
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useKnownSignedOut} from '../identity-state';
import {thermometerNeedsReload,type ThermometerSnapshot} from '@/lib/resolute/thermometer-view';

/** Waits before each new ask of the server for the gauge snapshot (ms). */
export const THERMOMETER_RELOAD_DELAYS_MS=[400,2000,6000] as const;

/** The home drawn without a gauge snapshot (owner, Dec 14: back from 衝撃度チェッカー, 「TP大型株100」 stayed at 「準備中」 for good).
 * The server leaves the snapshot out when the sign-in cookie is still refreshing on that request, and nothing asked again. Once
 * sign-in has loaded (and only when signed in), the page is asked again a few times, unless this tab still holds a snapshot that
 * has not expired. */
export function useThermometerReload(server:ThermometerSnapshot|undefined,kept:ThermometerSnapshot|undefined,identityReady:boolean){
 const router=useRouter(),signedOut=useKnownSignedOut(),[tries,setTries]=useState(0);
 useEffect(()=>{
  if(!identityReady||signedOut||tries>=THERMOMETER_RELOAD_DELAYS_MS.length||!thermometerNeedsReload(server,kept,Date.now()))return;
  const timer=setTimeout(()=>{setTries(t=>t+1);router.refresh();},THERMOMETER_RELOAD_DELAYS_MS[tries]);
  return()=>clearTimeout(timer);
 },[server,kept,identityReady,signedOut,tries,router]);
}
