"use client";
import { useState } from "react";
import styles from "./deep-dive.module.css";

/** Dec 18 (owner): the automatic draft's badge and its hold button, shown to the owner accounts only (the loader sets `auto` for them
 * alone). 止める keeps the draft from members (no automatic publishing); 止めを解除 lets the set hours publish it again. */
export default function AutoDiveHold({ ticker, auto, lang }: { ticker: string; auto: { held: boolean; memberVisible: boolean }; lang: "ja" | "en" }) {
  const ja = lang === "ja";
  const [held, setHeld] = useState(auto.held);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = auto.memberVisible && !held ? (ja ? "自動原稿・会員に公開中" : "Auto draft · live for members") : held ? (ja ? "自動原稿・公開を止めています" : "Auto draft · held") : (ja ? "自動原稿・オーナーのみ" : "Auto draft · owner only");
  const toggle = async () => {
    setBusy(true); setFailed(false);
    try {
      const response = await fetch("/api/research/auto-dive/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subject: ticker, release: held }) });
      if (response.ok) setHeld(!held); else setFailed(true);
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <span className={styles.autoDive}>
    <span className={styles.autoBadge}>{label}</span>
    {!(auto.memberVisible && !held) && <button type="button" className={styles.autoButton} onClick={toggle} disabled={busy}>
      {busy ? (ja ? "送信中" : "Sending") : held ? (ja ? "止めを解除" : "Release") : (ja ? "公開を止める" : "Hold")}</button>}
    {failed && <span className={styles.autoFailed}>{ja ? "送れませんでした" : "Not sent"}</span>}
  </span>;
}
