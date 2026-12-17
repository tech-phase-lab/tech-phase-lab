/** クジラの足あと / Whale Tracks (PRO, owner Nov 22; first called Whale Moves in English, which stays the internal name). The research monitor collects 13F institutional totals, FINRA short interest,
 * Form 4 open-market trades and buybacks (scripts/research/ownership_data.py); the site only checks membership and shows them.
 * Facts and numbers only: no comment or rating. Per-ticker totals only, never a list of institutions (that is Capital Map). */

export type WhaleTab = "institutions" | "short" | "insiders" | "buybacks";
/** Tab order (owner, Nov 26): insider trades first because they change every day; 13F institutions last because they only move quarterly. */
export const WHALE_TABS: readonly { id: WhaleTab; ja: string; en: string }[] = [
  { id: "insiders", ja: "役員売買", en: "Insiders" }, // Review, Dec 1: "Insider trades" took two lines in a 340px tab
  { id: "buybacks", ja: "自社株買い", en: "Buybacks" },
  { id: "short", ja: "空売り", en: "Short interest" },
  { id: "institutions", ja: "機関", en: "Institutions" },
];
/** The tab that opens first, on the page and in the PRO feature tour's sample. */
export const DEFAULT_WHALE_TAB: WhaleTab = WHALE_TABS[0].id;
export const SORTS: Record<WhaleTab, readonly { id: string; ja: string; en: string }[]> = {
  institutions: [{ id: "up", ja: "増えた順", en: "Biggest rise" }, { id: "down", ja: "減った順", en: "Biggest fall" }, { id: "high", ja: "比率の高い順", en: "Highest %" }],
  short: [{ id: "high", ja: "比率の高い順", en: "Highest %" }, { id: "up", ja: "増えた順", en: "Biggest rise" }, { id: "days", ja: "日数の長い順", en: "Days to cover" }],
  insiders: [{ id: "all", ja: "すべて", en: "All" }, { id: "buy", ja: "買いだけ", en: "Purchases" }, { id: "sell", ja: "売りだけ", en: "Sales" }],
  buybacks: [{ id: "new", ja: "新しい順", en: "Newest" }, { id: "amount", ja: "金額の大きい順", en: "Largest" }],
};

type Named = { ticker: string; ja: string; en: string };
export type InstitutionRow = Named & { pct: number; change: number | null; holders: number; holdersChange: number | null };
export type ShortRow = Named & { pct: number; change: number | null; days: number | null };
export type InsiderRow = Named & { date: string; role: string; side: "buy" | "sell"; planned: boolean; value: number };
/** A buyback row. SEC rows: amounts in US dollars. DART rows (SK hynix and Samsung Electronics, Dec 17): currency "KRW", the DART notice in
 * `url`, `trust` for a buyback through a trust contract, and "completed" for a result report (`plannedEnd`: the plan's own end date, when
 * known). A DART row's amount is null until OpenDART's figures are read (OPENDART_API_KEY); the row shows without an amount. */
export type BuybackRow = Named & { kind: "authorization" | "quarter" | "completed"; date: string; start?: string; end?: string; amount: number | null;
  currency?: "KRW"; url?: string; trust?: boolean; plannedEnd?: string };
export type WhaleSnapshot = { ok: true; institutionalAsOf: string | null; shortAsOf: string | null;
  institutional: InstitutionRow[]; short: ShortRow[]; insiders: InsiderRow[]; buybacks: BuybackRow[] };

/** The release switch (default off). The owner's accounts may always use it (AGENTS.md, operator access). */
// Read as a literal so Next.js inlines it into the browser bundle (the menu needs it too).
export const whaleMovesEnabled = (env: Record<string, string | undefined> = { NEXT_PUBLIC_WHALE_MOVES_ENABLED: process.env.NEXT_PUBLIC_WHALE_MOVES_ENABLED }) => env.NEXT_PUBLIC_WHALE_MOVES_ENABLED === "true";

