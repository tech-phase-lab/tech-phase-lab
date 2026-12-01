"use client";
import { SignIn, SignUp, useAuth, useUser } from "@clerk/nextjs";
import { checkoutUrl } from "@/lib/resolute/live-checkout";
import type { CheckoutProps } from "./screen";
import LiveCheckoutScreen from "./live-screen";
import { OwnedNotice, usePurchaseState } from "./owned";
import styles from "./styles.module.css";
import PurchaseBar from "./purchase-bar";
import theme from "../diagnosis.module.css";
export default function LiveCheckoutIdentity(props: CheckoutProps & {salesEnabled:boolean;guestEnabled?:boolean;guestOrder?:boolean;signingUp?:boolean;renewal?:boolean}) {
 const {isLoaded,isSignedIn,sessionId}=useAuth();
 const {user}=useUser();
 const en=props.language==="en";
 // Owner, Nov 30: a signed-in member who already owns RESOLUTE (and the owner's and HQ's accounts) sees 「購入済みです」 instead of a new
 // purchase. Only a new first purchase is checked: an existing order (?order=) and the annual renewal (?kind=renewal) open as before.
 const checkOwned=Boolean(isLoaded && isSignedIn && !props.renewal && !props.orderId && !props.guestOrder);
 const purchase=usePurchaseState(checkOwned);
 const bar=<PurchaseBar language={props.language} hrefFor={next=>checkoutUrl(next,props.orderId,props.cancelled,props.guestOrder,Boolean(props.renewal && !props.orderId))}/>;
 if(checkOwned && purchase===null) return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={props.language}>{bar}
  <section className={styles.gate}><h1>RESOLUTE</h1><p role="status">{en?"Checking your account…":"ログインを確認しています…"}</p></section></main>;
 if(checkOwned && purchase?.state==="owned") return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={props.language}>{bar}
  <OwnedNotice language={props.language} renew={purchase.renew}/></main>;
 // Renewal needs the member's own account (never a guest order).
 if(isLoaded && props.guestEnabled && !props.renewal) return <LiveCheckoutScreen key={`${sessionId ?? "guest"}:${props.orderId}`} {...props}
  guest={Boolean(props.guestOrder || !isSignedIn)} signedIn={Boolean(isSignedIn)} accountLabel={user?.primaryEmailAddress?.emailAddress}
  signIn={id=>{
   const target=checkoutUrl(props.language,id,false,Boolean(id));
   return props.signingUp ? <SignUp routing="hash" forceRedirectUrl={target} signInUrl={target}/>
    : <SignIn routing="hash" forceRedirectUrl={target} signUpForceRedirectUrl={target} signUpUrl={`${target}&signup=1`}/>;
  }}/>;
 if(!isLoaded || !isSignedIn)return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={props.language}>
  {bar}
  <section className={styles.gate}>
  <h1>RESOLUTE</h1><p>{en?"Sign in to connect your purchase to your account.":"購入と利用権をアカウントに紐づけるため、ログインしてください。"}</p>
  {!isLoaded?<p role="status">{en?"Checking your account…":"ログインを確認しています…"}</p>:
   <SignIn routing="hash" forceRedirectUrl={checkoutUrl(props.language,props.orderId,props.cancelled,props.guestOrder,Boolean(props.renewal && !props.orderId))} signUpUrl="/research/account/sign-up"/>}
 </section></main>;
 return <LiveCheckoutScreen key={`${sessionId}:${props.orderId}`} {...props} accountLabel={user?.primaryEmailAddress?.emailAddress}/>;
}
