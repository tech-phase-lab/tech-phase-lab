import { isGenericPulseLabel } from "./news-pulse-headline.ts";
import { japaneseNamesOf } from "./stock-search.ts";

/** The home news band shows one short headline per story: about 20 Japanese characters, 22 at most (owner, Nov 4); 24 since Nov 5 ("a little more": the 12.5px minimum size fits about 24 on a phone). */
export const BAND_MAX_JA = 24;
export const BAND_MAX_EN = 48;
/** On a wide screen (a computer) the band has room for the fuller headline (owner, Nov 12: it may be long there). */
export const BAND_WIDE_MAX_JA = 64;
export const BAND_WIDE_MAX_EN = 120;
const JAPANESE = /[぀-ヿ㐀-鿿]/;

/** The short headline of a story, or "" when it has none. A headline that is too long is never cut: the story is left out of the band
 * (it stays in the news list). The ending "。" is dropped, since the band is not a full sentence. A headline that already arrives cut
 * ("…" or "..." at the end) is skipped as well (owner, Nov 18: no "…" in the band). */
export function bandTitle(candidates: readonly (string | undefined | null)[], ja: boolean, wide = false) {
  const max = wide ? (ja ? BAND_WIDE_MAX_JA : BAND_WIDE_MAX_EN) : ja ? BAND_MAX_JA : BAND_MAX_EN;
  for (const candidate of candidates) {
    const raw = candidate?.trim() ?? "";
    const text = raw.replace(/[。.]$/, "").trim();
    if (!text || /[\r\n]/.test(text) || /(?:…|\.\.\.)$/.test(raw) || Array.from(text).length > max || isGenericPulseLabel(text) || (ja && !JAPANESE.test(text))) continue;
    return text;
  }
  return "";
}

/** Status and negation words a cut headline must keep: dropping 「予定」 or 「否定」 would change the news. */
const KEEP_JA = /予定|計画|方針|見通し|目指|予想|予測|見込|検討|可能性|かもしれ|模索|報道|と報じ|関係者|ない|ず[、。]?|否定|撤回|中止|延期|停止|見送|取りやめ|凍結/g;
const KEEP_EN = /\b(?:will|plans?|planned|expects?|forecasts?|may|might|could|considers?|reportedly|not|no|cancels?|halts?|delays?|denies)\b|n't/gi;
/** Clean breaks inside a headline: a colon, a dash, a full-width space or a bar. A comma is not one: the part before the first 、 is
 * usually only the company (「オーロラモバイルのEngageLab」), which says nothing. */
const BREAK = /[：:｜|―—－]|\s[-–]\s|　/g;

function keeps(part: string, whole: string, ja: boolean) {
  const words = (text: string) => new Set((text.match(ja ? KEEP_JA : KEEP_EN) ?? []).map(word => word.toLowerCase()));
  const kept = words(part);
  return [...words(whole)].every(word => kept.has(word));
}

/** The longest start of `text` that ends at a clean break, fits `max`, says something (at least `min` characters) and keeps every status
 * and negation word, or "". */
function cutAt(text: string, max: number, min: number, ja: boolean) {
  let best = "";
  for (const match of text.matchAll(BREAK)) {
    const part = text.slice(0, match.index).trim();
    if (Array.from(part).length > max) break;
    if (Array.from(part).length >= min && keeps(part, text, ja)) best = part;
  }
  return best;
}

/** Dec 1 (owner: no story may drop out of the band because its short headline failed): the band's last resort for a story whose
 * headlines are all longer than one line. The full headline on two lines (the band wraps a long line and never cuts it with "…",
 * owner Nov 18); a longer one cut at a clean break that keeps 予定・見通し・否定 and the like; else the full headline on three lines.
 * Only a headline longer than that is left out (it stays in the news list). */