type Member = { status: string; plan: string; accessExpiresAt?: number; ownerAccount?: boolean; ownerMode?: boolean };
/** 404 while the switch is off (except the owner), then PRO only, like the other PRO tools. */
export function whaleMovesAccess(member: Member, enabled: boolean, now = Date.now()): 200 | 401 | 403 | 404 | 503 {
  if (member.status === "unavailable") return 503;
  if (member.status === "signed-in" && (member.ownerAccount === true || member.ownerMode === true)) return 200;
  if (!enabled) return 404;
  if (member.status !== "signed-in") return 401;
  return member.plan === "pro" && Number.isFinite(member.accessExpiresAt) && member.accessExpiresAt! > now ? 200 : 403;
}

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown, min = -Infinity, max = Infinity) => { if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw Error("Invalid number"); return v; };
const opt = (v: unknown, min?: number, max?: number) => v === null || v === undefined ? null : num(v, min, max);
const text = (v: unknown, max = 160) => { if (typeof v !== "string" || v.length > max) throw Error("Invalid text"); return v; };
const day = (v: unknown) => { if (typeof v !== "string" || !DAY.test(v)) throw Error("Invalid date"); return v; };
function named(raw: unknown): Named & Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ticker = text(r.ticker, 10);
  if (!TICKER.test(ticker)) throw Error("Invalid ticker");
  return { ...r, ticker, ja: text(r.ja) || ticker, en: text(r.en) || ticker };
}
const rows = <T>(v: unknown, map: (raw: unknown) => T): T[] => { if (!Array.isArray(v)) throw Error("Invalid list"); return v.slice(0, 600).map(map); };
const base = (r: Named) => ({ ticker: r.ticker, ja: r.ja, en: r.en });

const DART_NOTICE = /^https:\/\/dart\.fss\.or\.kr\/dsaf001\/main\.do\?rcpNo=\d{14}$/;
function buybackRow(n: Named & Record<string, unknown>): BuybackRow {
  const common = { ...base(n), date: day(n.date), start: n.start ? day(n.start) : undefined, end: n.end ? day(n.end) : undefined };
  if (n.currency !== "KRW") return { ...common, kind: n.kind === "authorization" ? "authorization" : "quarter", amount: num(n.amount, 0) };
  const url = text(n.url, 120);
  if (!DART_NOTICE.test(url)) throw Error("Invalid link");
  return { ...common, kind: n.kind === "completed" ? "completed" : "authorization", amount: opt(n.amount, 0), currency: "KRW", url, trust: n.trust === true,
    ...(n.plannedEnd ? { plannedEnd: day(n.plannedEnd) } : {}) };
}

/** Validates the monitor's payload; throws when it does not fit (the screen then says the data could not be read). */
export function parseWhaleSnapshot(raw: unknown): WhaleSnapshot {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.ok !== true) throw Error("Invalid snapshot");
  return {
    ok: true,
    institutionalAsOf: r.institutionalAsOf ? day(r.institutionalAsOf) : null,
    shortAsOf: r.shortAsOf ? day(r.shortAsOf) : null,
    institutional: rows(r.institutional, x => { const n = named(x); return { ...base(n), pct: num(n.pct, 0, 1000), change: opt(n.change, -1000, 1000),
      holders: num(n.holders, 0), holdersChange: opt(n.holdersChange) }; }),
    short: rows(r.short, x => { const n = named(x); return { ...base(n), pct: num(n.pct, 0, 1000), change: opt(n.change, -1000, 1000), days: opt(n.days, 0) }; }),
    insiders: rows(r.insiders, x => { const n = named(x); return { ...base(n), date: day(n.date), role: text(n.role ?? ""), side: n.side === "buy" ? "buy" as const : "sell" as const,
      planned: n.planned === true, value: num(n.value, 0) }; }),
    buybacks: rows(r.buybacks, x => { const n = named(x); return buybackRow(n); }),
  };
}

/** Sorted copies for each tab's buttons. Over-100% institutional shares sort by the real value. */
export function sortInstitutions(items: InstitutionRow[], sort: string) {
  const change = (r: InstitutionRow) => r.change ?? 0;
  return [...items].sort(sort === "down" ? (a, b) => change(a) - change(b) : sort === "high" ? (a, b) => b.pct - a.pct : (a, b) => change(b) - change(a));
}
export function sortShort(items: ShortRow[], sort: string) {
  return [...items].sort(sort === "up" ? (a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity) : sort === "days" ? (a, b) => (b.days ?? -1) - (a.days ?? -1) : (a, b) => b.pct - a.pct);
}
export function filterInsiders(items: InsiderRow[], sort: string) {
  const kept = sort === "buy" || sort === "sell" ? items.filter(r => r.side === sort) : items;
  return [...kept].sort((a, b) => b.date.localeCompare(a.date) || b.value - a.value);
}
/** 役員売買 shows 20 filings first, then 20 more each tap (owner pack audit-fixes-1208 §C4: all of them ran past 30,000px on a phone). */
export const INSIDER_PAGE = 20;
/** The 「もっと見る」 button for `shown` of `total` filings, or null when every filing is on screen. */
export function insiderMore(shown: number, total: number, ja: boolean) {
  const left = total - shown;
  if (left <= 0) return null;
  const next = Math.min(INSIDER_PAGE, left);
  return ja ? { button: `もっと見る（${next}件）`, left: `残り ${left.toLocaleString("ja-JP")}件` }
    : { button: `Show ${next} more`, left: `${left.toLocaleString("en-US")} remaining` };
}
/** 「金額の大きい順」: dollar amounts first, then won amounts (no exchange rate in the site, so the two are never compared), then rows
 * without an amount; 「新しい順」: newest first. */
