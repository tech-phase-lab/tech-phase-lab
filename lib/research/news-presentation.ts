import { NEWS_BRIEF_TITLE_SUFFIXES, type OfficialUpdate } from './general-news.ts';
import type { Language } from './data';
import type { ResultBrief } from './market-results';
import { inlineNewsComparisons } from './news-inline-comparisons.ts';
import { officialHeadlineJa } from './official-news-ja.ts';
import { additionalNewsDetail } from './news-detail.ts';
import { MARKETING_SHOWCASE_EN, MARKETING_SHOWCASE_JA } from './marketing-showcase.ts';
import { CONCRETE_EVENT } from './wire-stories.ts';
import { classifyAnnouncement } from './research-note-selection.ts';
import { sideStory } from './side-stories.ts';
import { investorIrrelevantOfficial } from './official-noise.ts';

const JAPANESE_CHARACTER = /[\u3040-\u30ff\u3400-\u9fff]/;

/** Categories describe the story. Publisher identity remains source metadata. */
export function officialNewsDisplay(item: OfficialUpdate, lang: Language, briefs: ResultBrief[] = []) {
  const ja = lang === 'ja';
  const economic = item.tickers.includes('ECON') || ['www.bea.gov', 'www.bls.gov'].includes(new URL(item.url).hostname);
  const briefLabel = item.brief?.scope === 'sector' ? (ja ? '業界短報' : 'Industry brief')
    : (ja ? '企業短報' : 'Company brief');
  const label = item.newsCategory === 'policy'
    ? `${ja ? '政策ニュース' : 'Policy news'}${item.tickers.length ? ' · ' + item.tickers.join(' · ') : ''}`
    : item.newsCategory === 'economic' ? (ja ? '経済ニュース' : 'Economic news')
    : item.brief ? `${briefLabel}${item.tickers.length ? ' · ' + item.tickers.join(' · ') : ''} · ${ja ? '詳細は確認中' : 'Details awaiting review'}`
    : economic ? (ja ? '経済指標' : 'Economic indicators')
    : `${ja ? '企業ニュース' : 'Company news'}${item.tickers.length ? ' · ' + item.tickers.join(' · ') : ''}`;
  // Owner, Nov 14: an English headline never stands in for the Japanese one. A Japanese headline without a single Japanese character
  // (English text carried in the Japanese field) counts as "not translated", so the story stays out of every Japanese list.
  const candidateJa = ja ? officialHeadlineJa(item.url) ?? item.translationJa : undefined;
  const reviewedJa = candidateJa && JAPANESE_CHARACTER.test(candidateJa) ? candidateJa : undefined;
  // Policy B (owner decision): when one language is not ready or was held by
  // validation, publish the available original now and mark it, rather than
  // hiding the story or showing a generic placeholder.
  const pendingTranslation = ja && !reviewedJa && !item.brief;
  const sourceTitle = ja ? reviewedJa ?? (item.brief ? briefLabel : item.title) : item.title;
  const suffix = NEWS_BRIEF_TITLE_SUFFIXES[lang];
  const title = item.brief && sourceTitle.endsWith(suffix) ? sourceTitle.slice(0, -suffix.length) : sourceTitle;
  const compact = inlineNewsComparisons(title, item, lang, briefs);
  const body = ja ? item.bodyJa ?? (pendingTranslation ? item.bodyEn : undefined) : item.bodyEn;
  return { label: pendingTranslation ? `${label} · 翻訳準備中（原文）` : label, title: compact.title, pendingTranslation, fullBody: body,
    body: additionalNewsDetail([label, compact.title, ...(item.brief ? [sourceTitle] : []), ...compact.visibleFacts], body, item.sources?.map(source => source.publisher)) };
}

/** Owner, Oct 9: the Japanese view never shows English. A story without a
 * checked Japanese headline is listed in the English view only. */
export function shownInLanguage(item: OfficialUpdate, lang: Language) {
  return lang !== 'ja' || !officialNewsDisplay(item, 'ja').pendingTranslation;
}

/** A headline-only company item must say who did what: a bare product or
 * blog heading ("Next-Generation Scale-Up Networking for AI Fabrics") with no
 * body and no company name tells a reader nothing (owner, Oct 7). */
/** A company's own X account also posts events and greetings ("Builders & Brews tour wrapped up", owner Oct 16):
 * such a post is listed only when it says something about the business. */
