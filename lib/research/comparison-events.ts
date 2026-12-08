/**
 * Company-specific risk facts for the Stock Comparison's 短所 (owner, Nov 29): official, verifiable events from the company's own SEC
 * filings, each with its form, filing date and link. Never a rumour, a news claim or anything about the share price.
 *
 * Read from the SEC (EDGAR) only, over the last WINDOW_MONTHS:
 *  - 8-K Item 1.05: a material cybersecurity incident;
 *  - 8-K Item 4.02: prior financial statements no longer to be relied on (a restatement);
 *  - 8-K Item 4.01: a change of the company's auditor;
 *  - NT 10-K / NT 10-Q / NT 20-F: a late periodic report;
 *  - 8-K Item 5.02 whose text says the CEO or CFO resigned, stepped down or was separated, effective immediately or within a month of the
 *    filing (a planned succession months ahead, a director, another officer or an interim role does not count);
 *  - the latest 10-K or 10-Q saying its disclosure controls or internal control over financial reporting were not effective;
 *  - the latest 10-K or 10-Q stating substantial doubt about the company's ability to continue as a going concern (a risk factor saying such
 *    doubt "could" arise does not count);
 *  - the latest 10-K's tagged customer concentration: one customer at 10% or more of revenue for its latest fiscal year.
 * Not read (no structured, verifiable source per company): SEC or DOJ enforcement actions, legal proceedings, fines and insider selling.
 */
import { financialFilings, type FinancialFiling } from "./comparison-filings.ts";
import { dayLabel } from "./display-time.ts";
/** audit-fixes-1208 B3: a filing date as the screen shows it ("2026年12月4日" / "Dec 4, 2026"), never "2026-12-04". */
const shownDay = (iso: string, lang: "ja" | "en") => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? dayLabel(iso, lang, true) : iso;

export type RiskEventKind = "going-concern" | "restatement" | "controls" | "cyber" | "late-filing" | "auditor" | "officer" | "customer";
export type RiskEvent = { kind: RiskEventKind; form: string; filed: string; url: string; role?: "CEO" | "CFO"; pct?: number; customer?: string | null };
type FetchText = (url: string, limit: number) => Promise<string>;

/** How far back a filed event counts: three years, the span a 10-K's own statements cover (it keeps the 2024 incidents of UNH and SMCI). */
export const WINDOW_MONTHS = 36;
/** At most this many Item 5.02 reports are read per company (newest first), so a company with many board changes stays cheap. */
const OFFICER_READS = 20;
const DOC_LIMIT = 60_000_000, EIGHT_K_LIMIT = 3_000_000;
const DAY = 86_400_000;
/** The order of the 短所 list: the gravest first. */
export const RISK_ORDER: RiskEventKind[] = ["going-concern", "restatement", "controls", "cyber", "late-filing", "auditor", "officer", "customer"];

