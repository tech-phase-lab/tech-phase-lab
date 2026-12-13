/** Owner, Dec 12 (top priority): an English page never shows Japanese, the page's description and share tags included. */
export const ENGLISH_DESCRIPTION = "U.S. tech stock research: breaking news, earnings, price targets and official filings in one place.";
export const ENGLISH_FALLBACK_TITLE = "Tech Phase";
/** Hiragana, katakana, CJK ideographs, Japanese punctuation and full-width letters and punctuation: any of these on an English page is a
 * bug. The full-width plus (U+FF0B), drawn as the add icon on both languages' pages, is a symbol, not text, and is allowed. */
export const JAPANESE_TEXT = /[　-〿぀-ヿ㐀-䶿一-鿿！-＊，-｠￠-￮]/;
export const hasJapanese = (text: string | null | undefined) => JAPANESE_TEXT.test(text ?? "");
/** The meta tags whose Japanese content is replaced on an English page. */
export const DESCRIPTION_TAGS = ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]'] as const;
