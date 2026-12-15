import type { ReactNode } from "react";
import { rpFormUrl, type CardInfo } from "../account-data";
import styles from "./styles.module.css";
import CopyButton from "../copy-button";
import Phrases from "../../phrases";

/**
 * ROBOT PAYMENT's stop form, with the 自動課金番号 it asks for (the 決済番号 comes in through tid). Shown after 「解約する」 and, until ROBOT PAYMENT's stop notice
 * (rst=4) arrives, again each time the member opens the billing page (owner, Dec 4): closing the form does not stop the charge.
 * English (owner, Dec 5): the form opens with lang=en (checked on the real form, iPhone: "Form of Secession", button "Next"); the
 * guidance names no Japanese label and not the last screen's button, which can only be seen after the numbers are entered.
 */
export default function CardStopGuide({ ja, card, until, children, heading = "h1" }: { ja: boolean; card: CardInfo; until: string | null; children?: ReactNode; heading?: "h1" | "h2" }) {
  const t = (jp: string, en: string) => ja ? jp : en, Heading = heading;
  return <div className={styles.done} data-card-stop="">
    <Heading className={`${styles.doneTitle} ${styles.balance}`}>{ja ? <Phrases text="カード決済の自動課金を止める" /> : "Cancel automatic card payments"}</Heading>
    <p className={`${styles.doneText} ${styles.balance}`}>{/* One sentence; it breaks only between phrases and never inside 「退会フォームを開き、」 (owner pack card-stop-1214). */}
      {ja ? <><Phrases text="下記の番号をコピーしたあとに" /><wbr /><span style={{ whiteSpace: "nowrap" }}>退会フォームを開き、</span><wbr /><Phrases text={"解約の手続きを進めてください。止めたあとも" + (until ?? "期間の終わり") + "まではPROが使えます。"} /></>
      : "Copy the number below, then open the cancellation form and follow the steps. You can keep using PRO until " + (until ?? "the end of the paid period") + "."}</p>
    {/* Only the 自動課金番号 is shown (owner pack card-stop-1214): the form opens with the 決済番号 already filled in (tid). */}
    {card.autoChargeNumber && <div className={styles.numbers} data-card-numbers="">
      <span className={styles.numberLabel}>{t("自動課金番号", "Recurring payment number")}</span>
      <span className={styles.numberRow}><b>{card.autoChargeNumber}</b><CopyButton ja={ja} value={card.autoChargeNumber} className={styles.copy} /></span>
    </div>}
    {card.stopUrl && <a className={styles.stop} href={rpFormUrl(card.stopUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("退会フォームを開く", "Open cancellation form")}</a>}
    {children}
  </div>;
}
