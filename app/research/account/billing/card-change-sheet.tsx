"use client";
import { useEffect, useRef } from "react";
import CopyButton from "../copy-button";
import { rpFormUrl } from "../account-data";
import styles from "./card-change-sheet.module.css";

/** 「変更 ›」 on a card contract (owner pack pro-thanks-1205, 見本③): the two numbers ROBOT PAYMENT's change form asks for, each with
 * a copy button, then the change form in a new tab. English readers get the form in English (lang=en). */
export default function CardChangeSheet({ ja, paymentNumber, autoChargeNumber, changeUrl, onClose }: { ja: boolean; paymentNumber: string; autoChargeNumber: string; changeUrl: string; onClose: () => void }) {
  const t = (jp: string, en: string) => ja ? jp : en, ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector("button")?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus?.(); };
  }, [onClose]);
  const row = (label: string, value: string) => <div className={styles.number}>
    <span className={styles.numberText}><span className={styles.label}>{label}</span><b>{value}</b></span>
    <CopyButton ja={ja} value={value} className={styles.copy} />
  </div>;
  return <div className={styles.scrim} onClick={onClose} data-card-change-sheet="">
    <div ref={ref} className={styles.sheet} role="dialog" aria-modal="true" aria-label={t("カードの変更", "Change card")} onClick={event => event.stopPropagation()}>
      <div className={styles.handle} aria-hidden="true" />
      <h2 className={styles.title}>{t("カードの変更", "Change card")}</h2>
      <p className={styles.text}><span>{t("変更はカード決済会社の画面で行います", "Card changes are made on our card processor's page.")}</span>
        <span>{t("次の2つの番号をコピーして入力してください", "Copy these two numbers into it.")}</span></p>
      {row(t("決済番号", "Payment number"), paymentNumber)}
      {row(t("自動課金番号", "Recurring payment number"), autoChargeNumber)}
      <a className={styles.open} href={rpFormUrl(changeUrl, paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("変更の画面を開く", "Open the change page")}</a>
      <button type="button" className={styles.close} onClick={onClose}>{t("閉じる", "Close")}</button>
    </div>
  </div>;
}