export function bandFallback(candidates: readonly (string | undefined | null)[], ja: boolean) {
  const max = ja ? BAND_MAX_JA : BAND_MAX_EN;
  for (const candidate of candidates) {
    const raw = candidate?.trim() ?? "";
    const text = raw.replace(/[。.]$/, "").trim();
    if (!text || /[\r\n]/.test(text) || /(?:…|\.\.\.)$/.test(raw) || isGenericPulseLabel(text) || (ja && !JAPANESE.test(text))) continue;
    const length = Array.from(text).length;
    if (length <= max * 2) return text;
    const cut = cutAt(text, max * 2, Math.round(max * 0.8), ja);
    if (cut) return cut;
    if (length <= max * 3) return text;
  }
  return "";
}

const sameStory = (text: string) => text.normalize("NFKC").replace(/[\s、。,.:：・·「」『』"'’“”-]/g, "").toLowerCase();

/** Dec 6 (owner: the LIVE band headline is one line, never wrapped and never cut): every headline of a story the band may show, in the
 * order it prefers them. The band measures them on the screen and shows the first that fits on one line at 12.5px or larger; a story
 * none of whose headlines fits is skipped there (it stays in the news list). The character limits only choose which comes first: a
 * short line such as 「Anthropic・OpenAI、暗号の脅威を政府に警告」 (28 characters, but Latin letters are narrow) still fits. */
export function bandCandidates(candidates: readonly (string | undefined | null)[], ja: boolean, wide = false) {
  const max = wide ? (ja ? BAND_WIDE_MAX_JA : BAND_WIDE_MAX_EN) : (ja ? BAND_MAX_JA : BAND_MAX_EN) * 2;
  const out: string[] = [];
  for (const candidate of candidates) {
    const raw = candidate?.trim() ?? "";
    const text = raw.replace(/[。.]$/, "").trim();
    if (!text || /[\r\n]/.test(text) || /(?:…|\.\.\.)$/.test(raw) || Array.from(text).length > max || isGenericPulseLabel(text) || (ja && !JAPANESE.test(text))) continue;
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

/** Stories that have a short headline, newest first, with the same headline never shown twice. `bands`: every headline the band may
 * show for the story, `band` first (see bandCandidates). */
export function bandItems<T extends { headlines: readonly string[]; title: string }>(items: readonly T[], ja: boolean, limit = 5, wide = false) {
  const seen = new Set<string>();
  const shown: (T & { band: string; bands: string[] })[] = [];
  for (const item of items) {
    // Wide: the full headline first (it names more), the short one when the full one is too long even there.
    // On a phone the short line within the band's limit first, then the other headlines in order (a short line with narrow Latin letters
    // can be over the limit and still fit), then the Dec 1 fallback.
    const ordered = wide ? [item.title, ...item.headlines] : [...item.headlines, item.title];
    const bands = [...new Set([bandTitle(ordered, ja, wide), ...bandCandidates(ordered, ja, wide),
      wide ? "" : bandFallback([item.title, ...item.headlines], ja)].filter(Boolean))];
    const band = bands[0] ?? "";
    const key = sameStory(band);
    if (!band || seen.has(key)) continue;
    seen.add(key);
    shown.push({ ...item, band, bands });
    if (shown.length >= limit) break;
  }
  return shown;
}

/** Split a band headline so each stock symbol (APH, MU ...) can be drawn in bold white monospace. */
export function bandParts(text: string, symbols: readonly string[]) {
  const known = new Set(symbols.map(value => value.toUpperCase()));
  return text.split(/(?<![A-Za-z0-9.])([A-Z]{1,5}(?:\.[A-Z])?)(?![A-Za-z0-9])/).map((part, index) => ({ text: part, symbol: index % 2 === 1 && known.has(part) }));
}

/** The symbols of the companies a story is about that its short headline does not name, so the band can show them in front and a reader
 * always knows whose story it is ("エヌビディアは強い四半期期待" names its company; "警察と活動家が衝突" names none). Market-wide items (MKT) get none. */
export function bandLead(ticker: string, band: string, namesOf: (symbol: string) => readonly string[] = japaneseNamesOf) {
  const upper = band.toUpperCase();
  return ticker.split(/[\s·,]+/)
    .filter(part => /^[A-Z]{1,5}(?:\.[A-Z])?$/.test(part) && part !== "MKT" && !upper.includes(part) && !namesOf(part).some(name => band.includes(name)))
    .slice(0, 2).join(" ");
}
