import type { Language } from "./data";
import { withoutTopicOnly, type CompanyWireItem } from "./company-wire.ts";
import { wireStories, type WireStory } from "./wire-stories.ts";
import { topicNoise, RELEASE_TICKERS, PRESS_RELEASE_WIRE, type TopicNoise } from "./topic-noise.ts";

/** Owner, Nov 15: the home's top band and its news list show the Stock News API stories (high-tech companies, and market news under
 * MKT), not the Tech Alerts (ハイテク速報) items. The monitor marks those rows with source "stocknews". */
export const STOCK_NEWS_SOURCE = "stocknews";

const JAPANESE = /[぀-ヿ㐀-鿿]/;

// The same feed object gives the same filtered object, so wireStories() keeps its per-feed answer.
const memo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** Only the Stock News API rows of the company headline feed. */
export function stockNewsWire(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = memo.get(wire);
  if (cached) return cached;
  const out: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(wire)) {
    const kept = list.filter(item => item.source === STOCK_NEWS_SOURCE);
    if (kept.length) out[ticker] = kept;
  }
  memo.set(wire, out);
  return out;
}

/** Owner, Dec 2 (「プレスリリースもほぼ取得しなくていい」): the press-release rule now lives in topicNoise, shared by 注目トピック and the
 * home. These names are kept for the home's callers. */
export { RELEASE_TICKERS as HOME_RELEASE_TICKERS, PRESS_RELEASE_WIRE };

export type HomeMarketNoise = "off-coverage" | "column" | "no-subject";
export type HomeStockNoise = TopicNoise | HomeMarketNoise;

/** A market-wide subject in an English headline: the market, an index, rates and bonds, macro data, policy, commodities, currencies,
 * crypto, the chip and AI sector. */
/* Owner, Dec 14: the Fed and central-bank officials and the Treasury Secretary are market-wide subjects too (「市場は大混乱、だがケビン・ウォーシュ氏は
 * 気にしない」 = WSJ "Markets Are Freaking Out—and That's Fine With Kevin Warsh" was read as a headline without a subject); the same names as
 * company_wire.MARKET_ACTOR. */
const MARKET_WIDE = /\b(?:stocks?|equit(?:y|ies)|markets?|wall street|dow|s&p|nasdaq|russell|index(?:es)?|indices|vix|volatility|treasur(?:y|ies)|yields?|bonds?|fed|federal reserve|central banks?|ecb|boj|rates?|inflation|cpi|pce|jobs|payrolls?|unemployment|econom(?:y|ic|ists?)|gdp|recession|tariffs?|trade|oil|crude|opec|gold|silver|copper|dollar|yen|euro|currenc(?:y|ies)|bitcoin|crypto|trump|white house|congress|senate|government|shutdown|china|chinese|xi|beijing|exports?|sanctions?|chips?|semiconductors?|ai|tech|investors?|ipos?|sectors?|cyber\w*|powell|warsh|waller|bessent|lagarde|ueda|kashkari|goolsbee|musalem|hammack)\b/i;
/** A company's own story (a deal, a company described as one, its shares or its executives). */
const COMPANY_STORY = /\b(?:the|a|an) (?:[a-z-]+ ){0,2}(?:company|firm|maker|retailer|operator|chain|lender|insurer|carrier|airline|automaker|startup|conglomerate|resort|brand|owner|group)\b|\b(?:inc|corp|ltd|plc)\b\.?|\bits (?:shares|stock|ceo|chief executive|founder)\b|\bshares of\b|\b(?:bids?|takeover|buyout|acquir\w+|merger|stake|spin-?off|divest\w*)\b|\bunit\b/i;
/** Columns, previews and recaps (owner, Dec 12: 「レビュー＆プレビュー：ベビーバウンス」, Barron's daily column), and the newsletter and
 * podcast round-ups whose summary is a list ("Plus, Treasury yields fall further …"). */
const COLUMN_EN = /\breview\s*(?:&|and)\s*preview\b|\bpreview\b|\brecap\b|\bweek(?:ly)? (?:ahead|in review|recap|wrap(?:-up)?)\b|\bthe week ahead\b|\bwhat to (?:watch|know)\b|\bthings to (?:know|watch)\b|\b(?:morning|evening|afternoon) (?:brief(?:ing)?|bid|report|wrap)\b|\bnewsletter\b|\bcolumn\b|\bopinion\b|\bstocks to watch\b|\bpremarket movers\b/i;
const COLUMN_JA = /レビュー|プレビュー|週間まとめ|今週の(?:まとめ|振り返り)|来週の(?:展望|注目)|振り返り|コラム|ニュースレター/;
const ROUND_UP = /^\s*(?:plus|also)[,:]/i;
/** A Japanese market headline that says which market it is about: a country or region, an index, a sector, an asset, or a named actor. */
const JA_SUBJECT = /米|日本|日経|欧州|欧|アジア|中国|香港|韓国|台湾|英|独|NY|ニューヨーク|ダウ|S&P|ナスダック|NASDAQ|ラッセル|主要指数|指数|ハイテク|半導体|テック|AI|銀行|航空|エネルギー|小型|大型|VIX|国債|利回り|金利|原油|金価格|ドル|円|ユーロ|ビットコイン|暗号|FRB|連銀|FOMC|ECB|日銀|トランプ|政府|議会|パウエル|ウォーシュ|ウォラー|ベッセント|ラガルド|植田|カシュカリ|グールズビー|ムサレム|ハマック/;
const GENERIC_STOCKS_JA = /株価|株式|株|相場|市場/;
const GENERIC_STOCKS_EN = /^(?:the\s+)?(?:stocks?|shares|markets?|equities)\b/i;