const BUSINESS = /\b(?:results?|earnings|acquir\w*|merger|dividend|guidance|revenue|buyback|repurchase|offering|appoint\w*|ceo|cfo|partner\w*|agreement|contract|launch\w*|available|announc\w*|data ?cent\w*|capacity|gpu\w*|cluster|raises?|funding|billion|million|price|pricing|customers?)\b|決算|買収|配当|売上|自社株|提携|契約|発表|提供|開始|資金|データセンター|億|増資/i;
export function socialChatter(item: OfficialUpdate) {
  let host = '';
  try { host = new URL(item.url).hostname; } catch { /* not a link */ }
  if (host !== 'x.com' || /^\/(?:tipranks|theflynews|wallstengine|fabymetal4|trade_the_news|trendspider|barchart)\//i.test(new URL(item.url).pathname)) return false;
  return !BUSINESS.test(`${item.title} ${item.translationJa ?? ''}`);
}

/** Posts that are not news for readers (owner, Oct 23): a conference session blog ("GTC: How ... ") and an
 * earnings "highlights" page, which repeats the earnings release already listed with the results. */
const NOT_NEWS = /^\s*(?:GTC|Computex|OCP)(?:\s+\w+)?\s*[:：]|\b(?:Q[1-4]|first|second|third|fourth)\b.{0,30}\bhighlights?\b|\bhighlights?\b.{0,40}\b(?:Q[1-4]|quarter)\b|\bfuture workforce\b|\b(?:community college|apprenticeship|scholarship)\b|労働力が育つ|人材育成|\bweek in review\b|\bweekly (?:news )?(?:roundup|digest|recap|wrap)\b|\bthis week(?:['’]s)? (?:top|key|main|biggest|major)\b|\bwhat happened this week\b|今週の(?:主な)?(?:動向|ニュース|まとめ)|週間(?:まとめ|ニュース|動向)/i;
/** Company-blog marketing and customer showcases (owner, Nov 26: 「ジェミニ4ネオンを使って5社のビルダーが作っているものを見てみよう」), judged on
 * the English title and on the Japanese one shown, unless the English title reports a concrete event. */
function marketingShowcase(item: OfficialUpdate) {
  if (CONCRETE_EVENT.test(item.title)) return false;
  if (MARKETING_SHOWCASE_EN.test(item.title)) return true;
  let shown = '';
  try { shown = officialNewsDisplay(item, 'ja').title ?? ''; } catch { /* judged on the stored titles only */ }
  return [item.translationJa ?? '', shown].some(text => MARKETING_SHOWCASE_JA.test(text));
}
// Weekly round-ups, robotaxi service-area changes and third parties' reactions (owner, Dec 13; lib/research/side-stories.ts).
// Consumer apps, philanthropy, sustainability stories, developer how-tos and policy essays on company sites (owner, Dec 18; official-noise.ts).
export const isNotNews = (item: OfficialUpdate) => NOT_NEWS.test(item.title) || NOT_NEWS.test(item.translationJa ?? '') || sideStory(item.title) || sideStory(item.translationJa ?? '') || marketingShowcase(item)
  || investorIrrelevantOfficial(item, companyBlogOrSocial(item));

/** Owner, Dec 15 (「全部弾いてんだろ？」 and 「いい記事まではずすなよ」): a post on a company's own blog or X account is ハイテク速報 news only
 * when it announces something: the Research Note's announcement rules (results and guidance, M&A, contracts and partnerships, buybacks
 * and dividends, executives, capacity, regulation, product launches; research-note-selection.ts) or a concrete event in its headline
 * (CONCRETE_EVENT, as for company headlines). Tutorials, opinion and marketing posts, event promotions and explainers (「あなたのGPUは
 * 遅くない。それはpipを待っているだけです」) are left out of the 速報 list, the home timeline and the notebook. IR releases, newsrooms and
 * press centres are not affected. Publisher names are the monitor's ("NVIDIA Developer Blog", "Nebius Blog", "X · Nebius official"). */
// Owner, Dec 15 (「いらないニュース結構入ってる」「外してよ」): Google's own blog (blog.google, listed as "Alphabet / Google") is a company blog too.
const blogHost = (url: string | undefined) => { try { return new URL(url ?? '').hostname === 'blog.google'; } catch { return false; } };
export const companyBlogOrSocial = (item: Pick<OfficialUpdate, 'publisher'> & { url?: string }) => /\bblog\b/i.test(item.publisher ?? '') || /^X\s*·/.test(item.publisher ?? '') || blogHost(item.url);
export function blogWithoutAnnouncement(item: OfficialUpdate) {
  if (!companyBlogOrSocial(item)) return false;
  const verdict = classifyAnnouncement(item.title);
  return !(verdict && verdict !== 'exclude') && !CONCRETE_EVENT.test(item.title);
}

export function informativeOfficial(item: OfficialUpdate) {
  if (blogWithoutAnnouncement(item) || socialChatter(item) || isNotNews(item)) return false;
  if (item.bodyJa || item.bodyEn || item.brief || item.newsCategory || item.generalSource || item.researchId) return true;
  const text = `${item.title} ${item.translationJa ?? ''}`.toLowerCase();
  const names = [...item.tickers, item.publisher.split(/\s+/)[0]].filter(name => name && name.length > 1);
  if (names.some(name => text.includes(name.toLowerCase()))) return true;
  return /\b(?:results?|earnings|acquir\w*|merger|dividend|guidance|revenue|buyback|repurchase|offering|appoint\w*|ceo|cfo)\b|決算|買収|配当|売上|自社株/i.test(text);
}
