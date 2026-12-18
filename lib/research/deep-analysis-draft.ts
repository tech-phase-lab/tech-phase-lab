/** Owner-only draft of an earnings deep analysis (owner, Dec 18): the same release analysed again with the company's prepared remarks as
 * extra evidence, shown to the owner accounts next to the published analysis for comparison. Members never receive it: the route answers
 * 404 to anyone else before the monitor is asked, and the monitor serves drafts on their own endpoint (/deep-analysis-drafts), never in
 * the members' /deep-analyses. */
import { ownerDraftAllowed, type PageMember } from "../membership/pro-access.ts";
import { parseDeepAnalyses, type DeepAnalysis } from "./deep-analysis.ts";

export type DeepAnalysisDraft = DeepAnalysis & { draft: true; remarksUrl: string | null };

/** The monitor's answer: only well-formed analyses, each marked as a draft; a remarks link only on Micron's IR file host. */
export function parseDeepAnalysisDrafts(value: unknown): DeepAnalysisDraft[] {
  const raw = (value as { items?: unknown } | null)?.items;
  const parsed = parseDeepAnalyses(value);
  return parsed.slice(0, 3).map(item => {
    const source = Array.isArray(raw) ? raw.find(entry => (entry as { id?: unknown })?.id === item.id) as { remarksUrl?: unknown } | undefined : undefined;
    let remarksUrl: string | null = null;
    try {
      const url = new URL(String(source?.remarksUrl));
      if (url.protocol === "https:" && url.hostname === "s25.q4cdn.com") remarksUrl = url.href;
    } catch { remarksUrl = null; }
    return { ...item, draft: true as const, remarksUrl };
  });
}

/** `?subject=MU` only. */
export function draftSubject(params: URLSearchParams): string | null {
  const subject = params.get("subject");
  if ([...params.keys()].some(key => key !== "subject") || !subject || !/^[A-Z]{1,5}(?:[.-][A-Z]{1,2})?$/.test(subject)) return null;
  return subject;
}

/** The whole decision of /api/research/deep-analysis-draft: not the owner (or the owner previewing FREE) → 404 without asking the monitor;
 * a monitor that has no drafts endpoint yet (404) → no drafts. */
export async function draftAnswer(member: PageMember, params: URLSearchParams,
  read: (subject: string) => Promise<{ status: number; body: unknown }>): Promise<{ status: number; body: unknown }> {
  if (!ownerDraftAllowed(member)) return { status: 404, body: { error: "not-found" } };
  const subject = draftSubject(params);
  if (!subject) return { status: 400, body: { error: "bad-request" } };
  const answer = await read(subject);
  if (answer.status === 404) return { status: 200, body: { items: [] } };
  if (answer.status !== 200) return { status: 503, body: { error: "unavailable" } };
  return { status: 200, body: { items: parseDeepAnalysisDrafts(answer.body) } };
}