/** Owner, Dec 12 (the home's 市場 rows): a market-wide (MKT) row stays off the home when it is
 * 1. a company outside our coverage filed as market news (「ベイルは冬の成否をかけ突進中」 = WSJ on Vail Resorts; a deal between uncovered
 *    companies): no market-wide subject, and the headline or summary is about a company;
 * 2. a column, a preview or a recap (「レビュー＆プレビュー：ベビーバウンス」), or a round-up whose summary is a list;
 * 3. a headline without a subject (「大幅下落後に株価が安定」 = WSJ "Stocks Stabilize After Big Drop": whose stocks?).
 * Only rows filed under MKT alone: a covered company's own news is filed under its ticker. */
export function homeMarketNoise(titleEn: string, tickers: readonly string[], titleJa?: string | null, summaryEn?: string | null): HomeMarketNoise | null {
  if (!tickers.length || !tickers.every(ticker => ticker === "MKT")) return null;
  const en = (titleEn ?? "").normalize("NFKC"), ja = (titleJa ?? "").normalize("NFKC"), summary = (summaryEn ?? "").normalize("NFKC");
  if (COLUMN_EN.test(en) || COLUMN_JA.test(ja) || ROUND_UP.test(summary)) return "column";
  if (!MARKET_WIDE.test(en) && (COMPANY_STORY.test(en) || COMPANY_STORY.test(summary))) return "off-coverage";
  const bareJa = !!ja && GENERIC_STOCKS_JA.test(ja) && !JA_SUBJECT.test(ja) && !/[A-Za-z]{2,}/.test(ja.replace(/S&P|NASDAQ|VIX|AI|NY|FRB|FOMC|ECB/g, ""));
  const bareEn = GENERIC_STOCKS_EN.test(en) && !/\b(?:u\.?s\.?|american|asian?|europe(?:an)?|chinese|japan(?:ese)?|global|world|tech|chip|bank|energy|small-cap|big tech)\b/i.test(en) && !MARKET_WIDE.test(en.replace(GENERIC_STOCKS_EN, ""));
  if (ja ? bareJa : bareEn) return "no-subject";
  return null;
}

/** Why a Stock News API row stays off the home's top LIVE band and its news list: the same rules as 注目トピック (topicNoise), among them
 * TV shows and talk, and every press-release wire item except the megatech names' and the 22 watched stocks' own releases (owner,
 * Dec 2), and the home's own market-row rules (homeMarketNoise, owner, Dec 12). ``tickers``: every company the row is filed under. */
export function homeStockNoise(titleEn: string, publisher: string, tickers: readonly string[], extra: { titleJa?: string | null; summaryEn?: string | null } = {}): HomeStockNoise | null {
  return topicNoise(titleEn, publisher, tickers) ?? homeMarketNoise(titleEn, tickers, extra.titleJa, extra.summaryEn);
}

const homeMemo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** The Stock News API rows the home shows (band and list): stockNewsWire without homeStockNoise. A story filed under several companies
 * is judged with all of them, so an NVDA release also filed under a small company stays (under both). */
export function homeStockWire(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = homeMemo.get(wire);
  if (cached) return cached;
  // Owner, Dec 6: the home keeps its 24 hours and ten rows per company; the rows only 注目トピック shows are left out.
  const stock = stockNewsWire(withoutTopicOnly(wire));
  const filedUnder = new Map<string, string[]>();
  for (const [ticker, list] of Object.entries(stock)) for (const item of list) filedUnder.set(item.url, [...(filedUnder.get(item.url) ?? []), ticker]);
  const out: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(stock)) {
    const kept = list.filter(item => !homeStockNoise(item.titleEn, item.publisher, filedUnder.get(item.url) ?? [ticker], { titleJa: item.titleJa, summaryEn: item.summaryEn }));
    if (kept.length) out[ticker] = kept;
  }
  homeMemo.set(wire, out);
  return out;
}

/** The Stock News API stories for the home list, newest first, without homeStockNoise. The Japanese page lists Japanese headlines only. */
export function homeStockStories(wire: Record<string, CompanyWireItem[]>, lang: Language): WireStory[] {
  const stories = wireStories(homeStockWire(wire), lang);
  return lang === "ja" ? stories.filter(story => JAPANESE.test(story.title)) : stories;
}