export function sortBuybacks(items: BuybackRow[], sort: string) {
  const rank = (r: BuybackRow) => r.amount === null ? 2 : r.currency === "KRW" ? 1 : 0;
  const amount = (r: BuybackRow) => r.amount ?? 0;
  return [...items].sort(sort === "amount" ? (a, b) => rank(a) - rank(b) || amount(b) - amount(a)
    : (a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b) || amount(b) - amount(a));
}
/** Won amounts (DART rows): 2兆ウォン / 3,000億ウォン; in English ₩2T / ₩300B / ₩45M, three significant figures as money() does. */
export function wonMoney(value: number, ja: boolean): string {
  const figure = (v: number) => v < 9.995 ? trim(v, 2) : v < 99.95 ? trim(v, 1) : grouped(v);
  if (ja) {
    if (value >= 1e12) return `${figure(value / 1e12)}兆ウォン`;
    if (value >= 1e8) return `${grouped(value / 1e8)}億ウォン`;
    return `${grouped(value / 1e4)}万ウォン`;
  }
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]] as const) {
    if (value >= size) return `₩${figure(value / size)}${unit}`;
  }
  return `₩${grouped(value)}`;
}
/** A buyback row's amount in its own currency; "—" while a DART row has no figure yet. */
export const buybackAmount = (row: BuybackRow, ja: boolean) => row.amount === null ? "—" : row.currency === "KRW" ? wonMoney(row.amount, ja) : money(row.amount, ja);
/** The small line under the ticker. DART rows: a decision (direct or through a trust) or a result report, "early" when the report came
 * before the plan's own end date. Each DART line is no longer than 「新しい枠を発表」 / "New authorization", so a row keeps its line count. */
export function buybackLine(row: BuybackRow, ja: boolean) {
  const when = monthDay(row.date, ja);
  if (row.kind === "quarter") return ja ? `${quarterLabel(row.end ?? row.date, true)}・買い戻した金額` : `${quarterLabel(row.end ?? row.date, false)} · Repurchased`;
  if (row.kind === "completed") {
    const early = row.plannedEnd !== undefined && row.plannedEnd > row.date;
    return ja ? `${when}・${early ? "期限前に完了" : "買い戻しを完了"}` : `${when} · ${early ? "Completed early" : "Completed"}`;
  }
  if (row.trust) return ja ? `${when}・信託で買い戻し` : `${when} · New trust buyback`;
  return ja ? `${when}・新しい枠を発表` : `${when} · New authorization`;
}
/** The row's full description (title attribute): the plan's period and, for a result report, how many days before the plan's end it came. */
export function buybackTitle(row: BuybackRow, ja: boolean) {
  if (row.currency !== "KRW") return undefined;
  const parts = [ja ? "韓国の電子公示DART" : "Korea's DART disclosure"];
  if (row.start && row.end) parts.push(ja ? `予定期間 ${row.start}〜${row.end}` : `Planned ${row.start} to ${row.end}`);
  if (row.kind === "completed" && row.plannedEnd && row.plannedEnd > row.date) {
    const days = Math.round((Date.parse(`${row.plannedEnd}T00:00:00Z`) - Date.parse(`${row.date}T00:00:00Z`)) / 86_400_000);
    parts.push(ja ? `期限（${row.plannedEnd}）の${days}日前に報告` : `Reported ${days} days before the ${row.plannedEnd} deadline`);
  }
  return parts.join(ja ? "・" : " · ");
}

const trim = (value: number, digits: number) => value.toFixed(digits).replace(/\.?0+$/, "");
const grouped = (value: number) => Math.round(value).toLocaleString("en-US");
/** 2.98億ドル / 420万ドル / 1,100億ドル; in English $298M / $4.2M / $110B. English keeps three significant figures below 1,000 of a
 * unit, as the Japanese amounts do (audit-fixes-1208 B14: 1,250万ドル is $12.5M, 142億ドル is $14.2B; member-audit-1208 P21: NTNX
 * 5,010万ドル is $50.1M, 501万ドル is $5.01M), and a figure that rounds up to 1,000 of a unit moves to the next one ($999.6M is $1B). */
