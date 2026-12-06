import japaneseDirectory from "./japanese-company-names.json" with { type: "json" };
import { kanaNameMatches } from "./kana-fuzzy.ts";

// Match public Japanese names by SEC issuer ID, never by a guessed ticker.
const namesByCik: Record<string, string[]> = japaneseDirectory.namesByCik;
// Additional common spellings for the instant local comparison suggestions.
const japaneseNames: Record<string, string[]> = {
  MU: ["マイクロン", "マイクロンテクノロジー"],
  SKHY: ["SKハイニックス", "エスケーハイニックス"],
  SNDK: ["サンディスク"], NBIS: ["ネビウス"],
  ANT: ["アンソロピック", "アンスロピック", "アンスロピック・PBC", "クロード"],
  NVDA: ["エヌビディア", "エヌヴィディア", "エヌビディアコーポレーション"],
  AMD: ["エーエムディー", "アドバンストマイクロデバイセズ"],
  AVGO: ["ブロードコム"], ARM: ["アーム"],
  TSM: ["ティーエスエムシー", "台湾積体電路製造"], ASML: ["エーエスエムエル"],
  MRVL: ["マーベル", "マーベルテクノロジー"],
  ANET: ["アリスタ", "アリスター", "アリスタネットワークス", "アリスターネットワークス"], CRDO: ["クレド"],
  CRWV: ["コアウィーブ"], VRT: ["バーティブ", "ヴァーティブ"],
  GEV: ["GEベルノバ", "GEヴェルノバ", "ジーイーベルノバ"],
  DELL: ["デル", "デルテクノロジーズ"], PLTR: ["パランティア"],
  MSFT: ["マイクロソフト"], BE: ["ブルームエナジー"],
  GOOGL: ["アルファベット", "グーグル"], ORCL: ["オラクル"],
  LITE: ["ルメンタム"], ALAB: ["アステラ・ラボ", "アステララボ"],
  QUIK: ["クイックロジック"], CAN: ["カナン", "カナーン"],
  SIMO: ["シリコンモーション", "シリコンモーションテクノロジー", "シリコンモーションテクノロジーズ"],
  AAOI: ["アプライドオプトエレクトロニクス"],
  AMAT: ["アプライドマテリアルズ"],
  POET: ["ポエット", "ポエットテクノロジーズ", "ポエトテクノロジーズ"],
};

/** Japanese names that only help a search find the company (not used to match headlines to companies): companies on シェアボード that had no
 * Japanese name here or in the Wikidata list (share-board-5-1201: the card shows the names search uses). */
export const SEARCH_ONLY_NAMES: Readonly<Record<string, readonly string[]>> = {
  AAPL: ["アップル"], AMZN: ["アマゾン", "アマゾン・ドット・コム"], RKLB: ["ロケット・ラボ", "ロケットラボ"], COHR: ["コヒレント"], SPCX: ["スペースX", "スペースエックス"],
};

/** Common Japanese names of a tracked company (for matching a headline to its company). */
export const japaneseNamesOf = (ticker: string): readonly string[] => japaneseNames[ticker] ?? [];
/** Every Japanese name a search matches for a company: the spellings above, the search-only ones and the Wikidata name of its SEC issuer ID. */
export const searchNamesOf = (ticker: string, cik?: number): readonly string[] =>
  [...(japaneseNames[ticker] ?? []), ...(SEARCH_ONLY_NAMES[ticker] ?? []), ...(cik ? namesByCik[String(cik)] ?? [] : [])];

function normalizedSearch(value: string) {
  return value.normalize("NFKC").replace(/[・･]/g, "")
    .replace(/[ぁ-ゖ]/g, char => String.fromCharCode(char.charCodeAt(0) + 0x60))
    .toLocaleUpperCase("en-US")
    .replace(/[^\p{L}\p{N}.-]+/gu, " ").trim()
    // A share class is written BRK.B or BRK-B (the SEC list uses the hyphen): both find the same ticker (HQ, Nov 29: 「BRK.B」 found nothing).
    .replace(/(?<=\p{L})\.(?=\p{L}$|\p{L}\s)/gu, "-");
}

/** The term begins a word of the name (Dec 6: 「DELL」 listed LyondellBasell, whose name holds "dell" inside a word). Japanese names (aliases) still
 * match anywhere: they are written without spaces. */
function wordStart(field: string, term: string) {
  for (let at = field.indexOf(term); at >= 0; at = field.indexOf(term, at + 1))
    if (at === 0 || !/[\p{L}\p{N}]/u.test(field[at - 1])) return true;
  return false;
}

export function searchStocks<T extends { ticker: string; name: string; tracked?: boolean; cik?: number }>(entries: T[], query: string, limit = 24): T[] {
  const q = normalizedSearch(query).slice(0, 80);
  if (!q) return [];
  const terms = q.split(/\s+/);
  // A kana query also finds companies whose English name sounds the same (アービュータス → Arbutus), ranked after every spelled match.
  const sounds = kanaNameMatches(entries, query);
  return entries.flatMap(entry => {
    const ticker = normalizedSearch(entry.ticker);
    const name = normalizedSearch(entry.name);
    const aliases = searchNamesOf(entry.ticker, entry.cik).map(normalizedSearch);
    if (!terms.every(term => ticker.includes(term) || wordStart(name, term) || aliases.some(alias => alias.includes(term)))) {
      const distance = sounds.get(entry);
      return distance === undefined ? [] : [{ entry, score: 60 + distance }];
    }
    const score = ticker === q ? 0 : aliases.includes(q) ? 5 : ticker.startsWith(q) ? 10 : name.startsWith(q) || aliases.some(alias => alias.startsWith(q)) ? 20 : wordStart(name, q) || aliases.some(alias => alias.includes(q)) ? 30 : ticker.includes(q) ? 40 : 50;
    return [{ entry, score }];
  }).toSorted((a, b) => a.score - b.score || Number(Boolean(b.entry.tracked)) - Number(Boolean(a.entry.tracked)) || a.entry.ticker.localeCompare(b.entry.ticker))
    .slice(0, Math.min(Math.max(1, limit), 40)).map(({ entry }) => entry);
}
