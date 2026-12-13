"use client";
import {ReviewLink as Link} from './review-context';
import pc from './pc.module.css';
import ds from './diagnosis.module.css';
import Phrases from '../research/phrases';
import type {NotificationSettings} from '@/lib/resolute/notification-settings';

/** No closing-price alert would be sent for these settings: alerts are off by default (alertsEnabled false, no stocks) and only the
 * member can choose stocks and reference prices, so the home says so plainly (audit resolute-promise-1213 #4). */
export const alertsUnset=(settings:NotificationSettings|null|undefined)=>!!settings&&(!settings.alertsEnabled||settings.watchItems.length===0);
export const ALERTS_UNSET={
 ja:{title:'アラートが未設定です',line:'銘柄と基準価格を決めて、受け取りをオンにしてください。',button:'設定する'},
 en:{title:'No alerts set yet',line:'Choose your stocks and reference prices, then turn alerts on.',button:'Set up'},
} as const;
/** The same thin gold banner as 「スマホ通知がオフです」 on the alert settings screen. */
export default function AlertsUnsetBanner({locale}:{locale:'ja'|'en'}){
 const c=ALERTS_UNSET[locale];
 return <div className={pc.offBanner} role="status" data-alerts-unset="">
  <p><b>{c.title}</b><span><Phrases text={c.line}/></span></p>
  <Link className={ds.primary} href="/resolute/alerts">{c.button}</Link>
 </div>;
}
