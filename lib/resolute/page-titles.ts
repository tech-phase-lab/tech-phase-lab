/** audit-fixes-1208 B5: the browser-tab title of each RESOLUTE page in both languages. The Japanese one is the page's own metadata
 * (the screen's heading in Japanese, 「RESOLUTE | 終値アラート」); the English view swaps it after the page opens
 * (app/resolute/resolute-title.tsx). Owner and test pages keep their own titles and are not listed. */
export const RESOLUTE_TITLES: Readonly<Record<string, { ja: string; en: string }>> = Object.freeze({
  "/resolute": { ja: "RESOLUTE | あなたの投資ルール", en: "RESOLUTE | Your investing rules" },
  "/resolute/diagnosis": { ja: "RESOLUTE | 投資ルール診断", en: "RESOLUTE | Investing rules quiz" },
  "/resolute/alerts": { ja: "RESOLUTE | 終値アラート", en: "RESOLUTE | Alerts" },
  "/resolute/alerts/latest": { ja: "RESOLUTE | 今日のお知らせ", en: "RESOLUTE | Today’s alerts" },
  "/resolute/morning": { ja: "RESOLUTE | 翌朝のひとこと", en: "RESOLUTE | Next morning" },
  "/resolute/thermometer": { ja: "RESOLUTE | 相場の温度計", en: "RESOLUTE | Market gauge" },
  "/resolute/tonight": { ja: "RESOLUTE | 今夜のひと息", en: "RESOLUTE | A moment to breathe" },
  "/resolute/settings": { ja: "RESOLUTE | 言語とタイムゾーン", en: "RESOLUTE | Settings" },
  "/resolute/notebook": { ja: "RESOLUTE | マイルール", en: "RESOLUTE | My rulebook" },
  "/resolute/news": { ja: "RESOLUTE | 衝撃度チェッカー", en: "RESOLUTE | Shock Gauge" },
  "/resolute/wall": { ja: "RESOLUTE | ルールのお守り", en: "RESOLUTE | Your rules, close at hand" },
  "/resolute/simulation": { ja: "RESOLUTE | 資産額シミュレーション", en: "RESOLUTE | Simulation" },
  "/resolute/tax": { ja: "RESOLUTE | 税金の目安", en: "RESOLUTE | Tax estimate (Japan)" },
  "/resolute/checkout": { ja: "RESOLUTE | 購入手続き", en: "RESOLUTE | Checkout" },
  "/resolute/receive": { ja: "RESOLUTE | 購入したRESOLUTEを受け取る", en: "RESOLUTE | Activate your purchase" },
  "/resolute/thanks": { ja: "RESOLUTE | ご購入ありがとうございます", en: "RESOLUTE | Thank you" },
});

/** The title of a RESOLUTE path in a language, or null for a page that is not listed. */
export function resoluteTitle(pathname: string, lang: "ja" | "en"): string | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return RESOLUTE_TITLES[clean]?.[lang] ?? null;
}
