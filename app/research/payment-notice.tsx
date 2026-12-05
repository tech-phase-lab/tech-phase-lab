"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PAYMENT_NOTICE, paymentNoticeHref, paymentNoticeShown } from "@/lib/membership/payment-notice";
import { usePaymentNotice } from "./member-display-provider";
import { useResearchLanguage } from "./use-research-language";
import styles from "./payment-notice.module.css";

/** Top of the PRO screens: the failed card payment, tapping it opens お支払いと履歴 where the card is changed (owner, Dec 5). */
export default function PaymentNotice() {
  const notice = usePaymentNotice(), pathname = usePathname();
  const [lang] = useResearchLanguage();
  if (!paymentNoticeShown(notice, pathname)) return null;
  return <Link className={styles.notice} href={paymentNoticeHref(lang)} role="alert" data-payment-notice="">{PAYMENT_NOTICE[lang]}<span aria-hidden="true"> ›</span></Link>;
}
