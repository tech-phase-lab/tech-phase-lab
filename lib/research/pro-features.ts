/** What a member loses when PRO ends (owner, Nov 5). Only features that are PRO-only today (docs/TECH-PHASE-FREE-PRO-POLICY-2026-10-25.md);
 * each one is gated in the code too. Add to this list only when a feature really becomes PRO-only. */
export const PRO_ONLY_FEATURES: { ja: string; descriptionJa: string; en: string; descriptionEn: string }[] = [
  { ja: "テーマランキング", descriptionJa: "いま強いジャンルをひと目で確認", en: "Theme Ranking", descriptionEn: "See which themes are strong right now" },
  // Nov 22: in the PRO card's order, right under テーマランキング.
  { ja: "トレジャーハント", descriptionJa: "割安銘柄を毎日掘り起こす", en: "Treasure Hunt", descriptionEn: "Daily value finds" },
  { ja: "クジラの足あと", descriptionJa: "機関・空売り・自社株買いの裏側", en: "Whale Tracks", descriptionEn: "Funds, shorts & buybacks" },
  // The earnings summaries are read inside this page, so they are not a separate item (owner, Nov 5).
  { ja: "監視22銘柄", descriptionJa: "リゼルが見ている22銘柄の動き", en: "22 tracked stocks", descriptionEn: "The moves of the 22 stocks Rizel follows" },
  { ja: "銘柄比較", descriptionJa: "気になる銘柄を並べて比べる", en: "Stock comparison", descriptionEn: "Compare stocks side by side" },
  { ja: "ハイテク速報のリアルタイム配信", descriptionJa: "無料より30分早く、全件読めます", en: "Real-time Tech Alerts", descriptionEn: "30 minutes earlier than FREE, and every item" },
  // Named as on every other screen (owner, Nov 29: 「銘柄手帳」 everywhere, not 「ウォッチリストの振り返り」); FREE keeps only the counts.
  { ja: "銘柄手帳", descriptionJa: "週末に、登録銘柄の今週の変化をまとめて確認", en: "Stock Notebook", descriptionEn: "This week's changes for your stocks, every weekend" },
  { ja: "連関マップ（全社）", descriptionJa: "NVDAの無料サンプル以外の企業のマップ", en: "Relationship maps (all companies)", descriptionEn: "Every map except the free NVDA sample" },
  { ja: "米国株の資産管理", descriptionJa: "持ち株の登録・金額を伏せる表示", en: "U.S. stock portfolio", descriptionEn: "Holdings tracking with hidden-amount display" },
  { ja: "PROのスマホ通知", descriptionJa: "決算・監視株ニュース・経済指標など", en: "PRO phone notifications", descriptionEn: "Earnings, watched-stock news, indicators and more" },
  { ja: "RIZEL'S DESK", descriptionJa: "ひとりごと・リゼルに聞く・週刊PRO", en: "RIZEL'S DESK", descriptionEn: "Notes, Ask Rizel and Weekly PRO" },
];
