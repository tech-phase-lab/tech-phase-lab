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
 *  - owner pack fix-1213 §5-3: an SEC or Justice Department investigation of the company, an action or settlement with either, and such an
 *    action over insider trading, as the company itself states them as facts in its latest 10-K and 10-Q and in its recent 8-K reports under
 *    Items 8.01, 7.01 and 1.01 (enforcementFindings). Shown to the operator accounts first; to everyone only once
 *    COMPARISON_ENFORCEMENT_EVENTS is on (visibleRiskEvents).
 * Not read: news, rumours, share prices, private lawsuits and insider selling.
 */
import { financialFilings, type FinancialFiling } from "./comparison-filings.ts";
import { dayLabel } from "./display-time.ts";
/** audit-fixes-1208 B3: a filing date as the screen shows it ("2026年12月4日" / "Dec 4, 2026"), never "2026-12-04". */
const shownDay = (iso: string, lang: "ja" | "en") => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? dayLabel(iso, lang, true) : iso;

export type RiskEventKind = "going-concern" | "restatement" | "investigation" | "enforcement" | "insider" | "controls" | "cyber" | "late-filing" | "auditor" | "officer" | "customer";
/** `quote`: for an SEC / DOJ event, the filing's own sentence it was read from (for the operator's review list). */
export type RiskEvent = { kind: RiskEventKind; form: string; filed: string; url: string; role?: "CEO" | "CFO"; pct?: number; customer?: string | null; quote?: string };
type FetchText = (url: string, limit: number) => Promise<string>;

/** How far back a filed event counts: three years, the span a 10-K's own statements cover (it keeps the 2024 incidents of UNH and SMCI). */
export const WINDOW_MONTHS = 36;
/** At most this many Item 5.02 reports are read per company (newest first), so a company with many board changes stays cheap. */
const OFFICER_READS = 20;
const DOC_LIMIT = 60_000_000, EIGHT_K_LIMIT = 3_000_000;
const DAY = 86_400_000;
/** The order of the 短所 list: the gravest first. */
export const RISK_ORDER: RiskEventKind[] = ["going-concern", "restatement", "investigation", "enforcement", "insider", "controls", "cyber", "late-filing", "auditor", "officer", "customer"];
/** The SEC / DOJ kinds (owner pack fix-1213 §5-3): the operator accounts see them first; everyone once COMPARISON_ENFORCEMENT_EVENTS is on. */
export const ENFORCEMENT_KINDS: readonly RiskEventKind[] = ["investigation", "enforcement", "insider"];
/** At most this many recent 8-K reports under Items 8.01, 7.01 or 1.01 are read for SEC / DOJ events (newest first). */
const ENFORCEMENT_8K_READS = 10;
/** Whether the SEC / DOJ events are shown to everyone: COMPARISON_ENFORCEMENT_EVENTS on ("1", "true", "on"); off by default. */
export const enforcementEventsPublic = (value: string | undefined = process.env.COMPARISON_ENFORCEMENT_EVENTS) => /^(?:1|true|on|yes)$/i.test(value?.trim() ?? "");
/** The events a viewer sees: the SEC / DOJ kinds only for an operator account, or for everyone once they are public. */
export function visibleRiskEvents<T extends { kind: RiskEventKind }>(events: readonly T[] | undefined, operator: boolean, isPublic = enforcementEventsPublic()): T[] | undefined {
  if (!events) return events;
  return operator || isPublic ? [...events] : events.filter(e => !ENFORCEMENT_KINDS.includes(e.kind));
}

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

/** The SEC / DOJ words of a sentence (owner pack fix-1213 §5-3): the agency and the kind of matter. */
const AGENCY = /\b(?:SEC|Securities and Exchange Commission|Department of Justice|DOJ|US Attorney|United States Attorney)\b/;
const MATTER = /\b(?:subpoena(?:s|ed)?|Wells notice|civil investigative demand|formal order of investigation|investigation|inquiry|indict(?:ment|ed)|consent order|civil (?:money )?penalt(?:y|ies)|settle(?:ment|d))\b/i;
/** A fact the company states about itself: received, responding, cooperating, asked to produce, notified, charged, settled, agreed. */
const STATED = /\b(?:received|receipt of|is responding|are responding|responded|responding to|is cooperating|are cooperating|cooperated|cooperating with|(?:was|were|has been|have been) (?:requested|asked|required) to (?:produce|provide)|requested (?:that )?(?:we|the Company) (?:produce|provide)|(?:was|were|has been|have been) notified|notified (?:us|the Company)|informed (?:us|the Company)|(?:was|were|has been|have been) (?:charged|indicted)|charged|indicted|settled|entered into (?:a |an )?(?:settlement|consent|agreement)|agreed to (?:pay|settle|a settlement|the entry)|reached (?:a |an )?(?:settlement|agreement|resolution))\b/i;
/** Not a fact: a hypothesis or general statement, a closed matter, a third party's matter, or another company's or the industry's. */
const HYPOTHETICAL = /\b(?:could|may|might|would|if|whether|from time to time|in the future|we cannot predict|may become subject)\b/i;
const CLOSED = /\b(?:concluded|closed|terminated|no further action|declined to pursue|dismissed|no enforcement action)\b/i;
const THIRD_PARTY = /\b(?:customers?|suppliers?|partners?|third[- ]part(?:y|ies)|former employees?)\b/i;
/** The company itself is the one investigated or charged, or its officer or employee is: the sentence speaks of "we", "us", "our", "the Company". */
const OWN = /\b(?:[Ww]e|us|[Oo]ur|[Tt]he Company)\b/; // 「us」 in lower case only: 「US Attorney」 is not the company
const INDUSTRY = /\b(?:industry|other companies|certain companies)\b/i;
const INVESTIGATION = /\b(?:subpoena(?:s|ed)?|Wells notice|civil investigative demand|formal order of investigation|investigation|inquiry)\b/i;
const ACTION = /\b(?:charged|indict(?:ment|ed)|consent order|civil (?:money )?penalt(?:y|ies)|settle(?:ment|d)|agreed to (?:pay|settle|the entry)|entered into (?:a |an )?(?:settlement|consent))\b/i;
/** A settlement counts as an action against the company only with what such an action carries: a penalty, a fine, disgorgement, charges,
 *  alleged violations, or the company paying. 「the DOJ ... reached a settlement under which the government agreed to reimburse us」 (CEG's
 *  spent nuclear fuel claim against the government) is the company's own claim, not an action against it. */
