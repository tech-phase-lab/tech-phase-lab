import { BANK_COPY, payByLabel, yenLabel, type BankOrderView } from "@/lib/resolute/bank-order";
import { TECH_PHASE_HOME } from "@/lib/resolute/tech-phase-back";
import { CopyNumber, Refresh } from "./parts";
import styles from "./styles.module.css";

/** お振込のご案内 itself (振込案内_見本.png). No account yet (ROBOT PAYMENT's 受付 notice not in): 準備中, and the page asks again. */
export default function BankGuide({ view, guest = false }: { view: BankOrderView | null; guest?: boolean }) {
 const account = view?.account ?? null;
 // Bought without an account (pay-screens-1214 §2): 送信先, the address kept with the order. Shown only: RESOLUTE keeps the first
 // address given for an order (store.guestCardBuyer), so there is no 「変更」 here. Never for a member's order.
 const sendTo = guest ? view?.email ?? null : null;
 return <main className={styles.page} lang="ja" data-bank-guide={account ? "ready" : "preparing"}>
  <section className={styles.card}>
   <p className={styles.word}>{BANK_COPY.word}</p>
   <h1 className={styles.title}>{BANK_COPY.title}</h1>
   <p className={styles.lead}>{BANK_COPY.lead}</p>
   <div className={styles.amount}>
    <span>{BANK_COPY.amount}</span>
    <div><b>{view ? yenLabel(view.amount) : "—"}</b>{view?.payBy && <small>{payByLabel(view.payBy)}</small>}</div>
   </div>
   {account ? <dl className={styles.table}>
    <div><dt>{BANK_COPY.bank}</dt><dd>{`${account.bankName}（${account.bankCode}）`}</dd></div>
    <div><dt>{BANK_COPY.branch}</dt><dd>{`${account.branchName}（${account.branchCode}）`}</dd></div>
    <div><dt>{BANK_COPY.account}</dt><dd><span>{`${account.type} ${account.number}`}</span><CopyNumber value={account.number} /></dd></div>
    <div><dt>{BANK_COPY.holder}</dt><dd>{account.holder}</dd></div>
    {sendTo && <div data-send-to=""><dt>{BANK_COPY.sendTo}</dt><dd><span className={styles.sendTo}>{sendTo}</span></dd></div>}
   </dl> : <><p className={styles.preparing} role="status" aria-live="polite">{BANK_COPY.preparing}</p><Refresh /></>}
   <a className={styles.back} href={TECH_PHASE_HOME}>{BANK_COPY.back}</a>
   <p className={styles.note}>{BANK_COPY.note}</p>
  </section>
 </main>;
}
