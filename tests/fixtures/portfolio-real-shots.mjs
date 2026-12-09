// Real broker screenshots read on production on Dec 9 2026 (techphase.app, PRO test session; nothing was saved). The pictures are not kept
// here; each case is the reader's answer in the shape the production API returned it (the rows, tickers, account types and the yen costs the
// reader put in avgCostJpy), written as the model's JSON, plus the fields the new prompt asks for (brokerSeen, fxRate, cut). `truth` is what
// the screen really shows (read by eye); the test file states the expected outcome for each picture after the fix.
const j = value => JSON.stringify(value);

/** 7.jpg — SBI-style 口座管理 / 保有証券 (397 × 2000). Costs in yen only; 参考為替レート 米ドル/円 = 160.85 at the top; no broker name.
 * The reader's ticker mistakes kept as production made them: SNDU read as SNDK (from the fund's name), SPCX read as SPXC. */
export const SBI_ROWS = [
  // ticker as read, name on the screen, account, shares, yen cost per share, price (USD)
  ["AAPL", "アップル", "特定", 20, 54624, 351.19],
  ["CRWD", "クラウド ストライク ホー...", "特定", 30, 40458, 232.97],
  ["GOOGL", "アルファベット A", "特定", 25, 46612, 299.97],
  ["HPE", "ヒューレット パッカード...", "特定", 100, 10787, 46.67],
  ["JPM", "JP モルガン チェース", "特定", 30, 54809, 324.11],
  ["MSTR", "ストラテジー Inc A", "特定", 60, 22727, 85.39],
  ["MU", "マイクロン テクノロジー", "特定", 10, 155027, 731.58],
  ["NBIS", "ネビウス グループ A", "特定", 50, 26628, 103.64],
  ["NVDA", "エヌビディア", "特定", 55, 33186, 156.67],
  ["PLTR", "パランティア テクノロジ...", "特定", 40, 29951, 180.55],
  ["SKHY", "SK ハイニックス ADR", "特定", 40, 25466, 133.98],
  ["SNDK", "サンディスク", "特定", 56, 29048, 93.87],
  ["SNDK", "TRex 2倍 ロング SNDK...", "特定", 5000, 515, 3.44],
  ["SOXL", "Direxion デイリー半導体...", "特定", 400, 9104, 45.67],
  ["SPXC", "スペース エクスプロレー...", "特定", 50, 21760, 137.5],
  ["TSLA", "テスラ", "特定", 20, 61973, 424.46],
  ["NVDA", "エヌビディア", "NISA", 260, 8252, 156.67],
  ["PLTR", "パランティア テクノロジ...", "NISA", 109, null, null],
  ["TSM", "台湾セミコンダクター ADR", "旧NISA", 70, 15734, 378.32],
];
const sbi = (rows, extra) => j({ broker: "楽天証券", brokerSeen: null, reportedGainUsd: null, ...extra,
  holdings: rows.map(([ticker, name, account, shares, jpy, price]) => ({ ticker, name, account, shares, avgCostUsd: null, avgCostJpy: jpy, currentPriceUsd: price })) });

