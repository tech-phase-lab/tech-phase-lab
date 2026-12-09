import type { Holding } from "./calc.ts";
import { normalizeBroker } from "./brokers.ts";
import { canonicalTicker } from "./symbols.ts";
import { tickerForJapaneseName } from "../research/stock-search.ts";

/** What the screenshot reader returns, checked here before anything reaches the screen or storage. The model's answer is never trusted:
 * every number is range-checked, tickers are normalised, duplicates are merged and anything doubtful becomes a warning for the reader to see. */
export type Incomplete = { ticker: string; name?: string; shares: number | null; avgCostUsd: number | null };
export type Parsed = { /** The broker the screen came from, one canonical name (その他 when it cannot be told). */ broker: string; holdings: Holding[]; incomplete: Incomplete[]; /** Tickers in the order they appear on the screen. */ order: string[]; warnings: string[]; reportedGainUsd: number | null; screenPrices: Record<string, number> };

export const PARSE_PROMPT = `これは日本の証券会社アプリの、米国株の「保有銘柄」画面のスクリーンショットです。画面に見える銘柄の行を、すべて読み取ってください。
JSONだけを返します(説明文や記号は付けません)。形は次のとおりです。
{"broker":"楽天証券","holdings":[{"ticker":"NVDA","name":"エヌビディア","account":"特定","shares":10,"avgCostUsd":120.5,"avgCostJpy":null,"currentPriceUsd":130.2}],"reportedGainUsd":1234.56}
決まり:
- broker は証券会社の名前。画面に会社名やロゴが見えればその名前。見えなくても、アプリの配色や並び方からわかるときは、その名前にする。楽天証券 / SBI証券 / マネックス証券 / 松井証券 / auカブコム証券 / 大和証券 / 野村證券 / SMBC日興証券 / moomoo のどれかで答える。わからないときは null。
- ticker は画面のティッカー(英字)で、BRK.B なども画面の書き方のまま返す。画面にティッカーが無く会社名だけのときは、ticker を null にして name に会社名を入れる。銘柄名が途中で切れていても、そのまま name に入れてよい。
- account は口座の種類で、特定・一般・NISA など。見えなければ null。同じ銘柄が口座ごとに別の行になっていれば、行ごとに分けて返す。
- 合計・小計の行、ドルの預り金や買付余力などのお金の行は入れない。
- shares は保有数量(株)。「執行中」の数字は使わない。端株は小数のまま返す。
- avgCostUsd は平均取得価額(ドル)。画面が円表示で、ドルの値が無いときは null にして、avgCostJpy に円の値を入れる。
- currentPriceUsd は現在値(ドル)。見えなければ null。
- reportedGainUsd は画面の一番上に出ている評価損益(ドル)。見えなければ null。
- 数字は数字だけで返し、$ や 株 などの単位とカンマは付けない。読み取れない行は、推測せずに飛ばす。
- 画面にない銘柄を足さない。`;

/** A number as the model wrote it: full-width digits, thousands commas and a dollar or share unit left on it ("$201.33", "US$402.00",
 * "0.3521株", "3口", "480.00 USD") are read; a yen amount ("26,850円") is not a dollar amount and stays unread. */
const num = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.normalize("NFKC").replace(/[,\s]/g, "").replace(/^(?:US\$|\$)/i, "").replace(/(?:USD|ドル|株|口)$/i, "");
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};
/** A summary or money row the model may still return (合計, ドルの預り金): never a holding, and not worth a warning. */
const SUMMARY = /^(?:合計|小計|総合計|総計|評価額合計|TOTAL|SUBTOTAL|GRAND ?TOTAL)$/i;
const MONEY = /預り金|預かり金|外貨預|買付余力|現金|ＭＭＦ|MMF|キャッシュ/i;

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

