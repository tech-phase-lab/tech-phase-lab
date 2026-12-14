import type { ReactNode } from "react";
import { rpFormUrl, type CardInfo } from "../account-data";
import styles from "./styles.module.css";
import CopyButton from "../copy-button";

/**
 * ROBOT PAYMENT's stop form, with the two numbers it asks for. Shown after 「解約する」 and, until ROBOT PAYMENT's stop notice
 * (rst=4) arrives, again each time the member opens the billing page (owner, Dec 4): closing the form does not stop the charge.
 * English (owner, Dec 5): the form opens with lang=en (checked on the real form, iPhone: "Form of Secession", button "Next"); the
 * guidance names no Japanese label and not the last screen's button, which can only be seen after the numbers are entered.
 */
export default function CardStopGuide({ ja, card, until, children, heading = "h1" }: { ja: boolean; card: CardInfo; until: string | null; children?: ReactNode; heading?: "h1" | "h2" }) {
  const t = (jp: string, en: string) => ja ? jp : en, Heading = heading;
  return <div className={styles.done} data-card-stop="">
    <Heading className={styles.doneTitle}>{t("最後に、カード決済の自動課金を止めてください", "One last step: cancel automatic card payments")}</Heading>
    <p className={styles.doneText}>{t("下のボタンからROBOT PAYMENT（カード決済会社）の退会フォームを開き、次の2つの番号を入れて「退会」を押してください。止めた後も、" + (until ?? "期間の終わり") + "までPROを使えます。",
      "Open the cancellation form from our card processor, ROBOT PAYMENT, below. Enter these two numbers and select Next, then confirm the cancellation on the next screen. You can keep using PRO until " + (until ?? "the end of the paid period") + ".")}</p>
    {/* A copy button beside the 自動課金番号 (owner pack pro-thanks-1205). The 決済番号 has none (owner, Dec 14): the form opens with it
        already filled in (tid). Room below the numbers so the last row is not pressed against the red button (owner, Dec 14). */}
    <div className={`${styles.doneText} ${styles.numbers}`} data-card-numbers="">
      <p className={styles.copyRow}><span>{t("決済番号", "Payment number")}: <b>{card.paymentNumber}</b></span></p>
      <p className={styles.copyRow}><span>{t("自動課金番号", "Recurring payment number")}: <b>{card.autoChargeNumber}</b></span>{card.autoChargeNumber && <CopyButton ja={ja} value={card.autoChargeNumber} className={styles.copy} />}</p>
    </div>
    {card.stopUrl && <a className={styles.stop} href={rpFormUrl(card.stopUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("退会フォームを開く", "Open cancellation form")}</a>}
    {children}
  </div>;
}
