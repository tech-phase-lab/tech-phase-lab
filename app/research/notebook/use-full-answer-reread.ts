"use client";
import { useEffect, useRef } from "react";
import { FULL_REREAD_LIMIT } from "@/lib/research/alerts-access";
import { renewIdentityWhenReady } from "@/lib/research/member-recovery";
import { useIdentityRefresh } from "../identity-provider";
import { useMemberDisplay, useMemberSettled, useOwnerAccount, useResearchOwner } from "../member-display-provider";
import { notebookSources, type NotebookSources } from "./notebook-data";

/** 銘柄手帳 (owner, Dec 14: CRDO and CRWV showed 「この条件に当てはまるニュース・決算・目標株価の更新はありません」 although ハイテク速報 listed
 * their news). The page starts its reads before the browser has renewed its sign-in, so a PRO member or the owner was answered as FREE
 * (the newest five headlines, 30 minutes behind) and the notebook kept that answer for good. As on ハイテク速報 (alerts-access.ts), once
 * full access is confirmed a FREE answer is read again after renewing the sign-in, at most FULL_REREAD_LIMIT times. The server still
 * decides what each reader receives; the plan never changes what the notebook shows of an answer. */
/** Whether either feed answered with the FREE view. */
export const servedFree = (result: NotebookSources) => result.access.news === "free" || result.access.wire === "free";

/** `freeAnswers`: how many FREE answers this notebook has received (each one may start a re-read). */
export function useFullAnswerReread(freeAnswers: number, apply: (result: NotebookSources) => void) {
  const plan = useMemberDisplay(), ownerAccount = useOwnerAccount(), ownerRole = useResearchOwner(), settled = useMemberSettled();
  const fullViewer = plan === "pro" || ownerAccount || ownerRole;
  const refreshIdentity = useIdentityRefresh();
  const identity = useRef(refreshIdentity);
  const latest = useRef(apply);
  useEffect(() => { identity.current = refreshIdentity; latest.current = apply; });
  const rereads = useRef(0);
  useEffect(() => {
    if (!fullViewer || !settled || !freeAnswers || rereads.current >= FULL_REREAD_LIMIT) return;
    rereads.current += 1;
    let active = true;
    void (async () => {
      try { await renewIdentityWhenReady(() => identity.current, AbortSignal.timeout(8_000)); } catch { /* the server decides */ }
      const result = await notebookSources(true);
      if (active) latest.current(result);
    })();
    return () => { active = false; };
  }, [fullViewer, settled, freeAnswers]);
}
