"use client";

import { Children, Fragment, cloneElement, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { eraseAnnotationRanges, inkColorOrder, inkColors, markedSegments, maxAnnotations, parseAnnotations, reanchorAnnotations, textBlockId, type Annotation, type InkColor, type InkKind, type InkPart } from "@/lib/research/annotations";
import { displayDayKey } from "@/lib/research/display-time";
import styles from "./research-notebook.module.css";
import NotebookPdfPreview, { type PdfSnapshot } from "./notebook-pdf-preview";
import { mergeSavedDocuments } from "@/lib/research/saved-document";
import { penTap, rememberPen, storedPen, type Pen } from "@/lib/research/annotation-pen";

/** The pen colours of the writing sheet (the dots you tap), apart from the colours drawn on the article. */
const sheetInk = { yellow: "#efc95a", mint: "#3fd6a5", pink: "#f28fb8", blue: "#7ea9ee", red: "#f2645a" } as const;
/** The shelf's tools, in the owner's order (Dec 2): マーカー, 線, 囲む, 付箋. */
const toolOrder: InkKind[] = ["highlight", "underline", "box", "note"];

/** 「12/2 のメモ」: the day a sticky note was written. */
function noteDay(at: string | undefined, lang: "ja" | "en") {
  if (!at) return "";
  const [, month, day] = at.split("-").map(Number);
  return lang === "ja" ? `${month}/${day} のメモ` : `Note · ${month}/${day}`;
}

/** A sticky note under its paragraph: yellow, taped, a little tilted (owner, Dec 2). Tapping it opens it for editing. */
function StickyNote({ mark, lang, onOpen }: { mark: Annotation; lang: "ja" | "en"; onOpen: (id: string) => void }) {
  const day = noteDay(mark.at, lang);
  return <div className={styles.sticky} data-pdf="sticky" data-sticky-id={mark.id} role="button" tabIndex={0} aria-label={lang === "ja" ? "付箋を編集" : "Edit sticky note"} onClick={() => onOpen(mark.id)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(mark.id); } }}>
    <p data-sticky-text="">{mark.note}</p>{day && <small data-sticky-day="">{day}</small>}
  </div>;
}

