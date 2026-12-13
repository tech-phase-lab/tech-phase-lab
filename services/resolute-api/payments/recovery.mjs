import { createHmac, timingSafeEqual } from 'node:crypto';
import { reject } from './policy.mjs';

const uuid=v=>typeof v==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export const RECOVERY_LIFETIME=30*86400000;
export function recoveryTokens(key, now=Date.now) {
  if(typeof key!=='string' || !/^[a-f0-9]{64}$/.test(key)) throw Error('Dedicated recovery key required');
  const sign=value=>createHmac('sha256',Buffer.from(key,'hex')).update('resolute-receive-v1\n'+value).digest();
  return {
    issue(order) {
      const paid=new Date(order.paid_at).getTime(),exp=paid+RECOVERY_LIFETIME;
      if(!uuid(order.id)||!Number.isSafeInteger(paid)||now()>=exp)reject('RECOVERY_EXPIRED',410);
      const body=Buffer.from(JSON.stringify({v:1,id:order.id,paid,exp})).toString('base64url');
      return body+'.'+sign(body).toString('base64url');
    },
    read(token) {
      if(typeof token!=='string'||token.length>512||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))reject('INVALID_RECOVERY_LINK',400);
      const [body,signature]=token.split('.'),mac=Buffer.from(signature,'base64url');
      if(mac.length!==32||mac.toString('base64url')!==signature||!timingSafeEqual(mac,sign(body)))reject('INVALID_RECOVERY_LINK',400);
      let value;try{value=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{reject('INVALID_RECOVERY_LINK',400);}
      if(value?.v!==1||!uuid(value.id)||!Number.isSafeInteger(value.paid)||value.paid>now()+5000||value.exp!==value.paid+RECOVERY_LIFETIME)reject('INVALID_RECOVERY_LINK',400);
      if(now()>=value.exp)reject('RECOVERY_EXPIRED',410);
      return value;
    },
  };
}

// plan: the card renewal plan of this order (ROBOT PAYMENT's two numbers), when it is already recorded; storeId: ROBOT PAYMENT's store.
export function recoveryMail(order,token,origin,{plan=null,storeId=null}={}) {
  const u=new URL(origin);
  if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('Public origin required');
  // A card order is priced in yen for everyone; its page language is kept in quote.pageLanguage (as the member receipt reads it).
  const en=(order.quote.pageLanguage ?? order.quote.language)==='en';
  // ROBOT PAYMENT バンクチェック without an account (owner order Dec 12): this mail also confirms the money arrived (Japanese page only).
  const bank=order.quote.provider==='robotpayment-bank';
  // Fragment is not sent in HTTP requests, access logs, or referrer headers.
  const link=`${origin}/resolute/receive?lang=${en?'en':'ja'}#${token}`;
  // How the notification features renew (owner order Dec 13): card renews every year by ROBOT PAYMENT's automatic billing; PayPal and
  // bank transfer do not. A card buyer without an account can stop it on ROBOT PAYMENT's stop form with the two numbers.
  const card=order.quote.provider==='robotpayment'&&Number.isInteger(order.quote.cardRenewal?.minor);
  const fee=card?order.quote.cardRenewal.minor.toLocaleString('en-US'):'';
  const numbers=card&&plan&&/^\d{1,20}$/.test(plan.rp_gid??'')&&/^\d{1,20}$/.test(plan.rp_acid??'')&&/^\d{6}$/.test(storeId??'')
    ?(en?`\nROBOT PAYMENT's stop form: https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=${storeId}\nPayment number: ${plan.rp_gid}\nAutomatic billing number: ${plan.rp_acid}`
      :`\nROBOT PAYMENTの停止フォーム：https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=${storeId}\n決済番号：${plan.rp_gid}\n自動課金番号：${plan.rp_acid}`):'';
  const renewalEn=card?`Alerts, Morning Note, Shock Gauge and RIZEL’s Take run for one year. You paid by card, so they renew automatically on the same card after one year. The renewal payment is ¥${fee}. We'll email you 30 days before. You can stop it until the day before, on your account page once your purchase is connected, or on ROBOT PAYMENT's stop form with the two numbers below.${numbers}`
    :`Alerts, Morning Note, Shock Gauge and RIZEL’s Take run for one year. They don't renew automatically. We'll email you at least 30 days before they expire, and only those who choose to renew are renewed. Renewal is $39, or $29 for PRO members.`;
  const renewalJa=card?`アラート通知・翌朝のひとこと・衝撃度チェッカー・RIZELの一言は1年間使えます。カードでお支払いいただいたので、1年後に同じカードで自動的に更新されます。更新時のお支払いは${fee}円です。更新日の30日前にメールでご案内します。更新日の前日まで、受け取ったアカウントのページか、ROBOT PAYMENTの停止フォームで次の2つの番号を入力して止められます。${numbers}`
    :`アラート通知・翌朝のひとこと・衝撃度チェッカー・RIZELの一言は1年間使えます。PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内しますので、続けて使う方だけ更新してください。更新時のお支払いは5,980円、PRO会員は3,980円です。`;
  return en ? {subject:'Your RESOLUTE purchase — activate your access',text:
    `Thank you for purchasing RESOLUTE.\n\nOpen the link below, sign in or create an account, then confirm which account should receive your purchase. Opening the link alone does not activate access.\n\n${link}\n\nThis link expires 30 days after payment. Keep it private. Your included year starts on the payment date.\nOrder: ${order.id}\n\n${renewalEn}\n\nNo refunds for change of mind (except double charges or if a fault on our side stops it from working).\n\nIf you have already connected your purchase, you do not need to do anything. If the link has expired, contact support with your order number. Do not purchase again.`}
    : {subject:'RESOLUTEのご購入ありがとうございます｜受け取りのご案内',text:
    `RESOLUTEをご購入いただき、ありがとうございます。${bank?'お振り込みを確認しました。':''}\n\n下のリンクからログインまたはアカウントを作成し、受け取るアカウントを確認してください。リンクを開いただけでは紐づけられません。\n\n${link}\n\nリンクの有効期限は決済日から30日間です。他の人には共有しないでください。1年間の対象期間は決済日から始まります。\n注文番号：${order.id}\n\n${renewalJa}\n\nお客様都合の返金はできません(二重課金・当方の不具合で使えない場合を除く)\n\nすでに受け取り済みの場合、操作は不要です。期限が切れた場合は、再購入せずに注文番号を添えてお問い合わせください。`};
}
