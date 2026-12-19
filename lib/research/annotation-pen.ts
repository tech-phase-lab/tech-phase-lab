import { inkColorOrder, type Annotation, type InkColor, type InkKind, type InkPart } from "./annotations.ts";

/** The pen (tool + colour) last used stays chosen for the next passage, also on the next visit (owner, Dec 19). */
const penKey = "tech-phase:research-note-pen";
export type Pen = { tool: Exclude<InkKind, "note">; color: InkColor };
export function storedPen(): Pen {
  const fallback: Pen = { tool: "highlight", color: "yellow" };
  try {
    if (typeof window === "undefined") return fallback;
    const value = JSON.parse(window.localStorage.getItem(penKey) ?? "null") as Partial<Pen> | null;
    return {
      tool: value?.tool && ["highlight", "underline", "box"].includes(value.tool) ? value.tool : fallback.tool,
      color: value?.color && (inkColorOrder as readonly string[]).includes(value.color) ? value.color : fallback.color,
    };
  } catch { return fallback; }
}
export function rememberPen(pen: Pen) {
  try { window.localStorage.setItem(penKey, JSON.stringify(pen)); } catch { /* the pen is a convenience only */ }
}
/** One rectangular box per text block keeps adjacent/nested outlines from colliding: a new box on these parts removes other boxes there. */
export function clearBoxesUnder(marks: Annotation[], parts: InkPart[], keep?: string): Annotation[] {
  return marks.flatMap(mark => {
    if (mark.kind !== "box" || mark.id === keep) return [mark];
    const left = mark.parts.filter(part => !parts.some(selected => selected.block === part.block));
    return left.length ? [{ ...mark, parts: left }] : [];
  });
}
/**
 * The writing sheet (owner, Dec 19): tool and colour can be tapped in any order and the sheet stays open until 完了.
 * - text selected: a tool or a colour tap marks it at once with the current pen;
 * - a mark just made (or tapped in the text): a tool or colour tap restyles that mark at once;
 * - nothing chosen: the tap only changes the pen for the next passage.
 */
export function penTap(state: { marks: Annotation[]; selection: InkPart[]; activeMark: string | null; pen: Pen }, tap: { tool?: InkKind; color?: InkColor }, newId: () => string):
  { kind: "pen"; pen: Pen } | { kind: "note"; pen: Pen; parts: InkPart[]; noteId?: string } | { kind: "marks"; pen: Pen; marks: Annotation[]; activeMark: string } {
  const pen: Pen = { tool: tap.tool && tap.tool !== "note" ? tap.tool : state.pen.tool, color: tap.color ?? state.pen.color };
  if (state.selection.length) {
    if (tap.tool === "note") return { kind: "note", pen, parts: state.selection };
    const id = newId();
    const base = pen.tool === "box" ? clearBoxesUnder(state.marks, state.selection) : state.marks;
    return { kind: "marks", pen, marks: [...base, { id, kind: pen.tool, color: pen.color, parts: state.selection, note: "" }], activeMark: id };
  }
  const current = state.marks.find(mark => mark.id === state.activeMark);
  if (!current) return { kind: "pen", pen };
  if (tap.tool === "note") return { kind: "note", pen, parts: current.parts, noteId: current.kind === "note" ? current.id : undefined };
  if (current.kind === "note") {
    // A sticky note keeps its text: a colour recolours it, an ink tool adds that ink on the same passage.
    if (tap.color && !tap.tool) return { kind: "marks", pen, marks: state.marks.map(mark => mark.id === current.id ? { ...mark, color: tap.color! } : mark), activeMark: current.id };
    const id = newId();
    const base = pen.tool === "box" ? clearBoxesUnder(state.marks, current.parts) : state.marks;
    return { kind: "marks", pen, marks: [...base, { id, kind: pen.tool, color: pen.color, parts: current.parts, note: "" }], activeMark: id };
  }
  const kind = tap.tool ? pen.tool : current.kind;
  const color = tap.color ?? current.color;
  const base = kind === "box" ? clearBoxesUnder(state.marks, current.parts, current.id) : state.marks;
  return { kind: "marks", pen, marks: base.map(mark => mark.id === current.id ? { ...mark, kind, color } : mark), activeMark: current.id };
}
