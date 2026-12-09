// US-stock holdings as the screenshot reader returns them (recorded-shape answers, synthetic data only: no real account).
// Each case is the model's raw text for one synthetic broker screen and what the import must make of it (owner, Dec 9: 「米国株の資産管理、
// ちゃんと読み取れるのか、いろいろと試してほしい」). `holdings`: [ticker, shares, avgCostUsd, avgCostFx?] in screen order; `incomplete`:
// [ticker, shares, avgCostUsd] rows to be typed in; `warn`: patterns a warning must match; `quiet`: no warning at all; `mismatch`: the
// cross-check against the printed profit (null: it agrees or cannot be made).
const j = value => JSON.stringify(value);

export const CASES = [
  { id: "C01", screen: "楽天証券・ライト", title: "通常のUSD表示(NVDA / BRK.B / ADR TSM / ETF VOO、特定とNISA)",
    response: j({ broker: "楽天証券", brokerSeen: "楽天証券", reportedGainUsd: 3412.5, holdings: [
      { ticker: "NVDA", name: "エヌビディア", account: "特定", shares: 25, avgCostUsd: 118.4, avgCostJpy: null, currentPriceUsd: 182.1 },
      { ticker: "BRK.B", name: "バークシャー・ハサウェイ B", account: "特定", shares: 4, avgCostUsd: 410.25, avgCostJpy: null, currentPriceUsd: 487.75 },
      { ticker: "TSM", name: "台湾セミコンダクター ADR", account: "NISA", shares: 10, avgCostUsd: 171.3, avgCostJpy: null, currentPriceUsd: 222.3 },
      { ticker: "VOO", name: "バンガード S&P500 ETF", account: "NISA", shares: 3, avgCostUsd: 480, avgCostJpy: null, currentPriceUsd: 813.3333333333334 } ] }),
    expect: { broker: "楽天証券", holdings: [["NVDA", 25, 118.4], ["BRK.B", 4, 410.25], ["TSM", 10, 171.3], ["VOO", 3, 480]], quiet: true, mismatch: null } },
  { id: "C02", screen: "楽天証券・ライト", title: "クラス株をスラッシュで返す(BRK/B)",
    response: j({ holdings: [{ ticker: "BRK/B", shares: 4, avgCostUsd: 410.25 }] }),
    expect: { holdings: [["BRK.B", 4, 410.25]], quiet: true } },
  { id: "C03", screen: "楽天証券・ライト", title: "クラス株を空白で返す(BRK B)",
    response: j({ holdings: [{ ticker: "BRK B", shares: 4, avgCostUsd: 410.25 }] }),
    expect: { holdings: [["BRK.B", 4, 410.25]], quiet: true } },
  { id: "C04", screen: "SEC表記", title: "クラス株をハイフンで返す(BRK-B → 株価会社の表記 BRK.B)",
    response: j({ holdings: [{ ticker: "BRK-B", shares: 4, avgCostUsd: 410.25 }, { ticker: "BF-B", shares: 2, avgCostUsd: 40 }] }),
    expect: { holdings: [["BRK.B", 4, 410.25], ["BF.B", 2, 40]], quiet: true } },
  { id: "C05", screen: "SBI証券・ダーク", title: "ETF(QQQ / SOXL)とADR(ASML)、一般口座、損益マイナス",
    response: "```json\n" + j({ broker: "SBI証券", brokerSeen: "SBI証券", reportedGainUsd: -215.4, holdings: [
      { ticker: "QQQ", name: "インベスコ QQQ", account: "特定", shares: 2, avgCostUsd: 505.1, currentPriceUsd: 520 },
      { ticker: "SOXL", name: "Direxion 半導体ブル3倍", account: "一般", shares: 120, avgCostUsd: 38.92, currentPriceUsd: 36.8 },
      { ticker: "ASML", name: "ASML ホールディング ADR", account: "特定", shares: 1, avgCostUsd: 720, currentPriceUsd: 729.2 } ] }) + "\n```",
    expect: { broker: "SBI証券", holdings: [["QQQ", 2, 505.1], ["SOXL", 120, 38.92], ["ASML", 1, 720]], quiet: true, mismatch: null } },
  { id: "C06", screen: "moomoo・ダーク・右切れ", title: "端株(0.3521株)、数字が文字列",
    response: j({ broker: "moomoo証券", brokerSeen: "moomoo", holdings: [{ ticker: "AAPL", name: "Apple", shares: "0.3521", avgCostUsd: "201.33" }, { ticker: "MSFT", name: "Microsoft", shares: "1.25", avgCostUsd: "402.00" }] }),
    expect: { broker: "moomoo", holdings: [["AAPL", 0.3521, 201.33], ["MSFT", 1.25, 402]], quiet: true } },
  { id: "C07", screen: "moomoo・ダーク・右切れ", title: "数字に $ や「株」が付いたまま返る",
    response: j({ holdings: [{ ticker: "AAPL", shares: "0.3521株", avgCostUsd: "$201.33" }, { ticker: "MSFT", shares: "1.25 株", avgCostUsd: "US$402.00" }, { ticker: "VOO", shares: "3口", avgCostUsd: "480.00 USD" }] }),
    expect: { holdings: [["AAPL", 0.3521, 201.33], ["MSFT", 1.25, 402], ["VOO", 3, 480]], quiet: true } },
  { id: "C08", screen: "マネックス証券・円表示", title: "円の取得単価だけ(ドルも為替も無い)→ 円の取得単価のまま登録し、ドルの取得単価は作らない",
    response: j({ broker: "マネックス", brokerSeen: "マネックス証券", holdings: [{ ticker: "AVGO", name: "ブロードコム", shares: 5, avgCostUsd: null, avgCostJpy: 26850 }, { ticker: "PLTR", name: "パランティア", shares: 30, avgCostUsd: null, avgCostJpy: 9120 }] }),
    expect: { broker: "マネックス証券", holdings: [["AVGO", 5, undefined], ["PLTR", 30, undefined]], warn: [/^AVGO・PLTR は、取得単価が円で表示されていたため、円の取得単価のまま登録します。損益は円で出します。$/] } },
  { id: "C09", screen: "マネックス証券・円表示", title: "円の値をドル欄に入れてしまった(26,850ドル)→ 警告",
    response: j({ holdings: [{ ticker: "AVGO", shares: 5, avgCostUsd: 26850, currentPriceUsd: 270 }] }),
    expect: { holdings: [["AVGO", 5, 26850]], warn: [/AVGO.*円/] } },
  { id: "C10", screen: "楽天証券(ドルと円の両方)", title: "ドルと円の取得単価から取得時の為替",
    response: j({ holdings: [{ ticker: "NVDA", shares: 25, avgCostUsd: 118.4, avgCostJpy: 17760 }] }),
    expect: { holdings: [["NVDA", 25, 118.4, 150]], quiet: true } },
  { id: "C11", screen: "松井証券・会社名だけ", title: "ティッカーが無く日本語の会社名だけ(エヌビディア)",
    response: j({ broker: "松井証券", brokerSeen: "松井証券", holdings: [{ ticker: null, name: "エヌビディア", shares: 10, avgCostUsd: 120 }, { ticker: null, name: "マイクロン・テクノロジー", shares: 15, avgCostUsd: 95.5 }] }),
    expect: { broker: "松井証券", holdings: [["NVDA", 10, 120], ["MU", 15, 95.5]], warn: [/エヌビディア.*NVDA/, /マイクロン・テクノロジー.*MU/] } },
  { id: "C12", screen: "松井証券・会社名だけ", title: "会社名をティッカー欄に入れて返す",
    response: j({ holdings: [{ ticker: "エヌビディア", shares: 10, avgCostUsd: 120 }] }),
    expect: { holdings: [["NVDA", 10, 120]], warn: [/NVDA/] } },
  { id: "C13", screen: "松井証券・会社名だけ", title: "分からない会社名だけ → 名前を出して知らせる(推測しない)",
    response: j({ holdings: [{ ticker: null, name: "ナントカ・ホールディングス", shares: 10, avgCostUsd: 12 }] }),
    expect: { holdings: [], warn: [/ナントカ・ホールディングス/] } },
  { id: "C14", screen: "SBI証券・特定とNISA", title: "同じ銘柄・同じ数字が特定とNISAに1行ずつ → 合計20株",
    response: j({ broker: "SBI証券", reportedGainUsd: 1200, holdings: [
      { ticker: "NVDA", account: "特定", shares: 10, avgCostUsd: 120, currentPriceUsd: 180 },
      { ticker: "NVDA", account: "NISA", shares: 10, avgCostUsd: 120, currentPriceUsd: 180 } ] }),
    expect: { holdings: [["NVDA", 20, 120]], warn: [/NVDA/], mismatch: null } },
  { id: "C15", screen: "SBI証券・特定とNISA", title: "同じ銘柄で取得単価が違う2口座 → 株数を合計・単価を加重平均",
    response: j({ holdings: [{ ticker: "NVDA", account: "特定", shares: 10, avgCostUsd: 100 }, { ticker: "NVDA", account: "NISA", shares: 30, avgCostUsd: 140 }] }),
    expect: { holdings: [["NVDA", 40, 130]], warn: [/NVDA/] } },
  { id: "C16", screen: "SBI証券・特定とNISA", title: "米ドル預り金の行(ティッカー USD)を株として返す → 除く",
    response: j({ holdings: [{ ticker: "NVDA", shares: 10, avgCostUsd: 120 }, { ticker: "USD", name: "米ドル預り金", shares: 1523.4, avgCostUsd: 1 }] }),
    expect: { holdings: [["NVDA", 10, 120]], quiet: true } },
  { id: "C17", screen: "SBI証券・特定とNISA", title: "合計の行・預り金の行(ティッカー無し)→ 警告なしで除く",
    response: j({ holdings: [{ ticker: "NVDA", shares: 10, avgCostUsd: 120 }, { ticker: null, name: "米ドル預り金", shares: 1523.4, avgCostUsd: null }, { ticker: null, name: "合計", shares: null, avgCostUsd: null }, { ticker: "TOTAL", name: "合計", shares: 20, avgCostUsd: 120 }] }),
    expect: { holdings: [["NVDA", 10, 120]], quiet: true } },
  { id: "C18", screen: "ProShares ETF", title: "本物のETF「USD」(ウルトラ半導体)は残す",
    response: j({ holdings: [{ ticker: "USD", name: "プロシェアーズ ウルトラ 半導体", shares: 50, avgCostUsd: 60.5 }] }),
    expect: { holdings: [["USD", 50, 60.5]], quiet: true } },
  { id: "C19", screen: "moomoo(市場つき表記)", title: "市場名つき(NVDA.US / NASDAQ:AMD / TSLA US)",
    response: j({ holdings: [{ ticker: "NVDA.US", shares: 1, avgCostUsd: 100 }, { ticker: "NASDAQ:AMD", shares: 2, avgCostUsd: 150 }, { ticker: "TSLA US", shares: 3, avgCostUsd: 250 }] }),
    expect: { holdings: [["NVDA", 1, 100], ["AMD", 2, 150], ["TSLA", 3, 250]], quiet: true } },
  { id: "C20", screen: "全角表示", title: "全角の英数字(ＮＶＤＡ、１０株)",
    response: j({ holdings: [{ ticker: "ＮＶＤＡ", shares: "１０", avgCostUsd: "１２０．５" }] }),
    expect: { holdings: [["NVDA", 10, 120.5]], quiet: true } },
  { id: "C21", screen: "任意", title: "JSONを配列だけで返す",
    response: j([{ ticker: "NVDA", shares: 10, avgCostUsd: 120 }, { ticker: "AMD", shares: 5, avgCostUsd: 150 }]),
    expect: { holdings: [["NVDA", 10, 120], ["AMD", 5, 150]], quiet: true } },
  { id: "C22", screen: "任意", title: "小文字・前後の空白・カンマ区切り",
    response: j({ holdings: [{ ticker: " soxl ", shares: "1,200", avgCostUsd: "38.92" }, { ticker: "brk.b", shares: 1, avgCostUsd: "1,050.25" }] }),
    expect: { holdings: [["SOXL", 1200, 38.92], ["BRK.B", 1, 1050.25]], quiet: true } },
  { id: "C23", screen: "日本株まじり", title: "日本株(7203)がまじる → その行だけ知らせて飛ばす",
    response: j({ holdings: [{ ticker: "7203", name: "トヨタ自動車", shares: 100, avgCostUsd: 20 }, { ticker: "NVDA", shares: 10, avgCostUsd: 120 }] }),
    expect: { holdings: [["NVDA", 10, 120]], warn: [/ティッカーを読み取れない行/] } },
  { id: "C24", screen: "旧ティッカー", title: "社名変更前のティッカー(FB)→ 読んだまま残す",
    response: j({ holdings: [{ ticker: "FB", name: "メタ・プラットフォームズ", shares: 2, avgCostUsd: 300 }] }),
    expect: { holdings: [["FB", 2, 300]], quiet: true } },
  { id: "C25", screen: "楽天証券(数量が読めない)", title: "数量が読めない行 → 要確認",
    response: j({ holdings: [{ ticker: "MU", shares: null, avgCostUsd: 98.4 }] }),
    expect: { holdings: [], incomplete: [["MU", null, 98.4]], warn: [/MU の株数/] } },
  { id: "C26", screen: "楽天証券・ライト", title: "1行読み落とし → 画面の評価損益と合わないと知らせる",
    response: j({ reportedGainUsd: 3412.5, holdings: [
      { ticker: "NVDA", shares: 25, avgCostUsd: 118.4, currentPriceUsd: 182.1 }, { ticker: "BRK.B", shares: 4, avgCostUsd: 410.25, currentPriceUsd: 487.75 },
      { ticker: "TSM", shares: 10, avgCostUsd: 171.3, currentPriceUsd: 222.3 } ] }),
    expect: { holdings: [["NVDA", 25, 118.4], ["BRK.B", 4, 410.25], ["TSM", 10, 171.3]], quiet: true, mismatch: /合いません/ } },
];

