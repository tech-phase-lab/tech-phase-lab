/** Per-company headlines from public wires: Japanese only once checked. */
export type CompanyWireItem = {
  id: string; titleEn: string; titleJa: string | null; /** A one-line Japanese headline (22 characters or fewer) for the news band, when one was made. */ shortJa?: string | null;
  /** Dec 6 (owner: the LIVE band is one line): the one-line English headline for the news band (48 characters or fewer), when one was made. */ shortEn?: string | null; publisher: string;
  origin: "wire" | "third-party" | "unknown"; url: string; publishedAt: string;
  /** Where the monitor got the row: "stocknews" (the Stock News API), "yahoo", "gnews". Absent from an older monitor. */ source?: string;
  /** The Stock News API's own sentiment for the story (owner, Nov 15: the topics page's プラス / マイナス / 中立). Absent when unknown. */ sentiment?: WireSentiment;
  /** Owner, Nov 15 (注目トピックの要約): the Stock News API article's short English text, and its checked Japanese translation (only beside
   * a Japanese headline). Absent for other feeds, for articles without text, and when the Japanese failed its checks. */
  summaryEn?: string; summaryJa?: string;
  /** Owner, Dec 5 (one event is one row): the monitor's model judged this headline to report the same event as another headline of the
   * same company within 24 hours; every headline of that event carries the same key (the earliest report's article id). Absent otherwise. */
  eventKey?: string;
  /** Owner, Dec 6: a row that only 注目トピック shows (older than the home's 24 hours, or past its company's ten). The home band and list,
   * and every page that reads the feed with parseCompanyWire's default, leave it out, so they show what they showed before. */
  topicOnly?: true;
  /** Owner, Dec 13: a watched company's Stock News API row whose story ハイテク速報 already shows from another source (a Yahoo Finance or
   * Google News headline, an official update, a reviewed article). Marked by /api/research/company-wire against the full ハイテク速報 list,
   * the same for every viewer; 注目トピック and the home's band and list leave such a row out (topicCards). */
  inAlerts?: true;
};
export type WireSentiment = "positive" | "negative" | "neutral";
const SENTIMENTS: readonly string[] = ["positive", "negative", "neutral"];
export type CompanyWireFeed = { ok: true; items: Record<string, CompanyWireItem[]> };

const TICKER = /^[A-Z]{1,5}$/;
const text = (value: unknown, max: number) => typeof value === "string" && !!value.trim() && value.length <= max && !value.includes("\0");
/** The monitor keeps at most 1,000 characters of English text and 300 of Japanese; anything longer or malformed is dropped (the headline stays). */
export const SUMMARY_EN_MAX = 1200, SUMMARY_JA_MAX = 300;
const JAPANESE = /[぀-ヿ㐀-鿿]/;
const EVENT_KEY = /^[0-9a-f]{8,64}$/;

/** Owner, Dec 6: at most this many rows of one company are kept, the newest (the monitor sends each company's rows newest first). A
 * busier company was dropped whole when it had more than 20 rows; now its newest rows are kept. The same number as the monitor's
 * largest cap (PUBLIC_MARKET_ROWS, the market stream's MKT, in scripts/research/company_wire.py); a test keeps the two in step. */
export const WIRE_ROWS_MAX = 60;
/** The largest company headline feed read from the monitor, in bytes (owner, Dec 6: 72 hours of market and other companies' rows). */
export const COMPANY_WIRE_MAX_BYTES = 2_000_000;

/** Audit Dec 8 (A2): a headline showed 「サンディスク」 with an invisible word joiner (U+2060) between every letter. Zero-width spaces and
 * joiners, direction marks, word joiners, invisible operators and the byte-order mark are removed from a row's text before it is checked,
 * so rows the monitor stored before it removed them itself (scripts/research/company_wire.py INVISIBLE) are shown clean too. */
export const INVISIBLE = /[​-‏⁠-⁤﻿]/g;
const INVISIBLE_FIELDS = ["titleEn", "titleJa", "shortJa", "shortEn", "publisher", "summaryEn", "summaryJa"] as const;
function withoutInvisible(row: Record<string, unknown>) {
  const clean = { ...row };
  for (const field of INVISIBLE_FIELDS) if (typeof clean[field] === "string") clean[field] = (clean[field] as string).replace(INVISIBLE, "");
  return clean;
}

/** Rejected rows are dropped one by one; nothing malformed reaches the page. A topicOnly row is kept only with `topics` (the
 * company-wire route, and parseTopicWire for the pages built on the Stock News API); everyone else reads the feed as before Dec 6. */
