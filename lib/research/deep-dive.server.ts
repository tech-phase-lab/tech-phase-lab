import "server-only";
import { deepDiveAllowed, ownerViewer } from "./deep-dive-access";
import { deepDiveView, factsFromDive, mergeFacts, parseDeepCopy, parseDeepFacts, type DeepBand, type DeepCopyBlock, type DeepDiveInput, type DeepFacts } from "./deep-dive";
import { STORED_AUTHORED, STORED_FACTS } from "./deep-dive-stored";
import { recentBriefs } from "./company-earnings-live.server";
import { parseAmount, parsePerShare, type DepthShape } from "./company-earnings-live";
import type { CompanyDive } from "./company-dive";
import type { FirstCard } from "./card-first-paint";
import type { PageMember } from "../membership/pro-access";

const DAY = 86_400_000;
const MAX_BYTES = 600_000;

/** The newest analysis of this company in the new format (its `dive`: facts and checked words), from the monitor's members' endpoint.
 * Read on the server for an allowed viewer only; the members' route (app/api/research/deep-analysis) drops `dive` in its parser, so it
 * never reaches a browser through that route. */
async function monitorDive(ticker: string): Promise<{ facts: DeepFacts | null; copy: DeepCopyBlock | null } | null> {
  const base = process.env.RESEARCH_MONITOR_URL, token = process.env.RESEARCH_MONITOR_TOKEN;
  if (!base || !token) return null;
  // The published analysis first; else the owner-only draft (#1551's /deep-analysis-drafts, written with the prepared remarks) or the
  // one-time batch for the 21 companies (deep_analysis.dive_batch_once), which the monitor serves with the published item.
  for (const [route, query] of [["deep-analyses", { kind: "earnings", subject: ticker, limit: "3" }], ["deep-analysis-drafts", { subject: ticker }]] as const) {
    try {
      const url = new URL(base);
      if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname)))) return null;
      url.pathname = `${url.pathname.replace(/\/$/, "")}/${route}`;
      url.search = new URLSearchParams(query).toString();
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) });
      if (!response.ok) continue;
      const text = await response.text();
      if (new TextEncoder().encode(text).length > MAX_BYTES) continue;
      const items = (JSON.parse(text) as { items?: unknown[] }).items;
      for (const item of Array.isArray(items) ? items : []) {
        const dive = (item as { dive?: { facts?: unknown } } | null)?.dive;
        if (!dive || typeof dive !== "object") continue;
        const facts = parseDeepFacts(dive.facts), copy = parseDeepCopy(dive);
        if (facts || copy) return { facts, copy };
      }
    } catch { /* the stored facts serve */ }
  }
  return null;
}

/** The market's expectations stored with this release's results flash (scripts/research/release_consensus.py). */
async function consensus(ticker: string, releasedOn: string, now: number): Promise<DeepBand["consensus"]> {
  const briefs = await recentBriefs(now);
  if (!Array.isArray(briefs)) return null;
  const at = Date.parse(`${releasedOn}T00:00:00Z`);
  const brief = (briefs as { ticker?: string; kind?: string; publishedAt?: string; facts?: { key: string; value: string; en?: string; comparisons?: { consensus?: string } }[] }[])
    .find(b => b?.ticker === ticker && b.kind === "earnings" && typeof b.publishedAt === "string" && Math.abs(Date.parse(b.publishedAt.slice(0, 10) + "T00:00:00Z") - at) <= 2 * DAY);
  if (!brief || !Array.isArray(brief.facts)) return null;
  const of = (key: string) => brief.facts!.find(f => f.key === key)?.comparisons?.consensus;
  const revenue = of("revenue") ? parseAmount(of("revenue")!)?.millions : undefined;
  const eps = of("adjusted-eps") ?? of("eps");
  const outlook = of("guidance-revenue") ? parseAmount(of("guidance-revenue")!)?.millions : undefined;
  const out = { ...(revenue ? { revenue } : {}), ...(eps && parsePerShare(eps) ? { eps: parsePerShare(eps)!.value } : {}), ...(outlook ? { outlook } : {}) };
  return Object.keys(out).length ? out : null;
}

const nyDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
/** The close of the release day and the after-hours move, while the after-hours quote of that same day is the latest one (the price card's
 * own quote); afterwards there is no after-hours move of the release to show, so the row is left out. */
function afterHours(card: FirstCard | null, ticker: string, releasedOn: string): DeepBand["price"] {
  const q = card?.quotes?.[ticker] as { price?: unknown; asOf?: unknown; extended?: { price?: unknown; percentChange?: unknown; asOf?: unknown; session?: unknown } | null } | undefined;
  const ext = q?.extended;
  if (!q || !ext || ext.session !== "post" || typeof q.price !== "number" || typeof ext.percentChange !== "number" || typeof ext.asOf !== "string" || typeof q.asOf !== "string") return null;
  if (nyDay(ext.asOf) !== releasedOn || nyDay(q.asOf) !== releasedOn) return null;
  return { closeOn: releasedOn, close: q.price, afterHoursPercent: ext.percentChange };
}

