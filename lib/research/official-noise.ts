import type { OfficialUpdate } from './general-news.ts';
import { classifyAnnouncement } from './research-note-selection.ts';

/**
 * Owner, Dec 18 (「投資家に関係ない公式発表は外してほしい」): company-site posts that are not investor news are left out of the 公式発表 tab,
 * ハイテク速報 and every reader of informativeOfficial, judged at read time so stories already stored disappear as well. Seen that day:
 * 「Google FinanceアプリがiOSでグローバルに提供開始」 (a consumer app), 「Google.orgが12の研究チームに…資金提供開始」 (philanthropy),
 * 「都市の交通信号を調整し排出削減に貢献」 (a sustainability case story), 「PyTorchでNVIDIA Nemotron 3.5の意思決定をファインチューニングする」
 * (a developer how-to) and 「AI活用の政治宣伝、新たな手法と影響拡大をマイクロソフトが報告」 (a Microsoft On the Issues threat essay).
 *
 * Two kinds of rule: the site section a post lives in, and the headline. Either is overridden when the English headline is a business
 * announcement under the Research Note rules (results, M&A, buybacks and dividends, executives, contracts and partnerships, capacity,
 * regulation, chip and system launches; research-note-selection.ts), so 「Google to invest $40 billion in Texas data centers」 on
 * blog.google or an antitrust ruling on Microsoft On the Issues stays listed. Philanthropy and community sections have no override.
 */
type Section = { host: string; path: RegExp; override: boolean };
const SECTIONS: Section[] = [
  // Google.org, sustainability, education, accessibility, arts and other outreach; public policy (antitrust remedies) is kept.
  { host: 'blog.google', path: /^\/company-news\/outreach-and-initiatives\/(?!public-policy\/)/i, override: false },
  // Consumer products (Search, Photos, Maps, Gemini app, Finance, education …); Google Cloud and models live in other sections.
  { host: 'blog.google', path: /^\/(?:products-and-platforms\/)?products\/(?!google-cloud\/|workspace\/)/i, override: true },
  // NVIDIA's technical blog: tutorials, how-tos and explainers. Product news is on nvidianews.nvidia.com.
  { host: 'developer.nvidia.com', path: /^\/blog\//i, override: true },
  // Microsoft On the Issues: policy essays and threat reports.
  { host: 'blogs.microsoft.com', path: /^\/on-the-issues\//i, override: true },
];

/** Headlines that are not investor news on a company blog, judged on the English headline and on the Japanese one. */
export const OFFICIAL_NOISE_EN = new RegExp([
  // Developer how-tos and tutorials
  String.raw`^\s*how\b|\bhow[- ]to\b|\bfine[- ]?tun(?:e|es|ed|ing)\b|\btutorials?\b|\bstep[- ]by[- ]step\b|\bgetting started\b|\bwith (?:pytorch|jax|tensorflow|python|cuda|c\+\+)\b`,
  // Philanthropy and social programmes
  String.raw`|\bgoogle\.org\b|\bphilanthrop\w*|\bnon-?profits?\b|\bcharit(?:y|ies|able)\b|\bdonat(?:es|ed|ion)s?\b|\bgrants?\b`,
  // Sustainability case stories
  String.raw`|\bemissions?\b|\bclimate\b|\bsustainab\w*|\btraffic (?:lights?|signals?)\b|\bwildfires?\b|\bflood (?:forecast\w*|warnings?)\b`,
  // Consumer app launches
  String.raw`|\bapps?\b[^.]{0,40}\b(?:on |for )?(?:ios|iphone|ipad|android)\b|\b(?:ios|iphone|android) apps?\b`,
  // Policy and threat-report essays
  String.raw`|\bpropaganda\b|\binfluence (?:operations?|campaigns?)\b|\b(?:dis|mis)information\b|\bthreat (?:actors?|intelligence|reports?)\b|\bnation[- ]state\b|\bcyber ?attacks?\b|\bdigital defense report\b|\bdeepfakes?\b|\belections?\b`,
].join(''), 'i');
export const OFFICIAL_NOISE_JA = /ファインチューニング|チュートリアル|入門|(?:する|の)方法|Google\.org|慈善|寄付|助成|非営利|排出|脱炭素|気候|交通信号|山火事|洪水予測|アプリ(?:が|を)?(?:iOS|iPhone|Android)|(?:iOS|iPhone|Android)(?:版|向け)?(?:の)?アプリ|政治宣伝|プロパガンダ|影響工作|偽情報|誤情報|サイバー攻撃|脅威|選挙/i;

// A stated partnership or agreement ("NVIDIA announces partnership with …") counts as a business announcement too.
const DEAL = /\bpartners? with\b|\bannounc(?:es|ed|ing)? (?:a |an |its |new )?(?:strategic )?(?:partnership|collaboration|agreement|alliance)\b/i;
const STRONG = (title: string) => { const verdict = classifyAnnouncement(title); return (!!verdict && verdict !== 'exclude') || DEAL.test(title); };
const location = (url: string | undefined) => { try { const { hostname, pathname } = new URL(url ?? ''); return { hostname, pathname }; } catch { return null; } };

/** Whether an official post is not investor news (see above). `companyBlog` says whether its publisher is a company blog or X account,
 * where the headline rules apply; the site sections apply to any publisher name ("Alphabet / Google IR" for blog.google). */
export function investorIrrelevantOfficial(item: Pick<OfficialUpdate, 'title' | 'url'> & { translationJa?: string }, companyBlog: boolean): boolean {
  const at = location(item.url);
  const section = at && SECTIONS.find(row => row.host === at.hostname && row.path.test(at.pathname));
  const onBlogHost = !!at && SECTIONS.some(row => row.host === at.hostname);
  const headline = (companyBlog || onBlogHost) && (OFFICIAL_NOISE_EN.test(item.title) || OFFICIAL_NOISE_JA.test(item.translationJa ?? ''));
  if (!section && !headline) return false;
  if (section && !section.override) return true;
  return !STRONG(item.title);
}
