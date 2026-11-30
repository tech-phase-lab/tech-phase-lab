import { earningsOnlyProviders, providers } from "@/lib/research/intake";
import { icons } from "../notification-icons";
import styles from "./styles.module.css";

const monitored = providers.length, tracked = earningsOnlyProviders.length;
type Icon = keyof typeof icons;
/** The alerts a PRO member chooses on the real phone-notification settings (notification-page-view.tsx), with the same names, lines and
 * icons, in the same order (owner pack pro-samples-pc2-1201, section 3). Left out: RESOLUTE (a separate purchase), 価格通知 (shown there
 * only while the monitor delivers it; off by default) and the owner's 週刊の下書き. A test keeps this list in step with the settings. */
export const PHONE_ALERT_ITEMS: { icon: Icon; ja: string; en: string; descJa: string; descEn: string }[] = [
  { icon: "target", ja: "目標株価の変更", en: "Price target changes", descJa: "監視22銘柄を含む主要な大型株が対象", descEn: "Major large caps, including our 22 monitored stocks" },
  { icon: "earnings", ja: "決算の速報", en: "Earnings updates", descJa: `監視${monitored}銘柄と追跡${tracked}社、計${monitored + tracked}社を網羅`, descEn: `${monitored} monitored and ${tracked} tracked, ${monitored + tracked} in all` },
  { icon: "news", ja: "監視株ニュース", en: "News for selected stocks", descJa: `監視${monitored}銘柄のうち、選んだ銘柄だけ`, descEn: `Only the stocks you pick of the ${monitored} monitored` },
  { icon: "calendar", ja: "経済指標", en: "Economic indicators", descJa: "雇用統計やCPIなど、重要な指標すべて", descEn: "Jobs reports, CPI, and other key economic data" },
  { icon: "notebook", ja: "銘柄手帳のまとめ", en: "Stock Notebook recap", descJa: "日曜の夜に、ウォッチリストの1週間を配信", descEn: "Your watchlist's weekly recap, every Sunday morning (ET)" },
  { icon: "weekly", ja: "週刊PRO", en: "PRO Weekly", descJa: "毎週、新しい号が公開されたときにお知らせ", descEn: "When a new issue is published each week" },
  { icon: "bell", ja: "ひとりごと", en: "RIZEL’s Notes", descJa: "リゼルが新しく書いたら、すぐ通知", descEn: "As soon as Rizel posts a new note" },
  { icon: "chat", ja: "リゼルに聞く", en: "Ask Rizel", descJa: "あなたの質問に回答がついたとき", descEn: "When your question gets an answer" },
];

/** Beside the phone-notification video on a computer (mockup 02, lower half): a heading, one line, then the alerts. Phones never show it. */
export default function PhoneAlertsSide({ ja }: { ja: boolean }) {
  return <div className={styles.videoSide}>
    <h2 className={styles.sideTitle}>{ja ? "大事な動きを、スマホにお知らせ" : "Important moves, straight to your phone"}</h2>
    <p className={styles.sideLead}>{ja ? "届けたい通知だけ選べます。" : "Pick only the alerts you want."}</p>
    <ul className={styles.alertList}>{PHONE_ALERT_ITEMS.map(item => <li key={item.icon} className={styles.alertItem}>
      <span className={styles.alertIcon} aria-hidden="true">{icons[item.icon]}</span>
      <span className={styles.alertText}><b>{ja ? item.ja : item.en}</b><small>{ja ? item.descJa : item.descEn}</small></span>
    </li>)}</ul>
  </div>;
}