export function normalizeParsed(raw: unknown): Parsed {
  const warnings: string[] = [];
  const holdings = new Map<string, Holding>();
  const incomplete: Incomplete[] = [];
  const order: string[] = [];
  const screenPrices: Record<string, number> = {};
  const body = Array.isArray(raw) ? { holdings: raw } as Record<string, unknown> : raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const list = Array.isArray(body.holdings) ? body.holdings.slice(0, 100) : [];
  if (!Array.isArray(body.holdings)) warnings.push("画面から銘柄を読み取れませんでした。");
  const accounts = new Map<string, string[]>();
  for (const item of list) {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const written = typeof row.ticker === "string" ? row.ticker.trim() : "";
    const label = typeof row.name === "string" ? row.name.trim() : "";
    if (SUMMARY.test(written) || SUMMARY.test(label) || MONEY.test(label) || (!written && MONEY.test(label))) continue;
    let ticker = canonicalTicker(written);
    const shares = num(row.shares);
    const avg = num(row.avgCostUsd);
    const jpy = num(row.avgCostJpy);
    if (!ticker) {
      // Only the company name on the screen (松井証券 style 「エヌビディア」): the ticker of that exact Japanese name, said so to be checked.
      const shown = label || written;
      const byName = tickerForJapaneseName(label) ?? (written ? tickerForJapaneseName(written) : null);
      if (!byName) { warnings.push(`ティッカーを読み取れない行がありました(${(shown || "不明").slice(0, 20)})`); continue; }
      warnings.push(`「${shown.slice(0, 20)}」を ${byName} として読み取りました。合っているか確認してください。`);
      ticker = byName;
      if (!label && written) row.name = written;
    }
    const account = typeof row.account === "string" ? row.account.normalize("NFKC").trim().slice(0, 12) : "";
    if (shares !== null && (!(shares > 0) || shares > 1e9)) { warnings.push(`${ticker}: 株数が正しくないため、飛ばしました。`); continue; }
    if (avg !== null && (!(avg > 0) || avg > 1e7)) { warnings.push(`${ticker}: 平均取得価額(ドル)が正しくないため、飛ばしました。`); continue; }
    if (shares === null || avg === null) {
      // The row is real but a number could not be read: keep it so the reader can type it in (shown as "要確認").
      const label = shares === null ? "株数" : "平均取得価額(ドル)";
      warnings.push(`${ticker} の${label}を読み取れませんでした。数字を入力してください。`);
      if (!order.includes(ticker)) order.push(ticker);
      incomplete.push({ ticker, name: typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 40) : undefined, shares, avgCostUsd: avg });
      continue;
    }
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 40) : undefined;
    const fx = jpy !== null && jpy > 0 ? jpy / avg : undefined;
    const price = num(row.currentPriceUsd);
    if (price !== null && price > 0) screenPrices[ticker] = price;
    // A yen figure read into the dollar field (a 円表示 screen): far above the screen's own price, or the same number as the yen cost.
    if ((price !== null && price > 0 && avg / price >= 15) || (jpy !== null && Math.abs(jpy - avg) < 1e-9))
      warnings.push(`${ticker}: 平均取得価額 ${avg.toLocaleString("en-US")} ドルは、円の値を読んだかもしれません。確認してください。`);
    const seen = accounts.get(ticker) ?? [];
    accounts.set(ticker, [...seen, account]);
    const existing = holdings.get(ticker);
    if (existing) {
      // Rows of the same ticker in different accounts (特定 and NISA) are separate lots, even with the same numbers: they add up.
      const otherAccount = account !== "" && seen.length > 0 && !seen.includes(account);
      // The same row twice in one account (for example two screens overlapping): keep one, and say so.
      if (!otherAccount && existing.shares === shares && existing.avgCostUsd === avg) { warnings.push(`${ticker}: 同じ行が2回ありました。1つにまとめました。`); continue; }
      const total = existing.shares + shares;
      holdings.set(ticker, { ...existing, shares: total, avgCostUsd: (existing.shares * existing.avgCostUsd + shares * avg) / total });
      warnings.push(otherAccount
        ? `${ticker}: 口座ごとの行(${[...new Set([...seen, account].filter(Boolean))].join("・")})を合計しました。確認してください。`
        : `${ticker}: 2行ありました。株数を合計して、平均取得価額を平均しました。確認してください。`);
      continue;
    }
    if (!order.includes(ticker)) order.push(ticker);
    holdings.set(ticker, { ticker, name, shares, avgCostUsd: avg, ...(fx !== undefined && fx > 50 && fx < 400 ? { avgCostFx: fx } : {}) });
  }
  return { broker: normalizeBroker(body.broker), holdings: [...holdings.values()], incomplete, order, warnings, reportedGainUsd: num(body.reportedGainUsd), screenPrices };
}

/** Cross-check against the profit printed at the top of the screen: a missed or misread row shows up as a gap. */
export function reconcile(parsed: Parsed): string | null {
  if (parsed.reportedGainUsd === null || parsed.incomplete.length) return null;
  let sum = 0;
  for (const h of parsed.holdings) {
    const price = parsed.screenPrices[h.ticker];
    if (price === undefined) return null;
    sum += (price - h.avgCostUsd) * h.shares;
  }
  const gap = Math.abs(sum - parsed.reportedGainUsd);
  const allowed = Math.max(1, Math.abs(parsed.reportedGainUsd) * 0.005);
  return gap > allowed ? `読み取った銘柄の損益の合計(${Math.round(sum).toLocaleString("en-US")}ドル)が、画面の上に出ている評価損益(${Math.round(parsed.reportedGainUsd).toLocaleString("en-US")}ドル)と合いません。画面に写っていない銘柄があるか、読み間違いがあるかもしれません。` : null;
}
