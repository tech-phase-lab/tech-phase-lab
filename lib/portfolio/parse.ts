import type { Holding } from "./calc.ts";
import { OTHER, normalizeBroker } from "./brokers.ts";
import { canonicalTicker } from "./symbols.ts";
import { japaneseNamePairs, tickerForJapaneseName } from "../research/stock-search.ts";
import themeNames from "../research/theme-stock-names.json" with { type: "json" };

/** What the screenshot reader returns, checked here before anything reaches the screen or storage. The model's answer is never trusted:
 * every number is range-checked, tickers are normalised, duplicates are merged and anything doubtful becomes a warning for the reader to see. */
export type Incomplete = { ticker: string; name?: string; shares: number | null; avgCostUsd: number | null;
  /** The cost per share in yen as the screen showed it, on a row whose share count is missing (a complete row keeps it as its avgCostJpy). */
  avgCostJpy?: number;
  /** The ticker does not fit the company name on the same row: shown as 要確認 for the reader to check. */
  check?: true;
  /** The purchase day, only when the row showed one. */ boughtOn?: string };
/** A complete row; `check` as in Incomplete. */
export type ReadHolding = Holding & { check?: true };
export type Parsed = { /** The broker the screen came from, one canonical name (その他 when it cannot be told). */ broker: string; holdings: ReadHolding[]; incomplete: Incomplete[]; /** Tickers in the order they appear on the screen. */ order: string[]; warnings: string[]; reportedGainUsd: number | null; screenPrices: Record<string, number>;
  /** The USD/JPY rate printed on the screen (SBI's 参考為替レート), when one was read. Today's rate: never used to turn a yen cost into dollars. */ fxRate: number | null;
  /** No row had a share count or a cost (a composition chart, a yen valuation list): one message instead of one per row. */ noNumbers: boolean;
  /** The cross-check against the printed profit is meaningful only when every price and cost was read as such (not converted, cut or doubtful). */ checkable: boolean };

export const PARSE_PROMPT = `これは日本の証券会社アプリの、米国株の「保有銘柄」画面のスクリーンショットです。画面に見える銘柄の行を、すべて読み取ってください。
JSONだけを返します(説明文や記号は付けません)。形は次のとおりです。
{"broker":null,"brokerSeen":null,"fxRate":null,"holdings":[{"ticker":"NVDA","name":"エヌビディア","account":"特定","shares":10,"avgCostUsd":120.5,"avgCostJpy":null,"currentPriceUsd":130.2,"fxAtPurchase":null,"boughtOn":null,"cut":false}],"reportedGainUsd":1234.56}
決まり:
- broker は証券会社の名前。画面に会社名かロゴがはっきり見えるときだけ、その名前を入れ、brokerSeen に画面で見えた会社名の文字をそのまま入れる。アプリの配色・並び方・画面の名前(残高照会、口座管理など)から推測しない。見えないときは broker も brokerSeen も null。楽天証券 / SBI証券 / マネックス証券 / 松井証券 / auカブコム証券 / 大和証券 / 野村證券 / SMBC日興証券 / moomoo のどれかで答える。
- ticker は、その行に印字されているティッカー(英字)を、1文字ずつそのまま写す。BRK.B なども画面の書き方のまま返す。知っている会社のティッカーに直したり、文字を入れ替えたりしない。HPE を HPQ に、SPCX を SPXC に、SNDU を SNDK にしない。「TRex 2倍 ロング SNDK…」の SNDK のような、銘柄名の中の英字はティッカーではない。画面にティッカーが無く会社名だけのときは、ticker を null にして name に会社名を入れる。銘柄名が途中で切れていても、そのまま name に入れてよい。
- account は口座の種類で、特定・一般・NISA・旧NISA など。見えなければ null。同じ銘柄が口座ごとに別の行になっていれば、行ごとに分けて返す。
- 合計・小計の行、ドルの預り金や買付余力などのお金の行は入れない。
- 列の意味を取り違えない。shares は株数で、保有数量・保有数の列の数字。「執行中」「売却可能数」の数字は使わない。端株は小数のまま返す。
- avgCostUsd は1株あたりの平均取得価額で、取得平均・平均取得単価・取得単価の列のドルの数字。取得単価が円(¥、円)のときは avgCostUsd を null にして、avgCostJpy に円の値を入れる。
- currentPriceUsd は1株あたりの現在値で、現在値・現在価格・株価の列のドルの数字。時価評価額・評価額・時価(株数×株価の金額)や評価損益は入れない。見えなければ null。
- fxRate は、画面に出ているドル円の為替レートで、参考為替レート・換算レートなど。見えなければ null。
- fxAtPurchase は、その行に「取得時為替」「約定時為替」「取得レート」のように、買ったときの為替だと書かれたレートがあるときだけ入れる。「換算レート」「参考為替レート」のような、いまの評価額を円にするためのレートは fxAtPurchase に入れない。どちらか分からないときも null。
- boughtOn は、その行に取得日・約定日・買付日が出ているときだけ、YYYY-MM-DD で返す。出ていなければ null。今日の日付や画面の日付を入れない。
- reportedGainUsd は画面の一番上に出ている評価損益の合計で、ドルのもの。円の値しか無いときや、見えないときは null。
- 数字は数字だけで返し、$ や 株 などの単位とカンマは付けない。数字が画面の端で切れているときは、見えている桁だけを返して、その行の cut を true にする。
- 構成比(%)や評価額から、株数や取得単価を計算しない。画面に無い数字は null にする。読み取れない行は、推測せずに飛ばす。
- 画面にない銘柄を足さない。`;

