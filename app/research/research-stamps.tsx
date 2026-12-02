"use client";

import type { StampId } from "@/lib/research/saved-document";
import { stampIds } from "@/lib/research/saved-document";
import styles from "./research-stamps.module.css";

/** The five stamps under a saved article's date (owner, Dec 2): one line at every width, a colour each when on, tap again to take off. */
export const stampLabels: Record<StampId, { emoji: string; ja: string; en: string }> = {
  curious: { emoji: "👀", ja: "気になる", en: "Watch" },
  insight: { emoji: "💡", ja: "なるほど", en: "Insight" },
  hot: { emoji: "🔥", ja: "熱い", en: "Hot" },
  caution: { emoji: "⚠️", ja: "注意", en: "Caution" },
  important: { emoji: "⭐", ja: "大事", en: "Key" },
};

export default function ResearchStamps({ chosen, lang, editable, onToggle }: { chosen: StampId[]; lang: "ja" | "en"; editable: boolean; onToggle: (stamp: StampId) => void }) {
  return <div className={styles.stamps} role="group" aria-label={lang === "ja" ? "スタンプ" : "Stamps"} data-pdf="stamps">
    {stampIds.map(stamp => <button key={stamp} type="button" data-stamp={stamp} aria-pressed={chosen.includes(stamp)} disabled={!editable} onClick={() => onToggle(stamp)}>
      <span aria-hidden="true">{stampLabels[stamp].emoji}</span>{stampLabels[stamp][lang]}
    </button>)}
  </div>;
}
