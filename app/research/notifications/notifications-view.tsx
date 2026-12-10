"use client";
import ResearchToolShell from "../research-tool-shell";
import NotificationSettings from "../notification-settings";
import { useResearchLanguage } from "../use-research-language";
import ProTag from "../pro-experience/pro-tag";
import styles from "../notification-page.module.css";
import type { DeviceView } from "@/lib/research/notification-device-view";
/** access: what the server already decided for this member (page.tsx). A FREE member with RESOLUTE gets no PRO tag and no 詳しい設定 link. */
export default function NotificationsView({ access, device = null }: { access?: { pro: boolean; resolute: boolean }; device?: DeviceView | null }) {
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  const pro = access?.pro !== false;
  return <ResearchToolShell lang={lang} setLang={setLang} title={ja ? "スマホ通知" : "Mobile notifications"} description="" showHeading={false}>
    <div className={styles.page} style={{ paddingBottom: 0 }}>
      <div className={styles.eyebrow}><span>NOTIFICATIONS</span></div>
      {/* Owner, Nov 17: the PRO tag sits beside the big title, as on every other PRO page, so it reads 「スマホ通知 PRO」. */}
      <div className={styles.titleRow}><h1 className={styles.title}>{ja ? "スマホ通知" : "Mobile notifications"}</h1>{pro && <ProTag />}</div>
      <div className={styles.subRow}>
        <p className={styles.sub}>{ja ? "大事な動きを、スマホにお知らせします。" : "Get important updates on your phone."}</p>
        {pro && <button type="button" className={styles.jump} onClick={() => document.getElementById("details")?.scrollIntoView({ behavior: "smooth", block: "start" })}>{ja ? "詳しい設定 ↓" : "More settings ↓"}</button>}
      </div>
    </div>
    <NotificationSettings lang={lang} page initialAccess={access} initialDevice={device} />
  </ResearchToolShell>;
}