export const SHOTS = {
  /** 7.jpg with the screen's rate read (what the new prompt asks for). */
  "7": sbi(SBI_ROWS, { fxRate: 160.85 }),
  /** 7.jpg if the rate is not read: the yen costs stay visible. */
  "7-no-rate": sbi(SBI_ROWS, { fxRate: null }),
  /** 7-top.jpg — the top 42% of 7.jpg; production read HPE as HPQ. */
  "7-top": sbi([["AAPL", "アップル", "特定", 20, 54624, 351.19], ["CRWD", "クラウド ストライク ホー...", "特定", 30, 40458, 232.97], ["GOOGL", "アルファベット A", "特定", 25, 46612, 299.97],
    ["HPQ", "ヒューレット パッカード...", "特定", 100, 10787, 46.67], ["JPM", "JP モルガン チェース", "特定", 30, 54809, 324.11], ["MSTR", "ストラテジー Inc A", "特定", 60, 22727, 85.39]], { fxRate: 160.85 }),
  /** 5.jpg — 残高照会 ドル表示, no broker name. Production put 時価評価額 into currentPriceUsd; 取得平均 is cut at the right edge. */
  "5": j({ broker: "SBI証券", brokerSeen: null, fxRate: null, reportedGainUsd: 4677.4, holdings: [
    { ticker: "AVGO", name: "ブロードコム", account: "特定", shares: 20, avgCostUsd: 345.5, avgCostJpy: null, currentPriceUsd: 6794.4, cut: true },
    { ticker: "GOOGL", name: "アルファベット クラスA", account: "特定", shares: 20, avgCostUsd: 293.5, avgCostJpy: null, currentPriceUsd: 5792, cut: true },
    { ticker: "NET", name: "クラウドフレア クラスA", account: "特定", shares: 20, avgCostUsd: 305, avgCostJpy: null, currentPriceUsd: 7160, cut: true },
    { ticker: "PANW", name: "パロ・アルト・ネットワ…", account: "特定", shares: 20, avgCostUsd: 357.7, avgCostJpy: null, currentPriceUsd: 8851.4, cut: true },
    { ticker: "QNT", name: "クアンティヌアム", account: "特定", shares: 200, avgCostUsd: 38.6, avgCostJpy: null, currentPriceUsd: 9698, cut: true },
    { ticker: "SPCX", name: "スペースX(スペース…", account: "特定", shares: 20, avgCostUsd: 130.6, avgCostJpy: null, currentPriceUsd: 2758.6, cut: true } ] }),
  /** 4.jpg — kaView Prime cards: USD costs, 換算レート 104.62 on every card (the USD/JPY of the screen's day, used for the yen value: not a
   * rate at purchase, so fxAtPurchase stays null), no broker name, no purchase day. Production read every row right. */
  "4": j({ broker: "楽天証券", brokerSeen: null, fxRate: 104.62, reportedGainUsd: null, holdings: [
    { ticker: "NIO", name: "NIO Inc", shares: 3911, avgCostUsd: 6.78, currentPriceUsd: 61.25 },
    { ticker: "SNDL", name: "SNDL Inc", shares: 40177, avgCostUsd: 0.67, currentPriceUsd: 2.94 },
    { ticker: "FCEL", name: "Fuelcell Energy Inc", shares: 3851, avgCostUsd: 2.45, currentPriceUsd: 26.51 },
    { ticker: "PLUG", name: "Plug Power Inc", shares: 1386, avgCostUsd: 13.37, currentPriceUsd: 64.32 },
    { ticker: "IDEX", name: "Ideanomics Inc", shares: 4358, avgCostUsd: 1.65, currentPriceUsd: 4.95 } ] }),
  /** 6.jpg — 米国株式ポートフォリオ 円貨表示: 時価評価額 in yen only, no shares, no cost, no broker name. */
  "6": j({ broker: "楽天証券", brokerSeen: null, fxRate: null, reportedGainUsd: null, holdings: [
    ["NVDA", "エヌビディア"], ["NFLX", "ネットフリックス"], ["GOOGL", "アルファベット クラスA"], ["AAPL", "アップル"], ["MSFT", "マイクロソフト"], ["CRWV", "コアウィーブ"],
  ].map(([ticker, name]) => ({ ticker, name, shares: null, avgCostUsd: null, avgCostJpy: null, currentPriceUsd: null })) }),
  /** 3.jpg — 米国株ポートフォリオ infographic: composition percentages only. */
  "3": j({ broker: null, brokerSeen: null, fxRate: null, reportedGainUsd: null, holdings: ["TSLA", "SOFI", "PLTR", "IONQ", "CRSP", "CRWV", "ASTS", "SPCX", "OKLO"]
    .map(ticker => ({ ticker, name: ticker, shares: null, avgCostUsd: null, avgCostJpy: null, currentPriceUsd: null })) }),
};
