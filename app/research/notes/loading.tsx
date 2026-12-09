"use client";
import { useEffect } from "react";
import { getImageProps } from "next/image";
import { preload } from "react-dom";
import { ownerDevice, preloadDeskEditor } from "../desk/editor-preload";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import { useMemberSettled, useOwnerMode } from "../member-display-provider";
import { postNames } from "@/lib/research/editorial-posts";
import composerStyles from "./composer.module.css";
import styles from "../columns/styles.module.css";

/** While the notes are read on the server, RIZEL'S DESK already stands in its final layout: the same header, title and menu, the owner's
 * post box at its final size and quiet placeholders where the notes go. The notes then fill in as one step (owner, Nov 18: the desk
 * opened in about three visible stages, starting with the full-screen loading mark). */
export default function NotesLoading() {
  // While the notes are read, Rizel's face is fetched too, so it is in the notes' first paint instead of appearing after the text
  // (speed, Dec 9). The same URL the notes' <Image> asks for (with the deployment mark), so it is downloaded once.
  preload(getImageProps({ src: "/rizel-avatar.webp", alt: "", width: 46, height: 46, unoptimized: true }).props.src, { as: "image", fetchPriority: "high" });
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  const ownerMode = useOwnerMode();
  const settled = useMemberSettled();
  // The owner's post box: its editor is fetched during the same wait (desk/editor-preload.ts).
  useEffect(() => { if (ownerMode || ownerDevice()) preloadDeskEditor(); }, [ownerMode]);
  return <ResearchToolShell desk compactTitle lang={lang} setLang={setLang} title={postNames.notes[lang]} description={ja ? "PRO会員だけに、本音を。" : "Candid thoughts, for PRO members only."}>
    {ownerMode ? <div className={composerStyles.slot} aria-hidden="true" /> : !settled && <div className={`${composerStyles.slot} ${composerStyles.hinted}`} aria-hidden="true" />}
    <div className={styles.placeholder} role="status" aria-busy="true" aria-label={ja ? "記事を読み込んでいます" : "Loading articles"} />
  </ResearchToolShell>;
}