/** Compares one case's result with what is expected; returns the differences (empty when it passes). */
export function check(result, mismatch, expect) {
  const problems = [];
  const close = (a, b, tolerance = 1e-6) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)));
  const got = result.holdings.map(h => [h.ticker, h.shares, h.avgCostUsd, h.avgCostFx]);
  const want = expect.holdings;
  if (got.length !== want.length) problems.push(`銘柄数 ${got.length} (期待 ${want.length})`);
  want.forEach((row, index) => {
    const have = got[index];
    if (!have) return;
    if (have[0] !== row[0]) problems.push(`ティッカー ${have[0]} (期待 ${row[0]})`);
    if (!close(have[1], row[1])) problems.push(`${row[0]} 株数 ${have[1]} (期待 ${row[1]})`);
    if (!close(have[2], row[2])) problems.push(`${row[0]} 取得単価 ${have[2]} (期待 ${row[2]})`);
    if (row[3] !== undefined && !close(have[3], row[3])) problems.push(`${row[0]} 為替 ${have[3]} (期待 ${row[3]})`);
  });
  const incomplete = result.incomplete.map(r => [r.ticker, r.shares, r.avgCostUsd]);
  if (JSON.stringify(incomplete) !== JSON.stringify(expect.incomplete ?? [])) problems.push(`要確認 ${JSON.stringify(incomplete)} (期待 ${JSON.stringify(expect.incomplete ?? [])})`);
  if (expect.broker && result.broker !== expect.broker) problems.push(`証券会社 ${result.broker} (期待 ${expect.broker})`);
  if (expect.quiet && result.warnings.length) problems.push(`余計な警告: ${result.warnings.join(" / ")}`);
  for (const pattern of expect.warn ?? []) if (!result.warnings.some(text => pattern.test(text))) problems.push(`警告が出ない: ${pattern}`);
  if ("mismatch" in expect) {
    if (expect.mismatch === null && mismatch !== null) problems.push(`損益の照合が誤って不一致: ${mismatch}`);
    if (expect.mismatch instanceof RegExp && !(mismatch && expect.mismatch.test(mismatch))) problems.push("損益の不一致を知らせない");
  }
  return problems;
}
