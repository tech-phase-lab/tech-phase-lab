"use client";
import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import PaySheet, { EMAIL_STEP_NOTE } from "../../pay-sheet";
import { giveGuestEmail } from "@/lib/membership/pro-guest-client";
import { BANK_COPY } from "@/lib/resolute/bank-order";
import styles from "../../../resolute/bank/styles.module.css";

/** 「変更」 on the 送信先 row (pay-screens-1214 §2, PRO bought without logging in): the pay sheet's e-mail step with the current address;
 * 次へ saves it with the same call as the checkout's e-mail step (guest-email), then the guide reads it again. */
export function ChangeEmail({ current }: { current: string }) {
 const router = useRouter();
 const [open, setOpen] = useState(false);
 const close = useCallback(() => setOpen(false), []);
 return <>
  <button type="button" className={styles.copy} data-change-email="" onClick={() => setOpen(true)}>{BANK_COPY.change}</button>
  {/* Drawn on document.body (pay-wait-1214 §1): inside the 送信先 <dd> the table's div / dt rules reshaped the sheet. */}
  {open && typeof document !== "undefined" && createPortal(<PaySheet ja onChoose={() => undefined} onClose={close}
   email={{ note: EMAIL_STEP_NOTE.ja, initial: current, submit: address => giveGuestEmail(address, "ja") }}
   onEmailDone={() => { setOpen(false); router.refresh(); }} />, document.body)}
 </>;
}
