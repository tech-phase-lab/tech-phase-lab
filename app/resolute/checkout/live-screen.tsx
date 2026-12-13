"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkoutUrl, liveApprovalUrl, liveCheckoutRequest, liveOrder, type LiveOrder } from "@/lib/resolute/live-checkout";
import PaySheet, { type SheetMethod } from "../../research/pay-sheet";
import { GUEST_BANK_EMAIL_NOTE, RESOLUTE_PAYPAL_SUB, RESOLUTE_RENEWAL_ROWS, SHEET_SPOT, cardYenRow, resoluteBankReturn, resoluteSheetRows, sheetWanted } from "../pay-rows";
import { keepGuestSignin, takeGuestSignin } from "@/lib/membership/guest-signin";
import { rememberAccountReturn } from "@/lib/research/account-return";
import { CARD_FAILED, CARD_WAIT, cardPollDelay, postBankForm, postCardForm } from "@/lib/membership/billing-client";
import type { CheckoutProps } from "./screen";
import styles from "./styles.module.css";
import LegalLink from "../../legal/legal-link";
import { ConsentCheck, ConsentError, useConsent } from "../../legal/consent-check";
import { resolutePrice } from "@/lib/resolute/price";
import { OWNER_FREE_VIEW_COPY } from "@/lib/resolute/purchase-state";
import PurchaseBar from "./purchase-bar";
import { OwnedNotice, readCardAvailable, readGuestBankAvailable, useBankState, useGuestCardAvailable } from "./owned";
import theme from "../diagnosis.module.css";
const errors: Record<string,[string,string]> = {
 GUEST_SESSION_REQUIRED:["購入時と同じブラウザで開いてください。解決しない場合は注文番号を添えてお問い合わせください。","Open this page in the browser you used to purchase. If you still need help, contact support with your order number."],
 PAYMENT_DISABLED:["現在、購入の受付を停止しています。","Checkout is currently closed."],
 ALREADY_PURCHASED:["RESOLUTEは購入済みです。","You’ve already purchased RESOLUTE."],
 OWNER_FREE_VIEW:[OWNER_FREE_VIEW_COPY.ja,OWNER_FREE_VIEW_COPY.en],
 INITIAL_PURCHASE_REQUIRED:["更新するには、初回購入が必要です。","Purchase RESOLUTE before renewing your alerts."],
 CARD_AUTO_RENEWAL_ACTIVE:["カードの自動更新がオンです。更新日に同じカードで自動的に更新されるので、手続きは不要です。","Card auto-renewal is on. Your alerts renew on the same card on the renewal date, so you don’t need to renew by hand."],
 PRICE_CHANGED:["価格または会員資格が変わりました。新しい注文で金額を確認してください。","Your price or membership has changed. Check the price with a new order."],
 ORDER_EXPIRED:["注文の有効期限が切れました。新しい注文を作成してください。","This order has expired. Please start a new order."],
 CARD_PENDING:["お支払いはまだ確認できていません。しばらくしてから、もう一度開いてください。","Your payment is not confirmed yet. Open this page again in a little while."],
 PAYMENT_NOT_APPROVED:["PayPalでの承認が確認できません。","PayPal hasn’t confirmed your approval yet."],
 ORDER_NOT_FOUND:["このアカウントの注文を確認できません。","We couldn’t find this order for your account."],
};
export default function LiveCheckoutScreen({orderId,language:initialLanguage,cancelled,salesEnabled,guest=false,signedIn=false,signIn,signingUp=false,accountLabel,renewal=false,initialCard,navigate=url=>window.location.assign(url)}: CheckoutProps & {salesEnabled:boolean;guest?:boolean;signedIn?:boolean;signIn?:(id:string|null)=>ReactNode;signingUp?:boolean;accountLabel?:string;renewal?:boolean;navigate?:(url:string)=>void;
 /** The card answer already read with the purchase check (live-identity): the buy section opens with its final button. */
 initialCard?:boolean}) {
 // No purchase-type choice here (owner, Nov 2026). Renewal by hand (Nov 19) is opened from the account screen's
 // 「通知サービスを更新」 button (?kind=renewal, signed-in members only) and reuses this screen's words.
 // One tick, one press (owner, Nov 24): the tick right above the button that created the order is the consent. Back from
 // PayPal with the payment approved, this screen completes it by itself (no second tick, no second button) and shows a
 // short thank-you. The tick-and-button pairs here are only for creating an order on this screen and for sending an
 // order that was not approved yet to PayPal.
 const [language,setLanguage]=useState(initialLanguage),kind=renewal && !guest ? "renewal" as const : "initial" as const;
 const [order,setOrder]=useState<LiveOrder|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [claimed,setClaimed]=useState(false);
 const [uncertain,setUncertain]=useState(false);
 const generation=useRef(0),mounted=useRef(true),completing=useRef(false);
 // Every purchase button here sits under the consent line (lawyer review, Nov 24).
 const consent=useConsent();
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
 const lock=useRef(false),attempt=useRef<{kind:"initial"|"renewal";language:"ja"|"en";requestKey:string;consentAt:string}|null>(null);
 const en=language === "en", id=order?.orderId ?? orderId;
 // Card (ROBOT PAYMENT, yen only): offered to signed-in members when the server allows it for this account.
 const [cardAvailable,setCardAvailable]=useState(initialCard===true);
 // 「購入する」 → お支払い方法 (owner pack resolute-paysheet-1209): the sheet is open while this holds the tick time.
 const [sheet,setSheet]=useState<string|null>(null);
 // Card without an account (resolute-paysheet-1209 §3): signed out, first purchase, while card is open to everyone.
 const guestCard=useGuestCardAvailable(Boolean(guest && !signedIn && kind==="initial" && !orderId))===true;
 useEffect(()=>{
  if(guest || !signedIn || initialCard!==undefined)return;
  let active=true;
  void readCardAvailable().then(card=>{if(active)setCardAvailable(card);});
  return ()=>{active=false;};
 },[guest,signedIn,initialCard]);
 // Bank transfer (owner pack resolute-bank-1209): Japanese page, members allowed card, while the service offers it.
 const bankState=useBankState(Boolean(cardAvailable && signedIn && !guest && !en && kind==="initial"));
 const bankAvailable=bankState?.available===true;
 const member=Boolean(signedIn && !guest);
 // Bank transfer without an account (owner order Dec 12): signed out, first purchase; the sheet asks for an address after the row.
 const guestBuyer=Boolean(guest && !signedIn && kind==="initial" && !orderId);
 const [guestBank,setGuestBank]=useState(false);
 const guestBankEmail=useRef<string|null>(null);
 useEffect(()=>{
  if(!guestBuyer)return;
  let active=true;
  void readGuestBankAvailable().then(next=>{if(active)setGuestBank(next);});
  return ()=>{active=false;};
 },[guestBuyer]);
 const rows=resoluteSheetRows({en,member,memberCard:cardAvailable,guestCard,bank:bankAvailable,guestBank:guestBuyer && guestBank});
 // Back from a sign-in that failed or was given up (owner pack fix-1213 §7-8): the bank e-mail sheet again, with the tick and address.
 const [guestDraft,setGuestDraft]=useState<string|null>(null);
 useEffect(()=>{
  if(!guestBuyer || !rows.bank || en)return;
  let back=null;
  try{back=takeGuestSignin(window.sessionStorage,"resolute-bank",window.location.pathname);}catch{back=null;}
  if(!back)return;
  const found=back,id=setTimeout(()=>{consent.restore(found.at);setGuestDraft(found.email);setSheet(found.at);},0);
  return ()=>clearTimeout(id);
 // eslint-disable-next-line react-hooks/exhaustive-deps -- once bank is offered
 },[guestBuyer,rows.bank]);
 async function payByBank(consentAt:string) {
  if(lock.current)return;
  lock.current=true; setBusy(true); setError("");
  try {
   const asGuest=guestBuyer && Boolean(guestBankEmail.current);
   if(asGuest)await liveCheckoutRequest("session",{},true);
   const data=await liveCheckoutRequest("bank-orders",{kind:"initial",language:"ja",requestKey:crypto.randomUUID(),consentAt,...(asGuest?{email:guestBankEmail.current}:{})},asGuest);
   if(!data.form || typeof data.orderId !== "string")throw Error("PAYMENT_UNAVAILABLE");
   postBankForm(data.form,data.orderId);
  } catch(e) {
   const code=e instanceof Error ? e.message : "PAYMENT_UNAVAILABLE";
   // A bank order already waits for money: its お振込のご案内 instead of a second order.
   if(code==="BANK_PENDING"){navigate("/resolute/bank");return;}
   lock.current=false; setBusy(false); setError(code);
  }
 }
 async function payByCard(consentAt:string) {
  if(lock.current)return;
  lock.current=true; setBusy(true); setError("");
  try {
   // Without an account: the guest session first, then a guest card order (the e-mail is typed on ROBOT PAYMENT's form).
   if(!member)await liveCheckoutRequest("session",{},true);
   const data=await liveCheckoutRequest("card-orders",{kind,language,requestKey:crypto.randomUUID(),consentAt},!member);
   if(!data.form || typeof data.orderId !== "string")throw Error("PAYMENT_UNAVAILABLE");
   postCardForm(data.form,{kind:"resolute",id:data.orderId,lang:language});
  } catch(e) { lock.current=false; setBusy(false); setError(e instanceof Error ? e.message : "PAYMENT_UNAVAILABLE"); }
 }
 useEffect(()=>{
  if (!orderId) return;
  let active=true;const version=++generation.current;
  liveCheckoutRequest(`orders/${orderId}`,undefined,guest).then(data=>{const next=liveOrder(data);if(active && version===generation.current)setOrder(next);})
   .catch(e=>{if(active && version===generation.current)setError(e instanceof Error ? e.message : "PAYMENT_UNAVAILABLE");});
  return ()=>{active=false;};
 },[orderId,guest]);
 // Back from ROBOT PAYMENT (handed on from the shared return page with &card=1): wait here, in RESOLUTE's own screen, until
 // the notice has settled the order (paid / declined). Read only: the kickback is what completes a card order.
 const [cardReturn,setCardReturn]=useState(false);
 useEffect(()=>{
  if(!orderId || guest)return;
  const params=new URLSearchParams(window.location.search);
  if(params.get("card")!=="1")return;
  const t=setTimeout(()=>setCardReturn(true),0);
  return ()=>clearTimeout(t);
 },[orderId,guest]);
 const cardWaiting=cardReturn && !error && (!order || (order.provider==="card" && ["created","capturing"].includes(order.state)));
 useEffect(()=>{
  if(!cardReturn || !orderId)return;
  let active=true,timer:ReturnType<typeof setTimeout>|undefined;const started=Date.now();
  const poll=async()=>{
   try { const next=liveOrder(await liveCheckoutRequest(`orders/${orderId}`)); if(!active)return; setOrder(next);
    if(next.provider!=="card" || !["created","capturing"].includes(next.state)) { setCardReturn(false); return; } }
   catch { if(!active)return; }
   const delay=cardPollDelay(Date.now()-started);
   if(delay===null){ setCardReturn(false); setError("CARD_PENDING"); return; }
   timer=setTimeout(()=>void poll(),delay);
  };
  timer=setTimeout(()=>void poll(),1000);
  return ()=>{active=false;if(timer)clearTimeout(timer);};
 },[cardReturn,orderId]);
 function switchLanguage(next:"ja"|"en") {
  if(lock.current)return;
  setLanguage(next);
  window.history.replaceState(null,"",checkoutUrl(next,id,cancelled,guest,kind==="renewal" && !id));
 }
 async function act(action:"create"|"complete"|"status"|"claim",ticked?:string) {
  if(lock.current)return;
  if(["create","complete"].includes(action) && !salesEnabled){setError("PAYMENT_DISABLED");return;}
  const consentAt=action==="create" ? ticked ?? consent.require() : null;
  if(action==="create" && !consentAt)return;
  generation.current++;lock.current=true;setBusy(true);setError("");
  try {
   if(action==="claim" && id) {
    await liveCheckoutRequest("claim",{orderId:id});
    if(mounted.current)setClaimed(true);
   } else if(action==="create") {
    if(guest)await liveCheckoutRequest("session",{},true);
    attempt.current ??= {kind,language,requestKey:crypto.randomUUID(),consentAt:consentAt as string};
    const next=liveOrder(await liveCheckoutRequest("orders",attempt.current,guest));
    if(!mounted.current)return;
    setOrder(next);window.history.replaceState(null,"",checkoutUrl(language,next.orderId,false,guest));
    // Straight on to PayPal: the amount is on PayPal's page, and coming back completes the payment.
    const approval=liveApprovalUrl(next.approvalUrl);
    if(approval && next.state==="created"){navigate(approval);return;}
   } else if(id) {
    // Completing uses the consent ticked when the order was created (kept with the order on the server).
    if(action==="complete"){setUncertain(true);await liveCheckoutRequest("capture",{orderId:id},guest);}
    if(!mounted.current)return;
    const next=liveOrder(await liveCheckoutRequest(`orders/${id}`,undefined,guest));
    if(!mounted.current)return;
    setOrder(next);setUncertain(false);
   }
  } catch(e){
   if(!mounted.current)return;
   const code=e instanceof Error ? e.message : "PAYMENT_UNAVAILABLE";
   // These failures happen before an order is created. Unknown failures keep the same request key.
   if(action==="create" && ["ALREADY_PURCHASED","INITIAL_PURCHASE_REQUIRED","VERIFIED_ACCOUNT_REQUIRED","AUTH_REQUIRED"].includes(code)) attempt.current=null;
   // A definite refusal of the capture leaves nothing in flight: no need to tell the buyer to recheck first.
   if(action==="complete" && Object.hasOwn(errors,code)) setUncertain(false);
   setError(code);
  }
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 // Back from PayPal with the payment approved: complete it once, by itself.
 useEffect(()=>{
  if(!order || order.state!=="created" || order.approved!==true || cancelled || !salesEnabled || completing.current)return;
  completing.current=true;void act("complete");
 });
 function toPaypal(approval:string) {
  if(lock.current || !consent.require())return;
  navigate(approval);
 }
 const paid=order?.state==="paid",held=order && ["held","suspended","revoked"].includes(order.state);
 const approval=liveApprovalUrl(order?.approvalUrl);
 const completingNow=Boolean(order && order.state==="created" && order.approved===true && !error && salesEnabled && !cancelled);
 const bar=<PurchaseBar language={language} onLanguage={switchLanguage}/>;
 const wayOut=Boolean(error || cancelled || !salesEnabled || id);
 // Guest receipt (owner, Nov 25): sign in on the left, or create an account on the right. The account form shows in one of
 // the two at a time (Clerk keeps one form per page); the other offers the way to switch, with the same addresses as before.
 const receiveTarget=id ? checkoutUrl(language,id,false,true) : "";
 if(paid && order) return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={language}>{bar}
  <section className={styles.done}>
   <span className={styles.checkmark} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></span>
   <h1>{en?"Thank you":"ご購入ありがとうございます"}</h1>
   <p role="status" className={styles.lead}>{en?"Your payment is complete.":"お支払いが完了しました。"}</p>
   {order.claimRequired && !claimed ? <section className={styles.receive} aria-labelledby="receive-heading">
    <h2 id="receive-heading">{en?"Connect your purchase":"購入したRESOLUTEを受け取る"}</h2>
    <div className={styles.pair}>
     <div className={styles.panel}>
      <h3>{en?"Sign in to activate":"ログインして受け取る"}</h3>
      {/* The owner's pack wording (resolute-pc-purchase-1125, 01の3), word for word (owner, Dec 2). */}
      <p className={styles.small}>{en?"Your RESOLUTE purchase will be linked to your account. Your included year of notification features starts on the payment date.":"購入したRESOLUTEをアカウントに紐づけます。1年間の対象期間は決済日から始まります。"}</p>
      {signedIn && accountLabel && <p className={styles.field}>{accountLabel}</p>}
      {signedIn?<button className={styles.pay} disabled={busy} onClick={()=>void act("claim")}>{en?"Connect to this account":"このアカウントで受け取る"}</button>
       :signingUp?<a className={styles.ghost} href={receiveTarget}>{en?"Sign in to activate":"ログインして受け取る"}</a>:id ? signIn?.(id) : null}
     </div>
     {!signedIn && <div className={styles.panel}>
      <h3>{en?"Don’t have an account?":"アカウントをお持ちでない方"}</h3>
      {signingUp?(id ? signIn?.(id) : null):<a className={styles.ghost} href={`${receiveTarget}&signup=1`}>{en?"Create an account to activate":"アカウントを作って受け取る"}</a>}
     </div>}
    </div>
   </section> : <>
    <p className={styles.lead}>{en?"Start with the 30-question check to build your own rules.":"まずは30問の診断で、あなただけのルールを作りましょう。"}</p>
    <ol className={styles.steps}>{(en?NEXT_EN:NEXT_JA).map(([title,text],i)=><li key={title}><i>{`0${i+1}`}</i><b>{title}</b><span>{text}</span></li>)}</ol>
    <a className={styles.button} href={`/resolute/diagnosis?lang=${language}`}>{en?"Start the rules quiz →":"ルール診断をはじめる →"}</a>
   </>}
   {busy && <p role="status">{en?"Checking…":"確認しています…"}</p>}
   {error && <p role="alert" className={styles.reason}>{errors[error]?.[en?1:0] ?? (en?"We couldn’t confirm the result. Please try again.":"結果を確認できませんでした。もう一度お試しください。")}</p>}
   <p className={styles.orderNo}>{en?"Order ID":"注文番号"}: {order.orderId}</p>
  </section>
 </main>;
 if(cardWaiting) return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={language}>{bar}
  <section className={styles.done} role="status" aria-live="polite" data-card-wait="">
   <span className={styles.spinner} aria-hidden="true"/>
   <p className={styles.lead}>{CARD_WAIT[en?"en":"ja"]}</p>
  </section>
 </main>;
 const consentRow=<ConsentCheck en={en} consent={consent} />;
 // The server refused a second first purchase (owner, Nov 30): 「購入済みです」 and the way home, not an error line under a buy button.
 if(error==="ALREADY_PURCHASED" && !order) return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={language}>{bar}<OwnedNotice language={language}/></main>;
 return <main className={`${theme.page} ${theme.mobile} ${styles.shell}`} lang={language}>{bar}
  <div className={styles.wrap}>
  <h1 className={styles.title}>{kind==="renewal"?(en?"Renew RESOLUTE":"RESOLUTEを更新する"):(en?"Checkout":"購入手続き")}</h1>
  <div className={`${styles.pair} ${styles.checkout}`}>
  <section className={styles.panel} aria-label={en?"Order":"注文内容"}>
   <p className={styles.kicker}>ORDER</p>
   <div className={styles.product}><span className={styles.cover} aria-hidden="true"><svg viewBox="0 0 48 48"><circle cx="24" cy="9" r="4"/><path d="M24 13v28M17 19h14M9 31c0 7 7 11 15 11s15-4 15-11"/></svg></span>
    <p><b>RESOLUTE</b><span>{en?"Crash-ready kit · 1 year":"暴落対策キット・1年間"}</span></p></div>
   <ul className={styles.features}>{(en?FEATURES_EN:FEATURES_JA).map(line=><li key={line}>{line}</li>)}</ul>
   {!guest && accountLabel && <p className={styles.account}><span>{en?"Signed in":"ログイン中"}</span><b>{accountLabel}</b></p>}
  </section>
  <section className={styles.panel} aria-label={en?"Payment":"お支払い"}>
  <p className={styles.kicker}>PAYMENT</p>
  {!salesEnabled && <p role="status" className={styles.reason}>{errors.PAYMENT_DISABLED[en?1:0]}</p>}
  {cancelled && <p className={styles.reason}>{en?"You returned from PayPal. Opening this page does not complete a payment.":"PayPalから戻りました。このページを開いただけで支払いは確定しません。"}</p>}
  {error && <p role="alert" className={styles.reason}>{errors[error]?.[en?1:0] ?? (en?"We couldn’t confirm the result. If you started a payment, refresh its status before creating another order.":"結果を確認できませんでした。支払い操作の後は、新しい注文を作る前に支払い状況を再確認してください。")}</p>}
  {order?.state==="declined" && <p role="alert" className={styles.reason}>{CARD_FAILED[en?"en":"ja"]}</p>}
  {!id && <>
   {kind==="initial" && <LaunchPrice en={en} />}
   {salesEnabled && <PaymentRows en={en} card={rows.card} bank={rows.bank} />}
   {kind==="initial" && <p className={styles.small} data-alert-scope="">{ALERT_SCOPE[en?"en":"ja"]}</p>}
   {/* Card or bank offered (owner pack resolute-paysheet-1209): the consent row and one button; the button opens PRO's お支払い方法
       sheet (card / PayPal / bank rows, words in pay-sheet.tsx), and a row goes straight on to that payment. Otherwise the PayPal button as before. */}
   {salesEnabled && consentRow}
   <button className={styles.pay} disabled={busy || !salesEnabled} data-buy={sheetWanted(rows) ? "sheet" : "paypal"} onClick={()=>{
    if(!sheetWanted(rows)){void act("create");return;}
    if(lock.current)return;
    const at=consent.require(); if(at)setSheet(at);
   }}>{kind==="renewal"?(en?"Check price and continue":"価格を確認して進む"):sheetWanted(rows)?(en?"Buy now":"購入する"):(en?"Pay with PayPal":"PayPalで支払う")}</button>
   <ConsentError en={en} consent={consent} />
   {sheet && <div style={SHEET_SPOT}><PaySheet<SheetMethod> ja={!en} card={rows.card} bank={rows.bank} paypalSub={RESOLUTE_PAYPAL_SUB[language]} renewal={kind==="initial" ? RESOLUTE_RENEWAL_ROWS[language] : undefined} cardYen={en ? cardYenRow() : undefined}
    email={rows.bank && guestBuyer ? {methods:["bank"],note:GUEST_BANK_EMAIL_NOTE,submit:async address=>{guestBankEmail.current=address;},
     // 「ログイン ›」 (owner pack fix-1213 §7): sign in, then the RESOLUTE page goes straight on to the bank transfer (pay-rows.ts).
     signIn:(draft:string)=>{const at=sheet;setSheet(null);if(!at)return;try{keepGuestSignin(window.sessionStorage,{kind:"resolute-bank",at,email:draft,path:window.location.pathname});rememberAccountReturn(window.sessionStorage,resoluteBankReturn(at));}catch{/* optional */}window.location.assign("/research/account");},
     ...(guestDraft!==null?{initial:guestDraft,startAt:"bank" as const}:{})} : undefined}
    onClose={()=>setSheet(null)} onChoose={next=>{
     const at=sheet; setSheet(null); if(!at)return;
     void (next==="card" && rows.card ? payByCard(at) : next==="bank" && rows.bank ? payByBank(at) : act("create",at));
    }}/></div>}
  </>}
  {completingNow && <p role="status">{en?"Completing your payment…":"お支払いを確定しています…"}</p>}
  {order && !completingNow && <>
   <dl className={styles.orderRows}><dt>{en?"Order":"購入内容"}</dt><dd>{order.quote.kind==="initial"?(en?"First purchase":"初回購入"):(en?"Annual renewal":"1年間の更新")}</dd>
    <dt>{en?"Payment method":"お支払い方法"}</dt><dd>{order.provider==="card"?(en?"Credit card":"クレジットカード"):order.provider==="bank"?(en?"Bank transfer":"銀行振込"):en?"PayPal (credit card or bank account)":"PayPal（クレジットカード・銀行口座払い）"}</dd>
    <dt>{en?"Amount":"金額"}</dt><dd className={styles.amount}>{new Intl.NumberFormat(en?"en-US":"ja-JP",{style:"currency",currency:order.quote.currency}).format(Number(order.quote.value))} <small>{order.quote.currency}</small></dd>
    <dt>{en?"Order ID":"注文番号"}</dt><dd className={styles.orderId}>{order.orderId}</dd></dl>
   <p className={styles.small}>{en?"Changing the display language won’t change this order’s amount or currency.":"表示言語を切り替えても、この注文の金額と通貨は変わりません。"}</p>
   <p role="status" className={styles.small}>{held?(en?"This order is on hold or access has been suspended. Review is required.":"この注文は保留中、または利用停止中です。記録の確認が必要です。"):
    uncertain || order.state==="capturing"?(en?"Please refresh the payment status before trying again.":"再操作する前に、支払い状況を再確認してください。"):
    (en?"Payment hasn’t been confirmed yet.":"支払い完了はまだ確認されていません。")}</p>
   {!held && !uncertain && order.state==="created" && order.approved!==true && salesEnabled && approval && <div className={styles.actions}>
    <p className={styles.small}>{en?"Pay in PayPal; coming back here completes your purchase.":"PayPalでお支払いいただくと、この画面に戻って購入が完了します。"}</p>
    <ConsentCheck en={en} consent={consent} />
    <a className={styles.button} href={approval} rel="noreferrer" onClick={event=>{event.preventDefault();toPaypal(approval);}}>{en?"Continue to PayPal":"PayPalへ進む"}</a>
    <ConsentError en={en} consent={consent} />
   </div>}
  </>}
  {id && !completingNow && <button className={styles.ghost} disabled={busy} onClick={()=>void act("status")}>{en?"Refresh payment status":"支払い状況を再確認する"}</button>}
  {busy && !completingNow && <p role="status" className={styles.small}>{en?"Checking…":"確認しています…"}</p>}
  </section>
  </div>
  {/* 「新しい注文へ」「RESOLUTEへ戻る」 only where the buyer needs a way out (owner, Dec 2): an error, a cancelled return from PayPal,
      sales closed, or an existing order (pending, on hold). The normal purchase screen shows only the legal links. */}
  <footer className={styles.foot}>{wayOut && <>{!uncertain && (!attempt.current || order) && order?.state!=="capturing" && <a href={checkoutUrl(language)}>{en?"Start a new order":"新しい注文へ"}</a>}<a href={`/resolute?lang=${language}`}>{en?"Back to RESOLUTE":"RESOLUTEへ戻る"}</a></>}<LegalLink doc="terms" en={en} target="_blank" rel="noopener">{en?"Terms of Service":"利用規約"}</LegalLink><LegalLink doc="commerce" en={en} target="_blank" rel="noopener">{en?"Legal Notice":"特定商取引法"}</LegalLink></footer>
  </div>
 </main>;
}
// The ORDER panel (owner, Nov 25): what the purchase includes, in four lines.
const FEATURES_JA=["投資ルール診断とマイルール","終値アラート・翌朝のひとこと","相場の温度計・衝撃度チェッカー","リゼルの一言・今夜のひと息"];
const FEATURES_EN=["Rules quiz and My rulebook","Closing-price alerts · Follow-up note","Market gauge · Shock Gauge","A word from RIZEL · A moment to breathe"];
/** What the alerts cover, under the payment row (audit resolute-promise-1213 #5): U.S. stocks, up to five, on the U.S. close. */
export const ALERT_SCOPE={ja:"アラートは米国株が対象です。最大5銘柄まで、米国市場の終値で判定します。",en:"Alerts cover U.S. stocks, up to 5, based on the U.S. closing price."} as const;
// After paying (owner, Nov 25): the next three things to do.
const NEXT_JA:[string,string][]=[["ルール診断","30問に答える・約5分"],["終値アラート","見る銘柄とラインを決める"],["ルールのお守り","ロック画面の壁紙にする"]];
const NEXT_EN:[string,string][]=[["Rules quiz","30 questions · about 5 min"],["Closing-price alerts","Choose stocks and set your lines"],["Rules wallpaper","Set it as your lock screen"]];
/** The first-purchase price, as on the LP (switches by itself at 2027-03-01 00:00 JST). The server decides the amount. */
function LaunchPrice({en}:{en:boolean}) {
 const price=resolutePrice(en?"en":"ja");
 return <div className={styles.price}>
  {price.launch && <p className={styles.launch}>{en?"Launch price · Through Feb 28, 2027":"発売記念価格 ・ 2027年2月末まで"}</p>}
  <p className={styles.priceLine}>{price.launch && <del>{en?"$69":"¥9,800"}</del>}<b>{en?(price.launch?"$59":"$69"):(price.launch?"¥7,980":"¥9,800")}</b>{!en && <small>税込</small>}</p>
 </div>;
}
/** Under the price: the payment method only (owner, Dec 2: no 「自動更新」/「止め方」 rows and no refund line here; they are in
 * the terms the buyer agrees to with the tick). 「PayPal」 on the first line and the card / bank line smaller under it, so the row
 * never breaks mid-phrase at 390px. */
function PaymentRows({en,card=false,bank=false}:{en:boolean;card?:boolean;bank?:boolean}) {
 // The methods this buyer is offered (the server's answer), the same words as the FAQ and the 特商法 row (audit resolute-promise-1213 #11).
 if(card||bank) return <dl className={styles.rows} data-buy-lines="">
  <div><dt>{en?"Payment":"お支払い"}</dt><dd className={styles.method}>{card?(en?"Credit card or PayPal":"クレジットカード・PayPal"):"PayPal"}{bank&&!en?<small>銀行振込も使えます</small>:null}</dd></div>
 </dl>;
 return <dl className={styles.rows} data-buy-lines="">
  <div><dt>{en?"Payment":"お支払い"}</dt><dd className={styles.method}>PayPal<small>{en?"Credit card or bank account":"クレジットカード・銀行口座払い"}</small></dd></div>
 </dl>;
}
