import type { ComponentType } from "react";
import type RichEditor from "./rich-editor";

/** The editing engine, fetched ahead on the owner's device (speed, Dec 9): RIZEL'S DESK starts it while the notes are read, so the post
 * box opens with its editor instead of 「編集欄を準備中…」 and then the editor. Readers never call this, so they still never download it. */
type Editor = ComponentType<Parameters<typeof RichEditor>[0]>;
let loaded: Editor | null = null;
let loading: Promise<void> | null = null;

export function preloadDeskEditor() {
  if (typeof window === "undefined" || loaded) return;
  loading ??= import("./rich-editor").then(module => { loaded = module.default; }, () => { loading = null; });
}

/** The editor once it has arrived (null before): a form opened after that draws it at once. */
export const loadedDeskEditor = () => loaded;

/** The owner's device, by the hint set before the first paint (member-display-provider.tsx). */
export function ownerDevice() {
  try { return document.documentElement.dataset.memberHint === "owner"; } catch { return false; }
}
