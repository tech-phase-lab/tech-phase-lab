import Link from "next/link";
import type { Language } from "@/lib/research/data";
import styles from "./home-tools.module.css";

/** The RIZEL'S DESK cover (owner, fixes-1204): a dark layer over a PRO block with 「TECH PHASE PRO」 and 「🔒 PRO会員限定」, the whole
 * cover one link to the PRO page. The parent sets `position: relative`; whatever sits under it is only a shape, never PRO content. */
export default function ProOverlay({ lang }: { lang: Language }) {
  const ja = lang === "ja";
  return <Link href="/research/pro" className={styles.deskOverlay}>
    <span className={styles.overlayCaption}><span className={styles.overlayLabel}>TECH PHASE PRO</span><strong><span className={styles.overlayLock} aria-hidden="true">🔒</span>{ja ? "PRO会員限定" : "Exclusive to PRO"}</strong></span>
  </Link>;
}
