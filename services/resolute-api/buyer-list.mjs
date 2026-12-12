import {createHash,timingSafeEqual} from 'node:crypto';
// RESOLUTE buyer list for the owner's private Google spreadsheet (owner, Dec 10). GET /internal/v1/buyers.
// - Its own token (RESOLUTE_BUYER_LIST_TOKEN, at least 43 characters): not the member service token, not the monitor token.
//   Off (404, as if absent) while the token is unset or too short.
// - Read only: the existing reader role (resolute_api_reader, ENTITLEMENT_DB_URL; index.mjs refuses any other user) and one view,
//   db/resolute/039_buyer_list_reader.sql, inside a READ ONLY transaction. Never a writer.
// - No card data and no provider ids: the view has none, and only the fields below leave this file.
// The web side (techphase.app, app/api/research/member/buyers/resolute) adds members' e-mail and name from Clerk; members are sent
// here by Clerk user id only. A guest card buyer's address (typed on ROBOT PAYMENT's form) is the only address this returns.
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store'}});
const iso=v=>v?new Date(v).toISOString():null;
const digest=v=>createHash('sha256').update(String(v)).digest();
const PRICE={launch:'初回（発売記念価格）',standard:'初回',pro:'更新（PRO会員価格）',free:'更新'};
const METHOD={paypal:'PayPal',robotpayment:'カード','robotpayment-bank':'銀行振込'};
const money=(currency,minor)=>!Number.isInteger(minor)?'':currency==='JPY'?`¥${minor.toLocaleString('en-US')}`:`$${(minor/100).toFixed(2)}`;
const jstDate=v=>new Date(Date.parse(v)+9*3600000).toISOString().slice(0,10);
/** The status words the owner reads in the sheet. Pure; exported for tests. */
export function resoluteStatus(row,now=Date.now()){
 const today=jstDate(new Date(now).toISOString()),payBy=row.pay_by?jstDate(new Date(row.pay_by).toISOString()):null;
 if(row.bank_state&&row.order_state!=='paid'){
  if(row.bank_state==='opened')return payBy&&payBy<today?'振込：期限切れ（受付前）':'振込：受付前（振込先の発行待ち）';
  if(row.bank_state==='pending')return payBy&&payBy<today?'振込：期限切れ（入金なし）':`入金待ち（期限 ${payBy??'不明'}）`;
  if(row.bank_state==='underpaid')return '入金不足（要確認）';
  if(row.bank_state==='refused')return '振込：受付失敗';
  if(row.bank_state==='cancelled')return '振込：取消（別の方法で購入済み）';
 }
 if(row.order_state==='paid'){
  if(row.grant_state==='revoked')return '取消・返金';
  if(row.grant_state==='suspended')return '停止中（要確認）';
  const until=Date.parse(row.access_until??'');
  if(!row.access_until)return row.member_id?'入金済み（利用権の確認が必要）':'入金済み（アカウント未連携）';
  const base=Number.isFinite(until)&&until>now?'有効':'期限切れ';
  const extra=[row.overpaid>0?'過入金あり（要確認）':'',row.late?'期限後の入金':''].filter(Boolean);
  return extra.length?`${base}（${extra.join('・')}）`:base;
 }
 if(row.order_state==='capturing')return '決済処理中';
 if(row.order_state==='held')return '保留（要確認）';
 if(row.order_state==='suspended')return '停止中（要確認）';
 if(row.order_state==='revoked')return '取消・返金';
 if(row.order_state==='declined')return '決済失敗';
 return '手続き中';
}
const RENEWAL={active:'自動更新オン',stopped:'自動更新停止',failed:'自動更新失敗',ended:'自動更新終了',review:'自動更新（要確認）',
 // Card plans (ROBOT PAYMENT automatic billing, owner order Dec 13; 041 puts them in the same column with a card_ prefix).
 card_active:'カード自動更新オン',card_retrying:'カード自動更新：決済失敗・再課金待ち',card_stop_requested:'カード自動更新：停止手続き中',
 card_stopped:'カード自動更新停止',card_failed:'カード自動更新失敗（更新できず）',card_review:'カード自動更新（要確認）'};
export function buyerRow(row,now=Date.now()){
 return {
  orderId:row.order_id,
  memberId:row.member_id??null,
  guest:!row.member_id,
  boughtAsGuest:row.bought_as_guest===true,
  email:row.member_id?null:(row.guest_email??null),
  purchasedAt:iso(row.paid_at??row.created_at),
  plan:`RESOLUTE ${PRICE[row.price_class]??(row.kind==='renewal'?'更新':'初回')} ${money(row.currency,row.minor)}`.trim(),
  method:METHOD[row.provider]??'その他',
  status:resoluteStatus(row,now),
  accessUntil:iso(row.access_until),
  autoRenewal:RENEWAL[row.renewal_state]??'',
 };
}
export function createBuyerList(env,{pool,clock=()=>Date.now()}={}){
 const secret=env.RESOLUTE_BUYER_LIST_TOKEN;
 if(typeof secret!=='string'||secret.length<43)return undefined;
 if([env.RESOLUTE_API_SERVICE_TOKEN,env.RESOLUTE_PRODUCTION_API_SERVICE_TOKEN].includes(secret))throw Error('Dedicated buyer list token required');
 return async request=>{
  const url=new URL(request.url);
  if(url.pathname!=='/internal/v1/buyers')return undefined;
  const header=request.headers.get('authorization')??'';
  if(!header.startsWith('Bearer ')||!timingSafeEqual(digest(header.slice(7)),digest(secret)))return json({error:'UNAUTHORIZED'},401);
  if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
  if(url.search)return json({error:'NOT_FOUND'},404);
  let client,failed=false;
  try{
   client=await pool().connect();
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows}=await client.query(`SELECT order_id,member_id,bought_as_guest,kind,price_class,currency,minor,provider,order_state,created_at,
     paid_at,access_until,grant_state,bank_state,pay_by,deposited,overpaid,late,guest_email,renewal_state
     FROM resolute_payments_live.buyer_list ORDER BY coalesce(paid_at,created_at),order_id`);
   await client.query('COMMIT');
   const now=clock(),list=rows.map(row=>buyerRow(row,now));
   return json({version:1,complete:true,total:list.length,generatedAt:new Date(now).toISOString(),rows:list});
  }catch{
   failed=true;await client?.query('ROLLBACK').catch(()=>{});
   return json({error:'BUYER_LIST_UNAVAILABLE'},503);
  }finally{client?.release(failed);}
 };
}
