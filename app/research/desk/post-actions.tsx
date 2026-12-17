"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EditorialPost } from "@/lib/research/editorial-posts";
import DeskTextEditor from "./text-editor";
import styles from "./format.module.css";
export default function PostActions({ item, onUpdated, editing, setEditing, children }: { children?: ReactNode; item: EditorialPost; onUpdated: () => void; editing: boolean; setEditing: (value: boolean) => void }) {
  const [body, setBody] = useState(item.bodyJa), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  const inFlight = useRef(false), version = useRef(item.version);
  const dirty = body !== item.bodyJa;
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  // Dec 17: the English translation raises a post's version after it is published; the list reload brings the new version in
  // item, but delete kept sending the version from when the page opened and was refused as "post-conflict" until a full reload.
  async function save(action: "edit" | "delete") {
    if (inFlight.current || mediaBusy || (action === "edit" && !body.trim())) return;
    if (action === "delete" && !window.confirm(item.kind === "qa" ? "この回答を削除しますか？質問は残ります。" : "この投稿を削除しますか？")) return;
    if (action === "edit" && body.includes("[audio](") && !window.confirm("音声を含む変更を公開しますか？PRO会員が再生できるようになります。")) return;
    inFlight.current = true; setBusy(true); setMessage("");
    try {
      const send = (at: number) => fetch("/api/research/desk-post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, version: at, kind: item.kind, action, bodyJa: body }), signal: AbortSignal.timeout(20_000) });
      let response = await send(action === "delete" ? Math.max(item.version, version.current) : version.current);
      let data = await response.json();
      if (action === "delete" && data.error === "post-conflict") {
        // The page may not have reloaded since the translation landed: read this post's current version once and delete that.
        const latest = await (await fetch(`/api/research/posts?id=${encodeURIComponent(item.id)}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) })).json();
        const current = latest?.items?.find((post: { id?: unknown }) => post.id === item.id)?.version;
        if (Number.isSafeInteger(current)) { response = await send(current); data = await response.json(); }
      }
      if (!response.ok || !data.ok) throw Error(data.error);
      version.current = data.item.version; setEditing(false); onUpdated();
    } catch (error) { setMessage(error instanceof Error && error.message === "post-conflict" ? "別の操作で更新されています。入力を控えて再読み込みしてください。" : "保存できませんでした。入力は残しています。"); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <div className={styles.postHeader}>{children}<div className={styles.postActions}>
      <button type="button" aria-label={item.kind === "qa" ? "回答を編集" : "投稿を編集"} title="編集" aria-pressed={editing} disabled={busy || mediaBusy} onClick={() => { if (editing) { setEditing(false); return; } if (!dirty) { setBody(item.bodyJa); version.current = item.version; } setEditing(true); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z" /></svg></button>
      <button type="button" aria-label={item.kind === "qa" ? "回答を削除" : "投稿を削除"} title="削除" disabled={busy || mediaBusy} onClick={() => void save("delete")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg></button>
    </div></div>
    {editing && <div className={styles.inlineEditor}><DeskTextEditor audioDraftKey={`post-${item.id}`} label={item.kind === "qa" ? "回答の本文" : "投稿の本文"} value={body} onChange={setBody} disabled={busy} media={item.kind === "notes"} onMediaBusyChange={setMediaBusy} /><div className={styles.saveActions}><button type="button" disabled={busy || mediaBusy || !dirty || !body.trim()} onClick={() => void save("edit")}>{busy ? "保存中…" : "保存"}</button><button type="button" disabled={busy || mediaBusy} onClick={() => { setBody(item.bodyJa); setEditing(false); setMessage(""); }}>キャンセル</button></div></div>}
    {message && <p className={styles.actionMessage} role="status">{message}</p>}
  </>;
}
