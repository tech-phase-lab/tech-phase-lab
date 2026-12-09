"use client";
import dynamic from "next/dynamic";
import { useState, type ComponentProps } from "react";
import { loadedDeskEditor } from "./editor-preload";
// Readers do not download the editing engine; only mounted author/edit forms do.
const LazyDeskTextEditor = dynamic(() => import("./rich-editor"), { ssr: false, loading: () => <div role="status" style={{ minHeight: 122, fontSize: 12, color: "#a6b0a9" }}>編集欄を準備中…</div> });
/** Once the engine has arrived (fetched ahead by preloadDeskEditor), a form opened afterwards draws the editor in its first paint. The
 * choice is made once per form, so an open editor is never swapped for another one. */
export default function DeskTextEditor(props: ComponentProps<typeof LazyDeskTextEditor>) {
  const [Ready] = useState(loadedDeskEditor);
  return Ready ? <Ready {...props} /> : <LazyDeskTextEditor {...props} />;
}