type Recent = { form: string; filed: string; report: string; items: string[]; accession: string; document: string };
function recentFilings(submissions: unknown): Recent[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  if (!recent || !Array.isArray(recent.form)) return [];
  const col = (k: string) => (Array.isArray(recent[k]) ? recent[k] : []) as unknown[];
  return col("form").map((form, i) => ({ form: String(form ?? ""), filed: String(col("filingDate")[i] ?? ""), report: String(col("reportDate")[i] ?? ""),
    items: String(col("items")[i] ?? "").split(",").map(s => s.trim()).filter(Boolean), accession: String(col("accessionNumber")[i] ?? ""), document: String(col("primaryDocument")[i] ?? "") }))
    .filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f.filed) && /^\d{10}-\d{2}-\d{6}$/.test(f.accession) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(f.document));
}
const archive = (cik: string, f: { accession: string; document: string }) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.accession.replaceAll("-", "")}/${f.document}`;
const since = (now: number) => new Date(now - WINDOW_MONTHS * 30.44 * DAY).toISOString().slice(0, 10);

/** The events the SEC's filing index alone proves (items 1.05, 4.01, 4.02 and late-filing notices): the newest of each kind, an original
 *  report before its amendment. */
export function indexedEvents(submissions: unknown, cik: string, now = Date.now()): RiskEvent[] {
  const from = since(now), today = new Date(now).toISOString().slice(0, 10);
  const out = new Map<RiskEventKind, RiskEvent>();
  for (const f of recentFilings(submissions)) {
    if (f.filed < from || f.filed > today) continue;
    const kinds: RiskEventKind[] = /^8-K(?:\/A)?$/.test(f.form)
      ? [...(f.items.includes("1.05") ? ["cyber" as const] : []), ...(f.items.includes("4.02") ? ["restatement" as const] : []), ...(f.items.includes("4.01") ? ["auditor" as const] : [])]
      : /^NT (?:10-K|10-Q|20-F)(?:\/A)?$/.test(f.form) ? ["late-filing"] : [];
    for (const kind of kinds) {
      const seen = out.get(kind);
      // Newest first in the index; an amendment is replaced by the original report of the same kind (the first disclosure) when one is listed.
      if (!seen || (seen.form.endsWith("/A") && !f.form.endsWith("/A"))) out.set(kind, { kind, form: f.form, filed: f.filed, url: archive(cik, f) });
    }
  }
  return [...out.values()];
}

/** Plain text of an HTML or inline XBRL document. */
export function plainText(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;|&#x2019;/gi, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&#x201c;|&#x201d;/gi, '"').replace(/&#[0-9]+;|&[a-z]+;/gi, " ").replace(/\s+/g, " ");
}
const sentences = (text: string) => text.split(/(?<=[.;])\s+(?=[A-Z(“"])/);
const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
function writtenDate(text: string): number | null {
  const m = /\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (20\d{2})\b/i.exec(text);
  return m ? Date.UTC(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2])) : null;
}
/** The CEO or CFO leaving, from an Item 5.02 report's text: the role and a leaving verb in the same sentence, effective immediately or on a
 *  date within 31 days of the filing. A retirement counts only when effective immediately (a retirement is usually planned). */
export function officerDeparture(html: string, filed: string): "CEO" | "CFO" | null {
  const text = plainText(html);
  const start = text.search(/Item\s*5\.02/i);
  const body = start >= 0 ? text.slice(start, start + 20_000) : text.slice(0, 20_000);
  const filedAt = Date.parse(`${filed}T00:00:00Z`);
  for (const s of sentences(body)) {
    if (/\binterim\b|\bacting\b/i.test(s)) continue;
    const role = /Chief Executive Officer|\bCEO\b/.test(s) ? "CEO" : /Chief Financial Officer|\bCFO\b/.test(s) ? "CFO" : null;
    if (!role) continue;
    const resign = /\b(?:resign(?:ed|s|ation)?|step(?:ped|s)? down|terminat(?:ed|ion)|separat(?:ed|ion) from|depart(?:ed|ure)|removed)\b/i.test(s);
    const retire = /\bretire(?:d|s|ment)?\b/i.test(s);
    if (!resign && !retire) continue;
    // The leaving verb must come after the role (the person with that role leaves), not a new CEO appointed to replace someone.
    const roleAt = s.search(/Chief Executive Officer|\bCEO\b|Chief Financial Officer|\bCFO\b/);
    const after = s.slice(roleAt).search(/\b(?:resign|step(?:ped|s)? down|terminat|separat|depart|removed|retire)/i);
    const verbAt = after < 0 ? -1 : roleAt + after;
    if (verbAt < 0 || /\bappoint(?:ed|s|ment)?\b[^.]{0,80}\b(?:as|to serve as)\b/i.test(s.slice(0, verbAt))) continue;
    if (/effective immediately|with immediate effect/i.test(s)) return role;
    if (retire && !resign) continue;
    const when = writtenDate(s.slice(verbAt));
    if (when !== null && Math.abs(when - filedAt) <= 31 * DAY) return role;
  }
  return null;
}

/** The latest periodic report's own statements (not a risk factor's "could"): controls not effective; substantial doubt about continuing. */
export function reportFindings(html: string): { controls: boolean; goingConcern: boolean } {
  const text = plainText(html);
  let controls = false, goingConcern = false;
  for (const s of sentences(text)) {
    // A conclusion (Item 9A / Item 4: "concluded that, as of September 30, 2026, our disclosure controls and procedures were not effective"),
    // never a risk factor's hypothesis ("If, in the future, ... determines that our internal control ... is not effective", PANW).
    const ineffective = /(?:disclosure controls and procedures|internal control over financial reporting)[^.]{0,160}\b(?:were|was|are|is) not effective\b/i.exec(s);
    if (!controls && ineffective && /\b(?:conclu(?:ded|sion)|determined|evaluation|as of (?:[A-Z][a-z]+ \d{1,2}, )?20\d\d)\b/i.test(s)
      && !/\b(?:if|could|may|might|would|whether|should|future|unless|in the event)\b/i.test(s.slice(0, ineffective.index + ineffective[0].length))) controls = true;
    if (!goingConcern && /substantial doubt (?:exists |existed )?(?:about|as to|regarding|on) (?:the Company['’]s|our|its) ability to continue as a going concern/i.test(s)
      && !/\b(?:borrower|customer|counterpart|tenant|issuer|obligor|lessee|guarantor|investee|portfolio compan)/i.test(s)
      && !/\b(?:could|may|might|would|if|whether|no substantial doubt|not raise|did not identify|absence of)\b|alleviat/i.test(s)) goingConcern = true;
    if (controls && goingConcern) break;
  }
  return { controls, goingConcern };
}

/** The largest customer's share of revenue in the latest fiscal year, from a 10-K's inline XBRL (ConcentrationRiskPercentage1 for a
 *  major customer against the revenue benchmark), when at least 10%. Null when the report tags none. */
export function customerConcentration(html: string, periodEnd: string): { pct: number; name: string | null } | null {
  const contexts = new Map<string, { end: string; days: number; customer: string | null; ok: boolean }>();
  for (const m of html.matchAll(/<xbrli:context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:context>/gi)) {
    const body = m[2];
    const start = /<xbrli:startDate>(\d{4}-\d{2}-\d{2})</i.exec(body)?.[1], end = /<xbrli:endDate>(\d{4}-\d{2}-\d{2})</i.exec(body)?.[1];
    if (!start || !end) continue;
    const members = [...body.matchAll(/<xbrldi:explicitMember\b[^>]*dimension="([^"]+)"[^>]*>\s*([^<\s]+)\s*</gi)].map(x => [x[1], x[2]] as const);
    const axis = (re: RegExp) => members.find(([d]) => re.test(d))?.[1];
    const customer = axis(/MajorCustomersAxis$/i) ?? null, benchmark = axis(/ConcentrationRiskByBenchmarkAxis$/i), type = axis(/ConcentrationRiskByTypeAxis$/i);
    // One customer against revenue: no geography or other axis (a segment axis is allowed: NVIDIA tags its customers' share of total revenue
    // with the segment they buy from), and never a group ("three largest customers", "top customers", "end customers").
    const other = members.some(([d]) => !/(?:MajorCustomers|ConcentrationRiskByBenchmark|ConcentrationRiskByType|StatementBusinessSegments)Axis$/i.test(d));
    const single = !!customer && !/Customers|Total|Percent|Revenue|Sales|Segment|Combined|Collective|Others|Government|Entities|Agenc|Distributors|Resellers|Partners|Affiliates|Hyperscalers|Groups|(?:^|:)(?:Top|Largest|Three|Two|Four|Five|Ten|Other|All|Aggregate|Major)/i.test(customer);
    contexts.set(m[1], { end, days: (Date.parse(end) - Date.parse(start)) / DAY, customer,
      ok: single && !other && !!benchmark && /(?:Revenue|SalesRevenueNet)[A-Za-z]*Member$/i.test(benchmark) && (!type || /CustomerConcentrationRiskMember$/i.test(type)) });
  }
  let best: { pct: number; customer: string } | null = null;
  for (const m of html.matchAll(/<ix:nonFraction\b([^>]*)>([\s\S]*?)<\/ix:nonFraction>/gi)) {
    const attrs = m[1];
    if (!/\bname="us-gaap:ConcentrationRiskPercentage1"/i.test(attrs)) continue;
    const ctx = contexts.get(/\bcontextRef="([^"]+)"/i.exec(attrs)?.[1] ?? "");
    if (!ctx || !ctx.ok || ctx.end !== periodEnd || ctx.days < 340 || ctx.days > 380) continue;
    const shown = Number(plainText(m[2]).replace(/[,\s]/g, ""));
    const scale = Number(/\bscale="(-?\d+)"/i.exec(attrs)?.[1] ?? "0");
    if (!Number.isFinite(shown) || /\bsign="-"/i.test(attrs)) continue;
    const pct = shown * 10 ** scale * 100;
    if (pct >= 10 && pct <= 100 && (best === null || pct > best.pct)) best = { pct, customer: ctx.customer! };
  }
  if (!best) return null;
  // A named customer (intc:DellIncMember) is named; an anonymous one (CustomerOneMember, CustomerAMember) is not.
  const local = best.customer.replace(/^[^:]*:/, "").replace(/Member$/, "");
  const name = /Customer|Client|Distributor|^(?:One|Single|Largest)/i.test(local) || /^(?:Partner|Reseller|Wholesaler|Payer)[A-Z0-9]{0,2}$|^[A-Za-z]*Company[A-Z0-9]?$/.test(local) ? null : local.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").trim();
  return { pct: Math.round(best.pct), name: name && name.length <= 40 ? name : null };
}

/** Every risk event of a company: the filing index, its Item 5.02 reports and its latest annual and quarterly reports. A document that
 *  cannot be read is skipped (its event is not claimed). */
export async function readRiskEvents(cik: string, submissions: unknown, filings: FinancialFiling[], fetchText: FetchText, now = Date.now()): Promise<RiskEvent[]> {
  const events = indexedEvents(submissions, cik, now);
  const from = since(now);
  const officers = recentFilings(submissions).filter(f => /^8-K$/.test(f.form) && f.items.includes("5.02") && f.filed >= from).slice(0, OFFICER_READS);
  for (const f of officers) {
    const role = await fetchText(archive(cik, f), EIGHT_K_LIMIT).then(html => officerDeparture(html, f.filed)).catch(() => null);
    if (role) { events.push({ kind: "officer", form: f.form, filed: f.filed, url: archive(cik, f), role }); break; }
  }
  const annual = filings.find(f => /^10-K$/.test(f.form)), quarter = filings.find(f => /^10-Q$/.test(f.form));
  const latest = [annual, quarter].filter((f): f is FinancialFiling => !!f).sort((a, b) => b.filed.localeCompare(a.filed))[0];
  const texts = new Map<string, string>();
  const read = async (f: FinancialFiling) => texts.get(f.url) ?? fetchText(f.url, DOC_LIMIT).then(html => { texts.set(f.url, html); return html; });
  if (latest && latest.filed >= from) {
    const found = await read(latest).then(reportFindings).catch(() => null);
    if (found?.controls) events.push({ kind: "controls", form: latest.form, filed: latest.filed, url: latest.url });
    if (found?.goingConcern) events.push({ kind: "going-concern", form: latest.form, filed: latest.filed, url: latest.url });
  }
  if (annual && annual.filed >= from && annual.inline) {
    const top = await read(annual).then(html => customerConcentration(html, annual.end)).catch(() => null);
    if (top) events.push({ kind: "customer", form: annual.form, filed: annual.filed, url: annual.url, pct: top.pct, customer: top.name });
  }
  return events.sort((a, b) => RISK_ORDER.indexOf(a.kind) - RISK_ORDER.indexOf(b.kind));
}

/** The event as a clause of the overall summary (「ただし、UNHは…」), with its filing date. */
export function riskEventClause(e: RiskEvent): { ja: string; en: string } {
  const late = e.form.replace(/^NT /, "").replace(/\/A$/, "");
  const ja = shownDay(e.filed, "ja"), en = shownDay(e.filed, "en");
  const f = `${e.form} (${en})`;
  const words: Record<RiskEventKind, { ja: string; en: string }> = {
    "going-concern": { ja: `${ja}の${e.form}で継続企業の前提に重要な疑義があると記載しています`, en: `its ${f} states substantial doubt about continuing as a going concern` },
    restatement: { ja: `${ja}の${e.form}で過去の財務諸表に依拠できないと開示しています`, en: `its ${f} says prior financial statements should no longer be relied on` },
    controls: { ja: `${ja}の${e.form}で内部統制が有効でないと開示しています`, en: `its ${f} reports its controls as not effective` },
    cyber: { ja: `${ja}の${e.form}で重大なサイバー事案を開示しています`, en: `its ${f} discloses a material cybersecurity incident` },
    "late-filing": { ja: `${ja}に${late}の提出遅延を届け出ています`, en: `it filed a late ${late} notice on ${en}` },
    auditor: { ja: `${ja}の${e.form}で監査人の交代を開示しています`, en: `its ${f} discloses a change of auditor` },
    officer: { ja: `${ja}の${e.form}で${e.role ?? "経営陣"}の退任を開示しています`, en: `its ${f} discloses its ${e.role ?? "officer"}'s departure` },
    customer: { ja: `${e.customer ? `最大顧客（${e.customer}）` : "顧客1社"}が売上の${e.pct}%を占めます（${e.form} ${ja}）`, en: `${e.customer ? `its largest customer (${e.customer})` : "one customer"} accounts for ${e.pct}% of its revenue (${e.form}, ${en})` },
  };
  return words[e.kind];
}

