import type { Language } from "@/lib/research/data";
import styles from "./free-alerts-line.module.css";

/** The FREE version's one quiet line on ハイテク速報 and the company page's news monitor (owner pack free-note-1202): grey 12px text,
 * no box, no gold, no link. The header's PRO button is enough of a way to PRO, so nothing else is added. Shown to FREE only. */
export default function FreeAlertsLine({ lang, className }: { lang: Language; className?: string }) {
  return <p className={className ? `${styles.line} ${className}` : styles.line} role="note">{lang === "ja" ? "FREE版・30分遅れ・新着5件" : "FREE · 30 min behind · latest 5"}</p>;
}
