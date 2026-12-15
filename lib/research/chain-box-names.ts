/** The short forms of a company name for a relationship-map box (owner, Dec 14–15). Kept apart from chain-map-core, which server code outside
 * the map (RESOLUTE's story matching) imports: these words are only ever shown in a map box. */
import { chainBoxName } from "./chain-map-core.ts";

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