function inkStyle(mark: Annotation): CSSProperties {
  const color = inkColors[mark.color];
  if (mark.kind === "highlight") return { backgroundColor: `${color}55`, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" };
  if (mark.kind === "box") return {};
  return { textDecoration: "underline", textDecorationColor: color, textDecorationThickness: "2px", textUnderlineOffset: "4px", textDecorationStyle: mark.kind === "note" ? "dotted" : "solid" };
}

// Transform only text we own. Links and interactive children keep their original behavior.
type Stickies = { render: (blocks: Set<string>) => ReactNode };
function annotate(nodes: ReactNode, annotations: Annotation[], path = "r", blocks = new Map<string, string>(), stickies?: Stickies): ReactNode {
  return Children.map(nodes, (node, index) => {
    const key = `${path}.${index}`;
    if (typeof node === "string" || typeof node === "number") {
      const text = String(node);
      if (!text.trim()) return node;
      const block = textBlockId(key, text);
      blocks.set(block, text);
      return <span data-ink-block={block}>{markedSegments(text, block, annotations).map(segment =>
        <span key={segment.start}>{segment.marks.reduce<ReactNode>((child, mark) => <span data-ink-id={mark.id} data-ink-part={mark.parts.find(part => part.block === block && part.start <= segment.start && part.end > segment.start)?.start} data-ink-split={mark.parts.filter(part => part.block === block).length > 1 ? "true" : undefined} data-ink-kind={mark.kind} data-ink-color={mark.color} data-ink-tail={mark.kind === "note" && mark.parts.at(-1)?.block === block && mark.parts.at(-1)!.end === segment.start + segment.text.length ? "true" : undefined} style={inkStyle(mark)}>{child}</span>, segment.text)}</span>
      )}</span>;
    }
    if (!isValidElement<{ children?: ReactNode }>(node)) return node;
    if (typeof node.type === "string" && ["a", "button", "input", "textarea", "select", "svg", "script", "style"].includes(node.type)) return node;
    // Fragments are transparent; custom components are left untouched.
    if (typeof node.type !== "string" && typeof node.type !== "symbol") return node;
    // A paragraph (data-ink-para) carries the sticky notes written on it, right below it.
    if (stickies && (node.props as Record<string, unknown>)["data-ink-para"] !== undefined) {
      const own = new Map<string, string>();
      const clone = cloneElement(node, {}, annotate(node.props.children, annotations, key, own, stickies));
      for (const [block, text] of own) blocks.set(block, text);
      return <Fragment key={key}>{clone}{stickies.render(new Set(own.keys()))}</Fragment>;
    }
    return cloneElement(node, {}, annotate(node.props.children, annotations, key, blocks, stickies));
  });
}

function selectedParts(root: HTMLElement): InkPart[] {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return [];
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return [];
  const parts: InkPart[] = [];
  for (const element of root.querySelectorAll<HTMLElement>("[data-ink-block]")) {
    if (!range.intersectsNode(element)) continue;
    const text = element.textContent ?? "";
    let start = 0, end = text.length;
    if (element.contains(range.startContainer)) {
      const prefix = document.createRange(); prefix.selectNodeContents(element); prefix.setEnd(range.startContainer, range.startOffset); start = prefix.toString().length;
    }
    if (element.contains(range.endContainer)) {
      const prefix = document.createRange(); prefix.selectNodeContents(element); prefix.setEnd(range.endContainer, range.endOffset); end = prefix.toString().length;
    }
    if (end > start && text.slice(start, end).trim()) parts.push({ block: element.dataset.inkBlock!, start, end, quote: text.slice(start, end) });
  }
  return parts.length <= 100 && parts.every(p => p.quote.length <= 10000) ? parts : [];
}

// Measure a whole wrapped passage once, rather than outlining every line fragment.
// The overlay never participates in text layout or native selection.
function drawBoxes(content: HTMLElement) {
  content.querySelectorAll("[data-ink-outline]").forEach(node => node.remove());
  const origin = content.getBoundingClientRect();
  const groups = new Map<string, { left: number; top: number; right: number; bottom: number; color: string }>();
  for (const span of content.querySelectorAll<HTMLElement>('[data-ink-kind="box"]')) {
    const block = span.closest<HTMLElement>("[data-ink-block]");
    const key = `${span.dataset.inkId}:${block?.dataset.inkBlock}:${span.dataset.inkPart}`;
    for (const rect of span.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const fragmentKey = span.dataset.inkSplit ? `${key}:${Math.round(rect.top)}` : key;
      const old = groups.get(fragmentKey);
      groups.set(fragmentKey, { left: Math.min(old?.left ?? rect.left, rect.left), top: Math.min(old?.top ?? rect.top, rect.top), right: Math.max(old?.right ?? rect.right, rect.right), bottom: Math.max(old?.bottom ?? rect.bottom, rect.bottom), color: inkColors[span.dataset.inkColor as InkColor] });
    }
  }
  for (const rect of groups.values()) {
    const box = content.ownerDocument.createElement("span");
    box.dataset.inkOutline = "true";
    box.setAttribute("aria-hidden", "true");
    Object.assign(box.style, { position: "absolute", pointerEvents: "none", userSelect: "none", boxSizing: "border-box", border: `1.5px solid ${rect.color}`, borderRadius: "3px", left: `${rect.left - origin.left}px`, top: `${rect.top - origin.top}px`, width: `${rect.right - rect.left}px`, height: `${rect.bottom - rect.top}px` });
    content.append(box);
  }
}

/** The article's text blocks in reading order, read the same way the marks are drawn. */
function textBlocks(children: ReactNode): [string, string][] {
  const blocks = new Map<string, string>();
  annotate(children, [], "r", blocks);
  return [...blocks];
}

export default function ResearchNotebook({ lang, title, enabled, children, raw, onCommit, editable }: { raw: string; onCommit: (raw: string, marks: Annotation[]) => boolean; editable: boolean; lang: "ja" | "en"; title: string; enabled: boolean; children: ReactNode }) {
  // Marks made on an earlier shape of the article move to the same words in the new one; marks whose words are gone are kept as
  // they are (never deleted). The moved anchors are saved with the reader's next change.
  const stored = useMemo(() => parseAnnotations(raw), [raw]);
  const marks = useMemo(() => enabled ? reanchorAnnotations(stored, textBlocks(children)) : stored, [stored, children, enabled]);
  const [editing, setEditing] = useState(false);
  const [visible, setVisible] = useState(true);
  const [pen, setPen] = useState<Pen>(storedPen);
  const { color, tool } = pen;
  const [selection, setSelection] = useState<InkPart[]>([]);
  const [draft, setDraft] = useState<{ id?: string; original?: string; parts: InkPart[]; text: string } | null>(null);
  const [history, setHistory] = useState<{ before: Annotation[]; after: Annotation[] }[]>([]);
  const [error, setError] = useState("");
  const [pdfPreview, setPdfPreview] = useState<PdfSnapshot | null>(null);
  const closePdfPreview = useCallback(() => setPdfPreview(null), []);
  const draftConflict = Boolean(draft?.id && JSON.stringify(marks.find(mark => mark.id === draft.id)) !== draft.original);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDetailsElement>(null);
  const inkMarks = marks.filter(mark => mark.kind !== "note");
  const savedRange = useRef<Range | null>(null);
  const toolPointer = useRef(false);
  const [activeMark, setActiveMark] = useState<string | null>(null);
  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const labels: Record<InkKind, string> = { highlight: t("マーカー", "Highlighter"), underline: t("線", "Line"), box: t("囲む", "Box"), note: t("付箋", "Note") };
  const openNote = useRef<(id: string) => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    // Let native selection handles finish moving before reading the whole article.
    let timer: ReturnType<typeof setTimeout>;
    const capture = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!root.current || toolPointer.current) return;
        const parts = selectedParts(root.current);
        if (parts.length) {
          savedRange.current = window.getSelection()!.getRangeAt(0).cloneRange();
          setSelection(previous => JSON.stringify(previous) === JSON.stringify(parts) ? previous : parts);
          setEditing(true);
          setActiveMark(null);
        }
        else if (savedRange.current) {
          savedRange.current = null;
          setSelection([]);
          // A note draft survives moving focus from the passage to its textarea.
          // The sheet stays open until 完了 (owner, Dec 19): only the selection is cleared.
        }
      }, 120);
    };
    const closeForMenu = () => { clearTimeout(timer); savedRange.current = null; window.getSelection()?.removeAllRanges(); setSelection([]); setEditing(false); setActiveMark(null); };
    window.addEventListener("tech-phase:menu-open", closeForMenu);
    document.addEventListener("selectionchange", capture);
    return () => { clearTimeout(timer); window.removeEventListener("tech-phase:menu-open", closeForMenu); document.removeEventListener("selectionchange", capture); };
  }, [enabled, draft]);

  function restoreSelection() {
    const range = savedRange.current;
    if (!range || !root.current?.contains(range.startContainer) || !root.current.contains(range.endContainer)) return;
    const native = window.getSelection(); native?.removeAllRanges(); native?.addRange(range.cloneRange());
    setSelection(selectedParts(root.current));
  }
  function clearSelection() {
    savedRange.current = null;
    setSelection([]);
    window.getSelection()?.removeAllRanges();
  }
  function commit(next: Annotation[], undo = false) {
    if (next.some(mark => mark.parts.length > 100)) { setError(t("細かな書き込みが多すぎます。書き込みを管理から整理してください。", "Too many fragments. Remove an annotation from Manage marks first.")); return false; }
    try {
      if (!editable || !onCommit(raw, next)) { setError(t("保存できませんでした。同期状態を確認して、もう一度お試しください。", "Could not save. Check sync status and try again.")); return false; }
      if (!undo) setHistory(previous => [...previous.slice(-29), { before: marks, after: next }]);
      setError(""); return true;
    } catch { setError(t("書き込みを保存できませんでした。ブラウザーの保存設定や空き容量を確認してください。", "Could not save. Check browser storage permissions and available space.")); return false; }
  }
  function tap(choice: { tool?: InkKind; color?: InkColor }) {
    const result = penTap({ marks, selection, activeMark, pen }, choice, () => crypto.randomUUID());
    setPen(result.pen); rememberPen(result.pen);
    if (result.kind === "pen") return;
    if (result.kind === "note") {
      const note = result.noteId && marks.find(mark => mark.id === result.noteId);
      if (note) { setDraft({ id: note.id, original: JSON.stringify(note), parts: note.parts, text: note.note }); return; }
      setDraft({ parts: result.parts, text: "" }); return;
    }
    if (result.marks.length > maxAnnotations) { setError(t("1記事の書き込みは200件までです。", "Up to 200 annotations per article.")); return; }
    // The mark shows at once and the sheet stays open; the new mark becomes the one a next tap restyles.
    if (commit(result.marks)) { clearSelection(); setActiveMark(result.activeMark); }
  }
  // Tool/color/selection state must not rebuild the text DOM under native selection.
  const { rendered, presentMarks } = useMemo(() => {
    const blocks = new Map<string, string>();
    const placed = new Set<string>();
    const open = (id: string) => openNote.current(id);
    const noteMarks = visible ? marks.filter(mark => mark.kind === "note" && mark.note) : [];
    const stickies: Stickies = { render: own => {
      const here = noteMarks.filter(mark => !placed.has(mark.id) && own.has(mark.parts.at(-1)!.block));
      here.forEach(mark => placed.add(mark.id));
      return here.map(mark => <StickyNote key={mark.id} mark={mark} lang={lang} onOpen={open} />);
    } };
    const body = enabled ? annotate(children, visible ? marks : [], "r", blocks, stickies) : children;
    // A note whose passage is no longer in the article stays as a sticky at the end, never dropped.
    const left = noteMarks.filter(mark => !placed.has(mark.id));
    const rendered = enabled && left.length ? <>{body}<div className={styles.unplaced}>{left.map(mark => <StickyNote key={mark.id} mark={mark} lang={lang} onOpen={open} />)}</div></> : body;
    return { rendered, presentMarks: marks.filter(mark => mark.parts.every(part => blocks.get(part.block)?.slice(part.start, part.end) === part.quote)) };
  }, [children, enabled, visible, marks, lang]);
  useEffect(() => {
    openNote.current = (id: string) => {
      const mark = marks.find(item => item.id === id);
      if (!mark || !editable) return;
      savedRange.current = null; setSelection([]); window.getSelection()?.removeAllRanges();
      setEditing(true); setActiveMark(id); setPen(previous => ({ ...previous, color: mark.color }));
      setDraft({ id: mark.id, original: JSON.stringify(mark), parts: mark.parts, text: mark.note });
    };
  });
  useEffect(() => {
    const content = root.current;
    if (!content || !enabled) return;
    const redraw = () => drawBoxes(content);
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(content);
    let cancelled = false;
    document.fonts.ready.then(() => { if (!cancelled) redraw(); });
    return () => { cancelled = true; observer.disconnect(); content.querySelectorAll("[data-ink-outline]").forEach(node => node.remove()); };
  }, [rendered, enabled]);
  const removable = marks.filter(mark => mark.id === activeMark || mark.parts.some(part => selection.some(selected => selected.block === part.block && selected.start < part.end && selected.end > part.start)));
  function selectLine() {
    const content = root.current;
    const block = content && Array.from(content.querySelectorAll<HTMLElement>("[data-ink-block]")).find(el => el.dataset.inkBlock === selection[0]?.block);
    if (!block || !content) return;
    // Use rendered glyph positions, not paragraph boundaries or guessed character counts.
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const glyphs: { node: Text; start: number; end: number; offset: number; rect: DOMRect }[] = [];
    let offset = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (const glyph of new Intl.Segmenter(lang, { granularity: "grapheme" }).segment(node.data)) {
        const range = document.createRange();
        range.setStart(node, glyph.index); range.setEnd(node, glyph.index + glyph.segment.length);
        // A wrapped glyph may expose a zero-width caret on the preceding line.
        const rect = Array.from(range.getClientRects()).filter(rect => rect.width > 0.1 && rect.height > 0).at(-1);
        if (rect && rect.width && rect.height) glyphs.push({ node, start: glyph.index, end: glyph.index + glyph.segment.length, offset: offset + glyph.index, rect });
      }
      offset += node.length;
    }
    const anchor = glyphs.find(glyph => glyph.offset >= selection[0].start);
    if (!anchor) return;
    const center = anchor.rect.top + anchor.rect.height / 2;
    const sameLine = (glyph: typeof anchor) => Math.abs(glyph.rect.top + glyph.rect.height / 2 - center) < Math.min(anchor.rect.height, glyph.rect.height) * 0.4;
    const anchorIndex = glyphs.indexOf(anchor);
    let first = anchorIndex, last = anchorIndex;
    while (first > 0 && sameLine(glyphs[first - 1])) first--;
    while (last + 1 < glyphs.length && sameLine(glyphs[last + 1])) last++;
    const line = glyphs.slice(first, last + 1);
    if (!line.length) return;
    const range = document.createRange();
    range.setStart(line[0].node, line[0].start); range.setEnd(line.at(-1)!.node, line.at(-1)!.end);
    savedRange.current = range;
    restoreSelection();
  }
  const colorNames: Record<InkColor, string> = { yellow: t("黄", "yellow"), mint: t("ミント", "mint"), pink: t("ピンク", "pink"), blue: t("青", "blue"), red: t("赤", "red") };
  const current = !selection.length ? marks.find(mark => mark.id === activeMark) : undefined;
  // What the sheet shows as chosen: the selected mark's own style, else the pen the next passage gets.
  const shownTool: InkKind = current?.kind ?? tool, shownColor: InkColor = current?.color ?? color;
  const penName = t(`${colorNames[color]}の${labels[tool]}`, `${colorNames[color]} ${labels[tool].toLowerCase()}`);
  const currentName = current ? t(`${colorNames[current.color]}の${labels[current.kind]}`, `${colorNames[current.color]} ${labels[current.kind].toLowerCase()}`) : "";
  return <div className={styles.notebook} data-enabled={enabled}>
    {pdfPreview && <NotebookPdfPreview snapshot={pdfPreview} onClose={closePdfPreview} />}
    {enabled && <div className={styles.controls}>
      <div className={styles.actions}>
        <button className={styles.writeAction} aria-pressed={editing} onClick={() => { setEditing(!editing); clearSelection(); setDraft(null); }}>{t("書き込む", "Annotate")}<svg className={styles.actionIcon} aria-hidden="true" viewBox="0 0 24 24"><path d="m16 3 5 5-12 12-6 1 1-6L16 3ZM13 6l5 5M4 15l5 5" /></svg></button>
        <button onClick={() => {
          if (!root.current) return;
          const blocks = new Map(Array.from(root.current.querySelectorAll<HTMLElement>("[data-ink-block]")).map(el => [el.dataset.inkBlock!, el.textContent ?? ""]));
          const matching = visible ? marks.filter(mark => mark.parts.every(part => blocks.get(part.block)?.slice(part.start, part.end) === part.quote)) : [];
          setEditing(false);
          setPdfPreview({ content: root.current.cloneNode(true) as HTMLElement, marks: matching, title, lang });
        }}>{t("PDF保存", "Save as PDF")}<svg className={styles.actionIcon} aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14" /></svg></button>
        {marks.length > 0 && <details className={styles.moreActions}>
          <summary>{t("その他", "More")} <span aria-hidden="true">⋯</span></summary>
          <div>
            {inkMarks.length > 0 && <button onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); if (list.current) { list.current.open = true; list.current.scrollIntoView({ behavior: "smooth", block: "start" }); } }}>{t("書き込みを管理", "Manage marks")}</button>}
            <button aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? t("書き込みを隠す", "Hide marks") : t("書き込みを表示", "Show marks")}</button>
          </div>
        </details>}
      </div>
      {editing && <div className={styles.editor} onPointerDown={event => {
        if (!(event.target as HTMLElement).closest("button")) return;
        toolPointer.current = true;
        const parts = root.current && selectedParts(root.current);
        if (parts?.length) { savedRange.current = window.getSelection()!.getRangeAt(0).cloneRange(); setSelection(parts); }
        // Mouse only: keep focus on the article selection. On a touch, iOS WebKit drops the tap's click after a cancelled pointerdown, so
        // every tool, colour and the sticky-note buttons did nothing on iPhone (owner, Dec 16); the selection is already kept above.
        if (event.pointerType === "mouse") event.preventDefault();
      }} onPointerUp={() => { toolPointer.current = false; }} onPointerCancel={() => { toolPointer.current = false; }}>
        <div className={styles.palette}>
          <div className={styles.colors} aria-label={t("書き込みの色", "Ink color")}>{inkColorOrder.map(value => <button key={value} aria-label={{ yellow: t("黄", "Yellow"), mint: t("ミント", "Mint"), pink: t("ピンク", "Pink"), blue: t("青", "Blue"), red: t("赤", "Red") }[value]} aria-pressed={shownColor === value} style={{ "--ink": sheetInk[value] } as CSSProperties} onClick={() => tap({ color: value })}><span /></button>)}</div>
          <button className={styles.picked} disabled={!selection.length} onClick={selectLine} title={t("タップすると、この1行全体を選びます", "Select the whole line")}>{selection.length ? t(`選択中: ${selection.length}行`, `Selected: ${selection.length}`) : current ? t("選択中", "Selected") : t("未選択", "Nothing selected")}</button>
          <button className={styles.done} onClick={() => { setEditing(false); setSelection([]); setDraft(null); setActiveMark(null); clearSelection(); }}>{t("完了", "Done")}</button>
        </div>
        <div className={styles.tools}>
          {toolOrder.map(kind => <button key={kind} aria-pressed={shownTool === kind} onClick={() => tap({ tool: kind })}><span className={styles.toolIcon} aria-hidden="true">{kind === "underline" ? <svg viewBox="0 0 24 24"><path d="M3 14c2-3 4-3 6 0s4 3 6 0 4-3 6 0" /></svg> : kind === "highlight" ? <svg viewBox="0 0 24 24"><path d="m8 16 8-12 5 4-9 11-4-3ZM8 16l-4 5h8M3 22h18" /></svg> : kind === "box" ? <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /></svg> : <svg viewBox="0 0 24 24"><path d="M5 3h14v18H5zM8 8h8M8 12h8M8 16h5" /></svg>}</span><span>{labels[kind]}</span></button>)}
        </div>
        <div className={styles.utilities}>
          <button disabled={!removable.length} onClick={() => { if (commit(selection.length ? eraseAnnotationRanges(marks, selection) : marks.filter(mark => mark.id !== activeMark))) { setActiveMark(null); clearSelection(); } }}>{selection.length ? t("選択部分を消す", "Erase marks") : t("この書き込みを削除", "Remove annotation")}</button>
          <button disabled={!history.length} onClick={() => { const previous = history.at(-1); if (!previous) return; const wrap = (items: Annotation[]) => ({ saved: [], notebooks: { "undo:ja": items } }); const merged = mergeSavedDocuments(wrap(previous.after), wrap(previous.before), wrap(marks)); if (!merged) { setError(t("別の端末で変更された書き込みは元に戻せません。", "Cannot undo an annotation changed on another device.")); return; } if (commit(merged.notebooks["undo:ja"] ?? [], true)) setHistory(history.slice(0, -1)); }}>{t("元に戻す", "Undo")}</button>
        </div>
        <p className={styles.selected} role="status" data-pen-status="" title={selection.map(p => p.quote).join(" ").slice(0, 100)}>{selection.length
          ? t(`道具か色を押すと、すぐ付きます（いまは${penName}）`, `Tap a tool or colour to mark it now (${penName}).`)
          : current ? t(`${currentName}を選択中。色や道具を押すと変わります`, `${currentName} selected. Tap a colour or tool to change it.`)
          : t(`本文をなぞると、1行ずつ選べます（次は${penName}）`, `Drag across the text to select one line at a time (next: ${penName}).`)}</p>
        {draft && <form onSubmit={event => { event.preventDefault(); if (!draft.text.trim()) return; const noteId = draft.id && !draftConflict ? draft.id : crypto.randomUUID(); const next = noteId === draft.id ? marks.map(mark => mark.id === draft.id ? { ...mark, note: draft.text.trim(), color } : mark) : [...marks, { id: noteId, kind: "note" as const, color, parts: draft.parts, note: draft.text.trim(), at: displayDayKey(new Date(), lang) }]; if (next.length > maxAnnotations) { setError(t("1記事の書き込みは200件までです。", "Up to 200 annotations per article.")); return; } if (commit(next)) { setDraft(null); clearSelection(); setActiveMark(noteId); } }}>
          {draftConflict && <p>{t("元のメモが更新されました。別のメモとして残せます。", "The original note changed. You can save this as a separate note.")}</p>}
          <textarea aria-label={t("付箋", "Sticky note")} placeholder={t("気づいたことを書き残す", "Write down your thoughts")} maxLength={1000} value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })} />
          <button type="submit" disabled={!draft.text.trim()}>{draftConflict ? t("別の付箋として保存", "Save as a separate note") : t("付箋を貼る", "Save note")}</button><button type="button" onClick={() => setDraft(null)}>{t("キャンセル", "Cancel")}</button>
        </form>}
      </div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>}
    <div ref={root} className={styles.content} onClick={event => {
      if (!enabled || !window.getSelection()?.isCollapsed) return;
      const id = (event.target as HTMLElement).closest<HTMLElement>("[data-ink-id]")?.dataset.inkId;
      if (id) { savedRange.current = null; setActiveMark(id); setSelection([]); setDraft(null); setEditing(true); }
    }}>{rendered}</div>
    {enabled && inkMarks.length > 0 && <details ref={list} className={styles.markList}>
      <summary>{t("マーカー・線・囲む", "Highlights, lines & boxes")} <span>{inkMarks.length}</span></summary>
      <p>{t("記事が更新された箇所の書き込みは非表示になります。", "Marks on changed passages are hidden.")}</p>
      {presentMarks.filter(mark => mark.kind !== "note").map(mark => <div key={mark.id} className={styles.markItem} style={{ borderLeftColor: inkColors[mark.color] }}>
        <span>{labels[mark.kind]}</span><blockquote>{mark.parts.map(p => p.quote).join(" ")}</blockquote>
        <div><button onClick={() => commit(marks.filter(a => a.id !== mark.id))}>{t("削除", "Delete")}</button></div>
      </div>)}
    </details>}
  </div>;
}