/** The facts and words of a company's new deep dive, without the viewer check: for yes/no checks on the server only (the patrol's depth
 * check), never sent to a browser. */
export async function deepDiveContent(ticker: string, dive: CompanyDive | null, owner = true): Promise<{ facts: DeepFacts; copy: DeepCopyBlock | null } | null> {
  const stored = parseDeepFacts(STORED_FACTS[ticker]);
  const base = dive ? factsFromDive(dive) : stored;
  if (!base) return null;
  const fromMonitor = await monitorDive(ticker);
  const same = !!fromMonitor?.facts && fromMonitor.facts.period === base.period && Math.abs(fromMonitor.facts.revenue.current - base.revenue.current) <= 0.5;
  const facts = same ? mergeFacts(base, fromMonitor!.facts!) : mergeFacts(base, stored), draft = STORED_AUTHORED[ticker];
  // the owner-approved words of the quarter first (Micron: the sample); a model's words only for the owner
  const approved = draft && draft.period === facts.period ? parseDeepCopy(draft.copy) : null;
  return { facts, copy: approved ?? (owner && same ? fromMonitor!.copy : null) };
}

/** The new design's depth shape (lib/research/company-earnings-live.ts diveDepth). */
export function freshShape(content: { facts: DeepFacts; copy: DeepCopyBlock | null }, ticker: string): DepthShape {
  const view = deepDiveView({ ticker, name: ticker, period: content.facts.period, releasedOn: content.facts.releasedOn ?? "", facts: content.facts, copy: content.copy, band: null,
    labels: { margin: { ja: "", en: "" }, eps: { ja: "", en: "" } } }, "en");
  const f = content.facts;
  return { old: null, fresh: { headline: !!view.conclusion.headline, bullets: view.conclusion.bullets.length, numbers: view.conclusion.big.length + view.conclusion.small.length,
    themes: view.themes.length, branches: view.branches?.boxes.length ?? 0 },
    items: { segments: f.segments?.length ?? 0, guidance: !!f.guidance, grossMargin: !!f.grossMargin, cash: f.cash?.freeCashFlow !== undefined, adjustedEPS: !!f.eps } };
}

/** Everything the new section needs, or null when the viewer may not see it (anyone but the owner until the switch is on) or nothing
 * fits. `dive`: the checked dive file of the page (the 21 companies), null for Micron. */
export async function loadDeepDive({ ticker, name, member, dive, card, labels, now = Date.now() }: {
  ticker: string; name: string; member: PageMember; dive: CompanyDive | null; card: FirstCard | null;
  labels: DeepDiveInput["labels"]; now?: number;
}): Promise<DeepDiveInput | null> {
  if (!deepDiveAllowed(member, ticker, now)) return null;
  const owner = ownerViewer(member);
  const stored = parseDeepFacts(STORED_FACTS[ticker]);
  const base = dive ? factsFromDive(dive) : stored;
  if (!base) return null;
  const fromMonitor = await monitorDive(ticker);
  let facts = mergeFacts(base, stored), copy: DeepCopyBlock | null = null;
  if (fromMonitor?.facts && fromMonitor.facts.period === base.period && Math.abs(fromMonitor.facts.revenue.current - base.revenue.current) <= 0.5) {
    facts = mergeFacts(base, fromMonitor.facts);
    copy = fromMonitor.copy;
  } else if (fromMonitor?.facts && !dive && fromMonitor.facts.period !== base.period && (fromMonitor.facts.releasedOn ?? "") > (base.releasedOn ?? "")) {
    facts = fromMonitor.facts; copy = fromMonitor.copy;  // Micron: a newer quarter the monitor has written
  }
  // Owner, Dec 18: members read only words the owner approved. The approved words of this quarter (Micron FQ1 FY27: the owner's sample,
  // lib/research/deep-dive/authored/MU.json) come first for everyone; a model's words, not yet approved, reach the owner accounts only.
  const draft = STORED_AUTHORED[ticker];
  const approved = draft && draft.period === facts.period ? parseDeepCopy(draft.copy) : null;
  copy = approved ?? (owner ? copy : null);
  const releasedOn = facts.releasedOn ?? dive?.releasedOn ?? "";
  const [cons] = await Promise.all([releasedOn ? consensus(ticker, releasedOn, now).catch(() => null) : null]);
  const price = releasedOn ? afterHours(card, ticker, releasedOn) : null;
  return { ticker, name, period: facts.period, releasedOn, facts, copy, band: cons || price ? { consensus: cons, price } : null, labels };
}