const AGAINST = /\b(?:penalt(?:y|ies)|fines?|disgorge(?:ment)?|charge[sd]?|alleg(?:ed|ations?|ing)|violat(?:ed|ions?|ing)|consent order|indict(?:ment|ed)|(?:we|the Company) (?:agreed to |will )?pa(?:y|id))\b/i;
const PAID_TO_US = /\b(?:reimburse|pay|paid)\s+(?:us|the Company)\b|\bgovernment agreed to\b/i;
export type EnforcementFinding = { kind: "investigation" | "enforcement" | "insider"; quote: string };
/** SEC / DOJ matters the filing states as facts about the company (owner pack fix-1213 §5-3), read as reportFindings reads its conclusions:
 *  a sentence naming the agency and the matter, stated as something that happened (received, cooperating, charged, settled, ...), never a
 *  hypothesis, a closed matter, a third party's matter or a general one about the industry. One finding per kind (the first sentence);
 *  `insider` replaces `enforcement` when the action is over insider trading. */
export function enforcementFindings(html: string): EnforcementFinding[] {
  const found = new Map<EnforcementFinding["kind"], string>();
  // 「U.S. Attorney」 would end a sentence at its full stop: written 「US Attorney」 before the text is split.
  for (const raw of sentences(plainText(html).replace(/\bU\.\s?S\.\s+(?=Attorney|Department of Justice)/g, "US "))) {
    const s = raw.trim();
    if (s.length > 1_200 || !AGENCY.test(s) || !MATTER.test(s) || !STATED.test(s)) continue;
    if (HYPOTHETICAL.test(s) || CLOSED.test(s) || INDUSTRY.test(s)) continue;
    if (THIRD_PARTY.test(s) || !OWN.test(s)) continue;
    const action = ACTION.test(s) && AGAINST.test(s) && !PAID_TO_US.test(s), insider = action && /\binsider trading\b/i.test(s);
    const kind = insider ? "insider" : action ? "enforcement" : INVESTIGATION.test(s) ? "investigation" : null;
    if (kind && !found.has(kind)) found.set(kind, s.replace(/\bUS (?=Attorney|Department of Justice)/g, "U.S. "));
  }
  if (found.has("insider")) found.delete("enforcement");
  return [...found].map(([kind, quote]) => ({ kind, quote }));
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
  // SEC / DOJ matters (owner pack fix-1213 §5-3): the latest 10-K and 10-Q and the recent 8-Ks under Items 8.01, 7.01 and 1.01, newest
  // document first, so each kind is taken from the newest filing that states it. A document that cannot be read is skipped.
  const eightKs = recentFilings(submissions).filter(f => /^8-K$/.test(f.form) && f.filed >= from && f.items.some(item => ["8.01", "7.01", "1.01"].includes(item)))
    .slice(0, ENFORCEMENT_8K_READS).map(f => ({ form: f.form, filed: f.filed, url: archive(cik, f), limit: EIGHT_K_LIMIT }));
  const reports = [annual, quarter].filter((f): f is FinancialFiling => !!f && f.filed >= from).map(f => ({ form: f.form, filed: f.filed, url: f.url, limit: DOC_LIMIT }));
  const enforcement = new Map<RiskEventKind, RiskEvent>();
  for (const doc of [...eightKs, ...reports].sort((a, b) => b.filed.localeCompare(a.filed))) {
    const html = await (texts.get(doc.url) !== undefined ? Promise.resolve(texts.get(doc.url)!) : fetchText(doc.url, doc.limit).then(text => { texts.set(doc.url, text); return text; })).catch(() => null);
    if (html === null) continue;
    for (const finding of enforcementFindings(html)) {
      if (!enforcement.has(finding.kind)) enforcement.set(finding.kind, { kind: finding.kind, form: doc.form, filed: doc.filed, url: doc.url, quote: finding.quote });
    }
  }
  if (enforcement.has("insider")) enforcement.delete("enforcement");
  events.push(...enforcement.values());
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
    investigation: { ja: `${ja}の${e.form}でSEC・司法省の調査を受けていると開示しています`, en: `its ${f} discloses an SEC or Justice Department investigation` },
    enforcement: { ja: `${ja}の${e.form}でSEC・司法省の処分を受けたと開示しています`, en: `its ${f} discloses an SEC or Justice Department action` },
    insider: { ja: `${ja}の${e.form}でインサイダー取引についてSEC・司法省の処分を受けたと開示しています`, en: `its ${f} discloses an SEC or Justice Department action over insider trading` },
    controls: { ja: `${ja}の${e.form}で内部統制が有効でないと開示しています`, en: `its ${f} reports its controls as not effective` },
    cyber: { ja: `${ja}の${e.form}で重大なサイバー事案を開示しています`, en: `its ${f} discloses a material cybersecurity incident` },
    "late-filing": { ja: `${ja}に${late}の提出遅延を届け出ています`, en: `it filed a late ${late} notice on ${en}` },
    auditor: { ja: `${ja}の${e.form}で監査人の交代を開示しています`, en: `its ${f} discloses a change of auditor` },
    officer: { ja: `${ja}の${e.form}で${e.role ?? "経営陣"}の退任を開示しています`, en: `its ${f} discloses its ${e.role ?? "officer"}'s departure` },
    customer: { ja: `${e.customer ? `最大顧客（${e.customer}）` : "顧客1社"}が売上の${e.pct}%を占めます（${e.form} ${ja}）`, en: `${e.customer ? `its largest customer (${e.customer})` : "one customer"} accounts for ${e.pct}% of its revenue (${e.form}, ${en})` },
  };
  return words[e.kind];
}

