import { payByLabel, yenLabel, type BankOrderView } from "@/lib/resolute/bank-order";
import { PRO_BANK_COPY as C } from "@/lib/membership/pro-bank";
import { CopyNumber, Refresh } from "../../../resolute/bank/parts";
import { ChangeEmail } from "./change-email";
import styles from "../../../resolute/bank/styles.module.css";

/** お振込のご案内 for Tech Phase PRO yearly (owner, Dec 11): RESOLUTE's page (振込案内_見本.png) with the PRO words, the plan and
 * 「1年間・自動更新なし」. No account yet (ROBOT PAYMENT's 受付 notice not in): 準備中, and the page asks again. */
export default function ProBankGuide({ view, guest = false }: { view: BankOrderView | null; guest?: boolean }) {
 const account = view?.account ?? null;
 // Bought without logging in (pay-screens-1214 §2): 送信先, the address saved at the e-mail step, and 「変更」. Never for a member's order.
 const sendTo = guest ? view?.email ?? null : null;
 return <main className={styles.page} lang="ja" data-bank-guide={account ? "ready" : "preparing"} data-pro-bank="">
  <section className={styles.card}>
   <p className={styles.word}>{C.word}</p>
   <h1 className={styles.title}>{C.title}</h1>
   <p className={styles.lead}>{C.lead}</p>
   <div className={styles.amount}>
    <span>{C.amount}</span>
    <div><b>{view ? yenLabel(view.amount) : "—"}</b>{view?.payBy && <small>{payByLabel(view.payBy)}</small>}</div>
   </div>
   <p className={styles.lead} data-pro-bank-term="">{C.plan}（{C.term}）</p>
   {account ? <dl className={styles.table}>
    <div><dt>{C.bank}</dt><dd>{`${account.bankName}（${account.bankCode}）`}</dd></div>
    <div><dt>{C.branch}</dt><dd>{`${account.branchName}（${account.branchCode}）`}</dd></div>
    <div><dt>{C.account}</dt><dd><span>{`${account.type} ${account.number}`}</span><CopyNumber value={account.number} /></dd></div>
    <div><dt>{C.holder}</dt><dd>{account.holder}</dd></div>
    {sendTo && <div data-send-to=""><dt>{C.sendTo}</dt><dd><span className={styles.sendTo}>{sendTo}</span><ChangeEmail current={sendTo} /></dd></div>}
   </dl> : <><p className={styles.preparing} role="status" aria-live="polite">{C.preparing}</p><Refresh /></>}
   <a className={styles.back} href="/research">{C.back}</a>
   <p className={styles.note}>{C.note}</p>
  </section>
 </main>;
}
