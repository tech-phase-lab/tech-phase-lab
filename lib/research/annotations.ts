/** The five pens of the Research Note (owner, Dec 2): yellow, mint, pink, blue, red — in that order on the shelf. */
export type InkColor = "yellow" | "mint" | "pink" | "blue" | "red";
export const inkColorOrder: InkColor[] = ["yellow", "mint", "pink", "blue", "red"];
export type InkKind = "underline" | "highlight" | "box" | "note";
export type InkPart = { block: string; start: number; end: number; quote: string };
/** `at`: the day a sticky note was written (YYYY-MM-DD), shown as 「12/2 のメモ」; older notes have none. */
export type Annotation = { id: string; kind: InkKind; color: InkColor; parts: InkPart[]; note: string; at?: string };
export const inkColors = { red: "#ef777f", yellow: "#e9cc61", blue: "#78bafa", mint: "#3ccf9e", pink: "#f28fb8" } as const;
export const maxAnnotations = 200;

// Include the text in the identity: changed articles never inherit marks at old offsets.
export function textBlockId(path: string, text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${path}:${text.length}:${(hash >>> 0).toString(36)}`;
}
export function parseAnnotations(raw: string): Annotation[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    return value.slice(0, maxAnnotations).filter((a): a is Annotation => {
      if (!a || typeof a !== "object" || typeof a.id !== "string" || a.id.length > 100 || seen.has(a.id) ||
          !["underline", "highlight", "box", "note"].includes(a.kind) || !inkColorOrder.includes(a.color) || (a.at !== undefined && (typeof a.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(a.at))) ||
          typeof a.note !== "string" || a.note.length > 1000 || !Array.isArray(a.parts) || !a.parts.length || a.parts.length > 100) return false;
      const valid = a.parts.every((p: InkPart) => p && typeof p.block === "string" && p.block.length < 500 &&
        Number.isInteger(p.start) && Number.isInteger(p.end) && p.start >= 0 && p.end > p.start &&
        typeof p.quote === "string" && p.quote.length === p.end - p.start && p.quote.length <= 10000);
      if (valid) seen.add(a.id);
      return valid;
    });
  } catch { return []; }
}
export function matchesPart(text: string, part: InkPart): boolean {
  return text.slice(part.start, part.end) === part.quote && part.end <= text.length;
}
export function markedSegments(text: string, block: string, annotations: Annotation[]) {
  const marks = annotations.flatMap(a => a.parts.filter(p => p.block === block && matchesPart(text, p)).map(p => ({ a, p })));
  const cuts = [...new Set([0, text.length, ...marks.flatMap(({ p }) => [p.start, p.end])])].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((start, i) => ({ text: text.slice(start, cuts[i + 1]), start,
    marks: marks.filter(({ p }) => p.start <= start && p.end >= cuts[i + 1]).map(({ a }) => a) }));
}

// Subtract selected character ranges; never drop unselected parts of a mark.
export function eraseAnnotationRanges(annotations: Annotation[], selection: InkPart[]): Annotation[] {
  return annotations.flatMap(mark => {
    const parts = mark.parts.flatMap(part => {
      let fragments = [part];
      for (const cut of selection.filter(item => item.block === part.block)) {
        fragments = fragments.flatMap(fragment => {
          const start = Math.max(fragment.start, cut.start), end = Math.min(fragment.end, cut.end);
          if (start >= end) return [fragment];
          return [
            ...(fragment.start < start ? [{ ...fragment, end: start, quote: fragment.quote.slice(0, start - fragment.start) }] : []),
            ...(end < fragment.end ? [{ ...fragment, start: end, quote: fragment.quote.slice(end - fragment.start) }] : []),
          ];
        });
      }
      return fragments;
    });
    return parts.length ? [{ ...mark, parts }] : [];
  });
}

/**
 * Re-anchor marks after an article changes shape (owner, Dec 2: the Research Note's new three sections).
 * A part whose passage still exists somewhere in the article moves to it (nearest occurrence to its old offset, in reading
 * order); a part whose text is gone stays exactly as it was, kept but not drawn. Nothing is ever deleted.
 * `blocks` lists the article's text blocks in reading order.
 */
export function reanchorAnnotations(annotations: Annotation[], blocks: [string, string][]): Annotation[] {
  const byId = new Map(blocks);
  let changed = false;
  const result = annotations.map(mark => {
    let moved = false;
    const parts = mark.parts.map(part => {
      const current = byId.get(part.block);
      if (current !== undefined && matchesPart(current, part)) return part;
      for (const [block, text] of blocks) {
        let best = -1;
        for (let at = text.indexOf(part.quote); at >= 0; at = text.indexOf(part.quote, at + 1)) {
          if (best < 0 || Math.abs(at - part.start) < Math.abs(best - part.start)) best = at;
        }
        if (best >= 0) { moved = true; return { block, start: best, end: best + part.quote.length, quote: part.quote }; }
      }
      return part;
    });
    if (!moved) return mark;
    changed = true;
    return { ...mark, parts };
  });
  return changed ? result : annotations;
}