/** The extra lines when one tall screenshot is sent as several overlapping pictures (see lib/portfolio/tiles.ts). */
export const tilesPrompt = (count: number) => `${PARSE_PROMPT}
- 画像は1枚の縦長のスクリーンショットを、上から順に${count}枚に分けたものです。となり合う画像は少し重なっています。重なった部分に写っている行は1回だけ返してください。為替レートや合計は、どの画像に写っていても読み取ってください。`;

/** A number as the model wrote it: full-width digits, thousands commas and a dollar or share unit left on it ("$201.33", "US$402.00",
 * "0.3521株", "3口", "480.00 USD") are read; a yen amount ("26,850円") is not a dollar amount and stays unread. */
const num = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.normalize("NFKC").replace(/[,\s]/g, "").replace(/^(?:US\$|\$)/i, "").replace(/(?:USD|ドル|株|口)$/i, "");
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};
/** A yen amount as the model wrote it ("54,624", "¥54,624", "54,624円"). */
const yenNum = (value: unknown): number | null => num(typeof value === "string" ? value.normalize("NFKC").replace(/^[¥￥]/, "").replace(/円$/, "") : value);
/** A summary or money row the model may still return (合計, ドルの預り金): never a holding, and not worth a warning. */
const SUMMARY = /^(?:合計|小計|総合計|総計|評価額合計|TOTAL|SUBTOTAL|GRAND ?TOTAL)$/i;
const MONEY = /預り金|預かり金|外貨預|買付余力|現金|ＭＭＦ|MMF|キャッシュ/i;
const plausibleFx = (fx: number | null): fx is number => fx !== null && fx > 50 && fx < 400;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** The model may wrap its JSON in code fences or text; take the first balanced object (or array: a bare list of rows is read as the rows). */
export function extractJson(text: string): unknown {
  const object = text.indexOf("{"), array = text.indexOf("[");
  if (array >= 0 && (object < 0 || array < object)) {
    const list = balanced(text, array);
    if (Array.isArray(list) && list.length && list.every(row => row && typeof row === "object" && !Array.isArray(row))) return { holdings: list };
  }
  return object < 0 ? null : balanced(text, object);
}
function balanced(text: string, start: number): unknown {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') inString = false; continue; }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth++;
    else if ((char === "}" || char === "]") && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

// ---- The company name on the row against the ticker read (Dec 9 production read: HPE → HPQ, SPCX → SPXC, SNDU → SNDK) ----

/** Spellings broker screens use that the site's tables do not have yet (SBI: 「スペース エクスプロレー…」, 「台湾セミコンダクター ADR」). */
const BROKER_NAMES: [string, string][] = [["SPCX", "スペース・エクスプロレーション・テクノロジーズ"], ["TSM", "台湾セミコンダクター"]];
/** A name folded for comparing: no spaces or dots, no share class or ADR at the end; `cut` when the screen ended it with an ellipsis. */
function foldName(raw: string): { text: string; cut: boolean } {
  let text = raw.normalize("NFKC").trim();
  const cut = /(?:…|\.{2,}|‥)$/.test(text);
  text = text.replace(/(?:…|\.{2,}|‥)+$/, "").replace(/[\s・･]+/g, "").toUpperCase();
  if (!cut) text = text.replace(/(?:\(?ADR\)?|クラス[A-Z]|(?<=[^A-Z])[A-Z])$/, "");
  return { text, cut };
}
let knownNames: [string, string][] | null = null;
const known = () => knownNames ??= [...japaneseNamePairs(), ...Object.entries(themeNames as Record<string, { ja?: string }>).flatMap(([ticker, n]) => n.ja ? [[ticker, n.ja] as [string, string]] : []), ...BROKER_NAMES]
  .map(([ticker, name]) => [ticker, foldName(name).text] as [string, string]).filter(([, name]) => name.length >= 2);
/** The tickers whose Japanese name is the name on the row (a cut-off name matches the names it begins). Empty when the company is unknown. */
export function tickersForRowName(name: string): string[] {
  const { text, cut } = foldName(name);
  if (text.length < 2 || !/[぀-ヿ一-鿿]/.test(text)) return [];
  const found = new Set<string>();
  for (const [ticker, k] of known())
    if (k === text || (cut && text.length >= 4 && k.startsWith(text)) || (k.length >= 4 && text.startsWith(k))) found.add(ticker);
  return [...found];
}
/** Two tickers of one company (GOOG / GOOGL, BRK.A / BRK.B). */
const related = (a: string, b: string) => a.startsWith(b) || b.startsWith(a) || a.split(".")[0] === b.split(".")[0];
const LEVERAGED = /倍|ロング|ショート|ブル|ベア|レバレッジ|インバース|ETF|ETN|デイリー|トラスト|ファンド|オプション|インカム/i;

/** A warning when the ticker read does not fit the company name on the same row; null when it fits or the name says nothing. */
export function nameMismatch(ticker: string, name: string): string | null {
  const shown = name.trim();
  if (!shown || shown.toUpperCase() === ticker) return null;
  // The ticker of the underlying stock inside a fund's name (「TRex 2倍 ロング SNDK…」 is SNDU, not SNDK).
  const words: string[] = shown.normalize("NFKC").match(/(?<![A-Za-z0-9])[A-Z][A-Z0-9]{0,5}(?:\.[A-Z](?![A-Za-z0-9]))?(?![A-Za-z0-9])/g) ?? [];
  if (words.includes(ticker) && LEVERAGED.test(shown.normalize("NFKC")))
    return `${ticker}: 銘柄名「${shown.slice(0, 24)}」の中の ${ticker} を読んだかもしれません。レバレッジ型などのETFは、元の銘柄とは別のティッカーです。画面のティッカーを確認してください。`;
  const candidates = tickersForRowName(shown);
  if (!candidates.length || candidates.length > 3 || candidates.some(c => related(c, ticker))) return null;
  return `${ticker}: 銘柄名「${shown.slice(0, 24)}」からは ${candidates.join("・")} のようです。画面のティッカーを確認してください。`;
}
/** Two rows with one ticker are one stock only when their names agree (one may be cut off): 「サンディスク」 and 「TRex 2倍 ロング SNDK…」 are not. */
function sameName(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return true;
  const x = foldName(a).text, y = foldName(b).text;
  return !x || !y || x.startsWith(y) || y.startsWith(x);
}

type Read = { ticker: string; name?: string; account: string; shares: number | null; avg: number | null; jpy: number | null; fx?: number; boughtOn?: string; price: number | null; cut: boolean; check: boolean; priceDoubt: boolean };

export function normalizeParsed(raw: unknown): Parsed {
  const warnings: string[] = [];
  const order: string[] = [];
  const screenPrices: Record<string, number> = {};
  const body = Array.isArray(raw) ? { holdings: raw } as Record<string, unknown> : raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const list = Array.isArray(body.holdings) ? body.holdings.slice(0, 100) : [];
  if (!Array.isArray(body.holdings)) warnings.push("画面から銘柄を読み取れませんでした。");
  const fxRead = num(body.fxRate);
  const fxRate = plausibleFx(fxRead) ? fxRead : null;
  const rows: Read[] = [];
  for (const item of list) {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const written = typeof row.ticker === "string" ? row.ticker.trim() : "";
    const label = typeof row.name === "string" ? row.name.trim() : "";
    if (SUMMARY.test(written) || SUMMARY.test(label) || MONEY.test(label) || (!written && MONEY.test(label))) continue;
    let ticker = canonicalTicker(written);
    const shares = num(row.shares);
    let avg = num(row.avgCostUsd);
    const jpy = yenNum(row.avgCostJpy);
    let byName = false;
    if (!ticker) {
      // Only the company name on the screen (松井証券 style 「エヌビディア」): the ticker of that exact Japanese name, said so to be checked.
      const shown = label || written;
      const found = tickerForJapaneseName(label) ?? (written ? tickerForJapaneseName(written) : null);
      if (!found) { warnings.push(`ティッカーを読み取れない行がありました(${(shown || "不明").slice(0, 20)})`); continue; }
      warnings.push(`「${shown.slice(0, 20)}」を ${found} として読み取りました。合っているか確認してください。`);
      ticker = found; byName = true;
    }
    if (shares !== null && (!(shares > 0) || shares > 1e9)) { warnings.push(`${ticker}: 株数が正しくないため、飛ばしました。`); continue; }
    if (avg !== null && (!(avg > 0) || avg > 1e7)) { warnings.push(`${ticker}: 平均取得価額(ドル)が正しくないため、飛ばしました。`); continue; }
    const name = label ? label.slice(0, 40) : byName && written ? written.slice(0, 40) : undefined;
    let fx: number | undefined;
    // The rate the row labels as the one it was bought at (取得時為替). A 換算レート or 参考為替レート is today's rate for the yen value, never this
    // (kaView's 換算レート 104.62 is the USD/JPY of the screen's day, the same on every card: 3,911 × 61.25 × 104.62 ≈ its 時価評価額).
    const boughtAt = num(row.fxAtPurchase);
    if (plausibleFx(boughtAt)) fx = boughtAt;
    // A yen-only cost becomes dollars only at the rate the row gives for the purchase. SBI 口座管理 prints the cost in yen with its own
    // 参考為替レート, but that is today's rate: dividing by it gives a wrong-signed dollar gain (owner pack 12/9 B: $100 bought at 120 = 12,000円,
    // now $90 at 150 → "$80", +$10 for a $10 loss). Such a row keeps its yen cost and shows its gain in yen only.
    if (avg === null && jpy !== null && jpy > 0 && fx !== undefined) {
      avg = round4(jpy / fx);
    } else if (avg !== null && jpy !== null && jpy > 0 && fx === undefined) {
      const derived = jpy / avg;
      if (plausibleFx(derived)) fx = derived;
    }
    // A purchase day only when the row shows one (never today's date by default).
    const day = typeof row.boughtOn === "string" ? row.boughtOn.normalize("NFKC").trim().replace(/\//g, "-") : "";
    const boughtOn = /^(19[89]\d|20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day) ? day : undefined;
    let price = num(row.currentPriceUsd);
    let priceDoubt = false;
    // 時価評価額 (shares × price) read as the price (5.jpg: 6,794.40 for 20 AVGO at about 340): not a price per share, so not used.
    if (price !== null && price > 0 && avg !== null && shares !== null && shares > 1 && price / avg >= 5) {
      const perShare = price / shares / avg;
      if (perShare > 0.2 && perShare < 5) { price = null; priceDoubt = true; }
    }
    const mismatch = byName ? null : nameMismatch(ticker, label);
    if (mismatch) warnings.push(mismatch);
    rows.push({ ticker, name, account: typeof row.account === "string" ? row.account.normalize("NFKC").trim().slice(0, 12) : "", shares, avg, jpy: jpy !== null && jpy > 0 ? jpy : null, fx, ...(boughtOn ? { boughtOn } : {}), price: price !== null && price > 0 ? price : null,
      cut: row.cut === true, check: !!mismatch, priceDoubt });
  }

  // One ticker on several rows: 特定 / NISA / 旧NISA lots add up, a row repeated (two screens overlapping) is kept once. A row whose ticker
  // is in doubt, or whose company name differs, stays on its own row.
  type Lot = Read & { accounts: string[] };
  const lots: Lot[] = [];
  const costNote = new Set<string>();
  for (const row of rows) {
    if (!order.includes(row.ticker)) order.push(row.ticker);
    const into = row.check ? undefined : lots.find(lot => lot.ticker === row.ticker && !lot.check && sameName(lot.name, row.name));
    if (!into) { lots.push({ ...row, accounts: [row.account] }); continue; }
    const otherAccount = row.account !== "" && !into.accounts.includes(row.account);
    if (!otherAccount && into.shares === row.shares && into.avg === row.avg && into.jpy === row.jpy) { warnings.push(`${row.ticker}: 同じ行が2回ありました。1つにまとめました。`); continue; }
    const shares = into.shares !== null && row.shares !== null ? into.shares + row.shares : null;
    const weighted = (a: number | null, b: number | null) => a !== null && b !== null && into.shares !== null && row.shares !== null && shares ? (into.shares * a + row.shares * b) / shares : null;
    const avg = weighted(into.avg, row.avg);
    const jpy = weighted(into.jpy ?? (into.avg !== null && into.fx ? into.avg * into.fx : null), row.jpy ?? (row.avg !== null && row.fx ? row.avg * row.fx : null));
    const fx = avg !== null && jpy !== null && plausibleFx(jpy / avg) ? jpy / avg : undefined;
    const accounts = [...into.accounts, row.account];
    const labels = [...new Set(accounts.filter(Boolean))];
    warnings.push(otherAccount
      ? `${row.ticker}: 口座ごとの行(${labels.join("・")})を合計しました。確認してください。`
      : `${row.ticker}: 2行ありました。株数を合計して、平均取得価額を平均しました。確認してください。`);
    if (avg === null && jpy === null && into.shares !== null && row.shares !== null) {
      costNote.add(row.ticker);
      warnings.push(`${row.ticker}: 取得単価を読めない行があるため、平均取得価額は空けています。入力してください。`);
    }
    Object.assign(into, { shares, avg, jpy: avg === null ? jpy : null, fx, boughtOn: into.boughtOn === row.boughtOn ? into.boughtOn : undefined, accounts, price: into.price ?? row.price, cut: into.cut || row.cut, priceDoubt: into.priceDoubt || row.priceDoubt, name: into.name ?? row.name });
  }

  const holdings: ReadHolding[] = [];
  const incomplete: Incomplete[] = [];
  const noNumbers = lots.length > 0 && rows.every(row => row.shares === null && row.avg === null && row.jpy === null);
  const yenOnly: string[] = [];
  for (const lot of lots) {
    if (lot.price !== null && !lot.check) screenPrices[lot.ticker] = lot.price;
    if (lot.shares !== null && lot.avg === null && lot.jpy !== null) {
      // The cost in yen only: kept as read, with no dollar cost (see above).
      yenOnly.push(lot.ticker);
      holdings.push({ ticker: lot.ticker, ...(lot.name ? { name: lot.name } : {}), shares: lot.shares, avgCostJpy: Math.round(lot.jpy * 100) / 100, ...(lot.boughtOn ? { boughtOn: lot.boughtOn } : {}), ...(lot.check ? { check: true as const } : {}) });
      continue;
    }
    if (lot.shares === null || lot.avg === null) {
      // The row is real but a number could not be read: keep it so the reader can type it in (shown as "要確認").
      if (!noNumbers) {
        if (lot.shares === null) warnings.push(`${lot.ticker} の株数を読み取れませんでした。数字を入力してください。`);
        else if (!costNote.has(lot.ticker)) warnings.push(`${lot.ticker} の平均取得価額(ドル)を読み取れませんでした。数字を入力してください。`);
      }
      incomplete.push({ ticker: lot.ticker, ...(lot.name ? { name: lot.name } : {}), shares: lot.shares, avgCostUsd: lot.avg, ...(lot.avg === null && lot.jpy !== null ? { avgCostJpy: Math.round(lot.jpy * 100) / 100 } : {}), ...(lot.boughtOn ? { boughtOn: lot.boughtOn } : {}), ...(lot.check ? { check: true as const } : {}) });
      continue;
    }
    const price = lot.price;
    // A yen figure read into the dollar field (a 円表示 screen): far above the screen's own price, or the same number as the yen cost.
    if ((price !== null && lot.avg / price >= 15) || (lot.jpy !== null && Math.abs(lot.jpy - lot.avg) < 1e-9))
      warnings.push(`${lot.ticker}: 平均取得価額 ${lot.avg.toLocaleString("en-US")} ドルは、円の値を読んだかもしれません。確認してください。`);
    holdings.push({ ticker: lot.ticker, ...(lot.name ? { name: lot.name } : {}), shares: lot.shares, avgCostUsd: lot.avg, ...(lot.fx !== undefined ? { avgCostFx: lot.fx } : {}), ...(lot.boughtOn ? { boughtOn: lot.boughtOn } : {}), ...(lot.check ? { check: true as const } : {}) });
  }
  if (noNumbers)
    warnings.push("この画面には株数と取得単価が出ていません。構成比や評価額だけの画面なので、ティッカーだけを読み取りました。株数と平均取得価額を入力するか、株数と取得単価が出ている保有銘柄の画面を取り込んでください。");
  if (yenOnly.length)
    warnings.push(`${[...new Set(yenOnly)].join("・")} は、取得単価が円で表示されていたため、円の取得単価のまま登録します。損益は円で出します。`);
  const cut = lots.filter(lot => lot.cut).map(lot => lot.ticker);
  if (cut.length) warnings.push(`${[...new Set(cut)].join("・")} は、画面の端で数字が切れているかもしれません。平均取得価額の小数点以下を確認してください。`);
  // A yen-cost row has no dollar cost to add into the printed dollar profit.
  const checkable = !yenOnly.length && !rows.some(row => row.cut || row.check || row.priceDoubt);
  return { broker: brokerOf(body), holdings, incomplete, order, warnings, reportedGainUsd: num(body.reportedGainUsd), screenPrices, fxRate, noNumbers, checkable };
}

/** The broker only when the screen showed its name or logo (brokerSeen, the text seen there): a guess from the colours or the layout is
 * その他, the neutral default the reader can change (Dec 9 production read: three screens with no broker name came back as 楽天証券). */
function brokerOf(body: Record<string, unknown>): string {
  const seen = typeof body.brokerSeen === "string" ? body.brokerSeen.trim() : "";
  if (!seen) return OTHER;
  const fromSeen = normalizeBroker(seen);
  return fromSeen !== OTHER ? fromSeen : normalizeBroker(body.broker);
}

/** Cross-check against the profit printed at the top of the screen: a missed or misread row shows up as a gap. */
export function reconcile(parsed: Parsed): string | null {
  if (parsed.reportedGainUsd === null || parsed.incomplete.length || parsed.checkable === false) return null;
  let sum = 0;
  for (const h of parsed.holdings) {
    const price = parsed.screenPrices[h.ticker];
    if (price === undefined || h.avgCostUsd === undefined) return null;
    sum += (price - h.avgCostUsd) * h.shares;
  }
  const gap = Math.abs(sum - parsed.reportedGainUsd);
  const allowed = Math.max(1, Math.abs(parsed.reportedGainUsd) * 0.005);
  return gap > allowed ? `読み取った銘柄の損益の合計(${Math.round(sum).toLocaleString("en-US")}ドル)が、画面の上に出ている評価損益(${Math.round(parsed.reportedGainUsd).toLocaleString("en-US")}ドル)と合いません。画面に写っていない銘柄があるか、読み間違いがあるかもしれません。` : null;
}
