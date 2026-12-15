/** The shape of a chain map and the pure helpers that read it. No data lives here, so screens can import it
 * without carrying every company's map in their bundle; the maps themselves are served by the PRO-gated API. */
/** One stock's reviewed chain map: boxes by business row, lines by relation type, plus two-step links.
 * Add another stock by dropping data/chain/<TICKER>.json in the same shape and listing it below. */
import { nonUsName } from "./non-us-names.ts";
export type ChainKind = "up" | "down" | "tie" | "rival";
export type ChainSource = { label: string; label_en: string; url: string; level: "official" | "press"; date?: string; quote?: string; note?: string; note_en?: string };
export type ChainRelation = { type: ChainKind; text: string; text_en: string; source: ChainSource };
export type ChainCompany = { id: string; ticker: string; /** false when `ticker` is not a U.S.-listed symbol (a private company or an id made up for the map): the
   * company is then shown by name (owner, Nov 29: 「ACTIII」). Set by the server (chainWithListing); absent means listed. */ listed?: boolean; name: string; name_en?: string; sub: string; sub_en: string; /** The map card's one-line label (owner, Nov 24); `sub` stays the full label. */ sub_short?: string; sub_short_en?: string; row: number; relations: ChainRelation[] };
export type ChainFar = { from: string; to: string; text: string; text_en: string; source: ChainSource };
export type ChainMapData = {
  root: { ticker: string; name: string; name_en?: string; cik?: number };
  /** Row 0 sits above the root by default; `above: true` puts further supplier rows above it too. Rows without companies are not drawn. */
  rows: { ja: string; en: string; above?: boolean }[];
  rivals: string[];
  companies: ChainCompany[];
  far: ChainFar[];
  note: { ja: string; en: string };
};


export const CHAIN_KINDS: ChainKind[] = ["up", "down", "tie", "rival"];
const text = {
  up: { tag: ["供給", "Supplier"], legend: ["供給・採用元", "Suppliers / sources"], group: ["供給元(上流)", "Suppliers (upstream)"] },
  down: { tag: ["納入", "Customer"], legend: ["納入・採用先", "Customers / adopters"], group: ["納入先・顧客(下流)", "Customers (downstream)"] },
  tie: { tag: ["提携・出資", "Partner"], legend: ["提携・出資・技術対応", "Partnerships, investment & technology support"], group: ["提携・出資・技術対応", "Partnerships, investment & technology support"] },
  rival: { tag: ["競合", "Competitor"], legend: ["競合", "Competitors"], group: ["競合", "Competitors"] },
  far: { tag: ["2段先", "Two connections away"], legend: ["さらに先の関係", "Related connections"], group: ["さらに先の関係", "Related connections"] },
  finance: { tag: ["融資・資金調達", "Financing"], legend: ["融資・資金調達", "Financing"], group: ["融資・資金調達", "Financing"] },
  investor: { tag: ["出資者", "Investor"], legend: ["出資者", "Investors"], group: ["出資者", "Investors"] },
  borrower: { tag: ["融資先", "Borrower"], legend: ["融資先", "Borrowers"], group: ["融資先", "Borrowers"] },
} as const;
/** What a relation is shown as. The data's `type` says only where the company sits (up / down / tie / rival); a lender, an underwriter or a shareholder
 * is stored as "up" or "tie" too, so the shown tag is read from the relation's row and text (chainTag). Owner, Nov 29: BJRI's lender Bank of America
 * was tagged 「供給」/ Supplier under 「供給元(上流)」. */
export type ChainTag = ChainKind | "finance" | "investor" | "borrower";
/** The order of the groups under the map. */
export const CHAIN_TAGS: ChainTag[] = ["up", "down", "finance", "investor", "borrower", "tie", "rival"];
export type ChainTone = ChainTag | "far";
export const chainText = (tone: ChainTone, part: "tag" | "legend" | "group", lang: "ja" | "en") => text[tone][part][lang === "ja" ? 0 : 1];