/** The words of an event on a card (the form and date follow it, linked to the filing). Facts only, as the filing states them. */
export function riskEventText(e: RiskEvent): { ja: string; en: string } {
  const late = e.form.replace(/^NT /, "").replace(/\/A$/, "");
  const words: Record<RiskEventKind, { ja: string; en: string }> = {
    "going-concern": { ja: "継続企業の前提に重要な疑義", en: "Going-concern doubt stated" },
    restatement: { ja: "過去の財務諸表の訂正を開示", en: "Prior financials not to be relied on" },
    controls: { ja: "内部統制が有効でないと開示", en: "Controls reported not effective" },
    cyber: { ja: "重大なサイバー事案を開示", en: "Material cybersecurity incident" },
    "late-filing": { ja: `${late}の提出遅延を届出`, en: `Late ${late} filing notice` },
    auditor: { ja: "監査人の交代を開示", en: "Change of auditor disclosed" },
    officer: { ja: `${e.role ?? "経営陣"}が退任（1か月以内）`, en: `${e.role ?? "Officer"} departure (within a month)` },
    customer: e.customer ? { ja: `最大顧客（${e.customer}）が売上の${e.pct}%`, en: `Largest customer (${e.customer}) ${e.pct}% of revenue` } : { ja: `最大顧客1社が売上の${e.pct}%`, en: `One customer ${e.pct}% of revenue` },
  };
  const base = words[e.kind];
  const form = e.form.replace(/\/A$/, "/A");
  return { ja: `${base.ja}（${form} ${shownDay(e.filed, "ja")}）`, en: `${base.en} (${form}, ${shownDay(e.filed, "en")})` };
}

/** Every risk event of the company with SEC identifier `cik`: its submissions list first, then what readRiskEvents reads from it. */
export async function readCompanyRiskEvents(cik: string, fetchText: FetchText, now = Date.now()): Promise<RiskEvent[]> {
  const submissions = JSON.parse(await fetchText(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, 12_000_000)) as unknown;
  return readRiskEvents(cik, submissions, financialFilings(submissions, cik, now), fetchText, now);
}