/** The words of an event on a card: the text itself is the link to the filing (owner pack fix-1213 §5-2: no form, date or brackets on
 *  screen), one line at 390px. Facts only, as the filing states them. */
export function riskEventText(e: RiskEvent): { ja: string; en: string } {
  const late = e.form.replace(/^NT /, "").replace(/\/A$/, "");
  const words: Record<RiskEventKind, { ja: string; en: string }> = {
    "going-concern": { ja: "継続企業の前提に重要な疑義", en: "Going-concern doubt stated" },
    // One line at 390px (fix-1213 §5-2.4): 「インサイダー取引の処分を開示」, "Prior financials not to be relied on" and "SEC/DOJ investigation
    // disclosed" took two lines and are said shorter.
    restatement: { ja: "過去の財務諸表の訂正を開示", en: "Prior financials unreliable" },
    investigation: { ja: "SEC・司法省の調査を開示", en: "SEC/DOJ investigation" },
    enforcement: { ja: "SEC・司法省の処分を開示", en: "SEC/DOJ action disclosed" },
    insider: { ja: "インサイダー取引の処分開示", en: "Insider trading action disclosed" },
    controls: { ja: "内部統制が有効でないと開示", en: "Controls reported not effective" },
    cyber: { ja: "重大なサイバー事案を開示", en: "Material cybersecurity incident" },
    "late-filing": { ja: `${late}の提出遅延を届出`, en: `Late ${late} filing notice` },
    auditor: { ja: "監査人の交代を開示", en: "Change of auditor disclosed" },
    officer: { ja: `${e.role ?? "経営陣"}が退任`, en: `${e.role ?? "Officer"} departure` },
    customer: customerLine(e.customer ?? null, e.pct ?? 0),
  };
  return words[e.kind];
}
/** Rough width in em at the card's 11-12px face: a Japanese character one em, any other about 0.62 (a little wide on purpose). */
const em = (text: string) => [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.62), 0);
/** The widest a weakness line may be (em at 11px in the 390px card's 152px column, with a margin for the phone's own fonts). */
const LINE_EM = 13.5;
/** The largest customer's line, the longest form that fits one line: 「最大顧客のDellが売上の31%」, then 「顧客Microsoftが売上100%」, then
 *  without the name. English: "Dell: 31% of revenue", else "One customer: 31% of sales". */
function customerLine(name: string | null, pct: number): { ja: string; en: string } {
  const ja = name ? [`最大顧客の${name}が売上の${pct}%`, `顧客${name}が売上${pct}%`].find(text => em(text) <= LINE_EM) : undefined;
  const en = name ? [`${name}: ${pct}% of revenue`].find(text => em(text) <= LINE_EM + 4) : undefined;
  return { ja: ja ?? `最大顧客1社が売上の${pct}%`, en: en ?? `One customer: ${pct}% of sales` };
}

/** Every risk event of the company with SEC identifier `cik`: its submissions list first, then what readRiskEvents reads from it. */
export async function readCompanyRiskEvents(cik: string, fetchText: FetchText, now = Date.now()): Promise<RiskEvent[]> {
  const submissions = JSON.parse(await fetchText(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, 12_000_000)) as unknown;
  return readRiskEvents(cik, submissions, financialFilings(submissions, cik, now), fetchText, now);
}