/** Boxes of a type's group: a company with several kinds of relation sits once, in its first kind's group. */
export const chainGroup = (data: ChainMapData, kind: ChainKind) => data.companies.filter(company => company.relations[0].type === kind);
export const chainCounts = (data: ChainMapData) => ({
  companies: data.companies.length,
  relations: data.companies.reduce((sum, company) => sum + company.relations.length, 0) + data.far.length,
});
/** Whether a row sits above the root chip (suppliers) or below it. */
export const chainAbove = (data: ChainMapData, row: number) => data.rows[row]?.above ?? row === 0;
export const chainKinds = (company: ChainCompany): ChainKind[] => [...new Set(company.relations.map(relation => relation.type))];

// A row given over to shareholders, or to lenders and underwriters (「出資者」「資金調達」「融資団」「証券の引受」, "Investors", "Financing", "Lenders").
const INVESTOR_ROW = /^(?:(?:major|large|largest|main|key|principal|anchor|strategic) )?(?:investors?|shareholders?|stockholders?)(?: \([^)]*\))?$/i;
const INVESTOR_ROW_JA = /^(?:主な|主要)?(?:出資者|大株主|株主)(?:\([^)]*\)|（[^）]*）)?$/;
const FINANCE_ROW = /^(?:financing|debt financing|lenders?|bank lenders|lending syndicate|credit facility lenders|(?:[\w-]+ ){0,2}underwriters|(?:\d{4} )?credit (?:facility|agreement)|financing \([^)]*\))$/i;
const FINANCE_ROW_JA = /^(?:資金調達|融資団|融資|借入先?|証券の引受|引受)(?:\([^)]*\)|（[^）]*）)?$/;
const BORROWER_ROW = /^(?:borrowers?|lending (?:clients|customers)|loan clients|credit facilities led by)\b/i;
// A relation's own words: the counterpart lends to, arranges or underwrites for the company, or owns part of it.
const FINANCE_TEXT = /\b(?:(?:an? |the |as |among the |one of the )?lenders? (?:under|to|on|of|in|for)\b|lending syndicate|credit (?:agreement|facility|facilities|line)|revolving credit|revolver|term loans?|loan (?:agreement|facility)|letters? of credit|underwrit\w*|book-?running|bookrunners?|(?:administrative|syndication|documentation|collateral) agent|(?:lead )?arrangers?|indenture trustee|placement agent|dealer manager|receivables (?:purchase|securitization|financing))\b/i;
const LENDING_TEXT = /\b(?:lenders?|lending|credit (?:agreement|facility|facilities|line)|revolving credit|term loans?|loan (?:agreement|facility)|borrow\w*|(?:administrative|collateral) agent)\b/i;
const INVESTOR_TEXT = /^(?:(?:in )?\d{4},? )?(?:an? |the |its )?(?:(?:major|minority|majority|largest|large|strategic|early|lead|anchor|founding|cornerstone|principal|significant|controlling) )?(?:investor|shareholder|stockholder)s?\b|\bbought shares (?:in|of) its\b|\b(?:holds?|owns?|owned|held) (?:about |roughly |approximately |nearly |over |more than |some )?(?:\d[\d.]*% |a (?:minority |majority |large )?stake )(?:of|in) its\b/i;
/** The tag one relation is shown with. Rivals stay rivals; a supplier, customer or partner keeps its own tag unless its row or text says it is a
 * lender / underwriter (融資・資金調達), a shareholder (出資者) or, below the company, a borrower of a lending company (融資先). */