export function money(value: number, ja: boolean): string {
  if (ja) {
    if (value >= 1e8) { const oku = value / 1e8; return `${oku < 10 ? trim(oku, 2) : grouped(oku)}億ドル`; }
    if (value >= 1e4) return `${grouped(value / 1e4)}万ドル`;
    return `${grouped(value)}ドル`;
  }
  const figure = (v: number) => v < 9.995 ? trim(v, 2) : v < 99.95 ? trim(v, 1) : grouped(v);
  if (value >= 1e9) return `$${figure(value / 1e9)}B`;
  for (const [size, unit] of [[1e6, "M"], [1e3, "K"]] as const) {
    if (value >= size) return Math.round(value / size) >= 1000 ? money(size * 1000, false) : `$${figure(value / size)}${unit}`;
  }
  return Math.round(value) >= 1000 ? "$1K" : `$${grouped(value)}`;
}
export const percent = (value: number, digits = 1) => `${value.toFixed(digits)}%`;
/** A change in percentage points: "+3.1pt" in Japanese, "+3.1 pts" in English. */
export function signedPoints(value: number | null, digits = 1, ja = true) {
  if (value === null) return "";
  const shown = Math.abs(value).toFixed(digits);
  return `${Number(shown) === 0 ? "±" : value > 0 ? "+" : "−"}${shown}${ja ? "pt" : " pts"}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "11/20" from "2026-11-20"; "Nov 20" in English. */
export const monthDay = (iso: string, ja = true) => ja ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
/** The insider list's narrow date column (owner, Nov 24: the date took too much width): "11月" over "21" ("Nov" over "21"), the year on
 * top only when it differs from the year of the newest filing in the list (a list that crosses New Year). */
export function dateStack(iso: string, ja: boolean, newestYear: string) {
  const year = iso.slice(0, 4), month = Number(iso.slice(5, 7)), day = String(Number(iso.slice(8, 10)));
  return { year: year === newestYear ? null : year, month: ja ? `${month}月` : MONTHS[month - 1], day,
    label: ja ? `${year === newestYear ? "" : `${year}年`}${month}月${day}日` : `${MONTHS[month - 1]} ${day}${year === newestYear ? "" : `, ${year}`}` };
}
export const stockHref = (ticker: string) => `/research/stocks?q=${encodeURIComponent(ticker)}`;

/** "7〜9月" for the quarter that ends on `end` (an end in the first half of a month belongs to the month before: 52/53-week years). */
export function quarterLabel(end: string, ja: boolean) {
  const d = new Date(`${end}T00:00:00Z`);
  let month = d.getUTCMonth() + 1;
  if (d.getUTCDate() < 15) month = month === 1 ? 12 : month - 1;
  const first = ((month + 9) % 12) + 1;
  return ja ? `${first}〜${month}月` : `${MONTHS[first - 1]}–${MONTHS[month - 1]}`;
}

/** The officer title in a few words (CEO, CFO, 取締役...); the filing's own text when it is none of these. */
export function roleLabel(role: string, ja: boolean) {
  const out: string[] = [];
  const add = (j: string, e: string) => { const v = ja ? j : e; if (!out.includes(v)) out.push(v); };
  for (const part of role.split(/,\s*/)) {
    if (/chief executive|\bceo\b/i.test(part)) add("CEO", "CEO");
    else if (/chief financial|\bcfo\b/i.test(part)) add("CFO", "CFO");
    else if (/chief operating|\bcoo\b/i.test(part)) add("COO", "COO");
    else if (/chief technology|\bcto\b/i.test(part)) add("CTO", "CTO");
    else if (/chair/i.test(part)) add("会長", "Chair");
    else if (/^president\b/i.test(part)) add("社長", "President");
    else if (/^director$/i.test(part)) add("取締役", "Director");
    else if (/10% owner/i.test(part)) add("大株主", "10% owner");
    else if (part.trim()) add("役員", "Officer");
  }
  return out.slice(0, 2).join(ja ? "・" : " · ");
}

/** An insider's line in the list: the most senior role only, then 「計画」 / "Planned" for a planned (10b5-1) trade, so it keeps one line on a
 * phone (owner, Dec 7: 「CEO・取締役・計画売買」 took two lines). The full roles stay in the row's title. */
const ROLE_RANK = ["CEO", "CFO", "COO", "CTO", "会長", "Chair", "社長", "President", "取締役", "Director", "大株主", "10% owner", "役員", "Officer"];
export function insiderLine(role: string, planned: boolean, ja: boolean) {
  const roles = roleLabel(role, ja).split(ja ? "・" : " · ").filter(Boolean);
  const top = roles.sort((a, b) => ROLE_RANK.indexOf(a) - ROLE_RANK.indexOf(b))[0] ?? "";
  return [top, planned ? (ja ? "計画" : "Planned") : ""].filter(Boolean).join(ja ? "・" : " · ");
}

/** The small line above each tab's list (owner's sheet). withYear: the PRO feature tour's sample, whose made-up year must show (owner, Nov 22). */
/** The quarter after `asOf` while SEC has not yet published its 13F data set (owner pack member-audit-1208 P20). Holders file 13F
 * up to 45 days after a quarter ends and SEC publishes the data set of a three-month filing window only after that window closes
 * (Sep–Nov for the end-September holdings), so the end-June figures stay the latest until about the new year. Within 150 days of
 * the next quarter's end the page says so; later than that the plain line stays (a late data set is then a fault to look at). */
export function awaitedQuarter(asOf: string | null, now: Date): number | null {
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return null;
  const y = Number(asOf.slice(0, 4)), m = Number(asOf.slice(5, 7));
  const nextEnd = Date.UTC(m + 3 > 12 ? y + 1 : y, (m + 3 - 1) % 12 + 1, 0); // last day of the month three months on
  const days = (now.getTime() - nextEnd) / 86_400_000;
  return days > 0 && days <= 150 ? (m + 3 - 1) % 12 + 1 : null;
}
export function asOfLine(tab: WhaleTab, data: WhaleSnapshot, ja: boolean, withYear = false, now = new Date()) {
  if (tab === "institutions") {
    const at = data.institutionalAsOf;
    const month = at ? Number(at.slice(5, 7)) : null;
    const year = withYear && at ? at.slice(0, 4) : "";
    const next = withYear ? null : awaitedQuarter(at, now);
    if (next !== null) return ja ? `${month}月末時点・13F（${next}月末分はSECのデータ公開待ち）` : `As of end-${MONTHS[month! - 1]} · 13F (end-${MONTHS[next - 1]} data not yet released by the SEC)`;
    return ja ? `${year ? `${year}年` : ""}${month ?? "—"}月末時点・13F（四半期ごとに更新）` : `As of end-${month ? MONTHS[month - 1] : "—"}${year ? ` ${year}` : ""} · 13F (updated quarterly)`;
  }
  if (tab === "short") {
    const d = data.shortAsOf;
    const year = withYear && d ? d.slice(0, 4) : "";
    return ja ? `${d ? `${year ? `${year}年` : ""}${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日` : "—"}時点・FINRA（月2回更新）` : `As of ${d ? `${monthDay(d, false)}${year ? `, ${year}` : ""}` : "—"} · FINRA (updated twice a month)`;
  }
  if (tab === "insiders") return ja ? "Form 4・取引から2営業日以内に提出" : "Form 4 · filed within 2 business days of the trade";
  return ja ? "10-Q・10-K・8-K（発表から自動で反映）" : "10-Q, 10-K, 8-K (added automatically when filed)";
}

/** The "i" text, verbatim from the owner's sheet. */
export const ABOUT: Record<WhaleTab, { ja: string; en: string }> = {
  institutions: { ja: "その銘柄の発行済み株数のうち、機関投資家が持っている割合です。SECに提出される13F（四半期ごと・約2か月半遅れ）から計算しています。貸し出された株を二重に数えるため、100%を超える銘柄があります。",
    en: "The share of a company's outstanding shares held by institutional investors, calculated from 13F filings (quarterly, about 2.5 months delayed). Some stocks exceed 100% because lent-out shares are counted twice." },
  short: { ja: "発行済み株数に対する空売り残高の割合です。買い戻しは、空売りをすべて買い戻すのにかかる日数の目安です（空売り残高÷平均出来高）。FINRAが月2回公表しています。",
    en: "Short interest as a percentage of shares outstanding. Days to cover estimates how many days it would take to buy back all short positions (short interest ÷ average volume). Published twice a month by FINRA." },
  insiders: { ja: "役員や大株主が市場で自社株を売買したときにSECに出す届け出（Form 4）です。「計画」は計画売買（あらかじめ決めた計画どおりの売買）です。",
    en: "Form 4 filings made when officers, directors or major shareholders buy or sell shares on the open market. \"Planned\" means trades made under a pre-set 10b5-1 plan." },
  buybacks: { ja: "会社が自分の株を買い戻した金額と、新しく発表した買い戻しの枠です。", en: "The amount a company spent buying back its own shares, and newly announced buyback authorizations." },
};

/** The page's data read (app/research/whales/screen.tsx); the page's first HTML may start it for a signed-in reader (lib/research/early-read.ts). */
export const WHALES_URL = "/api/research/whales";