export function parseCompanyWire(value: unknown, { topics = false }: { topics?: boolean } = {}): CompanyWireFeed {
  if (!value || typeof value !== "object" || (value as { ok?: unknown }).ok !== true) throw new Error("Invalid company wire");
  const raw = (value as { items?: unknown }).items;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid company wire");
  const items: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, rows] of Object.entries(raw)) {
    if (!TICKER.test(ticker) || !Array.isArray(rows)) continue;
    const kept: CompanyWireItem[] = [];
    for (const row of rows.slice(0, WIRE_ROWS_MAX)) {
      if (!row || typeof row !== "object") continue;
      const v = withoutInvisible(row as Record<string, unknown>);
      if (v.topicOnly === true && !topics) continue;
      if (!text(v.id, 64) || !text(v.titleEn, 400) || !(v.titleJa === null || text(v.titleJa, 400))
        || typeof v.publisher !== "string" || v.publisher.length > 200 || !["wire", "third-party", "unknown"].includes(v.origin as string)
        || !text(v.url, 2000) || !text(v.publishedAt, 40) || !Number.isFinite(Date.parse(v.publishedAt as string))) continue;
      let url: URL;
      try { url = new URL(v.url as string); } catch { continue; }
      if (url.protocol !== "https:" || url.username || url.password) continue;
      kept.push({ id: v.id as string, titleEn: v.titleEn as string, titleJa: v.titleJa as string | null, shortJa: text(v.shortJa, 40) ? (v.shortJa as string) : null,
        ...(text(v.shortEn, 80) ? { shortEn: v.shortEn as string } : {}), publisher: v.publisher as string,
        origin: v.origin as CompanyWireItem["origin"], url: url.href, publishedAt: v.publishedAt as string,
        ...(typeof v.source === "string" && /^[a-z0-9-]{1,24}$/.test(v.source) ? { source: v.source } : {}),
        ...(typeof v.sentiment === "string" && SENTIMENTS.includes(v.sentiment) ? { sentiment: v.sentiment as WireSentiment } : {}),
        ...(text(v.summaryEn, SUMMARY_EN_MAX) ? { summaryEn: (v.summaryEn as string).trim() } : {}),
        ...(v.titleJa !== null && text(v.summaryJa, SUMMARY_JA_MAX) && JAPANESE.test(v.summaryJa as string) ? { summaryJa: (v.summaryJa as string).trim() } : {}),
        ...(typeof v.eventKey === "string" && EVENT_KEY.test(v.eventKey) ? { eventKey: v.eventKey } : {}),
        ...(v.topicOnly === true ? { topicOnly: true as const } : {}),
        ...(v.inAlerts === true ? { inAlerts: true as const } : {}) });
    }
    if (kept.length) items[ticker] = kept;
  }
  return { ok: true, items };
}

/** Company headlines refresh once a minute after they have loaded. Until the
 * first load succeeds, a failed try is repeated soon (3 s, 6 s, 12 s, 24 s,
 * then every 30 s) so the 速報 page never sits on earnings rows only. */
export const COMPANY_WIRE_REFRESH_MS = 60_000;
export const COMPANY_WIRE_RETRY_BASE_MS = 3_000;
export const COMPANY_WIRE_RETRY_CAP_MS = 30_000;

export function companyWireDelay(loaded: boolean, failures: number) {
  if (loaded || failures <= 0) return COMPANY_WIRE_REFRESH_MS;
  return Math.min(COMPANY_WIRE_RETRY_CAP_MS, COMPANY_WIRE_RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10));
}

/** Owner, Dec 1: 注目トピック (and the home's Stock News API band and list) is real time for everyone, FREE included; the 30-minute,
 * newest-five rule belongs to ハイテク速報 only. A FREE answer of /api/research/company-wire therefore carries, beside the limited
 * `items` that ハイテク速報 reads, a `stockNews` field: every Stock News API row, unlimited. This gives the headline feed those pages
 * read: the rows of `items`, with the Stock News API rows replaced by the unlimited ones. Only the Stock News API rows are taken from
 * `stockNews`, so no Yahoo Finance or Google News row (ハイテク速報's own sources) arrives through it. An answer without the field (PRO,
 * or an older server) is used as it is. */
export function parseTopicWire(value: unknown): Record<string, CompanyWireItem[]> {
  const { items } = parseCompanyWire(value, { topics: true });
  const raw = (value as { stockNews?: unknown }).stockNews;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return items;
  let extra: Record<string, CompanyWireItem[]>;
  try { extra = parseCompanyWire({ ok: true, items: raw }, { topics: true }).items; } catch { return items; }
  const out: Record<string, CompanyWireItem[]> = {};
  for (const ticker of new Set([...Object.keys(items), ...Object.keys(extra)])) {
    const kept = [...(items[ticker] ?? []).filter(item => item.source !== "stocknews"), ...(extra[ticker] ?? []).filter(item => item.source === "stocknews")];
    if (kept.length) out[ticker] = kept;
  }
  return out;
}

const homeMemo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** The feed without the topicOnly rows (owner, Dec 6): what the home band and list read, as before 注目トピック's wider window. */
export function withoutTopicOnly(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = homeMemo.get(wire);
  if (cached) return cached;
  const out: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(wire)) {
    const kept = list.filter(item => !item.topicOnly);
    if (kept.length) out[ticker] = kept;
  }
  homeMemo.set(wire, out);
  return out;
}