export function chainTag(data: Pick<ChainMapData, "rows">, company: Pick<ChainCompany, "row">, relation: Pick<ChainRelation, "type" | "text_en">): ChainTag {
  if (relation.type === "rival") return "rival";
  const row = data.rows[company.row], en = row?.en ?? "", ja = row?.ja ?? "", text = relation.text_en ?? "";
  if (relation.type === "down") return (BORROWER_ROW.test(en) || /融資先/.test(ja) || LENDING_TEXT.test(text)) && !/\b(?:supplier|customer)s?\b/i.test(en) ? "borrower" : "down";
  // 「An investor in Safe Pro」 names the company the root invested in; a shareholders' agreement is a co-owner's contract, not a stake in the root.
  if ((INVESTOR_TEXT.test(text) && !/\binvestor in (?!its\b|the\b)[A-Z]|\bshareholders['’] agreement\b/i.test(text)) || INVESTOR_ROW.test(en) || INVESTOR_ROW_JA.test(ja)) return "investor";
  if (FINANCE_TEXT.test(text) || FINANCE_ROW.test(en) || FINANCE_ROW_JA.test(ja)) return "finance";
  return relation.type;
}
/** A company's shown tags, in the order of its relations. */
export const chainTags = (data: Pick<ChainMapData, "rows">, company: ChainCompany): ChainTag[] => [...new Set(company.relations.map(relation => chainTag(data, company, relation)))];
/** Boxes of a shown tag's group: a company with several relations sits once, in its first relation's group. */
export const chainTagGroup = (data: ChainMapData, tag: ChainTag) => data.companies.filter(company => chainTag(data, company, company.relations[0]) === tag);
/** How a company is named on the map: its ticker when it is a U.S.-listed symbol, otherwise its name (owner, Nov 29: 「ACTIII」 is Act III Holdings). */
export const chainLabel = (company: Pick<ChainCompany, "ticker" | "name" | "name_en" | "listed">, lang: "ja" | "en") =>
  company.listed === false ? (lang === "ja" ? company.name : (company.name_en ?? company.name)) : company.ticker;
/** The name in a map box, without a note on a former or current name: "Pure Storage (now Everpure)" / 「Pure Storage(現Everpure)」 ->
 * "Pure Storage", "Revvity (formerly PerkinElmer)" -> "Revvity" (owner, Dec 7: the box is for the name; the note made it four lines and ran
 * into the label under it). The relationship card under the map keeps the full name. */
export const chainBoxName = (name: string) => name.replace(/\s*[(（]\s*(?:now|formerly|現|旧)[^)）]*[)）]/gi, "").trim() || name;
/** A company name and its shorter forms, longest first, for a map box (owner, Dec 14: 「Lenovo Group」「Gigabyte Technology」「京元電子(KYEC)」
 * ran out of their boxes; a long name is written short, the box keeps its size). The box shows the first form that fits it: the name, then the
 * abbreviation in its brackets (「京元電子(KYEC)」 -> 「KYEC」), the name without the brackets, without a legal or generic ending
 * ("Lenovo Group" -> "Lenovo", 「ベリー・コーポレーション」 -> 「ベリー」), and its first words or ・-parts ("Sigurd Microelectronics" -> "Sigurd").
 * The relationship card under the map keeps the full name. */
const BOX_TAIL_EN = /[\s,]+(?:Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Companies|Ltd\.?|Limited|LLC|L\.?L\.?C\.?|L\.?P\.?|PLC|plc|N\.?V\.?|S\.?A\.?|AG|SE|SpA|GmbH|ASA|AB|Group|Holdings?|International|Technolog(?:y|ies)|Industries|Enterprises|Systems|Solutions|Partners|(?:Micro)?electronics|Semiconductors?|Energy|Resources|Pharmaceuticals?|Therapeutics|Bancorp|Bancshares|Financial|Services|&|and)$/i;
const BOX_TAIL_JA = /(?:・?(?:ホールディングス|グループ|コーポレーション|インターナショナル|テクノロジーズ?|インダストリーズ|カンパニー|株式会社|リミテッド|インク)|・(?:マイクロ)?(?:エレクトロニクス|セミコンダクター|エナジー|エネルギー|リソーシズ|ファーマシューティカルズ|セラピューティクス|バンコープ|バンクシェアーズ|ファイナンシャル|パートナーズ|サービシズ|システムズ|ソリューションズ))$/;
/** A first word that says nothing alone ("Bank" of "Bank of America", 「ユナイテッド」 of 「ユナイテッド・イメージング」). */
const BOX_VAGUE = /^(?:the|bank|first|new|united|american|national|general|federal|royal|global|southern|northern|western|eastern|north|south|east|west|central|pacific|atlantic|great|grand|department|ministry|office|government|state|city|republic|union|capital|ユナイテッド|アメリカン|ナショナル|ファースト|ゼネラル|ジェネラル|グローバル|パシフィック|サザン|ノーザン|セントラル|ニュー|ロイヤル|キャピタル|エンタープライズ)$/i;
const BOX_LETTERS = /[A-Za-z\u3040-\u30ff\u3400-\u9fff]{2}/;
const BOX_LINK_WORD = /^(?:of|and|&|\+|\/|the|for|de|du|la|le|des|der|und|y|e|in|at|on|a|-|–)$/i;
/** Short names for the boxes whose name has no form that fits at the usual size (owner, Dec 15: text is never set smaller): the company's ticker
 * where it has one, otherwise a short name it is known by. Keyed by the name the box would show. */
const CHAIN_BOX_SHORT: Readonly<Record<string, string>> = Object.freeze({
  "1847ホールディングス": "EFSH",
  "1847 Holdings": "EFSH",
  "4Mディフェンス": "4M",
  "4M Defense": "4M",
  "E4Aソリューションズ": "E4A",
  "E4A Solutions": "E4A",
  "GlobalWafers": "GWC",
  "NBCユニバーサル": "NBCU",
  "NBCUniversal": "NBCU",
  "NBCUniversal Media": "NBCU",
  "バイオテクノロジー・ソリューションズ": "BTS",
  "Biotechnology Solutions": "BTS",
  "アグリザーブス": "AgRes",
  "アタイベックリー": "ATAI",
  "AtaiBeckley": "ATAI",
  "アビッドエクスチェンジ": "AVDX",
  "AvidXchange": "AVDX",
  "インターサージカル": "Intersurg",
  "インターセクション": "Intersect",
  "ウィンドストリーム": "WIN",
  "ウェスファーマーズ(Bunnings)": "WES",
  "ウッドブリッジ": "Woodbr",
  "エレクトロペルー": "Electrop",
  "エンドガストリック・ソリューションズ": "EndoGast",
  "オクタファルマ": "Octa",
  "オムニアメリカン・バンコープ": "OABC",
  "OmniAmerican Bancorp": "OABC",
  "オルダーウッズ・グループ": "Alderw",
  "オンザマーケット": "OTMP",
  "OnTheMarket": "OTMP",
  "オートトレーダー・ドットコム": "AutoTrader",
  "AutoTrader.com": "AutoTrader",
  "カザトムプロム": "KAP",
  "Kazatomprom": "KAP",
  "カバフュージョン": "Kaba",
  "カリオファーム": "KPTI",
  "カーディオバスキュラー・システムズ": "CSII",
  "Cardiovascular Systems": "CSII",
  "ガルーダフード": "GOOD",
  "キャピタル・グループ": "CapGroup",
  "Capital Group": "CapGroup",
  "キャピタル・バンコープ": "CBNK",
  "Capital Bancorp": "CBNK",
  "キャンバービュー・パートナーズ": "Camber",
  "ギャンブリング・ドットコム・グループ": "GAMB",
  "Gambling.com Group": "GAMB",
  "クオンティニュアム": "Quantin",
  "グローバル・グループ": "Global",
  "The Global Group": "Global",
  "グローバル・パートナーズ": "GLP",
  "Global Partners": "GLP",
  "サウスウェスタン・エナジー": "SWN",
  "Southwestern Energy": "SWN",
  "サスケハナ・インターナショナル・グループ": "SIG",
  "Susquehanna International Group": "SIG",
  "サンピエラーナ": "Sampier",
  "サービスファースト・バンクシェアーズ": "SFBS",
  "サーボトロニクス": "SVT",
  "Servotronics": "SVT",
  "ザルベジネフチ": "ZN",
  "Zarubezhneft": "ZN",
  "シストイミューン": "SystImm",
  "ジェネレーションズ": "Generat",
  "ストーンヘンジ・エナジー": "Stoneh",
  "スプリングストーン・ファイナンシャル": "Springst",
  "センターブリッジ・パートナーズ": "Centerbr",
  "セントラル・バンコープ": "CEBK",
  "Central Bancorp": "CEBK",
  "チャンピオンX": "CHX",
  "チームビューアー": "TMV",
  "ティッセンクルップ": "TKA",
  "thyssenkrupp": "TKA",
  "テッセンデルロ・グループ": "TESB",
  "テレパフォーマンス": "TEP",
  "Teleperformance": "TEP",
  "ディスタルモーション": "Distal",
  "ニューラックスファーム": "Neurax",
  "Neuraxpharm": "Neurax",
  "ネオフォトニクス": "NPTN",
  "NeoPhotonics": "NPTN",
  "ノースブリッジ・パートナーズ": "NBP",
  "バイオトロニック": "Biotronik",
  "バイオベクトラ": "BioVectra",
  "バンクファイナンシャル": "BFIN",
  "BankFinancial": "BFIN",
  "パシフィック・ファイナンシャル": "PFLC",
  "Pacific Financial Corporation": "PFLC",
  "ヒューベファーマ": "Huve",
  "ファースト・バンクシェアーズ": "FBMS",
  "The First Bancshares": "FBMS",
  "フォルクスワーゲン": "VW",
  "Volkswagen": "VW",
  "Volkswagen Group": "VW",
  "ブライトスピード": "Brightsp",
  "プレミアフロー": "PREMIER",
  "PREMIERflow": "PREMIER",
  "プレーンズキャピタル": "PlainsCap",
  "PlainsCapital Corporation": "PlainsCap",
  "プログレッシブヘルス": "ProgHlth",
  "ProgressiveHealth": "ProgHlth",
  "ボンバルディア": "BBD",
  "マイオサイエンス": "Myo",
  "マルガリータヴィル": "Margarita",
  "Margaritaville": "Margarita",
  "ミッドウエストワン・ファイナンシャル": "MOFG",
  "MidWestOne Financial Group": "MOFG",
  "ミレカンパニー": "meere",
  "meerecompany": "meere",
  "ランゲージライン・ソリューションズ": "LangLine",
  "LanguageLine Solutions": "LangLine",
  "ランズヴィルクユン": "LV",
  "Landsvirkjun": "LV",
  "リマコーポレート": "Lima",
  "LimaCorporate": "Lima",
  "ワークモーション": "WorkMo",
});
export function chainBoxNames(full: string): string[] {
  const name = chainBoxName(full);
  const out = [name, ...(CHAIN_BOX_SHORT[name] ? [CHAIN_BOX_SHORT[name]] : [])];
  const bracket = /^(.+?)\s*[(（]([^()（）]+)[)）]$/.exec(name);
  const base = bracket ? bracket[1].trim() : name, inner = bracket?.[2].trim() ?? "";
  // The abbreviation in the brackets: 「京元電子(KYEC)」 -> 「KYEC」, 「米移民・関税執行局(ICE)」 -> 「ICE」.
  if (/^[A-Z][A-Z0-9&.\-]{1,7}$/.test(inner)) out.push(inner);
  out.push(base);
  let short = base;
  for (let previous = ""; previous !== short;) { previous = short; short = short.replace(BOX_TAIL_EN, "").replace(BOX_TAIL_JA, "").replace(/^The\s+/i, "").trim() || previous; }
  // Never a bare number ("1847" of "1847 Holdings") or a word that says nothing alone.
  if (!BOX_VAGUE.test(short) && BOX_LETTERS.test(short)) out.push(short);
  // The first words or ・-parts, longest first, two at least, never ending on a linking word.
  const parts = boxParts(short);
  for (let count = parts.length - 1; count >= 2; count--) {
    const head = parts.slice(0, count);
    if (!BOX_LINK_WORD.test(head[head.length - 1])) out.push(head.join(boxLatin(short) ? " " : "・").replace(/[,.]$/, ""));
  }
  return [...new Set(out.filter(Boolean))];
}
const boxLatin = (name: string) => !/[\u3040-\u30ff\u3400-\u9fff]/.test(name);
const boxParts = (name: string) => boxLatin(name) ? name.split(/\s+/) : name.split(/[・＆&\s]+/);
/** A shorter form still: the name's first word or ・-part alone ("Lee" of "Lee Telecommunications", 「アクシス」 of 「アクシス・コミュニケーションズ」), or
 * the first part of a joined name ("Essilor" of "EssilorLuxottica"); never a word that says nothing alone or a bare number. */
export function chainBoxWord(full: string): string | null {
  const name = chainBoxName(full).replace(/\s*[(（][^()（）]*[)）]$/, "").replace(/^The\s+/i, "").replace(/\.(?:com|net|io)$/i, "").trim();
  let parts = boxParts(name);
  if (parts.length === 1) parts = name.split(/(?<=[a-z]{4})(?=[A-Z][a-z])/);
  const word = parts[0]?.replace(/[,.]$/, "") ?? "";
  return parts.length > 1 && !BOX_VAGUE.test(word) && !BOX_LINK_WORD.test(word) && BOX_LETTERS.test(word) ? word : null;
}
/** The last resort: the initials of the English name's words ("Federal Home Loan Bank of Atlanta" -> "FHLBA"), without linking words and legal endings. */
export function chainBoxInitials(full: string): string | null {
  let name = chainBoxName(full).replace(/\s*[(（][^()（）]*[)）]$/, "");
  for (let previous = ""; previous !== name;) { previous = name; name = name.replace(BOX_TAIL_EN, "").trim() || previous; }
  const words = name.split(/[\s\-–/+&,]+/).filter(word => word && !BOX_LINK_WORD.test(word) && /^[A-Za-z]/.test(word));
  return words.length >= 2 ? words.map(word => word[0].toUpperCase()).join("") : null;
}
export const chainNodeLabel = (company: Pick<ChainCompany, "ticker" | "name" | "name_en" | "listed">, lang: "ja" | "en") => chainBoxName(chainLabel(company, lang));
/** SK hynix's map box shows its symbol 「SKHY」 like every other box (owner, Dec 14); its card and sources keep the name. */
export const chainBoxSymbol = (company: Pick<ChainCompany, "ticker">) => nonUsName(company.ticker, true) ? company.ticker : null;
/** A symbol as the data writes it ("BRK.B", "7203", "MAP.MC"): a ticker of a foreign market (digits, or a market suffix) is a real symbol too. */
const FOREIGN_SYMBOL = /^(?:\d{4,6}(?:\.[A-Z]{1,3})?|[A-Z0-9]{1,6}\.[A-Z]{1,3})$/;
/** The map with each company's `listed` set from the U.S. symbol list (server side): a symbol neither listed in the U.S. nor a foreign market code
 * is the map's own id for a private company, and is shown by name. */
export function chainWithListing(data: ChainMapData, usListed: (symbol: string) => boolean): ChainMapData {
  return chainNonUsNames({ ...data, companies: data.companies.map(company => ({ ...company, listed: usListed(company.ticker) || FOREIGN_SYMBOL.test(company.ticker) })) });
}
/** audit-fixes-1208 B6: a symbol that is not a U.S. ticker (SKHY) is shown by the company's name: 「SKハイニックス」 / "SK hynix". */
export function chainNonUsNames(data: ChainMapData): ChainMapData {
  return { ...data, companies: data.companies.map(company => nonUsName(company.ticker, true)
    ? { ...company, listed: false, name: nonUsName(company.ticker, true)!, name_en: nonUsName(company.ticker, false)! } : company) };
}
