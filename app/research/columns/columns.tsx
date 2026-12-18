"use client";
import { useIdentityRefresh } from "../identity-provider";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { postNames, type EditorialPost, type PostKind } from "@/lib/research/editorial-posts";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import questionStyles from "../qa/styles.module.css";
import styles from "./styles.module.css";
import { scheduleLeaseRenewal } from "@/lib/research/display-lease";
import WeeklyComposer from "../weekly/composer";
import { weeklySections } from "@/lib/research/weekly";
import PostActions from "../desk/post-actions";
import DeskBody from "../desk/body";
import { displayClock, formatDisplay, zoneLabel } from "@/lib/research/display-time";
import { ReactionBadge, ReactionFace, useReactions } from "../desk/reactions";
import { preloadReactions, type ReactionCounts } from "../desk/reaction-state";
import { nextSteadyOwner, useNewNoteId } from "../desk/use-minute";
import NoteComposer from "../notes/composer";
import composerStyles from "../notes/composer.module.css";
import { useMemberDisplay, useMemberSettled, useMemberVerified, useOwnerMode } from "../member-display-provider";
import { ownerDevice, preloadDeskEditor } from "../desk/editor-preload";
// The owner's device starts the post box's editor as soon as this page's code arrives (speed, Dec 9), not when the box first renders.
if (ownerDevice()) preloadDeskEditor();
type Result = { items: EditorialPost[]; access: string; status: string; validUntil?: number; reactions?: Record<string, ReactionCounts> };
export default function ColumnsPage({ initialKind = "all", initial, postId }: { postId?: string; initialKind?: PostKind | "all"; initial?: Result } = {}) {
  const refreshIdentity = useIdentityRefresh();
  const [lang, setLang] = useResearchLanguage();
  const kind = initialKind;
  const memberPlan = useMemberDisplay();
  const ownerMode = useOwnerMode();
  const settled = useMemberSettled();
  const steadyOwner = useSteadyOwnerMode(ownerMode, settled);
  const verified = useMemberVerified();
  const ownerBox = useConfirmedOwnerBox(steadyOwner, verified);
  const [result, setResult] = useState<Result>(initial ?? { items: [], access: "", status: "loading" });
  const latest = useRef(result);
  useEffect(() => { latest.current = result; }, [result]);
  const [retry, setRetry] = useState(0);
  const ja = lang === "ja";
  useEffect(() => {
    let stopped = false;
    let controller: AbortController | undefined;
    let cancelLease: (() => void) | undefined;
    function accept(data: Result) {
      cancelLease?.();
      latest.current = data; setResult(data);
      cancelLease = scheduleLeaseRenewal(data.validUntil!, () => { void load(); }, () => {
        latest.current = { items: [], access: "", status: "loading" };
        setResult(latest.current);
      });
    }
    async function load(invalidate = false) {
      if (stopped) return;
      controller?.abort();
      const current = new AbortController(); controller = current;
      // Background renewal keeps the current server-authorized body on screen.
      // Explicit identity changes invalidate it immediately.
      if (invalidate || latest.current.status !== "ready" || !(latest.current.validUntil! > Date.now())) {
        cancelLease?.();
        latest.current = { items: [], access: "", status: "loading" };
        setResult(latest.current);
      }
      try {
        await refreshIdentity();
        const response = await fetch(postId ? `/api/research/posts?id=${encodeURIComponent(postId)}` : "/api/research/posts", { cache: "no-store", signal: AbortSignal.any([current.signal, AbortSignal.timeout(15_000)]) });
        const data = await response.json();
        if (current.signal.aborted || stopped) return;
        if (!response.ok || !data.ok || !Array.isArray(data.items) || !Number.isFinite(data.validUntil) || data.validUntil <= Date.now()) throw new Error("unavailable");
        // The notes and their reaction badges appear together (owner, Nov 18), as on the server-rendered page.
        const reactions = data.access === "pro" ? await preloadReactions((data.items as EditorialPost[]).filter(item => item.kind === "notes").map(item => item.id),
          id => fetch(`/api/research/desk-reactions?postId=${encodeURIComponent(id)}`, { cache: "no-store", signal: current.signal }).then(answer => answer.json())) : undefined;
        if (current.signal.aborted || stopped) return;
        accept({ items: data.items, access: data.access, status: "ready", validUntil: data.validUntil, reactions });
      // While the sign-in library is still starting, keep waiting (this runs again once it is ready) instead of flashing an error.
      } catch (error) { if (!current.signal.aborted && !stopped && !(error instanceof Error && error.message === "identity-loading")) {
        cancelLease?.(); latest.current = { items: [], access: "", status: "error" }; setResult(latest.current);
      } }
    }
    // A reused route can carry an older Free projection after the member switches to PRO.
    // Only reuse server data that agrees with the current verified display state.
    const initialMatches = memberPlan === null || (initial?.access === "pro") === (memberPlan === "pro");
    if (initial && retry === 0 && initial.validUntil! > Date.now() && initialMatches) {
      accept(initial);
    }
    else {
      // Re-arm the expiry guard if this effect restarts during a valid lease.
      if (latest.current.status === "ready" && latest.current.validUntil! > Date.now()) accept(latest.current);
      void load();
    }
    const focused = () => { void load(); };
    const changed = () => { void load(true); };
    window.addEventListener("focus", focused); window.addEventListener("tech-phase:membership-changed", changed);
    return () => { stopped = true; controller?.abort(); cancelLease?.(); window.removeEventListener("focus", focused); window.removeEventListener("tech-phase:membership-changed", changed); };
  }, [retry, initial, memberPlan, refreshIdentity, postId]);
  const membershipMismatch = memberPlan !== null && result.status === "ready" && (result.access === "pro") !== (memberPlan === "pro");
  const shown: Result = membershipMismatch ? { items: [], access: "", status: "loading" } : result;
  const published = useCallback(() => setRetry(value => value + 1), []);
  const newNote = useNewNoteId(shown.items.filter(item => item.kind === "notes"));
  return <ResearchToolShell desk compactTitle lang={lang} setLang={setLang} title={initialKind === "all" ? "RIZEL’S DESK" : initialKind === "qa" ? ja ? "リゼルに聞く" : "Ask Rizel" : postNames[initialKind][lang]} description={initialKind === "notes" ? (ja ? "PRO会員だけに、本音を。" : "Candid thoughts, for PRO members only.") : ""}>
    {initialKind === "weekly" && ownerMode && <WeeklyComposer onPublished={() => setRetry(value => value + 1)} />}
    {initialKind === "all" && <nav className={styles.writeAction}><Link href="/research/weekly">{ja ? "週刊 Tech Phase PRO" : "Tech Phase PRO Weekly"}</Link></nav>}
    {initialKind === "qa" && <nav className={questionStyles.views} aria-label={ja ? "質問メニュー" : "Question views"}><Link href="/research/qa">{ja ? "みんなの質問" : "Questions"}</Link><span aria-current="page">{ja ? "公開された回答" : "Published answers"}</span></nav>}
    {/* Before the membership display has started, the owner's post box is a frame of its final size (shown only on a device whose
        last check was the owner's, by the hint set before the first paint), so the notes do not jump down when it appears (Nov 18). */}
    {/* A remembered owner view holds the box as that empty frame until this page's own check confirms it: the editor and its counter
        are drawn only then, so an out-of-date memory never shows 「0 / 6,000」 that disappears a moment later (owner, Dec 18). */}
    {initialKind === "notes" && (steadyOwner ? ownerBox ? <SteadyNoteComposer onPublished={published} /> : <div className={composerStyles.slot} aria-hidden="true" /> : !settled && <div className={`${composerStyles.slot} ${composerStyles.hinted}`} aria-hidden="true" />)}
    {shown.status === "loading" && <div className={styles.placeholder} aria-busy="true" aria-label={ja ? "記事を読み込んでいます" : "Loading articles"} />}
    {shown.status === "error" && <div role="status"><p>{ja ? "記事を読み込めませんでした。" : "Unable to load articles."}</p><button onClick={() => setRetry(v => v + 1)}>{ja ? "再読み込み" : "Retry"}</button></div>}
    {shown.status === "ready" && !shown.items.filter(item => kind === "all" || item.kind === kind).length && <section className={styles.article}><h2>{kind === "all" ? ja ? "公開記事は準備中です" : "Articles are being prepared" : ja ? "この種類の記事はまだありません" : "No articles in this category yet"}</h2><p>{ja ? "公開された投稿がここに並びます。" : "Published posts will appear here."}</p><Link href="/research/account">{ja ? "会員情報を確認する" : "View membership"}</Link></section>}
    {/* FREE: one PRO line for the whole list; each post shows only 🔒 (owner, Nov 25). */}
    {shown.status === "ready" && shown.access !== "pro" && shown.items.some(item => kind === "all" || item.kind === kind) && <p className={styles.listLock}><span>{ja ? "🔒 本文はPRO会員限定です。" : "🔒 Full posts are for PRO members."}</span><Link href="/research/account">{ja ? "ログイン・会員情報" : "Sign in or view plans"}</Link></p>}
    {shown.items.filter(item => kind === "all" || item.kind === kind).map(item => <ColumnArticle key={item.id} item={item} ja={ja} ownerMode={steadyOwner} access={shown.access} fresh={item.id === newNote} reactions={shown.reactions?.[item.id]} onUpdated={() => setRetry(value => value + 1)} />)}
  </ResearchToolShell>;
}

