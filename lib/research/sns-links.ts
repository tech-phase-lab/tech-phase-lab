/** RIZEL's social accounts (owner pack sns-links-1201): the one place that holds every SNS link, per display language. */
export type SnsKey = "x" | "youtube" | "instagram" | "tiktok";
export type SnsLink = { key: SnsKey; href: string; label: string };

/** Order on screen: X, YouTube, Instagram, TikTok. */
export const SNS_ORDER: readonly SnsKey[] = ["x", "youtube", "instagram", "tiktok"];

export const SNS_URLS: Readonly<Record<"ja" | "en", Readonly<Record<SnsKey, string>>>> = {
  ja: {
    x: "https://x.com/techphase_rizel",
    youtube: "https://www.youtube.com/@techphase_rizel",
    instagram: "https://www.instagram.com/techphase.rizel/",
    tiktok: "https://www.tiktok.com/@rizel.techphase",
  },
  en: {
    x: "https://x.com/techphase_rizel", // 英語版X作成後に差し替え
    youtube: "https://www.youtube.com/@rizel_techphase_en",
    instagram: "https://www.instagram.com/rizel.techphase.en/",
    tiktok: "https://www.tiktok.com/@rizel.us",
  },
};

const NAMES: Readonly<Record<SnsKey, string>> = { x: "X", youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok" };

/** Screen-reader label: 「リゼルのX」 / "RIZEL on X". */
export function snsLabel(key: SnsKey, lang: "ja" | "en"): string {
  return lang === "ja" ? `リゼルの${NAMES[key]}` : `RIZEL on ${NAMES[key]}`;
}

export function snsLinks(lang: "ja" | "en"): SnsLink[] {
  return SNS_ORDER.map(key => ({ key, href: SNS_URLS[lang][key], label: snsLabel(key, lang) }));
}