// The post box must not be unmounted while the membership is only being re-checked (resume, network back,
// access renewal): unmounting it destroyed the TipTap editor that held focus, so on the iPhone the keyboard
// stayed up over a fresh, empty editor and nothing typed appeared (owner, Nov 16). It goes away only when a
// finished check says this is not the owner. Publishing is still checked by the server.
function useSteadyOwnerMode(ownerMode: boolean, settled: boolean) {
  const [steady, setSteady] = useState(ownerMode);
  const next = nextSteadyOwner(steady, ownerMode, settled);
  if (next !== steady) setSteady(next);
  return ownerMode || next;
}
// The post box itself appears once the owner view is confirmed by this page's check, and then stays while the owner view stays (a later
// re-check that briefly clears the confirmation must not unmount the editor, as above).
function useConfirmedOwnerBox(steadyOwner: boolean, verified: boolean) {
  const [shown, setShown] = useState(steadyOwner && verified);
  const next = steadyOwner && (verified || shown);
  if (next !== shown) setShown(next);
  return next;
}
// List refreshes (lease renewal, focus reload) must not re-render the editor while a selection is being made.
const SteadyNoteComposer = memo(NoteComposer);

// Exported for the mounted UI tests (tests/desk-mounted-ui.test.mjs).
export function ColumnArticle({ item, ja, ownerMode, access, fresh, reactions: preloaded, onUpdated }: { item: EditorialPost; ja: boolean; ownerMode: boolean; access: string; fresh: boolean; reactions?: ReactionCounts; onUpdated: () => void }) {
  const [editing, setEditing] = useState(false);
  const reactions = useReactions(item.id, item.kind === "notes" && access === "pro", preloaded);
  useEffect(() => {
    if (item.kind !== "qa" || window.location.hash !== `#${encodeURIComponent(item.id)}`) return;
    // Answers arrive asynchronously, after the browser's initial anchor scroll.
    const frame = requestAnimationFrame(() => document.getElementById(item.id)?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [item.id, item.kind]);
  const lang = ja ? "ja" : "en";
  // audit-fixes-1208 B4: the Japanese time has two digits, as on リゼルに聞く ("2026/12/08 01:06 JST", was "1:06JST").
  const date = <time dateTime={item.publishedAt!}>{ja && item.kind !== "weekly" ? `${formatDisplay(item.publishedAt!, lang, { dateStyle: "medium" })} ${displayClock(item.publishedAt!, lang)}` : formatDisplay(item.publishedAt!, lang, { dateStyle: "medium", ...(item.kind !== "weekly" ? { timeStyle: "short", hourCycle: "h23" } as const : {}) })}</time>;
  const answerLabel = <div className={styles.answerLabel}><Image src="/rizel-avatar.webp" alt={ja ? "リゼル" : "RIZEL"} width={32} height={32} unoptimized /><div><span>{ja ? "リゼル" : "RIZEL"}</span><small>{date} {zoneLabel(lang)}</small></div></div>;
  // The date, time and zone (JST / ET) never break apart; the pencil and trash stay on the right. The newest note (30 minutes after
  // posting) is marked with data-fresh only: no NEW tag (owner, 11/26).
  const noteMeta = <p className={styles.meta}><span className={styles.stamp}>{date}<small className={styles.zone}> {zoneLabel(lang)}</small></span></p>;
  return <article className={`${styles.article} ${editing ? styles.editing : ""} ${item.kind === "notes" ? styles.note : item.kind === "qa" ? styles.qaArticle : ""}`} id={item.id} data-fresh={(item.kind === "notes" && fresh) || undefined}>
    {item.kind === "notes" ? <div className={styles.noteHeader}><div className={styles.noteAvatar}><Image src="/rizel-avatar.webp" alt={ja ? "リゼル" : "RIZEL"} width={46} height={46} unoptimized preload /></div></div> : item.kind === "weekly" ? <p className={styles.meta}>{postNames[item.kind][lang]} · {date}</p> : null}
    <div className={item.kind === "notes" ? styles.noteBubble : undefined}>
      {/* Nov 17 (owner): the right end of the date line is the pencil and trash for the owner, the face button for a PRO member. */}
      {item.kind === "notes" && (ownerMode ? <PostActions item={item} editing={editing} setEditing={setEditing} onUpdated={onUpdated}>{noteMeta}</PostActions> : access === "pro" ? <ReactionFace reactions={reactions} ja={ja}>{noteMeta}</ReactionFace> : noteMeta)}
      {item.kind !== "notes" && <>{item.kind === "qa" && <p className={styles.questionLabel}>{ja ? "質問" : "QUESTION"}</p>}<h2>{ja ? item.titleJa : item.titleEn}</h2>{(ja ? item.introJa : item.introEn) && <p className={styles.text}>{ja ? item.introJa : item.introEn}</p>}</>}
      {item.kind === "qa" && access === "pro" && (ownerMode ? <PostActions item={item} editing={editing} setEditing={setEditing} onUpdated={onUpdated}>{answerLabel}</PostActions> : answerLabel)}
      {!editing && (!ja && item.translationStatus === "pending" ? <p>Translation pending.</p> : access === "pro" ? <><div className={`${styles.text} ${item.kind === "qa" ? styles.qaBody : ""}`}>{item.kind === "weekly" ? weeklySections(ja ? item.bodyJa : item.bodyEn).map((section,index)=><details key={index} className={styles.weeklySection} open={index===0}><summary>{section.title || (ja ? "本文" : "Report")}</summary><p>{section.body}</p></details>) : <DeskBody text={ja ? item.bodyJa : item.bodyEn} media={item.kind === "notes"} postId={item.id} />}</div>{item.sources.length > 0 && (item.kind === "weekly" ? <footer className={styles.weeklySourceFooter}><details className={styles.weeklySources}><summary>{ja ? "出典" : "Sources"}</summary><ul>{item.sources.map((source, index) => <li key={index}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul></details></footer> : <footer><h3>{ja ? "出典" : "Sources"}</h3>{item.sources.map((source, index) => <a key={index} href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>)}</footer>)}</> : <aside className={styles.postLock} role="img" aria-label={ja ? "本文はPRO会員限定" : "Full text for PRO members"}><span aria-hidden="true">🔒</span></aside>)}
      {item.kind === "notes" && access === "pro" && !editing && <ReactionBadge reactions={reactions} ja={ja} />}
    </div>
  </article>;
}
